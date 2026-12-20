import { describe, expect, it } from "vitest";
import {
  generateKnockoutBracket,
  generateRoundRobinFixtures,
  propagateKnockoutWinner
} from "../../src/domain/fixturesEngine.ts";
import {
  computeLeagueStandings,
  getTournamentChampion
} from "../../src/domain/standingsEngine.ts";
import { computeTournamentRecords } from "../../src/domain/recordsEngine.ts";
import { createDefaultTimerState } from "../../src/domain/validation.ts";
import { reopenMatch } from "../../src/domain/scoringEngine.ts";
import type { Fixture, Team } from "../../src/domain/models.ts";

function mkTeams(count: number): Team[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `team_${i + 1}`,
    name: `Team ${i + 1}`,
    players: []
  }));
}

describe("standingsEngine, fixturesEngine & recordsEngine", () => {
  it("generates full round-robin schedule for odd teams without BYE fixtures", () => {
    const teams = mkTeams(5);
    const fixtures = generateRoundRobinFixtures(teams);
    // 5 teams -> C(5,2) = 10 matches
    expect(fixtures).toHaveLength(10);
    expect(fixtures.every((f) => f.team1Name !== "BYE" && f.team2Name !== "BYE")).toBe(true);
  });

  it("handles missing/deleted teams and knockout fixtures without crashing standings", () => {
    const teams = mkTeams(2);
    const fixtures: Fixture[] = [
      {
        id: "rr1",
        format: "roundrobin",
        roundNumber: 1,
        roundLabel: "Round 1",
        team1Id: "team_1",
        team2Id: "deleted_id",
        team1Name: "Team 1",
        team2Name: "Deleted Team",
        status: "Completed",
        score1: 30,
        score2: 20,
        winnerTeamName: "Team 1",
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: "2026-12-01T10:00:00Z"
      },
      {
        id: "ko1",
        format: "knockout",
        roundNumber: 1,
        roundLabel: "Final",
        team1Id: "team_1",
        team2Id: "team_2",
        team1Name: "Team 1",
        team2Name: "Team 2",
        status: "Completed",
        score1: 25,
        score2: 35,
        winnerTeamName: "Team 2",
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: "2026-12-01T11:00:00Z"
      }
    ];

    const standings = computeLeagueStandings(teams, fixtures);
    expect(standings).toHaveLength(2);
    // Deleted team match is skipped safely; knockout match does not pollute league points
    expect(standings[0]?.pts).toBe(0);
    expect(getTournamentChampion(standings, fixtures)).toBe("Team 2");

    // Records also safely ignore deleted teams
    const records = computeTournamentRecords(teams, fixtures);
    expect(records.totalMatchesPlayed).toBe(2);
  });

  it("returns null champion when 0 league matches are completed", () => {
    const teams = mkTeams(3);
    const standings = computeLeagueStandings(teams, []);
    expect(getTournamentChampion(standings, [])).toBeNull();
  });

  it("builds 5-team knockout bracket with BYE auto-advance and propagates winners to Final", () => {
    const teams = mkTeams(5);
    let bracket = generateKnockoutBracket(teams, (items) => items);

    // 5 teams -> bracket size 8 -> 1 playable R1 match, 2 Semi-Finals, 1 Final = 4 matches
    expect(bracket).toHaveLength(4);
    const r1 = bracket.filter((m) => m.roundNumber === 1);
    const sf = bracket.filter((m) => m.roundLabel === "Semi-Final");
    const fin = bracket.filter((m) => m.roundLabel === "Final");

    expect(r1).toHaveLength(1);
    expect(r1[0]?.team1Name).toBe("Team 1");
    expect(r1[0]?.team2Name).toBe("Team 5");
    expect(sf).toHaveLength(2);
    // BYE winners (Team 2, Team 3, Team 4) are pre-seeded into Semi-Finals
    expect(sf[0]?.team1Name).toBe("TBD");
    expect(sf[0]?.team2Name).toBe("Team 2");
    expect(sf[1]?.team1Name).toBe("Team 3");
    expect(sf[1]?.team2Name).toBe("Team 4");

    // Complete R1 -> Team 1 advances to SF1 slot 1
    bracket = bracket.map((m) =>
      m.id === r1[0]!.id
        ? { ...m, status: "Completed" as const, score1: 30, score2: 20, winnerTeamName: "Team 1" }
        : m
    );
    bracket = propagateKnockoutWinner(bracket, r1[0]!.id, teams);
    expect(bracket.find((m) => m.id === sf[0]!.id)?.team1Name).toBe("Team 1");

    // Start SF1 -> reopening R1 is blocked to prevent bracket corruption
    bracket = bracket.map((m) =>
      m.id === sf[0]!.id ? { ...m, status: "Live" as const } : m
    );
    expect(() => reopenMatch(bracket.find((m) => m.id === r1[0]!.id)!, bracket, 5000)).toThrow();

    // Complete SF1 & SF2 -> Final populated -> Champion determined
    bracket = bracket.map((m) => {
      if (m.id === sf[0]!.id) {
        return { ...m, status: "Completed" as const, score1: 28, score2: 24, winnerTeamName: "Team 1" };
      }
      if (m.id === sf[1]!.id) {
        return { ...m, status: "Completed" as const, score1: 22, score2: 26, winnerTeamName: "Team 4" };
      }
      return m;
    });
    bracket = propagateKnockoutWinner(bracket, sf[0]!.id, teams);
    bracket = propagateKnockoutWinner(bracket, sf[1]!.id, teams);

    const populatedFinal = bracket.find((m) => m.id === fin[0]!.id)!;
    expect(populatedFinal.team1Name).toBe("Team 1");
    expect(populatedFinal.team2Name).toBe("Team 4");

    bracket = bracket.map((m) =>
      m.id === populatedFinal.id
        ? { ...m, status: "Completed" as const, score1: 40, score2: 33, winnerTeamName: "Team 1" }
        : m
    );
    expect(getTournamentChampion([], bracket)).toBe("Team 1");
  });

  it("applies tie-breakers (wins -> scoreDiff -> pointsFor -> name) and supports 3, 6, 7, 8 team knockouts", () => {
    const teams = mkTeams(3);
    const makeDone = (id: string, a: string, b: string, s1: number, s2: number): Fixture => ({
      id,
      format: "roundrobin",
      roundNumber: 1,
      roundLabel: "Round 1",
      team1Id: null,
      team2Id: null,
      team1Name: a,
      team2Name: b,
      status: "Completed",
      score1: s1,
      score2: s2,
      winnerTeamName: s1 > s2 ? a : b,
      breakdown: null,
      liveState: null,
      timer: createDefaultTimerState(),
      completedAt: "2026-12-01T12:00:00Z"
    });
    // Team 1 beats Team 3 by +10 (5 pts, diff +10), Team 2 beats Team 3 by +4 (5 pts, diff +4)
    const standings = computeLeagueStandings(teams, [
      makeDone("m1", "Team 1", "Team 3", 30, 20),
      makeDone("m2", "Team 2", "Team 3", 24, 20)
    ]);
    expect(standings[0]?.teamName).toBe("Team 1");
    expect(standings[0]?.scoreDiff).toBe(10);
    expect(standings[1]?.teamName).toBe("Team 2");
    expect(standings[1]?.scoreDiff).toBe(4);

    // Knockout bracket invariants for 3, 6, 7, 8 teams: zero BYE matches, correct final match count
    for (const count of [2, 3, 4, 5, 6, 7, 8]) {
      const kTeams = mkTeams(count);
      const ko = generateKnockoutBracket(kTeams, (x) => x);
      expect(ko).toHaveLength(count - 1);
      expect(ko.every((m) => m.team1Name !== "BYE" && m.team2Name !== "BYE")).toBe(true);
    }

    // Records include team metrics
    const recs = computeTournamentRecords(teams, [
      makeDone("m1", "Team 1", "Team 3", 30, 20),
      makeDone("m2", "Team 2", "Team 3", 24, 20)
    ]);
    expect(recs.highestScoringTeam?.teamName).toBe("Team 3"); // 20 + 20 = 40
    expect(recs.mostWins?.value).toBe(1);
  });
});
