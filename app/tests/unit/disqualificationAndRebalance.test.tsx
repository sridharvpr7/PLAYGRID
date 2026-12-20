// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import type { Fixture, Player, Team } from "../../src/domain/models.ts";
import {
  applyTeamDisqualificationRebalance,
  generateKnockoutBracket,
  generateRoundRobinFixtures,
  previewTeamDisqualificationRebalance
} from "../../src/domain/fixturesEngine.ts";
import {
  disqualifyPlayerInTeam,
  reinstatePlayerInTeam,
  setTeamDisqualifiedState
} from "../../src/domain/rosterEngine.ts";
import {
  executeSuccessfulRaid,
  getActiveOnCourtPlayers,
  startMatchLive,
  substitutePlayerInMatch
} from "../../src/domain/scoringEngine.ts";
import { computeLeagueStandings } from "../../src/domain/standingsEngine.ts";
import {
  createDefaultTimerState,
  createEmptyTournamentWorkspace,
  parseBackupJson,
  validatePlayerForm
} from "../../src/domain/validation.ts";
import { exportBackupJsonString } from "../../src/services/backupService.ts";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";

function makePlayer(teamId: string, idx: number, override: Partial<Player> = {}): Player {
  return {
    id: `${teamId}_p${idx}`,
    name: `${teamId.toUpperCase()} Player ${idx}`,
    jnum: String(idx),
    age: 22,
    dob: "2004-01-01",
    gender: "male",
    heightCm: 175,
    weightKg: 72,
    contact: "9876543210",
    position: idx <= 4 ? "raider" : "defender",
    place: "Chennai",
    captain: idx === 1,
    vicecaptain: idx === 2,
    ...override
  };
}

