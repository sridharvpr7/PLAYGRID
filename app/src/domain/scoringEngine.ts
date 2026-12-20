import type {
  AggregatedPlayerStat,
  CardType,
  Fixture,
  KabaddiRulesConfig,
  MatchEvent,
  MatchLiveState,
  MatchPlayerStat,
  MatchUndoEntry,
  MatchUndoSnapshot,
  ScoreBreakdown,
  Team,
  TournamentSettings
} from "./models.ts";
import {
  getMatchRules,
  getTournamentRules,
  isSuperRaidPoints,
  normalizeKabaddiRules
} from "./rulesConfig.ts";
import { isPlayerSuspended, pauseHalfTimer, pauseRaidTimer, setMatchDuration } from "./timerEngine.ts";
import {
  isPlayerDisqualifiedForTournament,
  isTeamDisqualifiedForTournament
} from "./rosterEngine.ts";

export interface OperatorOverrideAudit {
  operatorName: string;
  reason: string;
}

function buildInitialPlayerStats(
  team: Team | null,
  teamSide: 1 | 2,
  tournamentId?: string,
  playersOnCourt = 7
): Record<string, MatchPlayerStat> {
  const stats: Record<string, MatchPlayerStat> = {};
  if (!team) return stats;
  let activeCourtAssigned = 0;
  team.players.forEach((p) => {
    const disqualified = isPlayerDisqualifiedForTournament(p, tournamentId);
    const putOnCourt = !disqualified && activeCourtAssigned < playersOnCourt;
    if (putOnCourt) activeCourtAssigned += 1;
    stats[p.id] = {
      playerId: p.id,
      teamSide,
      jnum: p.jnum,
      name: p.name,
      position: p.position,
      raidPoints: 0,
      defencePoints: 0,
      totalPoints: 0,
      onCourt: putOnCourt,
      out: false,
      suspendedUntilMs: null,
      disqualified,
      cards: { green: 0, yellow: 0, red: 0 }
    };
  });
  return stats;
}

function appendEvent(
  state: MatchLiveState,
  event: Omit<MatchEvent, "seq">
): MatchEvent[] {
  const nextSeq = (state.events[state.events.length - 1]?.seq ?? 0) + 1;
  return [...state.events, { ...event, seq: nextSeq }];
}

function ensureLiveState(fixture: Fixture): MatchLiveState {
  if (!fixture.liveState || fixture.status !== "Live") {
    throw new Error("Match must be Live to modify match state.");
  }
  return fixture.liveState;
}

export function startMatchLive(
  fixture: Fixture,
  team1: Team | null,
  team2: Team | null,
  nowMs: number,
  tournamentId?: string,
  tournamentSettings?: Partial<TournamentSettings>
): Fixture {
  if (fixture.status === "Completed") {
    throw new Error("Completed match cannot be started directly; reopen it first.");
  }
  if (fixture.status === "Abandoned") {
    throw new Error("Abandoned match cannot be started directly.");
  }
  if (
    fixture.team1Name.toLowerCase() === "bye" ||
    fixture.team2Name.toLowerCase() === "bye" ||
    fixture.team1Name === "TBD" ||
    fixture.team2Name === "TBD"
  ) {
    throw new Error("Both teams must be assigned before starting live match.");
  }
  if (
    (team1 && isTeamDisqualifiedForTournament(team1, tournamentId)) ||
    (team2 && isTeamDisqualifiedForTournament(team2, tournamentId))
  ) {
    throw new Error("Disqualified team cannot participate in future live matches.");
  }

  const existing = fixture.liveState;
  const rulesSnapshot: KabaddiRulesConfig = existing?.rulesSnapshot
    ? normalizeKabaddiRules(existing.rulesSnapshot, tournamentSettings?.maxPlayers ?? 12)
    : getTournamentRules(tournamentSettings);

  const disqualifiedIds = new Set<string>();
  for (const t of [team1, team2]) {
    if (!t) continue;
    for (const p of t.players) {
      if (isPlayerDisqualifiedForTournament(p, tournamentId)) {
        disqualifiedIds.add(p.id);
      }
    }
  }

  const rawPlayerStats =
    existing && Object.keys(existing.playerStats).length > 0
      ? existing.playerStats
      : {
          ...buildInitialPlayerStats(team1, 1, tournamentId, rulesSnapshot.playersOnCourt),
          ...buildInitialPlayerStats(team2, 2, tournamentId, rulesSnapshot.playersOnCourt)
        };

  // Sync disqualification flags only for non-completed matches being started/resumed
  const playerStats: Record<string, MatchPlayerStat> = {};
  for (const [pid, stat] of Object.entries(rawPlayerStats)) {
    const isDq = Boolean(stat.disqualified) || disqualifiedIds.has(pid);
    playerStats[pid] = isDq ? { ...stat, disqualified: true, onCourt: false } : stat;
  }

  const firstActive1 = Object.values(playerStats).find(
    (p) => p.teamSide === 1 && p.onCourt && !p.out && !p.disqualified && p.cards.red === 0
  );
  const firstActive2 = Object.values(playerStats).find(
    (p) => p.teamSide === 2 && p.onCourt && !p.out && !p.disqualified && p.cards.red === 0
  );

  const safeRaiderId =
    existing?.activeRaiderId &&
    playerStats[existing.activeRaiderId] &&
    !playerStats[existing.activeRaiderId]!.disqualified
      ? existing.activeRaiderId
      : firstActive1?.playerId ?? null;
  const safeDefenderId =
    existing?.activeDefenderId &&
    playerStats[existing.activeDefenderId] &&
    !playerStats[existing.activeDefenderId]!.disqualified
      ? existing.activeDefenderId
      : firstActive2?.playerId ?? null;

  const liveState: MatchLiveState = existing
    ? {
        ...existing,
        playerStats,
        raidingTeamSide: existing.raidingTeamSide ?? 1,
        activeRaiderId: safeRaiderId,
        activeDefenderId: safeDefenderId,
        raidNumber: existing.raidNumber ?? 1,
        bonusPoints1: existing.bonusPoints1 ?? 0,
        bonusPoints2: existing.bonusPoints2 ?? 0,
        undoStack: existing.undoStack ?? [],
        rulesSnapshot,
        events: appendEvent(existing, { timestampMs: nowMs, type: "match_start" })
      }
    : {
        liveScore: { r1: 0, d1: 0, a1: 0, e1: 0, r2: 0, d2: 0, a2: 0, e2: 0 },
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
        team1RaidAttempts: 0,
        team2RaidAttempts: 0,
        team1OutQueue: [],
        team2OutQueue: [],
        playerStats,
        raidingTeamSide: 1,
        activeRaiderId: firstActive1?.playerId ?? null,
        activeDefenderId: firstActive2?.playerId ?? null,
        raidNumber: 1,
        bonusPoints1: 0,
        bonusPoints2: 0,
        undoStack: [],
        rulesSnapshot,
        events: [{ seq: 1, timestampMs: nowMs, type: "match_start" }]
      };

  const nextTimer =
    fixture.timer.halfDurationSec > 0
      ? fixture.timer
      : setMatchDuration(
          fixture.timer,
          rulesSnapshot.halfDurationMin,
          rulesSnapshot.halfTimeBreakMin,
          rulesSnapshot.raidDurationSec
        );

  return {
    ...fixture,
    status: "Live",
    timer: nextTimer,
    liveState
  };
}

