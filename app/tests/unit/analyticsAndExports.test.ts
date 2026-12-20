import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createEmptyTournamentWorkspace, createDefaultTimerState } from "../../src/domain/validation.ts";
import { computeTournamentAnalytics } from "../../src/domain/analyticsEngine.ts";
import {
  chooseExportFolder,
  createMatchPdf,
  createTournamentPdf,
  exportTimestamp,
  makeExportFilename,
  writeExport,
  type DirectoryHandle,
  type ExportDirectoryStorage
} from "../../src/services/exportService.ts";
import type { Fixture } from "../../src/domain/models.ts";

function sample() {
  const workspace = createEmptyTournamentWorkspace();
  workspace.info.tournamentName = "தமிழ் கோப்பை";
  workspace.teams = [
    { id: "a", name: "தமிழ் அணி", players: [{ id: "pa", name: "அருண்", jnum: "7", age: 20, dob: "", heightCm: 0, weightKg: 0, contact: "", position: "raider", place: "", captain: false, vicecaptain: false }] },
    { id: "b", name: "Team B", players: [] }
  ];
  const base: Fixture = { id: "m1", format: "roundrobin", roundNumber: 1, roundLabel: "Round 1", team1Id: "a", team2Id: "b", team1Name: "தமிழ் அணி", team2Name: "Team B", status: "Completed", score1: 20, score2: 18, winnerTeamName: "தமிழ் அணி", breakdown: null, liveState: { liveScore: { r1: 10,d1: 4,a1: 2,e1: 4,r2: 9,d2: 3,a2: 2,e2: 4 }, superTackles1: 0,superTackles2: 0,officialTimeouts: 0,team1TimeoutsLeft: 0,team2TimeoutsLeft: 0,team1EmptyRaids: 0,team2EmptyRaids: 0,team1EmptyRaidsTotal: 0,team2EmptyRaidsTotal: 0,team1DoOrDie: false,team2DoOrDie: false,team1DoOrDieTriggerCount: 0,team2DoOrDieTriggerCount: 0,team1DoOrDieFailures: [],team2DoOrDieFailures: [],team1RaidAttempts: 3,team2RaidAttempts: 3,team1OutQueue: [],team2OutQueue: [],playerStats: { pa: { playerId: "pa",teamSide: 1,jnum: "7",name: "அருண்",position: "raider",raidPoints: 8,defencePoints: 0,totalPoints: 8,onCourt: true,out: false,suspendedUntilMs: null,cards: {green: 0,yellow: 0,red: 0} } }, events: [{ seq: 1,timestampMs: 1000,type: "raid_point",teamSide: 1,playerId: "pa",delta: 1 }] }, timer: createDefaultTimerState(), completedAt: "2026-12-01T10:00:00Z", matchDate: "2026-12-01" };
  workspace.fixtures = [base, { ...base, id: "m2", status: "Live", score1: 99, score2: null, team1Id: "a", team2Id: "b" }];
  return workspace;
}

describe("Group 6 analytics and exports", () => {
  it("handles an empty workspace and excludes incomplete scores from totals", () => {
    const empty = computeTournamentAnalytics(createEmptyTournamentWorkspace());
    expect(empty.totalPoints).toBe(0); expect(empty.tournamentProgress).toBe(0); expect(empty.topRaiders).toEqual([]);
    const data = computeTournamentAnalytics(sample());
    expect(data.completedMatches).toBe(1); expect(data.totalPoints).toBe(38); expect(data.highestScoringMatches).toHaveLength(1);
  });
  it("applies team, player, match, and date filters", () => {
    const workspace = sample();
    const data = computeTournamentAnalytics(workspace, { teamId: "a", playerId: "pa", matchId: "m1", fromDate: "2026-12-01", toDate: "2026-12-01" });
    expect(data.completed).toHaveLength(1); expect(data.playerSummaries.map((p) => p.name)).toEqual(["அருண்"]);
    expect(computeTournamentAnalytics(workspace, { fromDate: "2027-01-01" }).completed).toHaveLength(0);
  });
  it("creates tournament and match PDFs with Tamil text and embedded font", async () => {
    const font = readFileSync(new URL("../../public/fonts/NotoSansTamil.ttf", import.meta.url));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(font, { status: 200 })));
    const workspace = sample();
    for (const blob of [await createTournamentPdf(workspace), await createMatchPdf(workspace, workspace.fixtures[0]!)]) {
      const raw = new TextDecoder("latin1").decode(await blob.arrayBuffer());
      expect(raw.startsWith("%PDF-")).toBe(true); expect(raw).toContain("NotoSansTamil"); expect(raw).toContain("/FontFile2");
    }
    vi.unstubAllGlobals();
  });
  it("generates consistent timestamped filenames", () => {
    const date = new Date(2026, 11, 5, 9, 7, 4);
    expect(exportTimestamp(date)).toBe("20261205_090704");
    expect(makeExportFilename("backup", "Cup 2026", date)).toBe("KabaddiPro_Backup_Cup_2026_20261205_090704.json");
    expect(makeExportFilename("tournament", "Cup", date)).toMatch(/^KabaddiPro_TournamentReport_Cup_/);
    expect(makeExportFilename("match", "A vs B", date)).toMatch(/^KabaddiPro_MatchReport_A_vs_B_/);
  });
  it("handles folder chooser unsupported/cancelled and falls back on permission denial", async () => {
    const setExportDirectoryHandle = vi.fn<ExportDirectoryStorage["setExportDirectoryHandle"]>(
      async () => undefined
    );
    const getExportDirectoryHandle = vi.fn<ExportDirectoryStorage["getExportDirectoryHandle"]>(
      async () => null
    );
    const storage: ExportDirectoryStorage = {
      setExportDirectoryHandle,
      getExportDirectoryHandle
    };
    vi.stubGlobal("window", { showDirectoryPicker: undefined });
    expect(await chooseExportFolder(storage)).toBe("unsupported");
    vi.stubGlobal("window", { showDirectoryPicker: vi.fn().mockRejectedValue(new DOMException("cancel", "AbortError")) });
    expect(await chooseExportFolder(storage)).toBe("cancelled");
    const handle = {
      queryPermission: async () => "denied",
      requestPermission: async () => "denied"
    } satisfies Pick<DirectoryHandle, "queryPermission" | "requestPermission">;
    getExportDirectoryHandle.mockResolvedValue(handle as unknown as FileSystemDirectoryHandle);
    const oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:test"); URL.revokeObjectURL = vi.fn();
    const fakeDoc = { createElement: () => ({ click: vi.fn(), remove: vi.fn(), set href(_v: string) {}, set download(_v: string) {} }), body: { appendChild: vi.fn() } };
    vi.stubGlobal("document", fakeDoc); vi.stubGlobal("window", { setTimeout: vi.fn() });
    expect(await writeExport(storage, "test.json", new Blob(["{}"]))).toBe("download");
    URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke; vi.unstubAllGlobals();
  });
});
