import { describe, expect, it } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import {
  IndexedDbStorageAdapter,
  readLegacyLocalStorageSnapshot
} from "../../src/platform/web/indexedDbAdapter.ts";
import {
  exportBackupJsonString,
  exportLegacyV1CompatibleJsonString,
  importValidatedBackupIntoStorage
} from "../../src/services/backupService.ts";
import { createEmptyTournamentWorkspace } from "../../src/domain/validation.ts";

function makeMemoryStorage(initial: Record<string, string>): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    }
  };
}

describe("IndexedDbStorageAdapter & JSON backupService", () => {
  it("migrates legacy localStorage non-destructively into IndexedDB on first load", async () => {
    const legacyLs = makeMemoryStorage({
      teams: JSON.stringify([
        { name: "தமிழ் புயல்", players: [{ name: "அருண்", jnum: "7", position: "raider" }] }
      ]),
      fixtures: JSON.stringify([
        { round: 1, team1: "தமிழ் புயல்", team2: "Warriors", score1: 20, score2: 15, status: "Completed", secretPassword: "leak" }
      ]),
      tournamentName: "State Cup",
      weightLimit: "75 Kg",
      maxPlayers: "12",
      theme: "dark",
      unrelated_other_app_key: "must_not_be_deleted"
    });

    const adapter = new IndexedDbStorageAdapter({
      idbFactory: new IDBFactory(),
      dbName: "test_db_legacy_mig",
      legacyStorage: legacyLs
    });

    const ws = await adapter.loadWorkspace();
    expect(ws.teams).toHaveLength(1);
    expect(ws.teams[0]?.name).toBe("தமிழ் புயல்");
    expect(ws.info.tournamentName).toBe("State Cup");
    expect(JSON.stringify(ws)).not.toContain("secretPassword");

    // Legacy localStorage MUST remain preserved (never cleared)
    expect(legacyLs.getItem("unrelated_other_app_key")).toBe("must_not_be_deleted");
    expect(legacyLs.getItem("teams")).toBeTruthy();

    // Auto snapshot created
    const snapshots = await adapter.listBackupSnapshots();
    expect(snapshots.some((s) => s.reason === "auto_legacy_import")).toBe(true);
  });

  it("exports v2 and legacy v1 JSON, validates imports, and takes pre-import & pre-reset snapshots", async () => {
    const adapter = new IndexedDbStorageAdapter({
      idbFactory: new IDBFactory(),
      dbName: "test_db_backup"
    });

    const ws = createEmptyTournamentWorkspace();
    ws.info.tournamentName = "Pro League";
    ws.teams = [
      {
        id: "t1",
        name: "Titans",
        players: [
          {
            id: "p1",
            name: "Arjun",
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
      }
    ];
    await adapter.saveWorkspace(ws);

    const v2Text = exportBackupJsonString(ws);
    const v1Text = exportLegacyV1CompatibleJsonString(ws);

    // Invalid JSON rejected without overwriting IndexedDB
    const badImport = await importValidatedBackupIntoStorage('{"teams":"broken"}', adapter);
    expect(badImport.ok).toBe(false);

    // Valid legacy v1 JSON imports cleanly
    const v1Import = await importValidatedBackupIntoStorage(v1Text, adapter);
    expect(v1Import.ok).toBe(true);
    expect(v1Import.sourceSchema).toBe("legacy-v1");
    expect(v1Import.workspace?.info.tournamentName).toBe("Pro League");

    // Valid v2 JSON imports cleanly
    const v2Import = await importValidatedBackupIntoStorage(v2Text, adapter);
    expect(v2Import.ok).toBe(true);
    expect(v2Import.sourceSchema).toBe("v2");

    // Safe reset creates pre_reset_backup snapshot
    const afterReset = await adapter.resetWorkspace();
    expect(afterReset.teams).toHaveLength(0);
    const snaps = await adapter.listBackupSnapshots();
    const preImportSnap = snaps.find((s) => s.reason === "pre_import_backup");
    expect(preImportSnap).toBeTruthy();
    expect(snaps.some((s) => s.reason === "pre_reset_backup")).toBe(true);

    // Interrupted import rolls back BOTH stores atomically without losing current workspace
    await adapter.saveWorkspace(ws);
    await expect(
      adapter.replaceWorkspaceWithBackup(
        "aborted_import",
        createEmptyTournamentWorkspace(),
        { simulateAbortBeforeCommit: true }
      )
    ).rejects.toThrow();

    // Persistence across fresh adapter instance (simulated browser reload)
    const reloadedAdapter = new IndexedDbStorageAdapter({
      idbFactory: adapter["idbFactory"],
      dbName: "test_db_backup"
    });
    const afterAbort = await reloadedAdapter.loadWorkspace();
    expect(afterAbort.info.tournamentName).toBe("Pro League");
    expect(afterAbort.teams).toHaveLength(1);
    const snapsAfterAbort = await reloadedAdapter.listBackupSnapshots();
    expect(snapsAfterAbort.some((s) => s.reason === "aborted_import")).toBe(false);

    // Restore from pre_import_backup snapshot
    const restored = await reloadedAdapter.restoreBackupSnapshot(preImportSnap!.id);
    expect(restored.info.tournamentName).toBe("Pro League");

    // Corrupted localStorage handled gracefully
    const corruptLs = makeMemoryStorage({ teams: "{bad-json", fixtures: "[]" });
    expect(readLegacyLocalStorageSnapshot(corruptLs)?.teams).toEqual([]);
  });
});