function reviveOneFromQueue(
  state: MatchLiveState,
  teamSide: 1 | 2,
  nowMs: number
): { state: MatchLiveState; revivedPlayerId: string | null } {
  const queueKey = teamSide === 1 ? "team1OutQueue" : "team2OutQueue";
  const queue = [...state[queueKey]];
  while (queue.length > 0) {
    const candidateId = queue.shift()!;
    const existingStat = state.playerStats[candidateId];
    // Red-carded players remain out for the rest of the match.
    if (existingStat && existingStat.cards.red > 0) {
      continue;
    }

    const nextStats = { ...state.playerStats };
    if (existingStat) {
      nextStats[candidateId] = {
        ...existingStat,
        out: false,
        onCourt: true
      };
    }

    const nextState: MatchLiveState = {
      ...state,
      [queueKey]: queue,
      playerStats: nextStats,
      events: appendEvent(state, {
        timestampMs: nowMs,
        type: "revival",
        teamSide,
        playerId: candidateId
      })
    };
    return { state: nextState, revivedPlayerId: candidateId };
  }

  return { state: { ...state, [queueKey]: queue }, revivedPlayerId: null };
}

export function applyRaidPoint(
  fixture: Fixture,
  teamSide: 1 | 2,
  playerId: string,
  delta: number,
  nowMs: number,
  options: { reviveOnPoint?: boolean } = { reviveOnPoint: true }
): { fixture: Fixture; revivedPlayerId: string | null } {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const stat = state.playerStats[playerId];
  if (!stat || stat.teamSide !== teamSide) {
    throw new Error("Player does not belong to this match team.");
  }
  if (delta > 0 && (stat.out || stat.disqualified || isPlayerSuspended(stat.suspendedUntilMs, nowMs))) {
    throw new Error("Out or suspended player cannot score.");
  }
  if (delta < 0 && stat.raidPoints <= 0) {
    return { fixture, revivedPlayerId: null };
  }

  const nextRaid = Math.max(0, stat.raidPoints + delta);
  const nextStat: MatchPlayerStat = {
    ...stat,
    raidPoints: nextRaid,
    totalPoints: nextRaid + stat.defencePoints
  };

  const scoreKey = teamSide === 1 ? "r1" : "r2";
  const attemptKey = teamSide === 1 ? "team1RaidAttempts" : "team2RaidAttempts";
  const emptyKey = teamSide === 1 ? "team1EmptyRaids" : "team2EmptyRaids";
  const dodKey = teamSide === 1 ? "team1DoOrDie" : "team2DoOrDie";

  let nextState: MatchLiveState = {
    ...state,
    liveScore: {
      ...state.liveScore,
      [scoreKey]: Math.max(0, state.liveScore[scoreKey] + delta)
    },
    [attemptKey]: Math.max(0, state[attemptKey] + (delta > 0 ? 1 : -1)),
    ...(delta > 0 ? { [emptyKey]: 0, [dodKey]: false } : {}),
    playerStats: {
      ...state.playerStats,
      [playerId]: nextStat
    },
    events: appendEvent(state, {
      timestampMs: nowMs,
      type: "raid_point",
      teamSide,
      playerId,
      delta
    })
  };

  let revivedPlayerId: string | null = null;
  if (delta > 0 && options.reviveOnPoint !== false && rules.enableRevival) {
    for (let c = 0; c < delta; c++) {
      const rev = reviveOneFromQueue(nextState, teamSide, nowMs);
      nextState = rev.state;
      if (rev.revivedPlayerId && !revivedPlayerId) {
        revivedPlayerId = rev.revivedPlayerId;
      }
    }
  }

  return {
    fixture: { ...fixture, liveState: nextState },
    revivedPlayerId
  };
}

export function applyDefencePoint(
  fixture: Fixture,
  teamSide: 1 | 2,
  playerId: string,
  delta: number,
  nowMs: number
): { fixture: Fixture; revivedPlayerId: string | null } {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const stat = state.playerStats[playerId];
  if (!stat || stat.teamSide !== teamSide) {
    throw new Error("Player does not belong to this match team.");
  }
  if (delta > 0 && (stat.out || stat.disqualified || isPlayerSuspended(stat.suspendedUntilMs, nowMs))) {
    throw new Error("Out or suspended player cannot score.");
  }
  if (delta < 0 && stat.defencePoints <= 0) {
    return { fixture, revivedPlayerId: null };
  }

  const nextDef = Math.max(0, stat.defencePoints + delta);
  const nextStat: MatchPlayerStat = {
    ...stat,
    defencePoints: nextDef,
    totalPoints: stat.raidPoints + nextDef
  };

  const scoreKey = teamSide === 1 ? "d1" : "d2";
  let nextState: MatchLiveState = {
    ...state,
    liveScore: {
      ...state.liveScore,
      [scoreKey]: Math.max(0, state.liveScore[scoreKey] + delta)
    },
    playerStats: {
      ...state.playerStats,
      [playerId]: nextStat
    },
    events: appendEvent(state, {
      timestampMs: nowMs,
      type: "defence_point",
      teamSide,
      playerId,
      delta
    })
  };

  let revivedPlayerId: string | null = null;
  if (delta > 0 && rules.enableRevival) {
    for (let c = 0; c < delta; c++) {
      const rev = reviveOneFromQueue(nextState, teamSide, nowMs);
      nextState = rev.state;
      if (rev.revivedPlayerId && !revivedPlayerId) {
        revivedPlayerId = rev.revivedPlayerId;
      }
    }
  }

  return {
    fixture: { ...fixture, liveState: nextState },
    revivedPlayerId
  };
}

export function applySuperTackle(
  fixture: Fixture,
  teamSide: 1 | 2,
  nowMs: number,
  playerId?: string
): { fixture: Fixture; revivedPlayerId: string | null } {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const stPoints = rules.superTacklePoints;
  const scoreKey = teamSide === 1 ? "d1" : "d2";
  const superKey = teamSide === 1 ? "superTackles1" : "superTackles2";

  const nextStats = { ...state.playerStats };
  if (playerId) {
    const stat = nextStats[playerId];
    if (!stat || stat.teamSide !== teamSide || stat.out || stat.disqualified || isPlayerSuspended(stat.suspendedUntilMs, nowMs)) {
      throw new Error("Invalid or inactive defender for Super Tackle.");
    }
    const nextDef = stat.defencePoints + stPoints;
    nextStats[playerId] = {
      ...stat,
      defencePoints: nextDef,
      totalPoints: stat.raidPoints + nextDef
    };
  }

  let nextState: MatchLiveState = {
    ...state,
    [superKey]: state[superKey] + 1,
    liveScore: {
      ...state.liveScore,
      [scoreKey]: state.liveScore[scoreKey] + stPoints
    },
    playerStats: nextStats,
    events: appendEvent(state, {
      timestampMs: nowMs,
      type: "super_tackle",
      teamSide,
      playerId,
      delta: stPoints
    })
  };

  let revivedPlayerId: string | null = null;
  if (rules.enableRevival) {
    const rev = reviveOneFromQueue(nextState, teamSide, nowMs);
    nextState = rev.state;
    revivedPlayerId = rev.revivedPlayerId;
  }

  return {
    fixture: { ...fixture, liveState: nextState },
    revivedPlayerId
  };
}

export function applyAllOut(
  fixture: Fixture,
  scoringTeamSide: 1 | 2,
  delta: 1 | -1,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const bonusPointsPerAllOut = rules.allOutBonusPoints;
  const bonusKey = scoringTeamSide === 1 ? "a1" : "a2";
  const nextBonus = Math.max(0, state.liveScore[bonusKey] + delta * bonusPointsPerAllOut);

  let nextStats = { ...state.playerStats };
  const oppSide: 1 | 2 = scoringTeamSide === 1 ? 2 : 1;
  const oppQueueKey = oppSide === 1 ? "team1OutQueue" : "team2OutQueue";
  let nextOppQueue = state[oppQueueKey];

  if (delta > 0 && nextOppQueue.length > 0) {
    for (const pid of nextOppQueue) {
      const pStat = nextStats[pid];
      if (
        pStat &&
        !pStat.disqualified &&
        pStat.cards.red === 0 &&
        !isPlayerSuspended(pStat.suspendedUntilMs, nowMs)
      ) {
        nextStats[pid] = { ...pStat, out: false, onCourt: true };
      }
    }
    nextOppQueue = [];
  }

  return {
    ...fixture,
    liveState: {
      ...state,
      liveScore: {
        ...state.liveScore,
        [bonusKey]: nextBonus
      },
      [oppQueueKey]: nextOppQueue,
      playerStats: nextStats,
      events: appendEvent(state, {
        timestampMs: nowMs,
        type: "all_out",
        teamSide: scoringTeamSide,
        delta: delta * bonusPointsPerAllOut
      })
    }
  };
}

