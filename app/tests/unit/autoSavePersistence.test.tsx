// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import { addPlayerToTeam, createTeam } from "../../src/domain/rosterEngine.ts";
import type { TournamentWorkspace } from "../../src/domain/models.ts";
import { createEmptyTournamentWorkspace } from "../../src/domain/validation.ts";
import type { BackupSnapshotRecord, StorageAdapter } from "../../src/platform/types.ts";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";
import { WorkspacePersistenceCoordinator } from "../../src/services/workspacePersistence.ts";

interface DeferredWrite {
  snapshot: TournamentWorkspace;
  resolve: () => void;
  reject: (err: Error) => void;
}

class ControlledStorageAdapter implements StorageAdapter {
  readonly driverName = "IndexedDB (Controlled)";
  private inner: IndexedDbStorageAdapter;
  pendingWrites: DeferredWrite[] = [];
  saveCallSnapshots: TournamentWorkspace[] = [];
  failNextError: Error | null = null;

  constructor(inner: IndexedDbStorageAdapter) {
    this.inner = inner;
  }

  loadWorkspace(): Promise<TournamentWorkspace> {
    return this.inner.loadWorkspace();
  }

  saveWorkspace(workspace: TournamentWorkspace): Promise<void> {
    this.saveCallSnapshots.push(structuredClone(workspace));
    if (this.failNextError) {
      const err = this.failNextError;
      this.failNextError = null;
      return Promise.reject(err);
    }

    return new Promise<void>((resolve, reject) => {
      this.pendingWrites.push({
        snapshot: structuredClone(workspace),
        resolve: () => {
          void this.inner.saveWorkspace(workspace).then(resolve, reject);
        },
        reject
      });
    });
  }

  replaceWorkspaceWithBackup(
    reason: string,
    nextWorkspace: TournamentWorkspace,
    options?: { simulateAbortBeforeCommit?: boolean }
  ): Promise<{ backup: BackupSnapshotRecord; workspace: TournamentWorkspace }> {
    return this.inner.replaceWorkspaceWithBackup(reason, nextWorkspace, options);
  }

  saveBackupSnapshot(
    reason: string,
    workspace: TournamentWorkspace
  ): Promise<BackupSnapshotRecord> {
    return this.inner.saveBackupSnapshot(reason, workspace);
  }

  listBackupSnapshots(): Promise<BackupSnapshotRecord[]> {
    return this.inner.listBackupSnapshots();
  }

  restoreBackupSnapshot(snapshotId: string): Promise<TournamentWorkspace> {
    return this.inner.restoreBackupSnapshot(snapshotId);
  }

  resetWorkspace(): Promise<TournamentWorkspace> {
    return this.inner.resetWorkspace();
  }

  flushNext(): void {
    const next = this.pendingWrites.shift();
    if (!next) {
      throw new Error("No pending write to flush.");
    }
    next.resolve();
  }

