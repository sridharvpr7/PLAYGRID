// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";
import { createEmptyTournamentWorkspace } from "../../src/domain/validation.ts";
import type { StorageAdapter } from "../../src/platform/types.ts";
import { startMatchLive, applyRaidPoint, applyDefencePoint, completeMatch } from "../../src/domain/scoringEngine.ts";
import { createDefaultTimerState } from "../../src/domain/validation.ts";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

function buildSampleWorkspace() {
  const ws = createEmptyTournamentWorkspace();
  ws.info = {
    tournamentName: "State Championship 2026",
    organizer: "District Kabaddi Assoc",
    venue: "Indoor Stadium",
    startDate: "2026-12-10",
    endDate: "2026-12-12",
    entryFee: 1000,
    prizeAmount: 50000,
    donor: "Sports Trust",
    committee: ["Rao"],
    umpires: ["Kumar"],
    prizes: [{ name: "Winner", amount: 50000 }]
  };
  ws.teams = [
    {
      id: "t1",
      name: "தமிழ் புயல் <img src=x onerror=alert(1)>",
      players: [
        {
          id: "p1",
          name: "அருண்",
          jnum: "7",
          age: 24,
          dob: "2002-01-01",
          heightCm: 178,
          weightKg: 72,
          contact: "9876543210",
          position: "raider",
          place: "Raider Left",
          captain: true,
          vicecaptain: false
        }
      ]
    },
    {
      id: "t2",
      name: "Warriors",
      players: [
        {
          id: "p2",
          name: "Vikram",
          jnum: "10",
          age: 25,
          dob: "2001-05-05",
          heightCm: 180,
          weightKg: 74,
          contact: "9123456789",
          position: "defender",
          place: "Corner Right",
          captain: true,
          vicecaptain: false
        }
      ]
    }
  ];

  let m1 = startMatchLive(
    {
      id: "f1",
      format: "roundrobin",
      roundNumber: 1,
      roundLabel: "Round 1",
      team1Id: "t1",
      team2Id: "t2",
      team1Name: ws.teams[0]!.name,
      team2Name: ws.teams[1]!.name,
      status: "Upcoming",
      score1: null,
      score2: null,
      winnerTeamName: null,
      breakdown: null,
      liveState: null,
      timer: createDefaultTimerState(),
      completedAt: null
    },
    ws.teams[0]!,
    ws.teams[1]!,
    1000
  );
  m1 = applyRaidPoint(m1, 1, "p1", 1, 1100).fixture;
  m1 = applyRaidPoint(m1, 1, "p1", 1, 1200).fixture;
  m1 = applyDefencePoint(m1, 2, "p2", 1, 1300).fixture;
  m1 = completeMatch(m1, 1400);

  ws.fixtures = [m1];
  return ws;
}

describe("Phase 2 Group 1 — Dashboard & AppShell", () => {
  it("renders empty onboarding state cleanly when no tournament data exists", async () => {
    const adapter = new IndexedDbStorageAdapter({
      idbFactory: new IDBFactory(),
      dbName: "ui_empty_test"
    });
    render(<App storageAdapter={adapter} />);

    expect(await screen.findByText(/No tournament teams or fixtures loaded yet/i)).toBeInTheDocument();
    expect(within(screen.getByTestId("kpi-teams")).getByText("0")).toBeInTheDocument();
    expect(within(screen.getByTestId("kpi-champion")).getByText("---")).toBeInTheDocument();
  });

  it("renders storage error banner and recovers on Retry", async () => {
    let fail = true;
    const base = new IndexedDbStorageAdapter({
      idbFactory: new IDBFactory(),
      dbName: "ui_retry_test"
    });
    const flaky: StorageAdapter = {
      driverName: base.driverName,
      async loadWorkspace() {
        if (fail) throw new Error("Simulated IDB failure");
        return base.loadWorkspace();
      },
      saveWorkspace: (w) => base.saveWorkspace(w),
      replaceWorkspaceWithBackup: (r, w, o) => base.replaceWorkspaceWithBackup(r, w, o),
      saveBackupSnapshot: (r, w) => base.saveBackupSnapshot(r, w),
      listBackupSnapshots: () => base.listBackupSnapshots(),
      restoreBackupSnapshot: (id) => base.restoreBackupSnapshot(id),
      resetWorkspace: () => base.resetWorkspace()
    };

    render(<App storageAdapter={flaky} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Simulated IDB failure");

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/No tournament teams or fixtures loaded yet/i)).toBeInTheDocument();
  });

  it("renders KPIs, performers, standings, Match Center, Records, navigation, theme toggle, and safe reset", async () => {
    const adapter = new IndexedDbStorageAdapter({
      idbFactory: new IDBFactory(),
      dbName: "ui_populated_test"
    });
    await adapter.saveWorkspace(buildSampleWorkspace());

    render(<App storageAdapter={adapter} />);

    await waitFor(() => {
      expect(within(screen.getByTestId("kpi-teams")).getByText("2")).toBeInTheDocument();
    });
    expect(within(screen.getByTestId("kpi-players")).getByText("2")).toBeInTheDocument();
    expect(within(screen.getByTestId("kpi-matches")).getByText("1")).toBeInTheDocument();
    expect(within(screen.getByTestId("kpi-champion")).getByText(/தமிழ் புயல்/)).toBeInTheDocument();

    expect(within(screen.getByTestId("top-raider-card")).getByText("அருண்")).toBeInTheDocument();
    expect(within(screen.getByTestId("top-defender-card")).getByText("Vikram")).toBeInTheDocument();
    expect(screen.getByText("2 - 1")).toBeInTheDocument();
    expect(screen.getByText("100% Complete")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "View profile அருண்" })[0]!);
    expect(await screen.findByRole("dialog", { name: /அருண்/ })).toBeInTheDocument();
    expect(window.location.hash).toBe("#/players?id=p1");
    fireEvent.click(screen.getByRole("button", { name: "Close player profile" }));
    expect(window.location.hash).toBe("#/players");

    // Theme toggle persists to IndexedDB
    fireEvent.click(screen.getAllByRole("button", { name: /Light Mode/i })[0]!);
    await waitFor(async () => {
      const saved = await adapter.loadWorkspace();
      expect(saved.theme).toBe("light");
    });

    // Group 6 Analysis route is available and returns to the dashboard.
    fireEvent.click(screen.getAllByRole("button", { name: "Analysis" })[0]!);
    expect(await screen.findByTestId("analysis-page")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Dashboard" })[0]!);
    expect(await screen.findByTestId("kpi-teams")).toBeInTheDocument();

    // Safe Reset confirmation dialog (cancel preserves, confirm resets with backup)
    fireEvent.click(screen.getAllByRole("button", { name: /Reset Workspace/i })[0]!);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(within(screen.getByTestId("kpi-teams")).getByText("2")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /Reset Workspace/i })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Yes, Reset Safely" }));
    await waitFor(() => {
      expect(within(screen.getByTestId("kpi-teams")).getByText("0")).toBeInTheDocument();
    });
    const backups = await adapter.listBackupSnapshots();
    expect(backups.some((b) => b.reason === "pre_reset_backup")).toBe(true);
  });
});