export function applyTeamScoreDelta(
  fixture: Fixture,
  teamSide: 1 | 2,
  category: "r" | "d" | "e",
  delta: number,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const key = `${category}${teamSide}` as keyof MatchLiveState["liveScore"];
  return {
    ...fixture,
    liveState: {
      ...state,
      liveScore: {
        ...state.liveScore,
        [key]: Math.max(0, state.liveScore[key] + delta)
      },
      events: appendEvent(state, {
        timestampMs: nowMs,
        type: "extra_point",
        teamSide,
        delta
      })
    }
  };
}

export function applyEmptyRaid(
  fixture: Fixture,
  teamSide: 1 | 2,
  nowMs: number
): { fixture: Fixture; triggeredDoOrDie: boolean } {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const emptyKey = teamSide === 1 ? "team1EmptyRaids" : "team2EmptyRaids";
  const emptyTotalKey = teamSide === 1 ? "team1EmptyRaidsTotal" : "team2EmptyRaidsTotal";
  const dodKey = teamSide === 1 ? "team1DoOrDie" : "team2DoOrDie";
  const triggerKey = teamSide === 1 ? "team1DoOrDieTriggerCount" : "team2DoOrDieTriggerCount";

  if (rules.enableDoOrDie && state[dodKey]) {
    throw new Error("Team is already on a Do-or-Die raid; resolve Raid Point or Raid Out.");
  }

  const threshold = Math.max(1, rules.maxEmptyRaidsBeforeDoOrDie);
  const nextStreak = rules.enableDoOrDie ? Math.min(threshold, state[emptyKey] + 1) : state[emptyKey] + 1;
  const triggeredDoOrDie = rules.enableDoOrDie && nextStreak >= threshold;

  return {
    triggeredDoOrDie,
    fixture: {
      ...fixture,
      liveState: {
        ...state,
        [emptyKey]: nextStreak,
        [emptyTotalKey]: state[emptyTotalKey] + 1,
        [dodKey]: triggeredDoOrDie,
        [triggerKey]: triggeredDoOrDie ? state[triggerKey] + 1 : state[triggerKey],
        events: appendEvent(state, {
          timestampMs: nowMs,
          type: "empty_raid",
          teamSide
        })
      }
    }
  };
}

function markPlayerOutInState(
  state: MatchLiveState,
  teamSide: 1 | 2,
  playerId: string,
  enqueueForRevival = true
): MatchLiveState {
  const stat = state.playerStats[playerId];
  if (!stat || stat.teamSide !== teamSide || stat.out) return state;

  const queueKey = teamSide === 1 ? "team1OutQueue" : "team2OutQueue";
  const nextQueue =
    enqueueForRevival && !state[queueKey].includes(playerId)
      ? [...state[queueKey], playerId]
      : state[queueKey];

  return {
    ...state,
    [queueKey]: nextQueue,
    playerStats: {
      ...state.playerStats,
      [playerId]: {
        ...stat,
        out: true,
        onCourt: false
      }
    }
  };
}

export function markPlayerOut(
  fixture: Fixture,
  teamSide: 1 | 2,
  playerId: string,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const stat = state.playerStats[playerId];
  if (!stat || stat.teamSide !== teamSide) {
    throw new Error("Player not found in match.");
  }
  if (stat.out) {
    return fixture;
  }
  const nextState = markPlayerOutInState(state, teamSide, playerId, true);
  return {
    ...fixture,
    liveState: {
      ...nextState,
      events: appendEvent(nextState, {
        timestampMs: nowMs,
        type: "raid_point",
        teamSide,
        playerId,
        delta: 0,
        note: "player_out"
      })
    }
  };
}

export function applyDoOrDieFail(
  fixture: Fixture,
  raidingTeamSide: 1 | 2,
  raiderPlayerId: string,
  nowMs: number
): { fixture: Fixture; revivedOpponentId: string | null } {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  if (!rules.enableDoOrDie) {
    throw new Error("Do-or-Die rules are disabled in tournament configuration.");
  }
  const dodKey = raidingTeamSide === 1 ? "team1DoOrDie" : "team2DoOrDie";
  if (!state[dodKey]) {
    throw new Error("Do-or-Die Raid is not currently active for this team.");
  }

  const stat = state.playerStats[raiderPlayerId];
  if (!stat || stat.teamSide !== raidingTeamSide || !stat.onCourt || stat.out || stat.disqualified) {
    throw new Error("Select an active on-court raider from the raiding team.");
  }

  const oppSide: 1 | 2 = raidingTeamSide === 1 ? 2 : 1;
  const oppDefKey = oppSide === 1 ? "d1" : "d2";
  const emptyKey = raidingTeamSide === 1 ? "team1EmptyRaids" : "team2EmptyRaids";
  const failKey = raidingTeamSide === 1 ? "team1DoOrDieFailures" : "team2DoOrDieFailures";
  const dodFailPts = rules.tacklePointValue;

  let nextState = markPlayerOutInState(state, raidingTeamSide, raiderPlayerId);
  nextState = {
    ...nextState,
    [emptyKey]: 0,
    [dodKey]: false,
    [failKey]: [
      ...nextState[failKey],
      { playerId: stat.playerId, jnum: stat.jnum, name: stat.name }
    ],
    liveScore: {
      ...nextState.liveScore,
      [oppDefKey]: nextState.liveScore[oppDefKey] + dodFailPts
    },
    events: appendEvent(nextState, {
      timestampMs: nowMs,
      type: "dod_failed",
      teamSide: raidingTeamSide,
      playerId: raiderPlayerId,
      delta: dodFailPts
    })
  };

  let revivedOpponentId: string | null = null;
  if (rules.enableRevival) {
    const rev = reviveOneFromQueue(nextState, oppSide, nowMs);
    nextState = rev.state;
    revivedOpponentId = rev.revivedPlayerId;
  }

  return {
    fixture: { ...fixture, liveState: nextState },
    revivedOpponentId
  };
}

export function substitutePlayerInMatch(
  fixture: Fixture,
  teamSide: 1 | 2,
  outPlayerId: string,
  inPlayerId: string,
  nowMs: number,
  ineligiblePlayerIds?: Set<string>
): Fixture {
  const state = ensureLiveState(fixture);
  const outStat = state.playerStats[outPlayerId];
  const inStat = state.playerStats[inPlayerId];

  if (!outStat || !inStat || outStat.teamSide !== teamSide || inStat.teamSide !== teamSide) {
    throw new Error("Both substitution players must belong to the selected team.");
  }
  if (inStat.disqualified || ineligiblePlayerIds?.has(inPlayerId)) {
    throw new Error("Disqualified players cannot be added through substitution.");
  }
  if (!outStat.onCourt || outStat.out) {
    throw new Error("Outgoing player must currently be active on court.");
  }
  if (inStat.onCourt || inStat.out || inStat.cards.red > 0) {
    throw new Error("Incoming player must be an eligible bench player.");
  }
  if (isPlayerSuspended(outStat.suspendedUntilMs, nowMs) || isPlayerSuspended(inStat.suspendedUntilMs, nowMs)) {
    throw new Error("Suspended players cannot be substituted while suspension is active.");
  }

  return {
    ...fixture,
    liveState: {
      ...state,
      playerStats: {
        ...state.playerStats,
        [outPlayerId]: { ...outStat, onCourt: false },
        [inPlayerId]: { ...inStat, onCourt: true }
      },
      events: appendEvent(state, {
        timestampMs: nowMs,
        type: "substitution",
        teamSide,
        playerId: inPlayerId,
        note: `out:${outPlayerId}`
      })
    }
  };
}

