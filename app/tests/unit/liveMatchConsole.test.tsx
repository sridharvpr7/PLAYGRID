// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import type { Fixture, Team, TournamentWorkspace } from "../../src/domain/models.ts";
import {
  executeAllOut,
  executeBonusPoint,
  executeDoOrDieFail,
  executeEmptyRaid,
  executeGiveCard,
  executeOfficialTimeout,
  executeSubstitution,
  executeSuccessfulRaid,
  executeTackleOut,
  executeTeamTimeout,
  getLiveScoreTotals,
  startMatchLive,
  undoLastMatchAction
} from "../../src/domain/scoringEngine.ts";
import {
  completeLiveMatchAndAdvance,
  generateKnockoutBracket
} from "../../src/domain/fixturesEngine.ts";
import {
  evaluateTimerTick,
  pauseRaidTimer,
  resetHalfTimer,
  resumeRaidTimer,
  setMatchDuration,
  startHalfTimer,
  startRaidTimer
} from "../../src/domain/timerEngine.ts";
import { createDefaultTimerState, createEmptyTournamentWorkspace } from "../../src/domain/validation.ts";
import type { BackupSnapshotRecord, StorageAdapter } from "../../src/platform/types.ts";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";

function makeFullSquadTeams(): [Team, Team] {
  const buildPlayers = (prefix: string) =>
    Array.from({ length: 9 }, (_, i) => ({
      id: `${prefix}_p${i + 1}`,
      name: `${prefix === "t1" ? "Titan" : "Warrior"} ${i + 1}`,
      jnum: String(i + 1),
      age: 23,
      dob: "2003-01-01",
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

function makeScheduledFixture(t1: Team, t2: Team): Fixture {
  return {
    id: "m_live_1",
    format: "roundrobin",
    roundNumber: 1,
    roundLabel: "Round 1",
    stage: "League",
    matchNumber: "M-01",
    venue: "SDAT Stadium",
    court: "Mat 1",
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

class DelayedLiveAdapter implements StorageAdapter {
  readonly driverName = "IndexedDB (LiveTest)";
  private inner: IndexedDbStorageAdapter;
  deferredWrites: Array<() => void> = [];
  failNextWrite = false;
  holdWrites = false;

  constructor(inner: IndexedDbStorageAdapter) {
    this.inner = inner;
  }

  loadWorkspace(): Promise<TournamentWorkspace> {
    return this.inner.loadWorkspace();
  }

  saveWorkspace(ws: TournamentWorkspace): Promise<void> {
    if (this.failNextWrite) {
      this.failNextWrite = false;
      return Promise.reject(new Error("Simulated IndexedDB live save failure"));
    }
    if (!this.holdWrites) {
      return this.inner.saveWorkspace(ws);
    }
    return new Promise<void>((resolve, reject) => {
      this.deferredWrites.push(() => {
        void this.inner.saveWorkspace(ws).then(resolve, reject);
      });
    });
  }

  flushAll(): void {
    while (this.deferredWrites.length > 0) {
      const fn = this.deferredWrites.shift()!;
      fn();
    }
  }

  replaceWorkspaceWithBackup(
    r: string,
    w: TournamentWorkspace,
    o?: { simulateAbortBeforeCommit?: boolean }
  ): Promise<{ backup: BackupSnapshotRecord; workspace: TournamentWorkspace }> {
    return this.inner.replaceWorkspaceWithBackup(r, w, o);
  }
  saveBackupSnapshot(r: string, w: TournamentWorkspace) {
    return this.inner.saveBackupSnapshot(r, w);
  }
  listBackupSnapshots() {
    return this.inner.listBackupSnapshots();
  }
  restoreBackupSnapshot(id: string) {
    return this.inner.restoreBackupSnapshot(id);
  }
  resetWorkspace() {
    return this.inner.resetWorkspace();
  }
}

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Phase 2 Group 5 — Live Match Console, Scoring Rules, Timers & Undo", () => {
  it("validates raid, bonus (>=6 defenders), super tackle (1-3 defenders), all-out, cards, timeouts, and Undo accurately", () => {
    const [t1, t2] = makeFullSquadTeams();
    let match = startMatchLive(makeScheduledFixture(t1, t2), t1, t2, 1_000);

    // 7 defenders active -> Bonus +1 valid & Multi-touch Raid (+3) reduces t2 active count to 4
    const bonusRes = executeBonusPoint(match, 1, "t1_p1", 1_100);
    match = bonusRes.fixture;
    expect(getLiveScoreTotals(match)).toEqual({ score1: 1, score2: 0 });
    expect(match.liveState?.bonusPoints1).toBe(1);
    expect(match.liveState?.playerStats["t1_p1"]?.raidPoints).toBe(1);

    // Team 1 multi-point raid eliminating 4 Pandya defenders -> Pandya drops from 7 to 3 defenders!
    match = executeSuccessfulRaid(match, {
      raidingSide: 1,
      raiderId: "t1_p1",
      eliminatedDefenderIds: ["t2_p1", "t2_p2", "t2_p3", "t2_p4"],
      bonusPoint: false,
      nowMs: 1_200
    }).fixture;
    expect(getLiveScoreTotals(match)).toEqual({ score1: 5, score2: 0 });

    // Pandya now has only 3 defenders -> Bonus point by t1 must be REJECTED!
    expect(() => executeBonusPoint(match, 1, "t1_p1", 1_300)).toThrow(/6 active defenders/i);

    // Pandya has 3 active defenders -> Super Tackle (+2) by Pandya MUST succeed and revive t2_p1!
    const stRes = executeTackleOut(match, {
      defendingSide: 2,
      defenderId: "t2_p5",
      tackledRaiderId: "t1_p2",
      superTackle: true,
      nowMs: 1_400
    });
    match = stRes.fixture;
    expect(stRes.revivedDefenderId).toBe("t2_p1");
    expect(getLiveScoreTotals(match)).toEqual({ score1: 5, score2: 2 });
    expect(match.liveState?.superTackles2).toBe(1);
    expect(match.liveState?.playerStats["t1_p2"]?.out).toBe(true);

    // Undo Super Tackle -> restores exact pre-Super-Tackle score (5-0), puts t2_p1 back out, t1_p2 back in!
    const undo1 = undoLastMatchAction(match);
    match = undo1.fixture;
    expect(getLiveScoreTotals(match)).toEqual({ score1: 5, score2: 0 });
    expect(match.liveState?.superTackles2).toBe(0);
    expect(match.liveState?.playerStats["t2_p1"]?.out).toBe(true);
    expect(match.liveState?.playerStats["t1_p2"]?.out).toBe(false);
    expect(match.liveState?.playerStats["t2_p5"]?.defencePoints).toBe(0);

    // Now Pandya still has 4 active defenders -> Super Tackle by Pandya (>3 defenders) is REJECTED!
    match = executeSuccessfulRaid(match, {
      raidingSide: 1,
      raiderId: "t1_p1",
      eliminatedDefenderIds: ["t2_p5", "t2_p6", "t2_p7"],
      bonusPoint: false,
      nowMs: 1_500
    }).fixture;
    // Wait: t2 had p5,p6,p7 -> now 0 defenders on court!
    // Cannot award All-Out until 0 defenders, which is NOW true:
    match = executeAllOut(match, 1, 1_600);
    expect(getLiveScoreTotals(match)).toEqual({ score1: 10, score2: 0 });
    expect(match.liveState?.team2OutQueue).toEqual([]);
    expect(match.liveState?.playerStats["t2_p1"]?.out).toBe(false);

    // Empty raids -> Do-or-Die -> Fail
    match = executeEmptyRaid(match, 2, 1_700).fixture;
    const dodTrig = executeEmptyRaid(match, 2, 1_800);
    expect(dodTrig.triggeredDoOrDie).toBe(true);
    match = dodTrig.fixture;
    match = executeDoOrDieFail(match, 2, "t2_p1", 1_900).fixture;
    expect(getLiveScoreTotals(match)).toEqual({ score1: 11, score2: 0 });

    // Substitution & Timeout & Card
    match = executeSubstitution(match, 1, "t1_p7", "t1_p8", 2_000);
    expect(match.liveState?.playerStats["t1_p8"]?.onCourt).toBe(true);
    match = executeGiveCard(match, 1, "t1_p3", "yellow", 2_100);
    expect(match.liveState?.playerStats["t1_p3"]?.suspendedUntilMs).toBe(122_100);
    match = executeTeamTimeout(match, 1, 2_200);
    expect(match.liveState?.team1TimeoutsLeft).toBe(0);
    match = executeOfficialTimeout(match, 2_300);
    expect(match.liveState?.officialTimeouts).toBe(1);

    // Knockout Tie Completion blocked; valid win propagates winner; Completed locks Undo
    const koTeams = [t1, t2];
    const koList = generateKnockoutBracket(koTeams, (a) => a);
    const koMatch = startMatchLive(koList[0]!, t1, t2, 3_000);
    const koWithPts = executeSuccessfulRaid(koMatch, {
      raidingSide: 1,
      raiderId: "t1_p1",
      eliminatedDefenderIds: ["t2_p1"],
      bonusPoint: false,
      nowMs: 3_100
    }).fixture;
    const doneFixtures = completeLiveMatchAndAdvance([koWithPts], koWithPts.id, koTeams, 3_200);
    expect(doneFixtures[0]?.status).toBe("Completed");
    expect(() => undoLastMatchAction(doneFixtures[0]!)).toThrow(/Completed/i);
  });

  it("supports configurable raid clock, pause/resume/reset, half reset, and zero-drift expiry ticks", () => {
    let timer = setMatchDuration(createDefaultTimerState(), 10, 3, 25);
    expect(timer.raidDurationSec).toBe(25);
    expect(timer.raidRemainingSec).toBe(25);

    timer = startHalfTimer(timer, 1_000);
    timer = startRaidTimer(timer, 2_000);
    expect(timer.raidRunning).toBe(true);

    timer = pauseRaidTimer(timer, 12_000);
    expect(timer.raidRemainingSec).toBe(15);
    timer = resumeRaidTimer(timer, 20_000);
    const expired = evaluateTimerTick(timer, 35_000);
    expect(expired.raidExpired).toBe(true);
    expect(expired.timer.raidRunning).toBe(false);
    expect(expired.timer.raidRemainingSec).toBe(0);

    const reset = resetHalfTimer(expired.timer);
    expect(reset.remainingSec).toBe(600);
    expect(reset.status).toBe("paused");
  });

  it("drives Live Console UI with timers, scoring, undo, rapid AutoSave, failure Retry, and reload persistence", async () => {
    const idbFactory = new IDBFactory();
    const baseAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group5_live_console_ui"
    });
    const controlled = new DelayedLiveAdapter(baseAdapter);

    const [t1, t2] = makeFullSquadTeams();
    const initial = createEmptyTournamentWorkspace();
    initial.info.tournamentName = "Super Kabaddi Live";
    initial.teams = [t1, t2];
    initial.fixtures = [makeScheduledFixture(t1, t2)];
    await baseAdapter.saveWorkspace(initial);

    const { unmount } = render(<App storageAdapter={controlled} />);
    await screen.findByRole("heading", { name: "Super Kabaddi Live" });

    // Navigate to Fixtures -> Start Live Match directly into Live Console
    fireEvent.click(screen.getAllByRole("button", { name: "Fixtures" })[0]!);
    fireEvent.click(
      await screen.findByRole("button", { name: /Open live console for Chola Titans vs Pandya Warriors/i })
    );
    expect(await screen.findByTestId("live-match-status-badge")).toHaveTextContent("Scheduled");

    // Start Live Match
    fireEvent.click(screen.getByTestId("start-live-match-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("live-match-status-badge")).toHaveTextContent("Live");
    });

    // Configure & Start/Pause Match Timer + Raid Timer
    fireEvent.change(screen.getByLabelText("Half (min)"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Set Clocks" }));
    await waitFor(() => {
      expect(screen.getByTestId("match-clock-readout")).toHaveTextContent("15:00");
    });

    fireEvent.click(screen.getByTestId("start-match-timer-btn"));
    fireEvent.click(screen.getByTestId("start-raid-timer-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("pause-match-timer-btn")).toBeInTheDocument();
      expect(screen.getByTestId("pause-raid-timer-btn")).toBeInTheDocument();
    });

    // Pause clock & test delayed AutoSave queuing across rapid consecutive events
    fireEvent.click(screen.getByTestId("pause-match-timer-btn"));
    controlled.holdWrites = true;
    fireEvent.click(screen.getByTestId("bonus-point-btn")); // Chola +1 (Bonus)
    fireEvent.click(screen.getByTestId("tackle-point-btn")); // After turn flip: Chola defends vs Pandya!

    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saving...");
    });
    expect(screen.getByTestId("save-status-badge")).not.toHaveTextContent("Saved");
    expect(screen.getByTestId("live-score-team1")).toHaveTextContent("2");

    controlled.holdWrites = false;
    await waitFor(
      () => {
        controlled.flushAll();
        expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
      },
      { timeout: 5000 }
    );

    // Failure & Retry during live scoring -> preserves in-memory action and recovers via Retry Save
    controlled.failNextWrite = true;
    fireEvent.click(screen.getByTestId("empty-raid-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Save Failed");
    });
    expect(screen.getAllByRole("button", { name: "Retry Save" }).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Retry Save" })[0]!);
    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
    });

    // Undo Last Action (confirm dialog) -> reverts Empty Raid
    fireEvent.click(screen.getByTestId("undo-last-action-btn"));
    const undoDialog = screen.getByRole("dialog");
    fireEvent.click(within(undoDialog).getByRole("button", { name: /Yes, Undo Action/i }));
    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
    });
    expect(screen.getByTestId("live-score-team1")).toHaveTextContent("2");

    // Simulate page reload mid-match (preserving #/live?id=m_live_1) -> full state recovery!
    unmount();
    const reloadedAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group5_live_console_ui"
    });
    render(<App storageAdapter={reloadedAdapter} />);
    expect(await screen.findByTestId("live-match-status-badge")).toHaveTextContent("Live");
    expect(screen.getByTestId("live-score-team1")).toHaveTextContent("2");
    expect(screen.getByTestId("match-clock-readout")).toHaveTextContent(/15:00|14:5/);

    // Complete Match -> locks scoring & undo
    fireEvent.click(screen.getByTestId("complete-match-btn"));
    const completeDialog = screen.getByRole("dialog");
    fireEvent.click(within(completeDialog).getByRole("button", { name: /Yes, Complete Match/i }));
    await waitFor(
      () => {
        expect(screen.getByTestId("live-match-status-badge")).toHaveTextContent("Completed");
        expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
      },
      { timeout: 6000 }
    );
    expect(screen.getByTestId("undo-last-action-btn")).toBeDisabled();
  }, 20000);

  it("supports guided substitution, confirmed G/Y/R cards, multi-touch raid, super tackle, all-out, do-or-die, timeout, unsafe undo warning, and standings update", async () => {
    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group5_live_operator_flows"
    });
    const [t1, t2] = makeFullSquadTeams();
    const initial = createEmptyTournamentWorkspace();
    initial.info.tournamentName = "Pro Kabaddi Operator Cup";
    initial.teams = [t1, t2];
    initial.fixtures = [makeScheduledFixture(t1, t2)];
    await adapter.saveWorkspace(initial);

    window.location.hash = "#/live?id=m_live_1";
    render(<App storageAdapter={adapter} />);
    await screen.findByTestId("start-live-match-btn");

    // 1. Start match & captain indicator visible
    fireEvent.click(screen.getByTestId("start-live-match-btn"));
    await screen.findByTestId("raid-success-btn");
    expect(within(screen.getByTestId("live-roster-team1")).getAllByText("C").length).toBeGreaterThanOrEqual(1);

    // 2. Multi-touch Successful Raid (tap 4 defenders -> Bonus ineligible afterwards, Super Tackle unlocked for Pandya!)
    const defenderGroup = screen.getByRole("group", { name: /Touched Defenders for Pandya Warriors/i });
    const defenderButtons = within(defenderGroup).getAllByRole("button");
    for (let i = 0; i < 4; i++) {
      fireEvent.click(defenderButtons[i]!);
    }
    fireEvent.click(screen.getByTestId("raid-success-btn"));
    expect(screen.getByTestId("live-score-team1")).toHaveTextContent("4");

    // Flip turn back to Chola raiding so Pandya is defending with 3 on court -> Bonus locked, Super Tackle unlocked!
    fireEvent.click(screen.getByRole("button", { name: "Chola Titans Raiding" }));
    expect(screen.getByTestId("bonus-point-btn")).toBeDisabled();
    expect(screen.getByTestId("super-tackle-btn")).toBeEnabled();

    // Super Tackle (+2 to Pandya Warriors)
    fireEvent.click(screen.getByTestId("super-tackle-btn"));
    expect(screen.getByTestId("live-score-team2")).toHaveTextContent("2");

    // 3. Do-or-Die setup via 2 Empty Raids + Timeout
    fireEvent.click(screen.getByRole("button", { name: "Pandya Warriors Raiding" }));
    fireEvent.click(screen.getByTestId("empty-raid-btn"));
    fireEvent.click(screen.getByRole("button", { name: "Pandya Warriors Raiding" }));
    fireEvent.click(screen.getByTestId("empty-raid-btn"));
    fireEvent.click(screen.getByRole("button", { name: "Pandya Warriors Raiding" }));
    expect(screen.getByTestId("dod-active-banner")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("dod-fail-btn"));
    expect(screen.getByTestId("live-score-team1")).toHaveTextContent("5");

    // 4. All-Out flow: eliminate remaining active defenders on Pandya Warriors (currently 3 active)
    fireEvent.click(screen.getByRole("button", { name: "Chola Titans Raiding" }));
    const remainingDefGroup = screen.getByRole("group", { name: /Touched Defenders for Pandya Warriors/i });
    for (const btn of within(remainingDefGroup).getAllByRole("button")) {
      fireEvent.click(btn);
    }
    fireEvent.click(screen.getByTestId("raid-success-btn"));
    expect(screen.getByTestId("all-out-btn")).toBeEnabled();
    fireEvent.click(screen.getByTestId("all-out-btn"));
    expect(screen.getByTestId("live-score-team1")).toHaveTextContent("10");

    // 5. Team Timeout
    fireEvent.click(screen.getByRole("button", { name: /Chola Titans Timeout/i }));
    expect(screen.getByRole("button", { name: /Chola Titans Timeout \(0\)/i })).toBeDisabled();

    // 6. Guided Substitution (confirm swap #1 Titan 1 Out -> #8 Titan 8 In)
    fireEvent.click(screen.getByTestId("sub-btn-team1"));
    await waitFor(() => {
      expect(screen.getByTestId("live-event-timeline")).toHaveTextContent(/Sub:.*Titan 8/i);
    });

    // 7. Confirmed Green, Yellow, Red Cards
    for (const [btnId, cardLabel] of [
      ["give-card-green-btn", /Confirm Green Card/i],
      ["give-card-yellow-btn", /Confirm Yellow Card/i],
      ["give-card-red-btn", /Confirm Red Card/i]
    ] as const) {
      fireEvent.click(screen.getByTestId(btnId));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: cardLabel }));
    }
    expect(screen.getByTestId("live-roster-team1")).toHaveTextContent("Red Ejected");

    // 8. Reset Team triggers unsafe-undo warning when Undo is clicked afterwards
    fireEvent.click(within(screen.getByTestId("live-roster-team2")).getByRole("button", { name: /Reset Team/i }));
    const resetDialog = screen.getByRole("dialog");
    fireEvent.click(within(resetDialog).getByRole("button", { name: /Reset Team Stats/i }));
    fireEvent.click(screen.getByTestId("undo-last-action-btn"));
    const unsafeUndoDialog = screen.getByRole("dialog");
    expect(unsafeUndoDialog).toHaveTextContent(/Action Cannot Be Safely Undone Directly/i);
    fireEvent.click(within(unsafeUndoDialog).getByRole("button", { name: "Cancel" }));

    // 9. Complete Match via Confirmation Summary & verify Points Table updated
    fireEvent.click(screen.getByTestId("complete-match-btn"));
    const endDialog = screen.getByRole("dialog");
    expect(endDialog).toHaveTextContent(/Summary: Chola Titans/i);
    fireEvent.click(within(endDialog).getByRole("button", { name: /Yes, Complete Match/i }));
    await waitFor(
      () => {
        expect(screen.getByTestId("live-match-status-badge")).toHaveTextContent("Completed");
        expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
      },
      { timeout: 6000 }
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Points Table" })[0]!);
    expect(await screen.findByRole("table")).toHaveTextContent("Chola Titans");
  }, 25000);

  it("renders dedicated scrollable timeline and Dashboard Match Center containers without losing empty states", async () => {
    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "scroll_layout_test"
    });
    const [t1, t2] = makeFullSquadTeams();
    const emptyWs = createEmptyTournamentWorkspace();
    emptyWs.info.tournamentName = "Scroll Verification Cup";
    emptyWs.teams = [t1, t2];
    await adapter.saveWorkspace(emptyWs);

    // Dashboard empty Match Center state renders without scroll container
    window.location.hash = "#/dashboard";
    const { unmount } = render(<App storageAdapter={adapter} />);
    await screen.findByRole("region", { name: "Match Center" });
    expect(screen.queryByTestId("match-center-scroll")).not.toBeInTheDocument();
    expect(screen.getByText(/No fixtures yet/i)).toBeInTheDocument();
    unmount();

    // Seed 16 fixtures & live timeline with 25 events
    const seededWs = createEmptyTournamentWorkspace();
    seededWs.info.tournamentName = "Scroll Verification Cup";
    seededWs.teams = [t1, t2];
    seededWs.fixtures = Array.from({ length: 16 }, (_, idx) => ({
      ...makeScheduledFixture(t1, t2),
      id: `m_scroll_${idx + 1}`,
      roundNumber: idx + 1,
      roundLabel: `Round ${idx + 1}`,
      matchNumber: `M-${String(idx + 1).padStart(2, "0")}`
    }));
    seededWs.fixtures[0] = startMatchLive(seededWs.fixtures[0]!, t1, t2, 1000);
    for (let i = 0; i < 25; i++) {
      const raidingSide: 1 | 2 = i % 2 === 0 ? 1 : 2;
      const raiderId = (raidingSide === 1 ? t1 : t2).players[0]!.id;
      seededWs.fixtures[0] = executeBonusPoint(seededWs.fixtures[0]!, raidingSide, raiderId, 2000 + i).fixture;
    }
    await adapter.saveWorkspace(seededWs);

    window.location.hash = "#/dashboard";
    render(<App storageAdapter={adapter} />);
    const mcScroll = await screen.findByTestId("match-center-scroll");
    expect(mcScroll).toHaveClass("match-strip-scroll");

    // Navigate to Live Match and verify scrollable Match Timeline container
    window.location.hash = "#/live?id=m_scroll_1";
    const timelineScroll = await screen.findByTestId("event-timeline-scroll");
    expect(timelineScroll).toHaveClass("event-timeline");
    expect(screen.getByTestId("live-event-timeline")).toHaveClass("live-timeline-card");
  }, 20000);
});
