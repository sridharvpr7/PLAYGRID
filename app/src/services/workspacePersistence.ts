import type { TournamentWorkspace } from "../domain/models.ts";
import { createEmptyTournamentWorkspace } from "../domain/validation.ts";
import type { BackupSnapshotRecord, StorageAdapter } from "../platform/types.ts";

export type AutoSaveStatus = "idle" | "saving" | "saved" | "error";

export interface PersistenceSnapshot {
  workspace: TournamentWorkspace;
  saveStatus: AutoSaveStatus;
  pendingWrites: number;
  lastSavedAt: string | null;
  lastError: string | null;
}

export type MutationPlan<R, E> =
  | { ok: true; next: TournamentWorkspace; result: R }
  | { ok: false; errorResult: E };

export type MutateAndPersistOutcome<R, E> =
  | {
      ok: true;
      result: R;
      saved: true;
      workspace: TournamentWorkspace;
    }
  | {
      ok: true;
      result: R;
      saved: false;
      error: string;
      workspace: TournamentWorkspace;
    }
  | {
      ok: false;
      errorResult: E;
    };

export type PersistenceListener = (snapshot: PersistenceSnapshot) => void;

/**
 * Serializes all workspace mutations and IndexedDB writes behind a single queue.
 * - Rapid consecutive mutations always compute from the latest in-memory workspace state,
 *   never from stale React render closures.
 * - Writes execute strictly in order so older writes cannot overwrite newer ones.
 * - "saved" is reported strictly after IndexedDB confirms the final queued write.
 * - Failed writes preserve unsaved in-memory state so the user can Retry Save or Export JSON.
 */
export class WorkspacePersistenceCoordinator {
  private adapter: StorageAdapter;
  private state: PersistenceSnapshot;
  private writeChain: Promise<void> = Promise.resolve();
  private listeners = new Set<PersistenceListener>();
  private generation = 0;

  constructor(adapter: StorageAdapter, initialWorkspace?: TournamentWorkspace) {
    this.adapter = adapter;
    this.state = {
      workspace: initialWorkspace ?? createEmptyTournamentWorkspace(),
      saveStatus: "idle",
      pendingWrites: 0,
      lastSavedAt: null,
      lastError: null
    };
  }

  getSnapshot(): PersistenceSnapshot {
    return this.state;
  }