export function giveCardInMatch(
  fixture: Fixture,
  teamSide: 1 | 2,
  playerId: string,
  cardType: CardType,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  if (!rules.enableCards) {
    throw new Error("Disciplinary cards are disabled by tournament rules.");
  }
  const stat = state.playerStats[playerId];
  if (!stat || stat.teamSide !== teamSide) {
    throw new Error("Player not found in match.");
  }

  const nextCards = {
    ...stat.cards,
    [cardType]: stat.cards[cardType] + 1
  };
  const suspDurationMs = Math.max(30, rules.yellowCardSuspensionSec) * 1000;
  const shouldYellowSuspend =
    cardType === "yellow" ||
    (cardType === "green" &&
      rules.greenCardBehavior === "two_greens_yellow" &&
      nextCards.green >= 2 &&
      nextCards.green % 2 === 0);

  let nextLiveScore = state.liveScore;
  if (cardType === "green" && rules.greenCardBehavior === "deduct_point_1") {
    const oppExtraKey = teamSide === 1 ? "e2" : "e1";
    nextLiveScore = {
      ...state.liveScore,
      [oppExtraKey]: state.liveScore[oppExtraKey] + 1
    };
  }

  let nextState: MatchLiveState = {
    ...state,
    liveScore: nextLiveScore,
    playerStats: {
      ...state.playerStats,
      [playerId]: {
        ...stat,
        cards: nextCards,
        suspendedUntilMs: shouldYellowSuspend ? nowMs + suspDurationMs : stat.suspendedUntilMs
      }
    },
    events: appendEvent(state, {
      timestampMs: nowMs,
      type: "card",
      teamSide,
      playerId,
      note:
        cardType === "green" && rules.greenCardBehavior === "deduct_point_1"
          ? "green (Opp +1 Penalty)"
          : cardType === "green" && shouldYellowSuspend
            ? `green (2nd Green -> ${rules.yellowCardSuspensionSec}s Susp)`
            : cardType
    })
  };

  if (cardType === "red") {
    // When permanent red card is active, exclude from revival queue; otherwise keep in queue.
    nextState = markPlayerOutInState(nextState, teamSide, playerId, !rules.redCardPermanentSuspension);
  }

  return { ...fixture, liveState: nextState };
}

export function useTeamTimeout(
  fixture: Fixture,
  teamSide: 1 | 2
): Fixture {
  const state = ensureLiveState(fixture);
  const key = teamSide === 1 ? "team1TimeoutsLeft" : "team2TimeoutsLeft";
  if (state[key] <= 0) {
    throw new Error(`Team ${teamSide} has no timeouts remaining.`);
  }
  return {
    ...fixture,
    liveState: {
      ...state,
      [key]: state[key] - 1
    }
  };
}

export function useOfficialTimeout(fixture: Fixture): Fixture {
  const state = ensureLiveState(fixture);
  return {
    ...fixture,
    liveState: {
      ...state,
      officialTimeouts: state.officialTimeouts + 1
    }
  };
}

export function clearTeamMatchData(
  fixture: Fixture,
  teamSide: 1 | 2,
  teamObj: Team | null,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const nextStats: Record<string, MatchPlayerStat> = {};
  for (const [id, st] of Object.entries(state.playerStats)) {
    if (st.teamSide !== teamSide) {
      nextStats[id] = st;
    }
  }
  Object.assign(nextStats, buildInitialPlayerStats(teamObj, teamSide));

  const ls = state.liveScore;
  const clearedLiveScore =
    teamSide === 1
      ? { ...ls, r1: 0, d1: 0, a1: 0, e1: 0 }
      : { ...ls, r2: 0, d2: 0, a2: 0, e2: 0 };

  return {
    ...fixture,
    liveState: {
      ...state,
      liveScore: clearedLiveScore,
      ...(teamSide === 1
        ? {
            superTackles1: 0,
            team1TimeoutsLeft: 1,
            team1EmptyRaids: 0,
            team1EmptyRaidsTotal: 0,
            team1DoOrDie: false,
            team1DoOrDieTriggerCount: 0,
            team1DoOrDieFailures: [],
            team1RaidAttempts: 0,
            team1OutQueue: []
          }
        : {
            superTackles2: 0,
            team2TimeoutsLeft: 1,
            team2EmptyRaids: 0,
            team2EmptyRaidsTotal: 0,
            team2DoOrDie: false,
            team2DoOrDieTriggerCount: 0,
            team2DoOrDieFailures: [],
            team2RaidAttempts: 0,
            team2OutQueue: []
          }),
      playerStats: nextStats,
      events: appendEvent(state, {
        timestampMs: nowMs,
        type: "clear_team",
        teamSide
      })
    }
  };
}

export function completeMatch(fixture: Fixture, nowMs: number): Fixture {
  const state = ensureLiveState(fixture);
  const { r1, d1, a1, e1, r2, d2, a2, e2 } = state.liveScore;
  const score1 = r1 + d1 + a1 + e1;
  const score2 = r2 + d2 + a2 + e2;

  const breakdown: ScoreBreakdown = {
    team1: { raid: r1, defence: d1, allout: a1, extra: e1 },
    team2: { raid: r2, defence: d2, allout: a2, extra: e2 }
  };

  const winnerTeamName =
    score1 > score2 ? fixture.team1Name : score2 > score1 ? fixture.team2Name : null;

  return {
    ...fixture,
    status: "Completed",
    score1,
    score2,
    winnerTeamName,
    breakdown,
    liveState: {
      ...state,
      events: appendEvent(state, {
        timestampMs: nowMs,
        type: "match_complete"
      })
    },
    timer: {
      ...fixture.timer,
      status: "completed",
      lastStartedEpochMs: null,
      breakStartedEpochMs: null,
      raidRunning: false,
      raidStartedEpochMs: null
    },
    completedAt: new Date(nowMs).toISOString()
  };
}

export function reopenMatch(
  fixture: Fixture,
  allFixtures: Fixture[],
  nowMs: number
): Fixture {
  if (fixture.status !== "Completed") {
    throw new Error("Match is not completed yet.");
  }

  if (fixture.format === "knockout" && fixture.nextFixtureId) {
    const nextMatch = allFixtures.find((f) => f.id === fixture.nextFixtureId);
    if (nextMatch && nextMatch.status !== "Upcoming" && nextMatch.status !== "Abandoned") {
      throw new Error(
        `Cannot reopen this knockout match because downstream match (${nextMatch.roundLabel}) has already started or completed.`
      );
    }
  }

  const nextLiveState: MatchLiveState | null = fixture.liveState
    ? {
        ...fixture.liveState,
        events: appendEvent(fixture.liveState, {
          timestampMs: nowMs,
          type: "match_reopen"
        })
      }
    : null;

  return {
    ...fixture,
    status: "Live",
    score1: null,
    score2: null,
    winnerTeamName: null,
    breakdown: null,
    completedAt: null,
    liveState: nextLiveState,
    timer: {
      ...fixture.timer,
      status: fixture.timer.halfDurationSec > 0 ? "paused" : "idle"
    }
  };
}

/**
 * Reopens a completed match within the fixture list and clears any unstarted
 * downstream knockout bracket slot so stale winners never remain propagated.
 */
export function reopenMatchInFixtures(
  fixtures: Fixture[],
  fixtureId: string,
  nowMs: number
): Fixture[] {
  const target = fixtures.find((f) => f.id === fixtureId);
  if (!target) {
    throw new Error("Fixture not found.");
  }

  const reopened = reopenMatch(target, fixtures, nowMs);

  return fixtures.map((f) => {
    if (f.id === reopened.id) return reopened;
    if (
      target.format === "knockout" &&
      target.nextFixtureId === f.id &&
      target.nextSlot
    ) {
      return target.nextSlot === 1
        ? { ...f, team1Id: null, team1Name: "TBD" }
        : { ...f, team2Id: null, team2Name: "TBD" };
    }
    return f;
  });
}

