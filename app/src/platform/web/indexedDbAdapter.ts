import type { TournamentWorkspace } from "../../domain/models.ts";
import {
  createEmptyTournamentWorkspace,
  migrateLegacyBackupToWorkspace,
  parseBackupJson
} from "../../domain/validation.ts";
import type { BackupSnapshotRecord, StorageAdapter } from "../types.ts";

const DEFAULT_DB_NAME = "kabbadi_pro_idb";
const DB_VERSION = 2;
const STORE_WORKSPACE = "workspace";
const STORE_BACKUPS = "backups";
const STORE_EXPORT_SETTINGS = "exportSettings";
const ACTIVE_KEY = "active_tournament";

function formatIdbError(err: unknown, context: string): Error {
  const domErr = err as { name?: string; message?: string } | null;
  if (domErr?.name === "QuotaExceededError") {
    return new Error(
      `${context}: Browser storage quota exceeded. Export a JSON backup immediately.`
    );
  }
  const detail = domErr?.message || (err instanceof Error ? err.message : "Unknown IndexedDB error");
  return new Error(`${context}: ${detail}`);
}

function requestToPromise<T>(req: IDBRequest<T>, context: string): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(formatIdbError(req.error, context));
  });
}

function txDone(tx: IDBTransaction, context: string): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(formatIdbError(tx.error, context));
    tx.onabort = () =>
      reject(formatIdbError(tx.error ?? new Error("Transaction rolled back"), context));
  });
}

function safeParseLocalStorageJson(storage: Storage, key: string): unknown {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function readLegacyLocalStorageSnapshot(storage?: Storage): TournamentWorkspace | null {
  const ls = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!ls) return null;

  const teams = safeParseLocalStorageJson(ls, "teams");
  const fixtures = safeParseLocalStorageJson(ls, "fixtures");
  const tournamentDetails = safeParseLocalStorageJson(ls, "tournamentDetails");
  const tournamentInfo = safeParseLocalStorageJson(ls, "tournamentInfo");

  const hasAny =
    Array.isArray(teams) ||
    Array.isArray(fixtures) ||
    Boolean(tournamentDetails) ||
    Boolean(tournamentInfo);

  if (!hasAny) return null;

  const res = migrateLegacyBackupToWorkspace({
    teams: Array.isArray(teams) ? teams : [],
    fixtures: Array.isArray(fixtures) ? fixtures : [],
    settings: {
      tournamentName: ls.getItem("tournamentName"),
      weightLimit: ls.getItem("weightLimit"),
      maxPlayers: ls.getItem("maxPlayers")
    },
    tournamentDetails:
      tournamentDetails && typeof tournamentDetails === "object" ? tournamentDetails : null,
    tournamentInfo:
      tournamentInfo && typeof tournamentInfo === "object" ? tournamentInfo : null,
    theme: ls.getItem("theme")
  });

  return res.ok && res.value ? res.value : null;
}

export class IndexedDbStorageAdapter implements StorageAdapter {
  readonly driverName = "IndexedDB (Web)";
  private readonly idbFactory: IDBFactory;
  private readonly dbName: string;
  private readonly dbVersion: number;
  private readonly legacyStorage?: Storage;