  flushAll(): void {
    while (this.pendingWrites.length > 0) {
      this.flushNext();
    }
  }
}

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Permanent Requirement A — Auto-Save Coordinator & UI", () => {
  it("serializes rapid consecutive team and player updates without stale overwrites or premature Saved state", async () => {
    const idbFactory = new IDBFactory();
    const baseAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "autosave_rapid_queue"
    });
    const initial = createEmptyTournamentWorkspace();
    initial.info.tournamentName = "AutoSave Cup";
    initial.settings = { maxPlayers: 12, weightLimitKg: 75 };
    await baseAdapter.saveWorkspace(initial);

    const controlled = new ControlledStorageAdapter(baseAdapter);
    const coordinator = new WorkspacePersistenceCoordinator(controlled);
    await coordinator.load();

    // Fire 3 overlapping mutations before any IndexedDB write completes
    const p1 = coordinator.mutateAndPersist<string, string>((ws) => {
      const res = createTeam(ws.teams, "Chola Kings");
      if (!res.ok) return { ok: false, errorResult: res.error };
      return { ok: true, next: { ...ws, teams: res.teams }, result: res.created.id };
    });

    const p2 = coordinator.mutateAndPersist<string, string>((ws) => {
      const res = createTeam(ws.teams, "Pandya Raiders");
      if (!res.ok) return { ok: false, errorResult: res.error };
      return { ok: true, next: { ...ws, teams: res.teams }, result: res.created.id };
    });

    const p3 = coordinator.mutateAndPersist<string, unknown>((ws) => {
      const firstTeam = ws.teams[0]!;
      const res = addPlayerToTeam(
        ws.teams,
        firstTeam.id,
        {
          name: "Karthik",
          jnum: "1",
          age: 23,
          dob: "2003-04-01",
          gender: "male",
          heightCm: 176,
          weightKg: 70,
          contact: "9876543210",
          position: "raider",
          place: "Madurai",
          captain: true,
          vicecaptain: false
        },
        ws.settings
      );
      if (!res.ok) return { ok: false, errorResult: res.errors };
      return { ok: true, next: { ...ws, teams: res.teams }, result: res.player.id };
    });

    // While write #1 is still in flight: status must be "saving", pendingWrites = 3, write #2 not started yet
    expect(coordinator.getSnapshot().saveStatus).toBe("saving");
    expect(coordinator.getSnapshot().pendingWrites).toBe(3);
    await waitFor(() => expect(controlled.saveCallSnapshots).toHaveLength(1));
    expect(coordinator.getSnapshot().workspace.teams.map((t) => t.name)).toEqual([
      "Chola Kings",
      "Pandya Raiders"
    ]);
    expect(coordinator.getSnapshot().workspace.teams[0]!.players).toHaveLength(1);

    // Confirm write #1 -> still "saving" because writes #2 and #3 remain
    controlled.flushNext();
    const o1 = await p1;
    expect(o1.ok && o1.saved).toBe(true);
    expect(coordinator.getSnapshot().saveStatus).toBe("saving");
    expect(coordinator.getSnapshot().pendingWrites).toBe(2);

    // Wait microtask for write #2 to start, then flush #2 -> still "saving"
    await waitFor(() => expect(controlled.pendingWrites).toHaveLength(1));
    controlled.flushNext();
    const o2 = await p2;
    expect(o2.ok && o2.saved).toBe(true);
    expect(coordinator.getSnapshot().saveStatus).toBe("saving");
    expect(coordinator.getSnapshot().pendingWrites).toBe(1);

    // Wait microtask for write #3 to start, then flush #3 -> ONLY NOW "saved"
    await waitFor(() => expect(controlled.pendingWrites).toHaveLength(1));
    controlled.flushNext();
    const o3 = await p3;
    expect(o3.ok && o3.saved).toBe(true);
    expect(coordinator.getSnapshot().saveStatus).toBe("saved");
    expect(coordinator.getSnapshot().pendingWrites).toBe(0);

    // Verify all 3 mutations are persisted cleanly without overwriting each other
    const persisted = await baseAdapter.loadWorkspace();
    expect(persisted.teams.map((t) => t.name)).toEqual(["Chola Kings", "Pandya Raiders"]);
    expect(persisted.teams[0]!.players.map((p) => p.name)).toEqual(["Karthik"]);
  });

  it("preserves unsaved state on IndexedDB failure and recovers via Retry Save", async () => {
    const idbFactory = new IDBFactory();
    const baseAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "autosave_failure_recovery"
    });
    const controlled = new ControlledStorageAdapter(baseAdapter);
    const coordinator = new WorkspacePersistenceCoordinator(controlled);
    await coordinator.load();

    controlled.failNextError = new Error("QuotaExceededError: disk limit reached");

    const outcome = await coordinator.mutateAndPersist<string, string>((ws) => {
      const res = createTeam(ws.teams, "Unsaved Heroes");
      if (!res.ok) return { ok: false, errorResult: res.error };
      return { ok: true, next: { ...ws, teams: res.teams }, result: res.created.id };
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.saved).toBe(false);
    }
    expect(coordinator.getSnapshot().saveStatus).toBe("error");
    expect(coordinator.getSnapshot().lastError).toContain("QuotaExceededError");
    // Unsaved team stays preserved in memory
    expect(coordinator.getSnapshot().workspace.teams.map((t) => t.name)).toEqual([
      "Unsaved Heroes"
    ]);
    // Verify NOT falsely committed to IndexedDB yet
    expect((await baseAdapter.loadWorkspace()).teams).toHaveLength(0);

    // Retry Save succeeds and writes the preserved state to IndexedDB
    const retryPromise = coordinator.retrySave();
    expect(coordinator.getSnapshot().saveStatus).toBe("saving");
    await waitFor(() => expect(controlled.pendingWrites).toHaveLength(1));
    controlled.flushNext();
    const retried = await retryPromise;
    expect(retried.saved).toBe(true);
    expect(coordinator.getSnapshot().saveStatus).toBe("saved");
    expect((await baseAdapter.loadWorkspace()).teams.map((t) => t.name)).toEqual([
      "Unsaved Heroes"
    ]);
  });

  it("displays Saving..., Saved, and Save Failed + Retry Save indicators in <App /> UI and persists across reload", async () => {
    const idbFactory = new IDBFactory();
    const baseAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "autosave_ui_integration"
    });
    const initial = createEmptyTournamentWorkspace();
    initial.info.tournamentName = "State Championship";
    initial.settings = { maxPlayers: 12, weightLimitKg: 75 };
    await baseAdapter.saveWorkspace(initial);

    const controlled = new ControlledStorageAdapter(baseAdapter);
    const { unmount } = render(<App storageAdapter={controlled} />);
    await screen.findByRole("heading", { name: "State Championship" });
    expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Auto-Save On");

    fireEvent.click(screen.getAllByRole("button", { name: "Teams" })[0]!);
    const nameInput = await screen.findByLabelText("New team name");

    // Trigger rapid team creation while write is paused -> UI shows Saving... (never Saved early)
    fireEvent.change(nameInput, { target: { value: "Chennai Sixers" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Team" }));

    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saving...");
    });
    expect(screen.getByTestId("save-status-badge")).not.toHaveTextContent("Saved");

    // Flush first write -> transitions to Saved
    await waitFor(() => expect(controlled.pendingWrites).toHaveLength(1));
    controlled.flushNext();
    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
    });

    // Inject write failure on adding a player -> player preserved in UI + Save Failed + Retry Save shown
    controlled.failNextError = new Error("Simulated IndexedDB transaction failure");
    fireEvent.click(screen.getByRole("button", { name: /Add Player/i }));
    fireEvent.change(screen.getByLabelText("Player Name *"), { target: { value: "Pradeep" } });
    fireEvent.change(screen.getByLabelText("Jersey Number *"), { target: { value: "9" } });
    fireEvent.change(screen.getByLabelText("Age *"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("Mobile Contact (10 digits) *"), {
      target: { value: "9876543210" }
    });
    fireEvent.change(screen.getByLabelText("Height (cm) *"), { target: { value: "180" } });
    fireEvent.change(screen.getByLabelText("Weight (kg) *"), { target: { value: "72" } });
    fireEvent.change(screen.getByLabelText("Position *"), { target: { value: "raider" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Player" }));

    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Save Failed");
    });
    expect(screen.getAllByRole("button", { name: "Retry Save" }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Export JSON" })).toBeInTheDocument();
    // Player update stays preserved in memory & UI despite failed IndexedDB write
    fireEvent.click(screen.getAllByRole("button", { name: "Players" })[0]!);
    expect(await screen.findByText("Pradeep")).toBeInTheDocument();

    // Click Retry Save -> recovers from failure and writes to IndexedDB
    fireEvent.click(screen.getAllByRole("button", { name: "Retry Save" })[0]!);
    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saving...");
    });
    await waitFor(() => expect(controlled.pendingWrites).toHaveLength(1));
    controlled.flushNext();
    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
    });

    // Hard reload simulation -> both team and recovered player remain persisted
    unmount();
    window.location.hash = "";
    const freshAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "autosave_ui_integration"
    });
    render(<App storageAdapter={freshAdapter} />);
    await waitFor(() => {
      expect(within(screen.getByTestId("kpi-teams")).getByText("1")).toBeInTheDocument();
      expect(within(screen.getByTestId("kpi-players")).getByText("1")).toBeInTheDocument();
    });
  }, 15000);
});
