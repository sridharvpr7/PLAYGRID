// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import type { Fixture, KabaddiRulesConfig, Team } from "../../src/domain/models.ts";
import {
  createDefaultKabaddiRules,
  validateKabaddiRules
} from "../../src/domain/rulesConfig.ts";
import {
  executeAllOut,
  executeBonusPoint,
  executeEmptyRaid,
  executeSuccessfulRaid,
  executeTackleOut,
  getLiveScoreTotals,
  startMatchLive,
  undoLastMatchAction
} from "../../src/domain/scoringEngine.ts";
import {
  createDefaultTimerState,
  createEmptyTournamentWorkspace,
  parseBackupJson
} from "../../src/domain/validation.ts";
import { exportBackupJsonString } from "../../src/services/backupService.ts";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";

function makeTeams(): [Team, Team] {
  const buildPlayers = (prefix: string) =>
    Array.from({ length: 9 }, (_, i) => ({
      id: `${prefix}_p${i + 1}`,
      name: `${prefix === "t1" ? "Chola" : "Pandya"} ${i + 1}`,
      jnum: String(i + 1),
      age: 22,
      dob: "2004-01-01",
      gender: "male" as const,
      heightCm: 176,
      weightKg: 72,
      contact: "9876543210",
      position: i < 4 ? ("raider" as const) : ("defender" as const),
      place: "Chennai",
      captain: i === 0,
      vicecaptain: i === 1
    }));

  return [
    { id: "t1", name: "Chola Titans", players: buildPlayers("t1") },
    { id: "t2", name: "Pandya Warriors", players: buildPlayers("t2") }
  ];
}