/**
 * Computes cumulative tournament player stats across all fixtures without
 * mutating teams or losing other matches' points when one match is reopened.
 */
export function aggregatePlayerTournamentStats(
  teams: Team[],
  fixtures: Fixture[]
): AggregatedPlayerStat[] {
  const map = new Map<string, AggregatedPlayerStat>();

  for (const team of teams) {
    for (const player of team.players) {
      map.set(player.id, {
        playerId: player.id,
        teamId: team.id,
        teamName: team.name,
        name: player.name,
        jnum: player.jnum,
        position: player.position,
        captain: player.captain,
        raidPoints: 0,
        defencePoints: 0,
        totalPoints: 0
      });
    }
  }

  for (const fixture of fixtures) {
    if (fixture.status === "Upcoming" || fixture.status === "Abandoned" || !fixture.liveState) {
      continue;
    }
    for (const stat of Object.values(fixture.liveState.playerStats)) {
      const target = map.get(stat.playerId);
      if (!target) continue;
      target.raidPoints += stat.raidPoints;
      target.defencePoints += stat.defencePoints;
      target.totalPoints += stat.totalPoints;
    }
  }

  return Array.from(map.values());
}

const MAX_UNDO_HISTORY = 100;

function captureUndoSnapshot(state: MatchLiveState): MatchUndoSnapshot {
  const clonedPlayerStats: Record<string, MatchPlayerStat> = {};
  for (const [id, p] of Object.entries(state.playerStats)) {
    clonedPlayerStats[id] = { ...p, cards: { ...p.cards } };
  }
  return {
    liveScore: { ...state.liveScore },
    superTackles1: state.superTackles1,
    superTackles2: state.superTackles2,
    officialTimeouts: state.officialTimeouts,
    team1TimeoutsLeft: state.team1TimeoutsLeft,
    team2TimeoutsLeft: state.team2TimeoutsLeft,
    team1EmptyRaids: state.team1EmptyRaids,
    team2EmptyRaids: state.team2EmptyRaids,
    team1EmptyRaidsTotal: state.team1EmptyRaidsTotal,
    team2EmptyRaidsTotal: state.team2EmptyRaidsTotal,
    team1DoOrDie: state.team1DoOrDie,
    team2DoOrDie: state.team2DoOrDie,
    team1DoOrDieTriggerCount: state.team1DoOrDieTriggerCount,
    team2DoOrDieTriggerCount: state.team2DoOrDieTriggerCount,
    team1DoOrDieFailures: state.team1DoOrDieFailures.map((f) => ({ ...f })),
    team2DoOrDieFailures: state.team2DoOrDieFailures.map((f) => ({ ...f })),
    team1RaidAttempts: state.team1RaidAttempts,
    team2RaidAttempts: state.team2RaidAttempts,
    team1OutQueue: [...state.team1OutQueue],
    team2OutQueue: [...state.team2OutQueue],
    playerStats: clonedPlayerStats,
    eventsLength: state.events.length,
    raidingTeamSide: state.raidingTeamSide,
    activeRaiderId: state.activeRaiderId,
    activeDefenderId: state.activeDefenderId,
    raidNumber: state.raidNumber,
    bonusPoints1: state.bonusPoints1,
    bonusPoints2: state.bonusPoints2
  };
}

function attachUndoEntry(
  fixture: Fixture,
  prevSnapshot: MatchUndoSnapshot,
  actionType: MatchEvent["type"],
  label: string,
  timestampMs: number
): Fixture {
  if (!fixture.liveState) return fixture;
  const prevStack = fixture.liveState.undoStack ?? [];
  const nextEntry: MatchUndoEntry = {
    actionType,
    label,
    timestampMs,
    snapshot: prevSnapshot
  };
  const nextStack = [...prevStack, nextEntry].slice(-MAX_UNDO_HISTORY);
  return {
    ...fixture,
    liveState: {
      ...fixture.liveState,
      undoStack: nextStack
    }
  };
}

export function getActiveOnCourtPlayers(
  state: MatchLiveState,
  teamSide: 1 | 2,
  nowMs: number
): MatchPlayerStat[] {
  return Object.values(state.playerStats).filter(
    (p) =>
      p.teamSide === teamSide &&
      p.onCourt &&
      !p.out &&
      !p.disqualified &&
      p.cards.red === 0 &&
      !isPlayerSuspended(p.suspendedUntilMs, nowMs)
  );
}

export function getLiveScoreTotals(fixture: Fixture): { score1: number; score2: number } {
  if (fixture.liveState) {
    const { r1, d1, a1, e1, r2, d2, a2, e2 } = fixture.liveState.liveScore;
    return { score1: r1 + d1 + a1 + e1, score2: r2 + d2 + a2 + e2 };
  }
  return { score1: fixture.score1 ?? 0, score2: fixture.score2 ?? 0 };
}

export function isBonusEligible(
  fixture: Fixture,
  defendingSide: 1 | 2,
  nowMs: number
): { eligible: boolean; activeDefenders: number; minRequired: number; enabled: boolean } {
  const rules = getMatchRules(fixture);
  if (!fixture.liveState) {
    return {
      eligible: false,
      activeDefenders: 0,
      minRequired: rules.bonusMinDefenders,
      enabled: rules.enableBonus
    };
  }
  const activeDefenders = getActiveOnCourtPlayers(fixture.liveState, defendingSide, nowMs).length;
  return {
    eligible: rules.enableBonus && activeDefenders >= rules.bonusMinDefenders,
    activeDefenders,
    minRequired: rules.bonusMinDefenders,
    enabled: rules.enableBonus
  };
}

export function isSuperTackleEligible(
  fixture: Fixture,
  defendingSide: 1 | 2,
  nowMs: number
): { eligible: boolean; activeDefenders: number; maxAllowed: number; enabled: boolean } {
  const rules = getMatchRules(fixture);
  if (!fixture.liveState) {
    return {
      eligible: false,
      activeDefenders: 0,
      maxAllowed: rules.superTackleMaxDefenders,
      enabled: rules.enableSuperTackle
    };
  }
  const activeDefenders = getActiveOnCourtPlayers(fixture.liveState, defendingSide, nowMs).length;
  return {
    eligible:
      rules.enableSuperTackle &&
      activeDefenders >= 1 &&
      activeDefenders <= rules.superTackleMaxDefenders,
    activeDefenders,
    maxAllowed: rules.superTackleMaxDefenders,
    enabled: rules.enableSuperTackle
  };
}

export function isAllOutEligible(
  fixture: Fixture,
  targetOutSide: 1 | 2,
  nowMs: number
): { eligible: boolean; activePlayers: number; enabled: boolean } {
  const rules = getMatchRules(fixture);
  if (!fixture.liveState) {
    return { eligible: false, activePlayers: 0, enabled: rules.enableAllOut };
  }
  const activePlayers = getActiveOnCourtPlayers(fixture.liveState, targetOutSide, nowMs).length;
  return {
    eligible: rules.enableAllOut && activePlayers === 0,
    activePlayers,
    enabled: rules.enableAllOut
  };
}

function advanceTurnState(state: MatchLiveState, prevRaidingSide: 1 | 2): MatchLiveState {
  const nextSide: 1 | 2 = prevRaidingSide === 1 ? 2 : 1;
  return {
    ...state,
    raidingTeamSide: nextSide,
    raidNumber: (state.raidNumber ?? 1) + 1
  };
}

