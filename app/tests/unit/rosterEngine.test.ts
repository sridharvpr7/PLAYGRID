import { describe, expect, it } from "vitest";
import {
  addPlayerToTeam,
  canDeleteTeam,
  createTeam,
  deletePlayerFromTeam,
  deleteTeamSafely,
  getTeamParticipationSummary,
  updatePlayerInTeam,
  updateTeam
} from "../../src/domain/rosterEngine.ts";
import { createDefaultTimerState } from "../../src/domain/validation.ts";
import { startMatchLive, applyRaidPoint, completeMatch } from "../../src/domain/scoringEngine.ts";
import type { Fixture, Team, TournamentSettings } from "../../src/domain/models.ts";

const DEFAULT_SETTINGS: TournamentSettings = { maxPlayers: 12, weightLimitKg: 75 };

function validPlayerInput(jnum: string, name: string, overrides: Partial<Parameters<typeof addPlayerToTeam>[2]> = {}) {
  return {
    name,
    jnum,
    age: 23,
    dob: "2003-01-15",
    gender: "male" as const,
    heightCm: 176,
    weightKg: 72,
    contact: "9876543210",
    position: "raider" as const,
    place: "Raider Left",
    captain: false,
    vicecaptain: false,
    ...overrides
  };
}

describe("rosterEngine (Team & Player CRUD, uniqueness, weight limit, and safety guards)", () => {
  it("enforces case-insensitive team uniqueness, safe logos, and rename propagation into fixtures", () => {
    const r1 = createTeam([], "Titans");
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;

    // Case-insensitive duplicate blocked
    const dup = createTeam(r1.teams, "  titans  ");
    expect(dup.ok).toBe(false);

    // Unsafe SVG logo blocked
    const badLogo = createTeam(r1.teams, "Warriors", "data:image/svg+xml;base64,PHN2Zz4=");
    expect(badLogo.ok).toBe(false);

    // Valid PNG logo accepted
    const r2 = createTeam(r1.teams, "Warriors", "data:image/png;base64,iVBORw0KGgo=");
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;

    const fixture: Fixture = {
      id: "f1",
      format: "roundrobin",
      roundNumber: 1,
      roundLabel: "Round 1",
      team1Id: r1.created.id,
      team2Id: r2.created.id,
      team1Name: "Titans",
      team2Name: "Warriors",
      status: "Completed",
      score1: 30,
      score2: 20,
      winnerTeamName: "Titans",
      breakdown: null,
      liveState: null,
      timer: createDefaultTimerState(),
      completedAt: "2026-12-01T00:00:00Z"
    };

    // Unsafe team deletion blocked when fixture references team
    expect(canDeleteTeam(r1.created, [fixture]).allowed).toBe(false);
    expect(deleteTeamSafely(r2.teams, [fixture], r1.created.id).ok).toBe(false);

    // Renaming team updates fixture team1Name & winnerTeamName safely
    const renamed = updateTeam(r2.teams, [fixture], r1.created.id, "Tamil Titans");
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.fixtures[0]?.team1Name).toBe("Tamil Titans");
    expect(renamed.fixtures[0]?.winnerTeamName).toBe("Tamil Titans");

    // Deletion succeeds when no fixtures reference the team
    const delOk = deleteTeamSafely(renamed.teams, [], r2.created.id);
    expect(delOk.ok).toBe(true);
  });

  it("enforces jersey uniqueness, single captain/vice-captain, weight limit, squad readiness, and unique player IDs", () => {
    const r1 = createTeam([], "Titans");
    if (!r1.ok) throw new Error("setup failed");
    let teams: Team[] = r1.teams;
    const teamId = r1.created.id;

    // Add Captain #7
    const p1 = addPlayerToTeam(teams, teamId, validPlayerInput("7", "Arjun", { captain: true }), DEFAULT_SETTINGS);
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;
    teams = p1.teams;

    // Duplicate jersey #7 blocked
    const dupJersey = addPlayerToTeam(teams, teamId, validPlayerInput("7", "Karthik"), DEFAULT_SETTINGS);
    expect(dupJersey.ok).toBe(false);
    if (!dupJersey.ok) expect(dupJersey.errors.jnum).toBeTruthy();

    // Second captain blocked
    const secondCap = addPlayerToTeam(teams, teamId, validPlayerInput("8", "Karthik", { captain: true }), DEFAULT_SETTINGS);
    expect(secondCap.ok).toBe(false);
    if (!secondCap.ok) expect(secondCap.errors.role).toBeTruthy();

    // Weight limit exceeded blocked (76 > 75)
    const heavy = addPlayerToTeam(teams, teamId, validPlayerInput("9", "Bala", { weightKg: 76 }), DEFAULT_SETTINGS);
    expect(heavy.ok).toBe(false);
    if (!heavy.ok) expect(heavy.errors.weightKg).toContain("75");

    // Add 6 more valid players (total 7) -> squad readiness reaches Match Ready
    for (let i = 2; i <= 7; i++) {
      const add = addPlayerToTeam(
        teams,
        teamId,
        validPlayerInput(String(10 + i), `Player ${i}`, {
          vicecaptain: i === 2,
          position: i > 4 ? "defender" : "raider"
        }),
        DEFAULT_SETTINGS
      );
      expect(add.ok).toBe(true);
      if (add.ok) teams = add.teams;
    }

    const summary = getTeamParticipationSummary(teams[0]!, []);
    expect(summary.squadCount).toBe(7);
    expect(summary.isMatchReady).toBe(true);
    expect(summary.playersNeeded).toBe(0);

    // Unique player IDs across whole squad
    const ids = new Set(teams[0]!.players.map((p) => p.id));
    expect(ids.size).toBe(7);

    // Edit player keeping own jersey works; changing to duplicate jersey fails
    const editFail = updatePlayerInTeam(
      teams,
      [],
      teamId,
      teams[0]!.players[1]!.id,
      validPlayerInput("7", "Player 2"),
      DEFAULT_SETTINGS
    );
    expect(editFail.ok).toBe(false);

    // Deleting a player in a completed/live match is blocked
    const r2 = createTeam(teams, "Warriors");
    if (!r2.ok) return;
    let m1 = startMatchLive(
      {
        id: "m1",
        format: "roundrobin",
        roundNumber: 1,
        roundLabel: "Round 1",
        team1Id: teamId,
        team2Id: r2.created.id,
        team1Name: "Titans",
        team2Name: "Warriors",
        status: "Upcoming",
        score1: null,
        score2: null,
        winnerTeamName: null,
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: null
      },
      teams[0]!,
      r2.created,
      1000
    );
    m1 = applyRaidPoint(m1, 1, p1.player.id, 1, 1100).fixture;
    m1 = completeMatch(m1, 1200);
    expect(deletePlayerFromTeam(r2.teams, [m1], teamId, p1.player.id).ok).toBe(false);
    expect(deletePlayerFromTeam(r2.teams, [], teamId, p1.player.id).ok).toBe(true);
  });
});
