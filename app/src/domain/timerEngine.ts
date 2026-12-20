import type { MatchLiveState, MatchTimerState } from "./models.ts";

export function getConfiguredRaidDuration(timer: MatchTimerState): number {
  const sec = timer.raidDurationSec;
  return sec && Number.isFinite(sec) && sec > 0 ? Math.round(sec) : 30;
}

export function setMatchDuration(
  timer: MatchTimerState,
  halfMinutes: number,
  breakMinutes = 5,
  raidSeconds?: number
): MatchTimerState {
  if (!Number.isFinite(halfMinutes) || halfMinutes <= 0) {
    throw new Error("Half duration must be greater than 0 minutes.");
  }
  const cleanBreak = Number.isFinite(breakMinutes) && breakMinutes > 0 ? breakMinutes : 5;
  const cleanRaid =
    raidSeconds !== undefined && Number.isFinite(raidSeconds) && raidSeconds > 0
      ? Math.round(raidSeconds)
      : getConfiguredRaidDuration(timer);
  const halfDurationSec = Math.round(halfMinutes * 60);

  return {
    ...timer,
    halfDurationSec,
    breakDurationSec: Math.round(cleanBreak * 60),
    half: timer.half || 1,
    remainingSec: halfDurationSec,
    status: "idle",
    lastStartedEpochMs: null,
    raidDurationSec: cleanRaid,
    raidRemainingSec: cleanRaid,
    raidRunning: false,
    raidStartedEpochMs: null
  };
}

export function setRaidDuration(
  timer: MatchTimerState,
  raidSeconds: number
): MatchTimerState {
  if (!Number.isFinite(raidSeconds) || raidSeconds <= 0) {
    throw new Error("Raid duration must be greater than 0 seconds.");
  }
  const cleanRaid = Math.round(raidSeconds);
  return {
    ...timer,
    raidDurationSec: cleanRaid,
    raidRemainingSec: cleanRaid,
    raidRunning: false,
    raidStartedEpochMs: null
  };
}

export function getHalfRemainingSeconds(timer: MatchTimerState, nowMs: number): number {
  if (timer.status !== "running" || timer.lastStartedEpochMs === null) {
    return Math.max(0, timer.remainingSec);
  }
  const elapsedSec = Math.max(0, Math.floor((nowMs - timer.lastStartedEpochMs) / 1000));
  return Math.max(0, timer.remainingSec - elapsedSec);
}

export function getBreakRemainingSeconds(timer: MatchTimerState, nowMs: number): number {
  if (timer.status !== "break" || timer.breakStartedEpochMs === null) {
    return Math.max(0, timer.breakRemainingSec);
  }
  const elapsedSec = Math.max(0, Math.floor((nowMs - timer.breakStartedEpochMs) / 1000));
  return Math.max(0, timer.breakRemainingSec - elapsedSec);
}

export function getRaidRemainingSeconds(timer: MatchTimerState, nowMs: number): number {
  if (!timer.raidRunning || timer.raidStartedEpochMs === null) {
    return Math.max(0, timer.raidRemainingSec);
  }
  const elapsedSec = Math.max(0, Math.floor((nowMs - timer.raidStartedEpochMs) / 1000));
  return Math.max(0, timer.raidRemainingSec - elapsedSec);
}

export function startHalfTimer(timer: MatchTimerState, nowMs: number): MatchTimerState {
  if (timer.halfDurationSec <= 0) {
    throw new Error("Match duration must be set before starting timer.");
  }
  if (timer.status === "break") {
    throw new Error("Cannot start half timer while a break is active.");
  }
  if (timer.status === "completed") {
    throw new Error("Match timer is already completed.");
  }
  const remaining = timer.remainingSec > 0 ? timer.remainingSec : timer.halfDurationSec;
  return {
    ...timer,
    remainingSec: remaining,
    status: "running",
    lastStartedEpochMs: nowMs
  };
}

export function pauseHalfTimer(timer: MatchTimerState, nowMs: number): MatchTimerState {
  if (timer.status !== "running") return timer;
  return {
    ...timer,
    remainingSec: getHalfRemainingSeconds(timer, nowMs),
    status: "paused",
    lastStartedEpochMs: null
  };
}

export function resumeHalfTimer(timer: MatchTimerState, nowMs: number): MatchTimerState {
  if (timer.status === "break") {
    throw new Error("Cannot resume match timer during an active break.");
  }
  if (timer.halfDurationSec <= 0 || timer.status === "completed") return timer;
  return {
    ...timer,
    status: "running",
    lastStartedEpochMs: nowMs
  };
}

export function resetHalfTimer(timer: MatchTimerState): MatchTimerState {
  if (timer.halfDurationSec <= 0) {
    throw new Error("Match duration must be set before resetting timer.");
  }
  return {
    ...timer,
    remainingSec: timer.halfDurationSec,
    status: "paused",
    lastStartedEpochMs: null,
    breakRemainingSec: 0,
    breakLabel: "",
    breakNextAction: null,
    breakStartedEpochMs: null
  };
}

export function addExtraMinutes(timer: MatchTimerState, extraMinutes: number, nowMs: number): MatchTimerState {
  if (!Number.isFinite(extraMinutes) || extraMinutes <= 0) return timer;
  const currentRem = getHalfRemainingSeconds(timer, nowMs);
  return {
    ...timer,
    remainingSec: currentRem + Math.round(extraMinutes * 60),
    lastStartedEpochMs: timer.status === "running" ? nowMs : null
  };
}