export function setLiveMatchSelection(
  fixture: Fixture,
  updates: {
    raidingTeamSide?: 1 | 2;
    activeRaiderId?: string | null;
    activeDefenderId?: string | null;
  }
): Fixture {
  const state = ensureLiveState(fixture);
  if (updates.activeRaiderId && state.playerStats[updates.activeRaiderId]?.disqualified) {
    throw new Error("Disqualified players cannot be selected as active raider.");
  }
  if (updates.activeDefenderId && state.playerStats[updates.activeDefenderId]?.disqualified) {
    throw new Error("Disqualified players cannot be selected as active defender.");
  }
  return {
    ...fixture,
    liveState: {
      ...state,
      ...(updates.raidingTeamSide !== undefined ? { raidingTeamSide: updates.raidingTeamSide } : {}),
      ...(updates.activeRaiderId !== undefined ? { activeRaiderId: updates.activeRaiderId } : {}),
      ...(updates.activeDefenderId !== undefined ? { activeDefenderId: updates.activeDefenderId } : {})
    }
  };
}

function validateAndAuthorizeBonus(
  fixture: Fixture,
  defendingSide: 1 | 2,
  nowMs: number,
  bonusOverride?: OperatorOverrideAudit
): { usedOverride: boolean; audit?: OperatorOverrideAudit } {
  const rules = getMatchRules(fixture);
  const check = isBonusEligible(fixture, defendingSide, nowMs);
  if (check.eligible) {
    return { usedOverride: false };
  }
  const baseError = !check.enabled
    ? "Bonus points are disabled in the match rules."
    : `Bonus point requires at least ${check.minRequired} active defenders on court (currently ${check.activeDefenders}).`;

  if (!rules.allowOperatorOverrides) {
    throw new Error(baseError);
  }
  const opName = (bonusOverride?.operatorName ?? "").trim();
  const reason = (bonusOverride?.reason ?? "").trim();
  if (!opName || !reason) {
    throw new Error(
      `${baseError} Operator name and override reason are required to apply a rules override.`
    );
  }
  return {
    usedOverride: true,
    audit: { operatorName: opName, reason }
  };
}

/**
 * Executes a validated raid score event (eliminated defenders + optional bonus point),
 * revives from raiding team out queue, updates active players & turn, and stores an Undo snapshot.
 */
export function executeSuccessfulRaid(
  fixture: Fixture,
  params: {
    raidingSide: 1 | 2;
    raiderId: string;
    eliminatedDefenderIds: string[];
    bonusPoint?: boolean;
    bonusOverride?: OperatorOverrideAudit;
    nowMs: number;
  }
): {
  fixture: Fixture;
  pointsAwarded: number;
  revivedIds: string[];
  shouldCheckAllOut: boolean;
} {
  const {
    raidingSide,
    raiderId,
    eliminatedDefenderIds,
    bonusPoint = false,
    bonusOverride,
    nowMs
  } = params;
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const defendingSide: 1 | 2 = raidingSide === 1 ? 2 : 1;

  const raider = state.playerStats[raiderId];
  if (!raider || raider.teamSide !== raidingSide) {
    throw new Error("Select a valid raider from the raiding team.");
  }
  if (raider.disqualified || !raider.onCourt || raider.out || raider.cards.red > 0 || isPlayerSuspended(raider.suspendedUntilMs, nowMs)) {
    throw new Error("Selected raider is not active on court.");
  }

  const uniqueEliminated = Array.from(new Set(eliminatedDefenderIds));
  if (uniqueEliminated.length === 0 && !bonusPoint) {
    throw new Error("Select at least one tackled/touched defender or award a Bonus point.");
  }

  for (const defId of uniqueEliminated) {
    const def = state.playerStats[defId];
    if (!def || def.teamSide !== defendingSide || !def.onCourt || def.out || def.disqualified || def.cards.red > 0) {
      throw new Error("All eliminated defenders must currently be active on court.");
    }
  }

  const bonusAuth = bonusPoint
    ? validateAndAuthorizeBonus(fixture, defendingSide, nowMs, bonusOverride)
    : { usedOverride: false };

  const snapshot = captureUndoSnapshot(state);
  let nextFix = fixture;
  const revivedIds: string[] = [];
  const touchVal = rules.touchPointValue;

  for (const defId of uniqueEliminated) {
    const rRes = applyRaidPoint(nextFix, raidingSide, raiderId, touchVal, nowMs, {
      reviveOnPoint: rules.enableRevival
    });
    nextFix = rRes.fixture;
    if (rRes.revivedPlayerId) revivedIds.push(rRes.revivedPlayerId);
    nextFix = {
      ...nextFix,
      liveState: markPlayerOutInState(nextFix.liveState!, defendingSide, defId, true)
    };
  }

  if (bonusPoint) {
    nextFix = awardBonusInternal(
      nextFix,
      raidingSide,
      raiderId,
      nowMs,
      revivedIds,
      bonusAuth.audit
    );
  }

  nextFix = {
    ...nextFix,
    liveState: advanceTurnState(nextFix.liveState!, raidingSide)
  };

  const bonusVal = bonusPoint ? rules.bonusPointValue : 0;
  const totalPts = uniqueEliminated.length * touchVal + bonusVal;
  const isSuper = isSuperRaidPoints(totalPts, rules);
  const label = `${raider.name} ${isSuper ? "Super Raid" : "Raid"} +${totalPts}${bonusPoint ? " (incl. Bonus)" : ""}`;
  nextFix = attachUndoEntry(nextFix, snapshot, "raid_point", label, nowMs);

  const remainingDefenders = getActiveOnCourtPlayers(nextFix.liveState!, defendingSide, nowMs).length;
  return {
    fixture: nextFix,
    pointsAwarded: totalPts,
    revivedIds,
    shouldCheckAllOut: remainingDefenders === 0
  };
}

function awardBonusInternal(
  fixture: Fixture,
  raidingSide: 1 | 2,
  raiderId: string,
  nowMs: number,
  revivedCollector?: string[],
  overrideAudit?: OperatorOverrideAudit
): Fixture {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const bonusPts = rules.bonusPointValue;
  const stat = state.playerStats[raiderId]!;
  const scoreKey = raidingSide === 1 ? "r1" : "r2";
  const bonusKey = raidingSide === 1 ? "bonusPoints1" : "bonusPoints2";
  const emptyKey = raidingSide === 1 ? "team1EmptyRaids" : "team2EmptyRaids";
  const dodKey = raidingSide === 1 ? "team1DoOrDie" : "team2DoOrDie";
  const attemptKey = raidingSide === 1 ? "team1RaidAttempts" : "team2RaidAttempts";

  const nextRaidPts = stat.raidPoints + bonusPts;
  let nextEvents = appendEvent(state, {
    timestampMs: nowMs,
    type: "bonus_point",
    teamSide: raidingSide,
    playerId: raiderId,
    delta: bonusPts,
    ...(overrideAudit
      ? {
          note: `Bonus Override (+${bonusPts})`,
          overrideBy: overrideAudit.operatorName,
          overrideReason: overrideAudit.reason
        }
      : {})
  });
  let nextState: MatchLiveState = {
    ...state,
    liveScore: {
      ...state.liveScore,
      [scoreKey]: state.liveScore[scoreKey] + bonusPts
    },
    [bonusKey]: (state[bonusKey] ?? 0) + bonusPts,
    [attemptKey]: state[attemptKey] + 1,
    [emptyKey]: 0,
    [dodKey]: false,
    playerStats: {
      ...state.playerStats,
      [raiderId]: {
        ...stat,
        raidPoints: nextRaidPts,
        totalPoints: nextRaidPts + stat.defencePoints
      }
    },
    events: nextEvents
  };

  if (overrideAudit) {
    nextState = {
      ...nextState,
      events: appendEvent(nextState, {
        timestampMs: nowMs,
        type: "operator_override",
        teamSide: raidingSide,
        playerId: raiderId,
        delta: bonusPts,
        overrideBy: overrideAudit.operatorName,
        overrideReason: overrideAudit.reason,
        note: `Bonus override by ${overrideAudit.operatorName}: ${overrideAudit.reason}`
      })
    };
  }

  if (rules.enableRevival) {
    for (let c = 0; c < bonusPts; c++) {
      const rev = reviveOneFromQueue(nextState, raidingSide, nowMs);
      nextState = rev.state;
      if (rev.revivedPlayerId && revivedCollector) {
        revivedCollector.push(rev.revivedPlayerId);
      }
    }
  }

  return { ...fixture, liveState: nextState };
}