  constructor(options?: {
    idbFactory?: IDBFactory;
    dbName?: string;
    dbVersion?: number;
    legacyStorage?: Storage;
  }) {
    const factory =
      options?.idbFactory ??
      (typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined);
    if (!factory) {
      throw new Error("IndexedDB is not available in this environment.");
    }
    this.idbFactory = factory;
    this.dbName = options?.dbName ?? DEFAULT_DB_NAME;
    this.dbVersion = options?.dbVersion ?? DB_VERSION;
    this.legacyStorage = options?.legacyStorage;
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = this.idbFactory.open(this.dbName, this.dbVersion);
      req.onupgradeneeded = (ev) => {
        const db = req.result;
        if (ev.oldVersion < 1) {
          if (!db.objectStoreNames.contains(STORE_WORKSPACE)) {
            db.createObjectStore(STORE_WORKSPACE, { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
            db.createObjectStore(STORE_BACKUPS, { keyPath: "id" });
          }
        }
        if (ev.oldVersion < 2 && !db.objectStoreNames.contains(STORE_EXPORT_SETTINGS)) {
          db.createObjectStore(STORE_EXPORT_SETTINGS, { keyPath: "id" });
        }
      };
      req.onblocked = () => {
        reject(
          new Error("IndexedDB upgrade blocked by another open tab. Close other tabs and retry.")
        );
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
        };
        resolve(db);
      };
      req.onerror = () => reject(formatIdbError(req.error, "Failed to open IndexedDB"));
    });
  }

  async getExportDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
    const db = await this.openDb();
    try {
      const tx = db.transaction(STORE_EXPORT_SETTINGS, "readonly");
      const value = await requestToPromise(tx.objectStore(STORE_EXPORT_SETTINGS).get("directory"), "Read export folder setting failed");
      await txDone(tx, "Read export folder setting failed");
      return (value?.handle as FileSystemDirectoryHandle | undefined) ?? null;
    } finally { db.close(); }
  }

  async setExportDirectoryHandle(handle: FileSystemDirectoryHandle | null): Promise<void> {
    const db = await this.openDb();
    try {
      const tx = db.transaction(STORE_EXPORT_SETTINGS, "readwrite");
      if (handle) tx.objectStore(STORE_EXPORT_SETTINGS).put({ id: "directory", handle });
      else tx.objectStore(STORE_EXPORT_SETTINGS).delete("directory");
      await txDone(tx, "Save export folder setting failed");
    } finally { db.close(); }
  }

  async loadWorkspace(): Promise<TournamentWorkspace> {
    const db = await this.openDb();
    try {
      const tx = db.transaction(STORE_WORKSPACE, "readonly");
      const store = tx.objectStore(STORE_WORKSPACE);
      const record = await requestToPromise(
        store.get(ACTIVE_KEY),
        "Failed to read active tournament"
      );
      await txDone(tx, "Read workspace transaction");

      if (record && record.data) {
        return record.data as TournamentWorkspace;
      }

      // First-run non-destructive migration from legacy localStorage (never clears localStorage).
      const migrated = readLegacyLocalStorageSnapshot(this.legacyStorage);
      if (migrated) {
        await this.saveBackupSnapshot("auto_legacy_import", migrated);
        await this.saveWorkspace(migrated);
        return migrated;
      }

      const fresh = createEmptyTournamentWorkspace();
      await this.saveWorkspace(fresh);
      return fresh;
    } finally {
      db.close();
    }
  }

  async saveWorkspace(workspace: TournamentWorkspace): Promise<void> {
    const db = await this.openDb();
    try {
      const updated: TournamentWorkspace = {
        ...workspace,
        updatedAt: new Date().toISOString()
      };
      const tx = db.transaction(STORE_WORKSPACE, "readwrite");
      tx.objectStore(STORE_WORKSPACE).put({ id: ACTIVE_KEY, data: updated });
      await txDone(tx, "Save workspace failed");
    } finally {
      db.close();
    }
  }

  /**
   * Atomically snapshots the current workspace into `backups` AND writes `nextWorkspace`
   * inside one IndexedDB readwrite transaction so any failure rolls back both stores cleanly.
   */
  async replaceWorkspaceWithBackup(
    reason: string,
    nextWorkspace: TournamentWorkspace,
    options?: { simulateAbortBeforeCommit?: boolean }
  ): Promise<{ backup: BackupSnapshotRecord; workspace: TournamentWorkspace }> {
    const current = await this.loadWorkspace();
    const updatedNext: TournamentWorkspace = {
      ...nextWorkspace,
      updatedAt: new Date().toISOString()
    };
    const backup: BackupSnapshotRecord = {
      id: `bak_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
      reason,
      json: JSON.stringify({
        app: "Kabaddi Pro",
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        tournament: current
      })
    };

    const db = await this.openDb();
    try {
      const tx = db.transaction([STORE_WORKSPACE, STORE_BACKUPS], "readwrite");
      tx.objectStore(STORE_BACKUPS).put(backup);
      tx.objectStore(STORE_WORKSPACE).put({ id: ACTIVE_KEY, data: updatedNext });
      if (options?.simulateAbortBeforeCommit) {
        tx.abort();
      }
      await txDone(tx, "Atomic workspace replacement rolled back");
      return { backup, workspace: updatedNext };
    } finally {
      db.close();
    }
  }

  async saveBackupSnapshot(
    reason: string,
    workspace: TournamentWorkspace
  ): Promise<BackupSnapshotRecord> {
    const snapshot: BackupSnapshotRecord = {
      id: `bak_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
      reason,
      json: JSON.stringify({
        app: "Kabaddi Pro",
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        tournament: workspace
      })
    };
    const db = await this.openDb();
    try {
      const tx = db.transaction(STORE_BACKUPS, "readwrite");
      tx.objectStore(STORE_BACKUPS).put(snapshot);
      await txDone(tx, "Save backup snapshot failed");
      return snapshot;
    } finally {
      db.close();
    }
  }

  async listBackupSnapshots(): Promise<BackupSnapshotRecord[]> {
    const db = await this.openDb();
    try {
      const tx = db.transaction(STORE_BACKUPS, "readonly");
      const all = await requestToPromise(
        tx.objectStore(STORE_BACKUPS).getAll(),
        "List backup snapshots failed"
      );
      await txDone(tx, "Read backup snapshots failed");
      return (all as BackupSnapshotRecord[]).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
    } finally {
      db.close();
    }
  }

  async restoreBackupSnapshot(snapshotId: string): Promise<TournamentWorkspace> {
    const db = await this.openDb();
    let record: BackupSnapshotRecord | undefined;
    try {
      const tx = db.transaction(STORE_BACKUPS, "readonly");
      record = (await requestToPromise(
        tx.objectStore(STORE_BACKUPS).get(snapshotId),
        "Lookup backup snapshot failed"
      )) as BackupSnapshotRecord | undefined;
      await txDone(tx, "Read backup snapshot transaction failed");
    } finally {
      db.close();
    }

    if (!record) {
      throw new Error(`Backup snapshot "${snapshotId}" not found.`);
    }

    const parsed = parseBackupJson(record.json);
    if (!parsed.ok || !parsed.value) {
      throw new Error(parsed.error ?? "Backup snapshot is corrupted.");
    }

    const res = await this.replaceWorkspaceWithBackup(
      "pre_snapshot_restore",
      parsed.value.workspace
    );
    return res.workspace;
  }

  async resetWorkspace(): Promise<TournamentWorkspace> {
    const fresh = createEmptyTournamentWorkspace();
    const res = await this.replaceWorkspaceWithBackup("pre_reset_backup", fresh);
    return res.workspace;
  }
}
