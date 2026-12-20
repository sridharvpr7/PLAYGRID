import type { TournamentWorkspace } from "../domain/models.ts";

export type PlatformTarget = "web" | "tauri";

export interface BackupSnapshotRecord {
  id: string;
  createdAt: string;
  reason: string;
  json: string;
}

export interface StorageAdapter {
  readonly driverName: string;
  loadWorkspace(): Promise<TournamentWorkspace>;
  saveWorkspace(workspace: TournamentWorkspace): Promise<void>;
  replaceWorkspaceWithBackup(
    reason: string,
    nextWorkspace: TournamentWorkspace,
    options?: { simulateAbortBeforeCommit?: boolean }
  ): Promise<{ backup: BackupSnapshotRecord; workspace: TournamentWorkspace }>;
  saveBackupSnapshot(reason: string, workspace: TournamentWorkspace): Promise<BackupSnapshotRecord>;
  listBackupSnapshots(): Promise<BackupSnapshotRecord[]>;
  restoreBackupSnapshot(snapshotId: string): Promise<TournamentWorkspace>;
  resetWorkspace(): Promise<TournamentWorkspace>;
}