export function executeBonusPoint(
  fixture: Fixture,
  raidingSide: 1 | 2,
  raiderId: string,
  nowMs: number,
  options?: { advanceTurn?: boolean; bonusOverride?: OperatorOverrideAudit }
): { fixture: Fixture; revivedId: string | null } {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const defendingSide: 1 | 2 = raidingSide === 1 ? 2 : 1;
  const raider = state.playerStats[raiderId];
  if (!raider || raider.teamSide !== raidingSide) {
    throw new Error("Select a valid raider from the raiding team.");
  }
  if (raider.disqualified || !raider.onCourt || raider.out || raider.cards.red > 0 || isPlayerSuspended(raider.suspendedUntilMs, nowMs)) {
    throw new Error("Selected raider is not active on court.");
  }
  const auth = validateAndAuthorizeBonus(fixture, defendingSide, nowMs, options?.bonusOverride);

  const snapshot = captureUndoSnapshot(state);
  const revived: string[] = [];
  let nextFix = awardBonusInternal(fixture, raidingSide, raiderId, nowMs, revived, auth.audit);
  if (options?.advanceTurn !== false) {
    nextFix = {
      ...nextFix,
      liveState: advanceTurnState(nextFix.liveState!, raidingSide)
    };
  }
  nextFix = attachUndoEntry(
    nextFix,
    snapshot,
    "bonus_point",
    `${raider.name} Bonus +${rules.bonusPointValue}${auth.usedOverride ? " (Override)" : ""}`,
    nowMs
  );
  return { fixture: nextFix, revivedId: revived[0] ?? null };
}

export function executeTackleOut(
  fixture: Fixture,
  params: {
    defendingSide: 1 | 2;
    defenderId: string;
    tackledRaiderId: string;
    superTackle?: boolean;
    raiderEarnedBonus?: boolean;
    bonusOverride?: OperatorOverrideAudit;
    nowMs: number;
  }
): {
  fixture: Fixture;
  pointsAwarded: number;
  revivedDefenderId: string | null;
  shouldCheckAllOut: boolean;
} {
  const {
    defendingSide,
    defenderId,
    tackledRaiderId,
    superTackle = false,
    raiderEarnedBonus = false,
    bonusOverride,
    nowMs
  } = params;
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  const raidingSide: 1 | 2 = defendingSide === 1 ? 2 : 1;

  const defender = state.playerStats[defenderId];
  if (!defender || defender.teamSide !== defendingSide || !defender.onCourt || defender.out || defender.disqualified || defender.cards.red > 0 || isPlayerSuspended(defender.suspendedUntilMs, nowMs)) {
    throw new Error("Select an active on-court defender.");
  }
  const raider = state.playerStats[tackledRaiderId];
  if (!raider || raider.teamSide !== raidingSide || !raider.onCourt || raider.out || raider.disqualified || raider.cards.red > 0 || isPlayerSuspended(raider.suspendedUntilMs, nowMs)) {
    throw new Error("Selected raider is not active on court.");
  }

  if (superTackle) {
    const stCheck = isSuperTackleEligible(fixture, defendingSide, nowMs);
    if (!stCheck.eligible) {
      throw new Error(
        !stCheck.enabled
          ? "Super Tackle is disabled in match rules."
          : `Super Tackle is only valid when 1–${stCheck.maxAllowed} defenders are active on court (currently ${stCheck.activeDefenders}).`
      );
    }
  }

  const bonusAuth = raiderEarnedBonus
    ? validateAndAuthorizeBonus(fixture, defendingSide, nowMs, bonusOverride)
    : { usedOverride: false };

  const snapshot = captureUndoSnapshot(state);
  let workingFix = fixture;
  if (raiderEarnedBonus) {
    // Award independent Bonus BEFORE tackling raider out — bonus is not cancelled by subsequent tackle!
    workingFix = awardBonusInternal(
      workingFix,
      raidingSide,
      tackledRaiderId,
      nowMs,
      undefined,
      bonusAuth.audit
    );
  }

  const tacklePts = rules.tacklePointValue;
  const stPts = rules.superTacklePoints;
  const tackRes = superTackle
    ? applySuperTackle(workingFix, defendingSide, nowMs, defenderId)
    : applyDefencePoint(workingFix, defendingSide, defenderId, tacklePts, nowMs);

  let nextState = markPlayerOutInState(tackRes.fixture.liveState!, raidingSide, tackledRaiderId, true);
  // Tackling the raider resolves any active Do-or-Die streak on the raiding side
  const emptyKey = raidingSide === 1 ? "team1EmptyRaids" : "team2EmptyRaids";
  const dodKey = raidingSide === 1 ? "team1DoOrDie" : "team2DoOrDie";
  nextState = advanceTurnState(
    { ...nextState, [emptyKey]: 0, [dodKey]: false },
    raidingSide
  );

  let nextFix: Fixture = { ...tackRes.fixture, liveState: nextState };
  const pts = superTackle ? stPts : tacklePts;
  nextFix = attachUndoEntry(
    nextFix,
    snapshot,
    superTackle ? "super_tackle" : "defence_point",
    `${defender.name} ${superTackle ? `Super Tackle +${stPts}` : `Tackle +${tacklePts}`} (${raider.name} Out${raiderEarnedBonus ? ` + Bonus +${rules.bonusPointValue}` : ""})`,
    nowMs
  );

  const remainingRaiders = getActiveOnCourtPlayers(nextFix.liveState!, raidingSide, nowMs).length;
  return {
    fixture: nextFix,
    pointsAwarded: pts,
    revivedDefenderId: tackRes.revivedPlayerId,
    shouldCheckAllOut: remainingRaiders === 0
  };
}

export function executeEmptyRaid(
  fixture: Fixture,
  raidingSide: 1 | 2,
  nowMs: number
): { fixture: Fixture; triggeredDoOrDie: boolean } {
  const state = ensureLiveState(fixture);
  const snapshot = captureUndoSnapshot(state);
  const res = applyEmptyRaid(fixture, raidingSide, nowMs);
  const nextFix: Fixture = {
    ...res.fixture,
    liveState: advanceTurnState(res.fixture.liveState!, raidingSide)
  };
  return {
    triggeredDoOrDie: res.triggeredDoOrDie,
    fixture: attachUndoEntry(
      nextFix,
      snapshot,
      "empty_raid",
      res.triggeredDoOrDie ? "Empty Raid (Do-or-Die Armed)" : "Empty Raid",
      nowMs
    )
  };
}

export function executeDoOrDieFail(
  fixture: Fixture,
  raidingSide: 1 | 2,
  raiderId: string,
  nowMs: number
): { fixture: Fixture; revivedOpponentId: string | null; shouldCheckAllOut: boolean } {
  const state = ensureLiveState(fixture);
  const snapshot = captureUndoSnapshot(state);
  const res = applyDoOrDieFail(fixture, raidingSide, raiderId, nowMs);
  let nextFix: Fixture = {
    ...res.fixture,
    liveState: advanceTurnState(res.fixture.liveState!, raidingSide)
  };
  nextFix = attachUndoEntry(nextFix, snapshot, "dod_failed", "Do-or-Die Raid Failed", nowMs);
  const rem = getActiveOnCourtPlayers(nextFix.liveState!, raidingSide, nowMs).length;
  return {
    fixture: nextFix,
    revivedOpponentId: res.revivedOpponentId,
    shouldCheckAllOut: rem === 0
  };
}

