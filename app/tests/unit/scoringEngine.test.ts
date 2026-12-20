import { describe, expect, it } from "vitest";
import {
  aggregatePlayerTournamentStats,
  applyAllOut,
  applyDefencePoint,
  applyDoOrDieFail,
  applyEmptyRaid,
  applyRaidPoint,
  applySuperTackle,
  clearTeamMatchData,
  completeMatch,
  giveCardInMatch,
  markPlayerOut,
  reopenMatch,
  reopenMatchInFixtures,
  startMatchLive,
  substitutePlayerInMatch,
  useOfficialTimeout,
  useTeamTimeout
} from "../../src/domain/scoringEngine.ts";
import { createDefaultTimerState } from "../../src/domain/validation.ts";
import type { Fixture, Team } from "../../src/domain/models.ts";

function makeTeams(): [Team, Team] {
  const mkPlayers = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}_p${i + 1}`,
      name: `${prefix} Player ${i + 1}`,
      jnum: String(i + 1),
      age: 22,
      dob: "",
      heightCm: 175,
      weightKg: 70,
      contact: "9876543210",
      position: i < 3 ? ("raider" as const) : ("defender" as const),
      place: "",
      captain: i === 0,
      vicecaptain: i === 1
    }));

  return [
    { id: "t1", name: "Titans", players: mkPlayers("t1", 9) },
    { id: "t2", name: "Warriors", players: mkPlayers("t2", 9) }
  ];
}

function makeFixture(id: string, t1: Team, t2: Team): Fixture {
  return {
    id,
    format: "roundrobin",
    roundNumber: 1,
    roundLabel: "Round 1",
    team1Id: t1.id,
    team2Id: t2.id,
    team1Name: t1.name,
    team2Name: t2.name,
    status: "Upcoming",
    score1: null,
    score2: null,
    winnerTeamName: null,
    breakdown: null,
    liveState: null,
    timer: createDefaultTimerState(),
    completedAt: null
  };
}

describe("scoringEngine (fixes all Phase 1 audit scoring/revival/reopen bugs)", () => {
  it("persists Super Tackle to liveScore, supports All-Out revival, and Do-or-Die revival by playerId", () => {
    const [t1, t2] = makeTeams();
    let match = startMatchLive(makeFixture("m1", t1, t2), t1, t2, 1000);

    // Trigger Do-or-Die on Team 1 after 2 empty raids
    const e1 = applyEmptyRaid(match, 1, 1100);
    expect(e1.triggeredDoOrDie).toBe(false);
    const e2 = applyEmptyRaid(e1.fixture, 1, 1200);
    expect(e2.triggeredDoOrDie).toBe(true);
    match = e2.fixture;

    // 3rd empty raid without resolving Do-or-Die is rejected
    expect(() => applyEmptyRaid(match, 1, 1250)).toThrow();

    // Team 1 raider fails Do-or-Die -> goes out, Team 2 gets +1 defence
    const failRes = applyDoOrDieFail(match, 1, "t1_p1", 1300);
    match = failRes.fixture;
    expect(match.liveState?.playerStats["t1_p1"]?.out).toBe(true);
    expect(match.liveState?.playerStats["t1_p1"]?.onCourt).toBe(false);
    expect(match.liveState?.team1OutQueue).toEqual(["t1_p1"]);
    expect(match.liveState?.liveScore.d2).toBe(1);

    // Simulate reload (JSON round-trip) then Team 1 scores Super Tackle (+2) -> updates d1 AND revives t1_p1
    match = JSON.parse(JSON.stringify(match)) as Fixture;
    const superRes = applySuperTackle(match, 1, 1400, "t1_p4");
    match = superRes.fixture;
    expect(superRes.revivedPlayerId).toBe("t1_p1");
    expect(match.liveState?.liveScore.d1).toBe(2);
    expect(match.liveState?.superTackles1).toBe(1);
    expect(match.liveState?.playerStats["t1_p1"]?.out).toBe(false);
    expect(match.liveState?.playerStats["t1_p1"]?.onCourt).toBe(true);

    // Put t2_p1 out (tackled out), then Team 1 scores All-Out (+2) -> t2_p1 revived
    match = markPlayerOut(match, 2, "t2_p1", 1500);
    expect(match.liveState?.playerStats["t2_p1"]?.out).toBe(true);
    match = applyAllOut(match, 1, 1, 1600);
    expect(match.liveState?.liveScore.a1).toBe(2);
    expect(match.liveState?.team2OutQueue).toEqual([]);
    expect(match.liveState?.playerStats["t2_p1"]?.out).toBe(false);

    // Raid +1 and Defence +1
    match = applyRaidPoint(match, 1, "t1_p1", 1, 1700).fixture;
    match = applyDefencePoint(match, 2, "t2_p4", 1, 1800).fixture;
    const completed = completeMatch(match, 1900);
    expect(completed.status).toBe("Completed");
    expect(completed.score1).toBe(5); // 1 raid + 2 super tackle + 2 allout
    expect(completed.score2).toBe(2); // 1 DoD + 1 defence
    expect(completed.winnerTeamName).toBe("Titans");
  });

  it("blocks substituting or scoring for yellow-card suspended players", () => {
    const [t1, t2] = makeTeams();
    let match = startMatchLive(makeFixture("m1", t1, t2), t1, t2, 1000);
    match = giveCardInMatch(match, 1, "t1_p2", "yellow", 2000);

    // Suspended until 122_000 -> blocked at 50_000
    expect(() => substitutePlayerInMatch(match, 1, "t1_p2", "t1_p8", 50_000)).toThrow();
    expect(() => applyRaidPoint(match, 1, "t1_p2", 1, 50_000)).toThrow();

    // After 2 minutes (125_000) suspension expired -> allowed
    const subbed = substitutePlayerInMatch(match, 1, "t1_p2", "t1_p8", 125_000);
    expect(subbed.liveState?.playerStats["t1_p2"]?.onCourt).toBe(false);
    expect(subbed.liveState?.playerStats["t1_p8"]?.onCourt).toBe(true);
  });

  it("isolates per-match stats so reopening Match 2 never wipes Match 1 stats", () => {
    const [t1, t2] = makeTeams();

    let m1 = startMatchLive(makeFixture("m1", t1, t2), t1, t2, 1000);
    m1 = applyRaidPoint(m1, 1, "t1_p1", 1, 1100).fixture;
    m1 = applyRaidPoint(m1, 1, "t1_p1", 1, 1200).fixture;
    m1 = completeMatch(m1, 1300);

    let m2 = startMatchLive(makeFixture("m2", t1, t2), t1, t2, 2000);
    m2 = applyRaidPoint(m2, 1, "t1_p1", 1, 2100).fixture;
    m2 = completeMatch(m2, 2200);

    let stats = aggregatePlayerTournamentStats([t1, t2], [m1, m2]);
    expect(stats.find((s) => s.playerId === "t1_p1")?.raidPoints).toBe(3);

    // Reopen m2: m1 stats MUST remain intact!
    const reopenedM2 = reopenMatch(m2, [m1, m2], 3000);
    expect(reopenedM2.status).toBe("Live");
    stats = aggregatePlayerTournamentStats([t1, t2], [m1, reopenedM2]);
    expect(stats.find((s) => s.playerId === "t1_p1")?.raidPoints).toBe(3);

    // clearTeamMatchData on m2 resets only Team 1 in m2, leaving Team 2 in m2 and all of m1 intact
    const cleared = clearTeamMatchData(reopenedM2, 1, t1, 3500);
    expect(cleared.liveState?.liveScore.r1).toBe(0);
    stats = aggregatePlayerTournamentStats([t1, t2], [m1, cleared]);
    expect(stats.find((s) => s.playerId === "t1_p1")?.raidPoints).toBe(2);
  });

  it("handles normal raid failure (raider out + defence tackle), red-card non-revival, timeouts, and substitution guards", () => {
    const [t1, t2] = makeTeams();
    let match = startMatchLive(makeFixture("m1", t1, t2), t1, t2, 1000);

    // Raid +1 then -1 correction clamps cleanly at 0
    match = applyRaidPoint(match, 1, "t1_p1", 1, 1100).fixture;
    match = applyRaidPoint(match, 1, "t1_p1", -1, 1200).fixture;
    match = applyRaidPoint(match, 1, "t1_p1", -1, 1300).fixture;
    expect(match.liveState?.liveScore.r1).toBe(0);
    expect(match.liveState?.playerStats["t1_p1"]?.raidPoints).toBe(0);

    // Normal raid failure: Team 1 raider t1_p2 tackled out, Team 2 defender t2_p4 scores
    match = markPlayerOut(match, 1, "t1_p2", 1400);
    match = applyDefencePoint(match, 2, "t2_p4", 1, 1450).fixture;
    expect(match.liveState?.playerStats["t1_p2"]?.out).toBe(true);
    expect(match.liveState?.team1OutQueue).toEqual(["t1_p2"]);
    expect(match.liveState?.liveScore.d2).toBe(1);

    // Red-carded t1_p3 is removed and MUST NOT be revived by All-Out
    match = giveCardInMatch(match, 1, "t1_p3", "red", 1500);
    expect(match.liveState?.playerStats["t1_p3"]?.out).toBe(true);
    match = applyAllOut(match, 2, 1, 1600);
    expect(match.liveState?.playerStats["t1_p2"]?.out).toBe(false); // revived
    expect(match.liveState?.playerStats["t1_p3"]?.out).toBe(true); // stays out due to red card

    // Substitution guards: cannot swap bench-to-bench, out player, or cross-team
    expect(() => substitutePlayerInMatch(match, 1, "t1_p8", "t1_p9", 1700)).toThrow();
    expect(() => substitutePlayerInMatch(match, 1, "t1_p3", "t1_p8", 1700)).toThrow();
    expect(() => substitutePlayerInMatch(match, 1, "t1_p1", "t2_p8", 1700)).toThrow();

    // Timeouts
    match = useTeamTimeout(match, 1);
    expect(() => useTeamTimeout(match, 1)).toThrow(); // 1 timeout per team
    match = useOfficialTimeout(match);
    expect(match.liveState?.officialTimeouts).toBe(1);

    // Reopening a completed knockout match while downstream match is still Upcoming clears downstream slot
    const koList: Fixture[] = [
      { ...makeFixture("ko_r1", t1, t2), format: "knockout", nextFixtureId: "ko_f", nextSlot: 1 },
      { ...makeFixture("ko_f", t1, t2), format: "knockout", roundNumber: 2, roundLabel: "Final", team1Name: "Titans", team2Name: "TBD" }
    ];
    koList[0] = { ...koList[0]!, status: "Completed", winnerTeamName: "Titans", score1: 20, score2: 10 };
    const reopenedList = reopenMatchInFixtures(koList, "ko_r1", 2000);
    expect(reopenedList[0]?.status).toBe("Live");
    expect(reopenedList[1]?.team1Name).toBe("TBD");
  });
});
