import { describe, expect, it } from "vitest";
import {
  addExtraMinutes,
  clearExpiredSuspensions,
  evaluateTimerTick,
  finishBreakTimer,
  getBreakRemainingSeconds,
  getHalfRemainingSeconds,
  getRaidRemainingSeconds,
  pauseHalfTimer,
  pauseRaidTimer,
  resetRaidTimer,
  resumeHalfTimer,
  resumeRaidTimer,
  setMatchDuration,
  startHalfTimer,
  startRaidTimer
} from "../../src/domain/timerEngine.ts";
import { startMatchLive, giveCardInMatch } from "../../src/domain/scoringEngine.ts";
import { createDefaultTimerState } from "../../src/domain/validation.ts";
import type { Fixture, Team } from "../../src/domain/models.ts";

describe("timerEngine (wall-clock persistence & recovery)", () => {
  it("recovers elapsed time after simulated page reload, transitions Half 1 -> Break -> Half 2 -> Completed", () => {
    let timer = setMatchDuration(createDefaultTimerState(), 1, 1); // 60s half, 60s break
    timer = startHalfTimer(timer, 10_000);

    // Simulate reload 25 seconds later (35s left)
    const reloaded = JSON.parse(JSON.stringify(timer));
    expect(getHalfRemainingSeconds(reloaded, 35_000)).toBe(35);

    // Pause, add 1 minute (+60s -> 95s), resume
    let paused = pauseHalfTimer(reloaded, 35_000);
    expect(paused.remainingSec).toBe(35);
    paused = addExtraMinutes(paused, 1, 35_000);
    expect(paused.remainingSec).toBe(95);
    let resumed = resumeHalfTimer(paused, 40_000);

    // Expire Half 1 at 40_000 + 95_000 = 135_000
    const tick1 = evaluateTimerTick(resumed, 135_000);
    expect(tick1.transition).toBe("half_time_break");
    expect(tick1.timer.status).toBe("break");
    expect(getBreakRemainingSeconds(tick1.timer, 155_000)).toBe(40);

    // Skip or finish break -> Half 2 ready (60s)
    const half2Ready = finishBreakTimer(tick1.timer, 155_000);
    expect(half2Ready.half).toBe(2);
    expect(half2Ready.remainingSec).toBe(60);

    const half2Running = startHalfTimer(half2Ready, 160_000);
    const tick2 = evaluateTimerTick(half2Running, 220_000);
    expect(tick2.transition).toBe("match_time_expired");
    expect(tick2.timer.status).toBe("completed");
    expect(tick2.timer.remainingSec).toBe(0);
  });

  it("tracks 30s raid clock and clears expired yellow-card suspensions on reload", () => {
    let timer = startRaidTimer(createDefaultTimerState(), 1_000);
    expect(getRaidRemainingSeconds(timer, 11_000)).toBe(20);
    const after31s = evaluateTimerTick(timer, 32_000);
    expect(after31s.timer.raidRunning).toBe(false);
    expect(after31s.timer.raidRemainingSec).toBe(0);

    const t1: Team = {
      id: "t1",
      name: "A",
      players: [
        {
          id: "p1",
          name: "Player",
          jnum: "1",
          age: 20,
          dob: "",
          heightCm: 170,
          weightKg: 70,
          contact: "9876543210",
          position: "raider",
          place: "",
          captain: true,
          vicecaptain: false
        }
      ]
    };
    const t2: Team = { id: "t2", name: "B", players: [] };
    const baseFix: Fixture = {
      id: "f1",
      format: "roundrobin",
      roundNumber: 1,
      roundLabel: "Round 1",
      team1Id: "t1",
      team2Id: "t2",
      team1Name: "A",
      team2Name: "B",
      status: "Upcoming",
      score1: null,
      score2: null,
      winnerTeamName: null,
      breakdown: null,
      liveState: null,
      timer: createDefaultTimerState(),
      completedAt: null
    };
    let live = startMatchLive(baseFix, t1, t2, 1000);
    live = giveCardInMatch(live, 1, "p1", "yellow", 5_000);
    const cleared = clearExpiredSuspensions(live.liveState!, 125_001);
    expect(cleared.playerStats["p1"]?.suspendedUntilMs).toBeNull();
  });

  it("supports standard raid timer start, pause, resume, reset, and single automatic expiry without altering match clock", () => {
    let timer = setMatchDuration(createDefaultTimerState(), 20, 5, 30);
    timer = startHalfTimer(timer, 10_000);
    timer = startRaidTimer(timer, 10_000);

    // Pause at 12s elapsed -> 18s left
    timer = pauseRaidTimer(timer, 22_000);
    expect(getRaidRemainingSeconds(timer, 22_000)).toBe(18);
    expect(timer.raidRunning).toBe(false);

    // Resume at t=25_000 -> counts down smoothly to 0s at 43_000
    const resumed = resumeRaidTimer(timer, 25_000);
    expect(getRaidRemainingSeconds(resumed, 30_000)).toBe(13);
    expect(getHalfRemainingSeconds(resumed, 30_000)).toBe(1180);

    const expired = evaluateTimerTick(resumed, 43_000);
    expect(expired.raidExpired).toBe(true);
    expect(expired.timer.raidRunning).toBe(false);
    expect(expired.timer.raidRemainingSec).toBe(0);

    // Already expired -> does not fire twice
    expect(evaluateTimerTick(expired.timer, 44_000).raidExpired).toBe(false);

    // Reset restores configured 30s raid clock
    const reset = resetRaidTimer(expired.timer);
    expect(reset.raidRemainingSec).toBe(30);
    expect(reset.raidRunning).toBe(false);
  });
});