export function executeAllOut(
  fixture: Fixture,
  scoringTeamSide: 1 | 2,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  if (!rules.enableAllOut) {
    throw new Error("All-Out bonus points are disabled in tournament rules.");
  }
  const oppSide: 1 | 2 = scoringTeamSide === 1 ? 2 : 1;
  const check = isAllOutEligible(fixture, oppSide, nowMs);
  if (!check.eligible) {
    throw new Error(
      `All-Out can only be awarded when opposing team has 0 active players on court (currently ${check.activePlayers}).`
    );
  }
  const snapshot = captureUndoSnapshot(state);
  const nextFix = applyAllOut(fixture, scoringTeamSide, 1, nowMs);
  return attachUndoEntry(
    nextFix,
    snapshot,
    "all_out",
    `All-Out +${rules.allOutBonusPoints} & Team Revival`,
    nowMs
  );
}

export function executeExtraOrPenaltyPoint(
  fixture: Fixture,
  teamSide: 1 | 2,
  delta: number,
  reasonLabel: string,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const rules = getMatchRules(fixture);
  if (!rules.enableTechnicalPoints) {
    throw new Error("Technical/Extra points are disabled by tournament rules.");
  }
  const key = teamSide === 1 ? "e1" : "e2";
  if (state.liveScore[key] + delta < 0) {
    throw new Error("Extra/penalty points cannot go below 0.");
  }
  const snapshot = captureUndoSnapshot(state);
  const nextFix = applyTeamScoreDelta(fixture, teamSide, "e", delta, nowMs);
  return attachUndoEntry(nextFix, snapshot, "extra_point", reasonLabel, nowMs);
}

export function updateMatchRulesSnapshot(
  fixture: Fixture,
  nextRules: KabaddiRulesConfig,
  operatorName: string,
  reason: string,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const cleanOp = operatorName.trim();
  const cleanReason = reason.trim();
  if (!cleanOp || !cleanReason) {
    throw new Error("Operator name and reason are required to update live match rules.");
  }
  const normalized = normalizeKabaddiRules(nextRules);
  return {
    ...fixture,
    liveState: {
      ...state,
      rulesSnapshot: normalized,
      events: appendEvent(state, {
        timestampMs: nowMs,
        type: "rules_update",
        overrideBy: cleanOp,
        overrideReason: cleanReason,
        note: `Match rules updated by ${cleanOp}: ${cleanReason}`
      })
    }
  };
}

export function executeSubstitution(
  fixture: Fixture,
  teamSide: 1 | 2,
  outPlayerId: string,
  inPlayerId: string,
  nowMs: number,
  ineligiblePlayerIds?: Set<string>
): Fixture {
  const state = ensureLiveState(fixture);
  const snapshot = captureUndoSnapshot(state);
  const nextFix = substitutePlayerInMatch(
    fixture,
    teamSide,
    outPlayerId,
    inPlayerId,
    nowMs,
    ineligiblePlayerIds
  );
  const inName = nextFix.liveState!.playerStats[inPlayerId]?.name ?? "Sub";
  const outName = nextFix.liveState!.playerStats[outPlayerId]?.name ?? "Out";
  return attachUndoEntry(nextFix, snapshot, "substitution", `Sub: ${inName} in for ${outName}`, nowMs);
}

export function executeGiveCard(
  fixture: Fixture,
  teamSide: 1 | 2,
  playerId: string,
  cardType: CardType,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const snapshot = captureUndoSnapshot(state);
  const nextFix = giveCardInMatch(fixture, teamSide, playerId, cardType, nowMs);
  const pName = nextFix.liveState!.playerStats[playerId]?.name ?? "Player";
  return attachUndoEntry(
    nextFix,
    snapshot,
    "card",
    `${cardType.toUpperCase()} card -> ${pName}`,
    nowMs
  );
}

export function executeTeamTimeout(
  fixture: Fixture,
  teamSide: 1 | 2,
  nowMs: number
): Fixture {
  const state = ensureLiveState(fixture);
  const snapshot = captureUndoSnapshot(state);
  const afterTimeout = useTeamTimeout(fixture, teamSide);
  const teamName = teamSide === 1 ? fixture.team1Name : fixture.team2Name;
  const pausedHalf = pauseHalfTimer(afterTimeout.timer, nowMs);
  const pausedBoth = pauseRaidTimer(pausedHalf, nowMs);
  const nextFix: Fixture = {
    ...afterTimeout,
    timer: pausedBoth,
    liveState: {
      ...afterTimeout.liveState!,
      events: appendEvent(afterTimeout.liveState!, {
        timestampMs: nowMs,
        type: "timeout",
        teamSide,
        note: `Team Timeout (${teamName})`
      })
    }
  };
  return attachUndoEntry(nextFix, snapshot, "timeout", `Team Timeout (${teamName})`, nowMs);
}

export function executeOfficialTimeout(fixture: Fixture, nowMs: number): Fixture {
  const state = ensureLiveState(fixture);
  const snapshot = captureUndoSnapshot(state);
  const afterTimeout = useOfficialTimeout(fixture);
  const pausedHalf = pauseHalfTimer(afterTimeout.timer, nowMs);
  const pausedBoth = pauseRaidTimer(pausedHalf, nowMs);
  const nextFix: Fixture = {
    ...afterTimeout,
    timer: pausedBoth,
    liveState: {
      ...afterTimeout.liveState!,
      events: appendEvent(afterTimeout.liveState!, {
        timestampMs: nowMs,
        type: "timeout",
        note: "Official Timeout"
      })
    }
  };
  return attachUndoEntry(nextFix, snapshot, "timeout", "Official Timeout", nowMs);
}

/**
 * Reverses the most recent live scoring/roster/card/timeout action, restoring
 * exact pre-action scores, player statistics, queues, and event history.
 */
export function undoLastMatchAction(fixture: Fixture): {
  fixture: Fixture;
  undoneLabel: string;
} {
  if (fixture.status === "Completed") {
    throw new Error("Completed match cannot be undone; reopen the match first.");
  }
  const state = ensureLiveState(fixture);
  const stack = state.undoStack ?? [];
  if (stack.length === 0) {
    throw new Error("No live actions available to undo.");
  }

  const lastEntry = stack[stack.length - 1]!;
  const snap = lastEntry.snapshot;
  const remainingStack = stack.slice(0, -1);

  return {
    undoneLabel: lastEntry.label,
    fixture: {
      ...fixture,
      liveState: {
        liveScore: { ...snap.liveScore },
        superTackles1: snap.superTackles1,
        superTackles2: snap.superTackles2,
        officialTimeouts: snap.officialTimeouts,
        team1TimeoutsLeft: snap.team1TimeoutsLeft,
        team2TimeoutsLeft: snap.team2TimeoutsLeft,
        team1EmptyRaids: snap.team1EmptyRaids,
        team2EmptyRaids: snap.team2EmptyRaids,
        team1EmptyRaidsTotal: snap.team1EmptyRaidsTotal,
        team2EmptyRaidsTotal: snap.team2EmptyRaidsTotal,
        team1DoOrDie: snap.team1DoOrDie,
        team2DoOrDie: snap.team2DoOrDie,
        team1DoOrDieTriggerCount: snap.team1DoOrDieTriggerCount,
        team2DoOrDieTriggerCount: snap.team2DoOrDieTriggerCount,
        team1DoOrDieFailures: snap.team1DoOrDieFailures.map((f) => ({ ...f })),
        team2DoOrDieFailures: snap.team2DoOrDieFailures.map((f) => ({ ...f })),
        team1RaidAttempts: snap.team1RaidAttempts,
        team2RaidAttempts: snap.team2RaidAttempts,
        team1OutQueue: [...snap.team1OutQueue],
        team2OutQueue: [...snap.team2OutQueue],
        playerStats: snap.playerStats,
        events: state.events.slice(0, snap.eventsLength),
        raidingTeamSide: snap.raidingTeamSide,
        activeRaiderId: snap.activeRaiderId,
        activeDefenderId: snap.activeDefenderId,
        raidNumber: snap.raidNumber,
        bonusPoints1: snap.bonusPoints1,
        bonusPoints2: snap.bonusPoints2,
        undoStack: remainingStack,
        ...(state.rulesSnapshot ? { rulesSnapshot: state.rulesSnapshot } : {})
      }
    }
  };
}