  subscribe(listener: PersistenceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  async load(): Promise<TournamentWorkspace> {
    const loadGen = ++this.generation;
    const loaded = await this.adapter.loadWorkspace();
    if (this.generation !== loadGen) {
      return this.state.workspace;
    }
    this.state = {
      workspace: loaded,
      saveStatus: "idle",
      pendingWrites: 0,
      lastSavedAt: null,
      lastError: null
    };
    this.emit();
    return loaded;
  }

  async mutateAndPersist<R, E>(
    mutator: (current: TournamentWorkspace) => MutationPlan<R, E>
  ): Promise<MutateAndPersistOutcome<R, E>> {
    const plan = mutator(this.state.workspace);
    if (!plan.ok) {
      return { ok: false, errorResult: plan.errorResult };
    }

    const nextSnapshot = plan.next;
    // Immediately advance authoritative in-memory state before awaiting IndexedDB
    // so rapid consecutive actions never read a stale React closure.
    this.state = {
      ...this.state,
      workspace: nextSnapshot
    };

    const writeOutcome = await this.enqueueQueuedOperation(
      async () => {
        await this.adapter.saveWorkspace(nextSnapshot);
        return nextSnapshot;
      },
      { updateWorkspaceFromResult: false, fallbackError: "Failed to save changes to IndexedDB." }
    );

    if (writeOutcome.ok) {
      return {
        ok: true,
        result: plan.result,
        saved: true,
        workspace: nextSnapshot
      };
    }

    return {
      ok: true,
      result: plan.result,
      saved: false,
      error: writeOutcome.error,
      workspace: nextSnapshot
    };
  }

  async retrySave(): Promise<
    | { saved: true; workspace: TournamentWorkspace }
    | { saved: false; error: string; workspace: TournamentWorkspace }
  > {
    const snapshot = this.state.workspace;
    const outcome = await this.enqueueQueuedOperation(
      async () => {
        await this.adapter.saveWorkspace(snapshot);
        return snapshot;
      },
      { updateWorkspaceFromResult: false, fallbackError: "Failed to save changes to IndexedDB." }
    );

    if (outcome.ok) {
      return { saved: true, workspace: snapshot };
    }
    return { saved: false, error: outcome.error, workspace: snapshot };
  }

  async replaceWithBackup(
    reason: string,
    nextWorkspace: TournamentWorkspace
  ): Promise<
    | { ok: true; backup: BackupSnapshotRecord; workspace: TournamentWorkspace }
    | { ok: false; error: string }
  > {
    const outcome = await this.enqueueQueuedOperation(
      () => this.adapter.replaceWorkspaceWithBackup(reason, nextWorkspace),
      {
        updateWorkspaceFromResult: (res) => res.workspace,
        fallbackError: "Failed to write imported backup to IndexedDB."
      }
    );
    if (!outcome.ok) return outcome;
    return {
      ok: true,
      backup: outcome.value.backup,
      workspace: outcome.value.workspace
    };
  }

  async resetWorkspace(): Promise<
    | { ok: true; workspace: TournamentWorkspace }
    | { ok: false; error: string }
  > {
    const outcome = await this.enqueueQueuedOperation(
      () => this.adapter.resetWorkspace(),
      {
        updateWorkspaceFromResult: (ws) => ws,
        fallbackError: "Failed to reset workspace in IndexedDB."
      }
    );
    if (!outcome.ok) return outcome;
    return { ok: true, workspace: outcome.value };
  }

  /**
   * Executes validation + IndexedDB persistence inside the serialized queue without
   * mutating in-memory workspace state until IndexedDB confirms the write.
   * On write failure, existing workspace fixtures/records stay preserved and `saved: false` is returned.
   */
  async commitAtomic<R, E>(
    mutator: (current: TournamentWorkspace) => MutationPlan<R, E>
  ): Promise<MutateAndPersistOutcome<R, E>> {
    const expectedGen = this.generation;
    type QueueRes =
      | { ok: true; result: R; workspace: TournamentWorkspace }
      | { ok: false; kind: "validation"; errorResult: E }
      | { ok: false; kind: "write_error"; error: string; result?: R };

    const taskPromise: Promise<QueueRes> = this.writeChain
      .catch(() => undefined)
      .then(async (): Promise<QueueRes> => {
        if (this.generation !== expectedGen) {
          return {
            ok: false,
            kind: "write_error",
            error: "Superseded by workspace reload."
          };
        }

        const plan = mutator(this.state.workspace);
        if (!plan.ok) {
          return { ok: false, kind: "validation", errorResult: plan.errorResult };
        }

        this.state = {
          ...this.state,
          pendingWrites: this.state.pendingWrites + 1,
          saveStatus: "saving",
          lastError: null
        };
        this.emit();

        try {
          await this.adapter.saveWorkspace(plan.next);
          if (this.generation !== expectedGen) {
            return {
              ok: false,
              kind: "write_error",
              error: "Superseded by workspace reload.",
              result: plan.result
            };
          }
          const remaining = Math.max(0, this.state.pendingWrites - 1);
          this.state = {
            workspace: plan.next,
            pendingWrites: remaining,
            saveStatus: remaining > 0 ? "saving" : "saved",
            lastSavedAt: new Date().toISOString(),
            lastError: null
          };
          this.emit();
          return { ok: true, result: plan.result, workspace: plan.next };
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : "Failed to save changes to IndexedDB.";
          if (this.generation === expectedGen) {
            const remaining = Math.max(0, this.state.pendingWrites - 1);
            this.state = {
              ...this.state,
              pendingWrites: remaining,
              saveStatus: remaining > 0 ? "saving" : "error",
              lastError: message
            };
            this.emit();
          }
          return { ok: false, kind: "write_error", error: message, result: plan.result };
        }
      });

    this.writeChain = taskPromise.then(() => undefined);
    const outcome = await taskPromise;

    if (!outcome.ok) {
      if (outcome.kind === "validation") {
        return { ok: false, errorResult: outcome.errorResult };
      }
      return {
        ok: true,
        result: outcome.result as R,
        saved: false,
        error: outcome.error,
        workspace: this.state.workspace
      };
    }
    return {
      ok: true,
      result: outcome.result,
      saved: true,
      workspace: outcome.workspace
    };
  }

  private enqueueQueuedOperation<T>(
    operation: () => Promise<T>,
    options: {
      updateWorkspaceFromResult: false | ((result: T) => TournamentWorkspace);
      fallbackError: string;
    }
  ): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
    const expectedGen = this.generation;

    this.state = {
      ...this.state,
      pendingWrites: this.state.pendingWrites + 1,
      saveStatus: "saving",
      lastError: null
    };
    this.emit();

    const taskPromise = this.writeChain
      .catch(() => undefined)
      .then(async () => {
        try {
          const value = await operation();
          if (this.generation !== expectedGen) {
            return { ok: false as const, error: "Superseded by workspace reload." };
          }
          const remaining = Math.max(0, this.state.pendingWrites - 1);
          const nextWorkspace = options.updateWorkspaceFromResult
            ? options.updateWorkspaceFromResult(value)
            : this.state.workspace;
          this.state = {
            workspace: nextWorkspace,
            pendingWrites: remaining,
            saveStatus: remaining > 0 ? "saving" : "saved",
            lastSavedAt: new Date().toISOString(),
            lastError: null
          };
          this.emit();
          return { ok: true as const, value };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : options.fallbackError;
          if (this.generation === expectedGen) {
            const remaining = Math.max(0, this.state.pendingWrites - 1);
            this.state = {
              ...this.state,
              pendingWrites: remaining,
              saveStatus: remaining > 0 ? "saving" : "error",
              lastError: message
            };
            this.emit();
          }
          return { ok: false as const, error: message };
        }
      });

    this.writeChain = taskPromise.then(() => undefined);
    return taskPromise;
  }
}