export function startBreakTimer(
  timer: MatchTimerState,
  durationSec: number,
  label: string,
  nextAction: "half2" | "resume",
  nowMs: number
): MatchTimerState {
  const paused = pauseHalfTimer(timer, nowMs);
  return {
    ...paused,
    status: "break",
    breakRemainingSec: Math.max(1, Math.round(durationSec)),
    breakLabel: label,
    breakNextAction: nextAction,
    breakStartedEpochMs: nowMs
  };
}

export function finishBreakTimer(timer: MatchTimerState, nowMs: number): MatchTimerState {
  if (timer.status !== "break") return timer;
  const action = timer.breakNextAction;
  const base: MatchTimerState = {
    ...timer,
    breakRemainingSec: 0,
    breakLabel: "",
    breakNextAction: null,
    breakStartedEpochMs: null
  };

  if (action === "half2") {
    return {
      ...base,
      half: 2,
      remainingSec: timer.halfDurationSec,
      status: "paused",
      lastStartedEpochMs: null
    };
  }

  return {
    ...base,
    status: "running",
    lastStartedEpochMs: nowMs
  };
}

export interface TimerTickOutcome {
  timer: MatchTimerState;
  transition: "none" | "half_time_break" | "match_time_expired" | "break_finished";
  raidExpired?: boolean;
}

/**
 * Evaluates timer state against wall-clock `nowMs`. Safe across app restarts/reloads.
 */
export function evaluateTimerTick(timer: MatchTimerState, nowMs: number): TimerTickOutcome {
  let nextTimer = timer;
  let transition: TimerTickOutcome["transition"] = "none";
  let raidExpired = false;

  if (nextTimer.raidRunning && getRaidRemainingSeconds(nextTimer, nowMs) <= 0) {
    nextTimer = {
      ...nextTimer,
      raidRemainingSec: 0,
      raidRunning: false,
      raidStartedEpochMs: null
    };
    raidExpired = true;
  }

  if (nextTimer.status === "running") {
    const rem = getHalfRemainingSeconds(nextTimer, nowMs);
    if (rem <= 0) {
      if (nextTimer.half === 1) {
        const next = startBreakTimer(
          { ...nextTimer, remainingSec: 0, status: "paused", lastStartedEpochMs: null },
          nextTimer.breakDurationSec || 300,
          "Half-Time Break",
          "half2",
          nowMs
        );
        return { timer: next, transition: "half_time_break", raidExpired };
      }
      return {
        timer: {
          ...nextTimer,
          remainingSec: 0,
          status: "completed",
          lastStartedEpochMs: null,
          raidRunning: false,
          raidStartedEpochMs: null
        },
        transition: "match_time_expired",
        raidExpired
      };
    }
  }

  if (nextTimer.status === "break") {
    const breakRem = getBreakRemainingSeconds(nextTimer, nowMs);
    if (breakRem <= 0) {
      transition = "break_finished";
      nextTimer = finishBreakTimer(nextTimer, nowMs);
    }
  }

  return { timer: nextTimer, transition, raidExpired };
}

export function startRaidTimer(
  timer: MatchTimerState,
  nowMs: number,
  durationSec?: number
): MatchTimerState {
  const configured =
    durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec)
      : getConfiguredRaidDuration(timer);
  return {
    ...timer,
    raidDurationSec: configured,
    raidRemainingSec: configured,
    raidRunning: true,
    raidStartedEpochMs: nowMs
  };
}

export function pauseRaidTimer(timer: MatchTimerState, nowMs: number): MatchTimerState {
  if (!timer.raidRunning) return timer;
  return {
    ...timer,
    raidRemainingSec: getRaidRemainingSeconds(timer, nowMs),
    raidRunning: false,
    raidStartedEpochMs: null
  };
}

export function resumeRaidTimer(timer: MatchTimerState, nowMs: number): MatchTimerState {
  if (timer.raidRunning) return timer;
  const remaining =
    timer.raidRemainingSec > 0 ? timer.raidRemainingSec : getConfiguredRaidDuration(timer);
  return {
    ...timer,
    raidRemainingSec: remaining,
    raidRunning: true,
    raidStartedEpochMs: nowMs
  };
}

export function resetRaidTimer(
  timer: MatchTimerState,
  durationSec?: number
): MatchTimerState {
  const configured =
    durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec)
      : getConfiguredRaidDuration(timer);
  return {
    ...timer,
    raidDurationSec: configured,
    raidRemainingSec: configured,
    raidRunning: false,
    raidStartedEpochMs: null
  };
}

export function isPlayerSuspended(
  suspendedUntilMs: number | null,
  nowMs: number
): boolean {
  return suspendedUntilMs !== null && suspendedUntilMs > nowMs;
}

export function clearExpiredSuspensions(
  liveState: MatchLiveState,
  nowMs: number
): MatchLiveState {
  let changed = false;
  const nextStats: MatchLiveState["playerStats"] = {};
  for (const [id, stat] of Object.entries(liveState.playerStats)) {
    if (stat.suspendedUntilMs !== null && stat.suspendedUntilMs <= nowMs) {
      changed = true;
      nextStats[id] = { ...stat, suspendedUntilMs: null };
    } else {
      nextStats[id] = stat;
    }
  }
  return changed ? { ...liveState, playerStats: nextStats } : liveState;
}