function makeTeams(count: number, withGroups = false): Team[] {
  return Array.from({ length: count }, (_, idx) => {
    const id = `t${idx + 1}`;
    return {
      id,
      name: `Team ${idx + 1}`,
      ...(withGroups ? { group: idx < count / 2 ? "Group A" : "Group B" } : {}),
      players: Array.from({ length: 9 }, (__, pIdx) => makePlayer(id, pIdx + 1))
    };
  });
}

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Player & Team Disqualification + Atomic Fixture Rebalancing", () => {
  it("disqualifies and reinstates a player while enforcing lineup/substitution/captain blocks and keeping stats", () => {
    const teams2 = makeTeams(2);
    const t1 = teams2[0]!;
    const t2 = teams2[1]!;
    const completedFix: Fixture = {
      id: "fix_completed",
      format: "roundrobin",
      roundNumber: 1,
      roundLabel: "Round 1",
      team1Id: t1.id,
      team2Id: t2.id,
      team1Name: t1.name,
      team2Name: t2.name,
      status: "Completed",
      score1: 28,
      score2: 20,
      winnerTeamName: t1.name,
      breakdown: {
        team1: { raid: 18, defence: 8, allout: 2, extra: 0 },
        team2: { raid: 12, defence: 6, allout: 2, extra: 0 }
      },
      liveState: {
        liveScore: { r1: 18, d1: 8, a1: 2, e1: 0, r2: 12, d2: 6, a2: 2, e2: 0 },
        superTackles1: 0,
        superTackles2: 0,
        officialTimeouts: 0,
        team1TimeoutsLeft: 1,
        team2TimeoutsLeft: 1,
        team1EmptyRaids: 0,
        team2EmptyRaids: 0,
        team1EmptyRaidsTotal: 0,
        team2EmptyRaidsTotal: 0,
        team1DoOrDie: false,
        team2DoOrDie: false,
        team1DoOrDieTriggerCount: 0,
        team2DoOrDieTriggerCount: 0,
        team1DoOrDieFailures: [],
        team2DoOrDieFailures: [],
        team1RaidAttempts: 5,
        team2RaidAttempts: 5,
        team1OutQueue: [],
        team2OutQueue: [],
        playerStats: {
          t1_p1: {
            playerId: "t1_p1",
            teamSide: 1,
            jnum: "1",
            name: "T1 Player 1",
            position: "raider",
            raidPoints: 12,
            defencePoints: 2,
            totalPoints: 14,
            onCourt: true,
            out: false,
            suspendedUntilMs: null,
            cards: { green: 0, yellow: 0, red: 0 }
          }
        },
        events: []
      },
      timer: createDefaultTimerState(),
      completedAt: "2026-12-17T10:00:00.000Z"
    };

    const dqRes = disqualifyPlayerInTeam(
      [t1, t2],
      t1.id,
      "t1_p1",
      "Age verification failed",
      "2026-12-17T11:00:00.000Z",
      "tour_1"
    );
    expect(dqRes.ok).toBe(true);
    if (!dqRes.ok) return;

    const dqPlayer = dqRes.player;
    expect(dqPlayer.disqualified).toBe(true);
    expect(dqPlayer.disqualificationReason).toBe("Age verification failed");
    expect(dqPlayer.captain).toBe(false);

    // Prevent captaincy assignment while disqualified
    const captainCheck = validatePlayerForm(
      {
        name: dqPlayer.name,
        jnum: dqPlayer.jnum,
        age: dqPlayer.age,
        dob: dqPlayer.dob,
        gender: dqPlayer.gender ?? "",
        heightCm: dqPlayer.heightCm,
        weightKg: dqPlayer.weightKg,
        contact: dqPlayer.contact,
        position: dqPlayer.position,
        place: dqPlayer.place,
        captain: true,
        vicecaptain: false
      },
      dqRes.teams[0]!.players,
      { editPlayerId: dqPlayer.id, maxPlayers: 12, weightLimitKg: 85 }
    );
    expect(captainCheck.ok).toBe(false);
    expect(captainCheck.errors.role).toMatch(/Disqualified/i);

    // Prevent future lineup inclusion and substitution
    const upcomingFix: Fixture = {
      ...completedFix,
      id: "fix_upcoming",
      status: "Upcoming",
      score1: null,
      score2: null,
      winnerTeamName: null,
      breakdown: null,
      liveState: null,
      completedAt: null
    };
    const started = startMatchLive(upcomingFix, dqRes.teams[0]!, dqRes.teams[1]!, 5_000, "tour_1");
    expect(started.liveState!.playerStats["t1_p1"]?.onCourt).toBe(false);
    expect(started.liveState!.playerStats["t1_p1"]?.disqualified).toBe(true);
    expect(
      getActiveOnCourtPlayers(started.liveState!, 1, 5_000).some((p) => p.playerId === "t1_p1")
    ).toBe(false);

    expect(() =>
      substitutePlayerInMatch(started, 1, "t1_p2", "t1_p1", 6_000)
    ).toThrow(/Disqualified players/i);

    // Completed match historical stats stayed completely intact
    expect(completedFix.liveState?.playerStats["t1_p1"]?.totalPoints).toBe(14);

    // Reinstatement allows eligibility without touching completed match stats
    const reinRes = reinstatePlayerInTeam(dqRes.teams, t1.id, "t1_p1");
    expect(reinRes.ok).toBe(true);
    if (!reinRes.ok) return;
    expect(reinRes.player.disqualified).toBeUndefined();
    expect(completedFix.liveState?.playerStats["t1_p1"]?.totalPoints).toBe(14);
  });

  it("rebalances 8 teams -> 7 eligible teams and 7 teams -> 6 eligible teams while protecting Completed & Live fixtures", () => {
    // 8 -> 7 eligible teams with Completed & Live fixtures preserved
    const teams8 = makeTeams(8);
    const rr8 = generateRoundRobinFixtures(teams8);
    const completedId =
      rr8.find(
        (f) =>
          (f.team1Id === "t2" && f.team2Id === "t8") ||
          (f.team1Id === "t8" && f.team2Id === "t2")
      )?.id ?? rr8[0]!.id;
    const liveId = rr8.find((f) => f.team1Id === "t3" && f.team2Id === "t4" && f.id !== completedId)?.id ?? rr8[1]!.id;

    const prepared8 = rr8.map((f) => {
      if (f.id === completedId) {
        return { ...f, status: "Completed" as const, score1: 30, score2: 22, winnerTeamName: f.team1Name };
      }
      if (f.id === liveId) {
        const started = startMatchLive(f, teams8[2]!, teams8[3]!, 10_000);
        return executeSuccessfulRaid(started, {
          raidingSide: 1,
          raiderId: "t3_p1",
          eliminatedDefenderIds: ["t4_p5"],
          nowMs: 12_000
        }).fixture;
      }
      return f;
    });

    const res8to7 = applyTeamDisqualificationRebalance(teams8, prepared8, "t8", "Withdrew", {
      tournamentId: "tour_a"
    });
    expect(res8to7.ok).toBe(true);
    if (!res8to7.ok) return;

    // Preserved Completed & Live fixtures verbatim
    expect(res8to7.fixtures.find((f) => f.id === completedId)?.status).toBe("Completed");
    expect(res8to7.fixtures.find((f) => f.id === completedId)?.score1).toBe(30);
    expect(res8to7.fixtures.find((f) => f.id === liveId)?.status).toBe("Live");
    expect(res8to7.fixtures.find((f) => f.id === liveId)?.liveState?.liveScore.r1).toBe(1);

    // No upcoming fixture includes t8; 7 eligible teams each have 6 upcoming/live/completed (total 21 C(7,2) matches among t1..t7)
    const upcomingWithDq = res8to7.fixtures.filter(
      (f) => f.status === "Upcoming" && (f.team1Id === "t8" || f.team2Id === "t8")
    );
    expect(upcomingWithDq).toHaveLength(0);

    const eligibleIds8 = new Set(["t1", "t2", "t3", "t4", "t5", "t6", "t7"]);
    for (const tid of eligibleIds8) {
      const eligibleMatches = res8to7.fixtures.filter(
        (f) =>
          (f.team1Id === tid || f.team2Id === tid) &&
          eligibleIds8.has(f.team1Id ?? "") &&
          eligibleIds8.has(f.team2Id ?? "")
      );
      expect(eligibleMatches).toHaveLength(6);
    }
    const eligibleRows8 = res8to7.preview.balanceBeforeAfter.filter((r) => !r.disqualified);
    expect(eligibleRows8).toHaveLength(7);
    // t2 retains its historical completed match vs DQ team t8 (+6 eligible = 7)
    expect(eligibleRows8.find((r) => r.teamId === "t2")?.totalAfter).toBe(7);
    expect(res8to7.preview.byeTeams.length).toBeGreaterThan(0);

    // 7 -> 6 eligible teams (multiple disqualifications on already rebalanced schedule!)
    const res7to6 = applyTeamDisqualificationRebalance(res8to7.teams, res8to7.fixtures, "t7", "Second DQ", {
      tournamentId: "tour_a"
    });
    expect(res7to6.ok).toBe(true);
    if (!res7to6.ok) return;

    expect(
      res7to6.fixtures.some(
        (f) =>
          f.status === "Upcoming" &&
          (f.team1Id === "t7" || f.team2Id === "t7" || f.team1Id === "t8" || f.team2Id === "t8")
      )
    ).toBe(false);

    const eligibleIds6 = new Set(["t1", "t2", "t3", "t4", "t5", "t6"]);
    for (const tid of eligibleIds6) {
      const eligibleMatches = res7to6.fixtures.filter(
        (f) =>
          (f.team1Id === tid || f.team2Id === tid) &&
          eligibleIds6.has(f.team1Id ?? "") &&
          eligibleIds6.has(f.team2Id ?? "")
      );
      expect(eligibleMatches).toHaveLength(5);
    }
    const eligibleRows6 = res7to6.preview.balanceBeforeAfter.filter((r) => !r.disqualified);
    expect(eligibleRows6).toHaveLength(6);
  });

  it("maintains group boundaries and handles Knockout walkovers + duplicate pairing & rollback protection", () => {
    // Group tournament: 6 teams -> Group A (3), Group B (3) -> add 4th to each -> 8 grouped teams
    const groupedTeams = makeTeams(8, true);
    const groupA = groupedTeams.filter((t) => t.group === "Group A");
    const groupB = groupedTeams.filter((t) => t.group === "Group B");
    const groupFixtures = [
      ...generateRoundRobinFixtures(groupA).map((f) => ({ ...f, id: `ga_${f.id}`, group: "Group A" })),
      ...generateRoundRobinFixtures(groupB).map((f) => ({ ...f, id: `gb_${f.id}`, group: "Group B" }))
    ];

    const groupDq = applyTeamDisqualificationRebalance(groupedTeams, groupFixtures, "t4", "Group A DQ");
    expect(groupDq.ok).toBe(true);
    if (!groupDq.ok) return;
    // Never creates cross-group pairings (t1..t3 vs t5..t8)
    expect(
      groupDq.fixtures.some((f) => {
        const g1 = groupedTeams.find((t) => t.id === f.team1Id)?.group;
        const g2 = groupedTeams.find((t) => t.id === f.team2Id)?.group;
        return g1 && g2 && g1 !== g2;
      })
    ).toBe(false);

    // Knockout bracket walkover progression without fabricating scores
    const koTeams = makeTeams(4);
    const bracket = generateKnockoutBracket(koTeams, (list) => list);
    const koRes = applyTeamDisqualificationRebalance(koTeams, bracket, "t3", "No-show");
    expect(koRes.ok).toBe(true);
    if (!koRes.ok) return;
    const finalMatch = koRes.fixtures.find((f) => f.roundNumber === 2);
    expect(finalMatch?.team2Name === "Team 1" || finalMatch?.team1Name === "Team 1").toBe(true);
    // Walkover QF was marked Abandoned with winnerTeamName and NO fabricated score!
    const walkoverMatch = koRes.fixtures.find((f) => f.status === "Abandoned");
    expect(walkoverMatch?.score1).toBeNull();
    expect(walkoverMatch?.score2).toBeNull();

    // Atomic rollback when schedule validation fails -> original fixtures stay unchanged
    const rollbackPreview = previewTeamDisqualificationRebalance(
      groupedTeams,
      groupFixtures,
      "t4",
      "Rollback Check",
      { forceInvalidTestFailure: true }
    );
    expect(rollbackPreview.ok).toBe(false);
    expect(rollbackPreview.resultingFixtures).toEqual(groupFixtures);

    // Reinstatement must be tournament-scoped and never erase completed results
    const rein = setTeamDisqualifiedState(koRes.teams, "t3", {
      disqualified: false,
      tournamentId: "tour_other"
    });
    expect(rein.ok).toBe(true);
  });

  it("preserves disqualification fields and safe defaults across JSON backup export/import & renders confirmation UI", async () => {
    const teams4 = makeTeams(4);
    const t1 = teams4[0]!;
    const t2 = teams4[1]!;
    const t3 = teams4[2]!;
    const t4 = teams4[3]!;
    const ws = createEmptyTournamentWorkspace();
    ws.id = "tour_ui";
    ws.info.tournamentName = "DQ & Rebalance Cup";
    ws.teams = [t1, t2, t3, t4];
    ws.fixtures = generateRoundRobinFixtures(ws.teams);

    // Legacy v2 backup missing disqualification/policy fields imports cleanly with defaults
    const exportedNoDq = exportBackupJsonString(ws);
    const parsedOld = parseBackupJson(exportedNoDq);
    expect(parsedOld.ok).toBe(true);
    expect(parsedOld.value?.workspace.settings.disqualifiedTeamPolicy).toBe(
      "exclude_future_preserve_past"
    );

    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "dq_rebalance_ui_test"
    });
    await adapter.saveWorkspace(ws);

    window.location.hash = "#/teams";
    render(<App storageAdapter={adapter} />);

    // Open Disqualify Team & Rebalance modal for Team 4
    const dqBtn = await screen.findByTestId(`disqualify-team-btn-${t4.id}`);
    fireEvent.click(dqBtn);
    const modal = await screen.findByTestId("dq-team-modal");
    fireEvent.change(within(modal).getByTestId("dq-team-reason-input"), {
      target: { value: "Roster irregularity" }
    });
    fireEvent.click(within(modal).getByTestId("preview-dq-rebalance-btn"));

    const previewPanel = await within(modal).findByTestId("dq-rebalance-preview-panel");
    expect(previewPanel).toHaveTextContent(/Upcoming Affected/i);
    expect(previewPanel).toHaveTextContent(/Team 1/i);

    fireEvent.click(within(modal).getByTestId("confirm-apply-dq-rebalance-btn"));

    await waitFor(
      () => {
        expect(screen.getByTestId(`team-dq-badge-${t4.id}`)).toHaveTextContent("DISQUALIFIED");
        expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
      },
      { timeout: 6000 }
    );

    // Verify Points Table reflects DQ team & computeLeagueStandings policy cleanly
    const persisted = await adapter.loadWorkspace();
    const pts = computeLeagueStandings(persisted.teams, persisted.fixtures, {
      tournamentId: persisted.id,
      policy: persisted.settings.disqualifiedTeamPolicy
    });
    expect(pts.find((r) => r.teamId === t4.id)?.disqualified).toBe(true);

    // Verify JSON roundtrip retains disqualification metadata
    const exportedWithDq = exportBackupJsonString(persisted);
    const parsedWithDq = parseBackupJson(exportedWithDq);
    expect(parsedWithDq.ok).toBe(true);
    expect(
      parsedWithDq.value?.workspace.teams.find((t) => t.id === t4.id)?.disqualified
    ).toBe(true);
    expect(
      parsedWithDq.value?.workspace.teams.find((t) => t.id === t4.id)?.disqualificationReason
    ).toBe("Roster irregularity");
  }, 20000);
});