function makeFixture(t1: Team, t2: Team): Fixture {
  return {
    id: "m_rules_1",
    format: "roundrobin",
    roundNumber: 1,
    roundLabel: "Round 1",
    stage: "League",
    matchNumber: "M-10",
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

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Configurable Kabaddi Rules & Operator Scoring Console (Bonus + Defender Out)", () => {
  it("supports Defender Out only, Bonus only, Bonus + 1/multiple Defenders Out, Bonus + Tackle, Invalid Bonus, and Undo", () => {
    const [t1, t2] = makeTeams();
    let match = startMatchLive(makeFixture(t1, t2), t1, t2, 1000);

    // Put t1_p2 out on queue first to test revival order
    match = executeTackleOut(match, {
      defendingSide: 1,
      defenderId: "t1_p4",
      tackledRaiderId: "t2_p1",
      nowMs: 1100
    }).fixture;
    expect(match.liveState!.liveScore.d1).toBe(1);

    // Now Pandya raiding with Chola defending (6 active? Put one Chola defender out -> 6 remain -> Bonus active!)
    // Actually let's test Bonus + multiple defenders out: Chola raids vs Pandya (Pandya currently has 6 active on court: t2_p2..t2_p7)
    const multiRes = executeSuccessfulRaid(match, {
      raidingSide: 1,
      raiderId: "t1_p1",
      eliminatedDefenderIds: ["t2_p2", "t2_p3"],
      bonusPoint: true,
      nowMs: 1200
    });
    match = multiRes.fixture;
    expect(multiRes.pointsAwarded).toBe(3); // 2 Touch + 1 Bonus
    expect(match.liveState!.liveScore.r1).toBe(3);
    expect(match.liveState!.bonusPoints1).toBe(1);
    expect(match.liveState!.playerStats["t1_p1"]?.raidPoints).toBe(3);
    expect(match.liveState!.playerStats["t2_p2"]?.out).toBe(true);
    expect(match.liveState!.playerStats["t2_p3"]?.out).toBe(true);

    // Undo reverses all 3 points, bonus count, and defender outs atomically!
    const undone = undoLastMatchAction(match);
    match = undone.fixture;
    expect(match.liveState!.liveScore.r1).toBe(0);
    expect(match.liveState!.bonusPoints1).toBe(0);
    expect(match.liveState!.playerStats["t2_p2"]?.out).toBe(false);
    expect(match.liveState!.playerStats["t2_p3"]?.out).toBe(false);

    // Bonus ONLY when 6 defenders active
    const bonusOnly = executeBonusPoint(match, 1, "t1_p1", 1300);
    match = bonusOnly.fixture;
    expect(match.liveState!.liveScore.r1).toBe(1);

    // Bonus + 1 Defender Out
    const bonusPlusOne = executeSuccessfulRaid(match, {
      raidingSide: 1,
      raiderId: "t1_p1",
      eliminatedDefenderIds: ["t2_p4"],
      bonusPoint: true,
      nowMs: 1400
    });
    match = bonusPlusOne.fixture;
    expect(bonusPlusOne.pointsAwarded).toBe(2);
    expect(match.liveState!.liveScore.r1).toBe(3);

    // Now Pandya only has 5 defenders -> Invalid bonus condition throws when overrides disabled!
    expect(() =>
      executeSuccessfulRaid(match, {
        raidingSide: 1,
        raiderId: "t1_p1",
        eliminatedDefenderIds: ["t2_p5"],
        bonusPoint: true,
        nowMs: 1500
      })
    ).toThrow(/Bonus point requires at least 6/i);

    // Defender Out only works even with 5 defenders
    const defOutOnly = executeSuccessfulRaid(match, {
      raidingSide: 1,
      raiderId: "t1_p1",
      eliminatedDefenderIds: ["t2_p5"],
      bonusPoint: false,
      nowMs: 1600
    });
    match = defOutOnly.fixture;
    expect(defOutOnly.pointsAwarded).toBe(1);
    expect(match.liveState!.liveScore.r1).toBe(4);

    // Bonus earned BEFORE tackle: Pandya has 7 defenders when Team 2 raids Team 1 (7 on court)! Both teams get points!
    const bonusThenTackle = executeTackleOut(match, {
      defendingSide: 1,
      defenderId: "t1_p5",
      tackledRaiderId: "t2_p6",
      raiderEarnedBonus: true,
      nowMs: 1700
    });
    match = bonusThenTackle.fixture;
    expect(match.liveState!.liveScore.r2).toBe(1); // Bonus NOT cancelled by tackle!
    expect(match.liveState!.liveScore.d1).toBe(2); // Chola got tackle +1 (was 1, now 2)
    expect(match.liveState!.playerStats["t2_p6"]?.out).toBe(true);
  });

  it("enforces custom scoring values, custom bonus threshold, custom Do-or-Die, custom durations, All-Out, and override auditing", () => {
    const [t1, t2] = makeTeams();
    const customRules: KabaddiRulesConfig = {
      ...createDefaultKabaddiRules(12),
      presetMode: "custom",
      halfDurationMin: 15,
      halfTimeBreakMin: 4,
      raidDurationSec: 25,
      touchPointValue: 2,
      tacklePointValue: 2,
      bonusPointValue: 2,
      allOutBonusPoints: 3,
      superTacklePoints: 4,
      bonusMinDefenders: 4,
      maxEmptyRaidsBeforeDoOrDie: 3,
      allowOperatorOverrides: true
    };
    expect(validateKabaddiRules(customRules).ok).toBe(true);

    let match = startMatchLive(makeFixture(t1, t2), t1, t2, 1000, "t_cust", {
      maxPlayers: 12,
      weightLimitKg: 85,
      rules: customRules
    });

    // Durations & snapshot applied on match start
    expect(match.timer.halfDurationSec).toBe(15 * 60);
    expect(match.timer.raidDurationSec).toBe(25);
    expect(match.liveState!.rulesSnapshot?.touchPointValue).toBe(2);

    // Custom Do-or-Die threshold = 3 empty raids
    expect(executeEmptyRaid(match, 1, 1100).fixture.liveState!.team1DoOrDie).toBe(false);
    match = executeEmptyRaid(match, 1, 1100).fixture;
    expect(executeEmptyRaid(match, 1, 1200).fixture.liveState!.team1DoOrDie).toBe(false);
    match = executeEmptyRaid(match, 1, 1200).fixture;
    const e3 = executeEmptyRaid(match, 1, 1300);
    match = e3.fixture;
    expect(e3.triggeredDoOrDie).toBe(true);
    expect(match.liveState!.team1DoOrDie).toBe(true);

    // Touch point value = 2 + Bonus point value = 2 -> eliminating 2 defenders + Bonus = 6 pts!
    const customRaid = executeSuccessfulRaid(match, {
      raidingSide: 1,
      raiderId: "t1_p1",
      eliminatedDefenderIds: ["t2_p1", "t2_p2"],
      bonusPoint: true,
      nowMs: 1400
    });
    match = customRaid.fixture;
    expect(customRaid.pointsAwarded).toBe(6);
    expect(match.liveState!.liveScore.r1).toBe(6);

    // Eliminate remaining 5 Pandya defenders -> Pandya has 0 active -> All-Out awards custom 3 bonus pts!
    const restDef = executeSuccessfulRaid(match, {
      raidingSide: 1,
      raiderId: "t1_p2",
      eliminatedDefenderIds: ["t2_p3", "t2_p4", "t2_p5", "t2_p6", "t2_p7"],
      bonusPoint: false,
      nowMs: 1500
    });
    match = restDef.fixture;
    expect(restDef.shouldCheckAllOut).toBe(true);
    match = executeAllOut(match, 1, 1600);
    expect(match.liveState!.liveScore.a1).toBe(3);

    // Override audit logging when operator overrides bonus eligibility (<4 active defenders)
    const revHalfOut = executeSuccessfulRaid(match, {
      raidingSide: 1,
      raiderId: "t1_p3",
      eliminatedDefenderIds: ["t2_p1", "t2_p2", "t2_p3", "t2_p4"], // leaves 3 defenders (<4 custom bonus min)
      nowMs: 1650
    }).fixture;
    const overrideRes = executeBonusPoint(revHalfOut, 1, "t1_p3", 1700, {
      bonusOverride: { operatorName: "Chief Referee", reason: "Line judge signal confirmed" }
    });
    expect(
      overrideRes.fixture.liveState!.events.some(
        (e) =>
          e.type === "operator_override" &&
          e.overrideBy === "Chief Referee" &&
          e.overrideReason === "Line judge signal confirmed"
      )
    ).toBe(true);
  });

  it("snapshots rules at kickoff, requires confirmation during active matches, updates match rules via audit, and round-trips custom rules in JSON backups", async () => {
    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "rules_snapshot_ui"
    });
    const [t1, t2] = makeTeams();
    const initial = createEmptyTournamentWorkspace();
    initial.info.tournamentName = "Configured Kabaddi Championship";
    initial.teams = [t1, t2];
    initial.fixtures = [makeFixture(t1, t2)];
    await adapter.saveWorkspace(initial);

    // Start live match on Default rules first
    window.location.hash = "#/live?id=m_rules_1";
    const { unmount } = render(<App storageAdapter={adapter} />);
    await screen.findByTestId("start-live-match-btn");
    fireEvent.click(screen.getByTestId("start-live-match-btn"));
    await screen.findByTestId("raid-scoring-preview");

    // Test interactive Bonus + Defender Out preview in UI
    const defGroup = screen.getByRole("group", { name: /Touched Defenders for Pandya Warriors/i });
    const defBtns = within(defGroup).getAllByRole("button");
    fireEvent.click(defBtns[0]!);
    fireEvent.click(defBtns[1]!);
    fireEvent.click(screen.getByTestId("raid-bonus-checkbox"));
    expect(screen.getByTestId("raid-scoring-preview")).toHaveTextContent(
      /2 Defender Out \(2 Touch pts\) \+ 1 Bonus pt = \+3 pts/i
    );
    fireEvent.click(screen.getByTestId("raid-success-btn"));
    expect(screen.getByTestId("live-score-team1")).toHaveTextContent("3");

    // Navigate to Tournament Settings -> change Touch Point Value -> confirms during active match!
    fireEvent.click(screen.getAllByRole("button", { name: "Tournament" })[0]!);
    await screen.findByTestId("kabaddi-rules-section");
    expect(screen.getByTestId("rules-active-match-warning")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("rule-touch-pts"), { target: { value: "2" } });
    const confirmModal = await screen.findByRole("dialog");
    expect(confirmModal).toHaveTextContent(/Confirm Rules Change During Active Match/i);
    fireEvent.click(within(confirmModal).getByRole("button", { name: /Confirm & Apply Rules/i }));

    await waitFor(
      () => {
        expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
      },
      { timeout: 6000 }
    );

    // Go back to Live Match -> running match still uses snapshotted rules (notice shown) until explicitly updated!
    fireEvent.click(screen.getAllByRole("button", { name: "Live Match" })[0]!);
    const syncBtn = await screen.findByTestId("sync-match-rules-btn");
    fireEvent.click(syncBtn);
    const syncModal = await screen.findByTestId("sync-match-rules-modal");
    fireEvent.change(within(syncModal).getByTestId("sync-rules-operator-input"), {
      target: { value: "Match Commissioner" }
    });
    fireEvent.change(within(syncModal).getByTestId("sync-rules-reason-input"), {
      target: { value: "Competition committee mid-match adjustment" }
    });
    fireEvent.click(within(syncModal).getByTestId("confirm-sync-match-rules-btn"));

    await waitFor(() => {
      expect(screen.queryByTestId("match-rules-snapshot-notice")).not.toBeInTheDocument();
      expect(screen.getByTestId("live-event-timeline")).toHaveTextContent(/Match Commissioner/i);
    });

    // Export JSON backup & verify custom rules + match snapshot preserve cleanly across parseBackupJson
    const persisted = await adapter.loadWorkspace();
    expect(persisted.settings.rules?.touchPointValue).toBe(2);
    const exported = exportBackupJsonString(persisted);
    const parsed = parseBackupJson(exported);
    expect(parsed.ok).toBe(true);
    expect(parsed.value?.workspace.settings.rules?.touchPointValue).toBe(2);
    expect(getLiveScoreTotals(persisted.fixtures[0]!).score1).toBe(3);

    unmount();
  }, 25000);
});
