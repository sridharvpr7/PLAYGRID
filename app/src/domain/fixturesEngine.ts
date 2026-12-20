import type {
  DisqualifiedTeamPolicy,
  Fixture,
  FixtureFormat,
  FixtureStage,
  MatchStatus,
  Team
} from "./models.ts";
import { isTeamDisqualifiedForTournament, setTeamDisqualifiedState } from "./rosterEngine.ts";
import { completeMatch, reopenMatchInFixtures } from "./scoringEngine.ts";
import {
  FIXTURE_STAGES,
  createDefaultTimerState,
  isValidIsoDateString,
  isValidTime24String,
  makeDeterministicId
} from "./validation.ts";

export interface CustomFixtureInput {
  team1Id: string;
  team2Id: string;
  matchDate: string;
  matchTime: string;
  venue: string;
  court: string;
  matchNumber: string;
  stage: FixtureStage;
  roundLabel: string;
  notes: string;
}

export type CustomFixtureFieldErrors = Partial<
  Record<keyof CustomFixtureInput | "general", string>
>;

export interface FixtureFilterCriteria {
  search: string;
  status: string;
  round: string;
  date: string;
  stage: string;
}

export function generateRoundRobinFixtures(teams: Team[]): Fixture[] {
  if (teams.length < 2) {
    throw new Error("Minimum 2 teams are required to generate fixtures.");
  }

  const slots: Array<Team | null> = [...teams];
  if (slots.length % 2 !== 0) {
    slots.push(null); // BYE sentinel
  }

  const totalRounds = slots.length - 1;
  const half = slots.length / 2;
  const fixtures: Fixture[] = [];

  for (let round = 0; round < totalRounds; round++) {
    for (let i = 0; i < half; i++) {
      const team1 = slots[i] ?? null;
      const team2 = slots[slots.length - 1 - i] ?? null;
      if (team1 && team2) {
        fixtures.push({
          id: makeDeterministicId("rr", `${round + 1}:${team1.id}:${team2.id}`),
          format: "roundrobin",
          roundNumber: round + 1,
          roundLabel: `Round ${round + 1}`,
          stage: "League",
          team1Id: team1.id,
          team2Id: team2.id,
          team1Name: team1.name,
          team2Name: team2.name,
          status: "Upcoming",
          score1: null,
          score2: null,
          winnerTeamName: null,
          breakdown: null,
          liveState: null,
          timer: createDefaultTimerState(),
          completedAt: null
        });
      }
    }

    const fixed = slots[0] ?? null;
    const rest = slots.slice(1);
    const popped = rest.pop();
    if (popped !== undefined) {
      rest.unshift(popped);
    }
    slots.splice(0, slots.length, fixed, ...rest);
  }

  return fixtures;
}

function getKnockoutRoundLabel(roundNumber: number, totalRounds: number): string {
  const remainingFromEnd = totalRounds - roundNumber;
  if (remainingFromEnd === 0) return "Final";
  if (remainingFromEnd === 1) return "Semi-Final";
  if (remainingFromEnd === 2) return "Quarter-Final";
  return `Knockout Round ${roundNumber}`;
}

export function generateKnockoutBracket(
  teams: Team[],
  shuffleFn?: (items: Team[]) => Team[]
): Fixture[] {
  if (teams.length < 2) {
    throw new Error("Minimum 2 teams are required to generate knockout fixtures.");
  }

  const ordered = shuffleFn
    ? shuffleFn([...teams])
    : [...teams].sort(() => Math.random() - 0.5);

  let bracketSize = 2;
  while (bracketSize < ordered.length) {
    bracketSize *= 2;
  }

  const totalRounds = Math.log2(bracketSize);
  const firstRoundPairs = bracketSize / 2;

  const roundMatches: Fixture[][] = [];
  for (let r = 1; r <= totalRounds; r++) {
    const countInRound = bracketSize / Math.pow(2, r);
    const roundList: Fixture[] = [];
    for (let slot = 0; slot < countInRound; slot++) {
      const label = getKnockoutRoundLabel(r, totalRounds);
      roundList.push({
        id: makeDeterministicId("ko", `r${r}:s${slot}:${ordered.map((t) => t.id).join(",")}`),
        format: "knockout",
        roundNumber: r,
        roundLabel: label,
        bracketSlot: slot,
        nextFixtureId: null,
        nextSlot: null,
        team1Id: null,
        team2Id: null,
        team1Name: "TBD",
        team2Name: "TBD",
        status: "Upcoming",
        score1: null,
        score2: null,
        winnerTeamName: null,
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: null
      });
    }
    roundMatches.push(roundList);
  }

  // Link every match in round r to its parent match in round r+1
  for (let r = 0; r < totalRounds - 1; r++) {
    const current = roundMatches[r]!;
    const next = roundMatches[r + 1]!;
    current.forEach((m, idx) => {
      const parent = next[Math.floor(idx / 2)]!;
      m.nextFixtureId = parent.id;
      m.nextSlot = idx % 2 === 0 ? 1 : 2;
    });
  }

  // Seed Round 1 without any BYE-vs-BYE pairs; auto-advance teams paired with BYE.
  const r1 = roundMatches[0]!;
  const skipIndices = new Set<number>();

  for (let pairIdx = 0; pairIdx < firstRoundPairs; pairIdx++) {
    const t1 = ordered[pairIdx] ?? null;
    const t2 = ordered[firstRoundPairs + pairIdx] ?? null;
    const match = r1[pairIdx]!;

    if (t1 && t2) {
      match.team1Id = t1.id;
      match.team1Name = t1.name;
      match.team2Id = t2.id;
      match.team2Name = t2.name;
    } else if (t1 && !t2) {
      skipIndices.add(pairIdx);
      if (match.nextFixtureId && match.nextSlot) {
        const nextRound = roundMatches[1]!;
        const parent = nextRound.find((p) => p.id === match.nextFixtureId);
        if (parent) {
          if (match.nextSlot === 1) {
            parent.team1Id = t1.id;
            parent.team1Name = t1.name;
          } else {
            parent.team2Id = t1.id;
            parent.team2Name = t1.name;
          }
        }
      }
    }
  }

  const playableRound1 = r1.filter((_, idx) => !skipIndices.has(idx));
  return [playableRound1, ...roundMatches.slice(1)].flat();
}

export function propagateKnockoutWinner(
  fixtures: Fixture[],
  completedFixtureId: string,
  teams: Team[]
): Fixture[] {
  const completed = fixtures.find((f) => f.id === completedFixtureId);
  if (!completed || completed.format !== "knockout" || completed.status !== "Completed") {
    return fixtures;
  }
  if (!completed.nextFixtureId || !completed.nextSlot) {
    return fixtures;
  }
  if (!completed.winnerTeamName) {
    throw new Error("Knockout match ended in a draw; resolve tie-breaker winner before advancing.");
  }

  const winnerTeam = teams.find((t) => t.name === completed.winnerTeamName) ?? null;
  if (winnerTeam && isTeamDisqualifiedForTournament(winnerTeam)) {
    throw new Error(
      `Disqualified team "${winnerTeam.name}" cannot advance through knockout bracket rounds.`
    );
  }

  return fixtures.map((f) => {
    if (f.id !== completed.nextFixtureId) return f;
    if (completed.nextSlot === 1) {
      return {
        ...f,
        team1Id: winnerTeam?.id ?? null,
        team1Name: completed.winnerTeamName!
      };
    }
    return {
      ...f,
      team2Id: winnerTeam?.id ?? null,
      team2Name: completed.winnerTeamName!
    };
  });
}

export function syncKnockoutBracket(fixtures: Fixture[], teams: Team[]): Fixture[] {
  let next = [...fixtures];
  const sortedCompleted = next
    .filter((f) => f.format === "knockout" && f.status === "Completed" && Boolean(f.winnerTeamName))
    .sort((a, b) => a.roundNumber - b.roundNumber);

  for (const item of sortedCompleted) {
    next = propagateKnockoutWinner(next, item.id, teams);
  }
  return next;
}

export function hasProtectedMatchRecords(fixtures: Fixture[]): boolean {
  return fixtures.some(
    (f) =>
      f.status === "Completed" ||
      f.status === "Live" ||
      f.liveState !== null ||
      f.score1 !== null ||
      f.score2 !== null
  );
}

/**
 * Safely generates auto Round-Robin or Knockout fixtures without duplicating existing
 * schedule modes or silently erasing Live/Completed match records. Preserves custom fixtures.
 */
export function generateScheduleSafely(
  existingFixtures: Fixture[],
  teams: Team[],
  mode: FixtureFormat,
  options?: {
    replaceExisting?: boolean;
    shuffleFn?: (items: Team[]) => Team[];
  }
):
  | { ok: true; fixtures: Fixture[]; generatedCount: number }
  | { ok: false; reason: "validation" | "duplicate" | "protected"; error: string } {
  if (teams.length < 2) {
    return {
      ok: false,
      reason: "validation",
      error: "Minimum 2 teams are required to generate fixtures."
    };
  }

  const existingAutoForMode = existingFixtures.filter(
    (f) => f.format === mode && !f.isCustom
  );

  if (existingAutoForMode.length > 0) {
    if (hasProtectedMatchRecords(existingAutoForMode)) {
      return {
        ok: false,
        reason: "protected",
        error: `Cannot regenerate ${mode === "roundrobin" ? "Round Robin" : "Knockout"} fixtures because Live or Completed match records exist.`
      };
    }
    if (!options?.replaceExisting) {
      return {
        ok: false,
        reason: "duplicate",
        error: `${mode === "roundrobin" ? "Round Robin" : "Knockout"} fixtures already exist. Confirm replacement to regenerate without creating duplicates.`
      };
    }
  }

  const preserved = existingFixtures.filter(
    (f) => !(f.format === mode && !f.isCustom)
  );
  const usedIds = new Set(preserved.map((f) => f.id));

  const rawGenerated =
    mode === "roundrobin"
      ? generateRoundRobinFixtures(teams)
      : generateKnockoutBracket(teams, options?.shuffleFn);

  // Remap generated IDs only if they collide with preserved custom/other-format IDs.
  const idRemap = new Map<string, string>();
  const uniqued = rawGenerated.map((fix, idx) => {
    let candidate = fix.id;
    let salt = 1;
    while (usedIds.has(candidate)) {
      candidate = makeDeterministicId(mode === "roundrobin" ? "rr" : "ko", `${fix.id}:${idx}:${salt}`);
      salt += 1;
    }
    usedIds.add(candidate);
    if (candidate !== fix.id) {
      idRemap.set(fix.id, candidate);
    }
    return candidate === fix.id ? fix : { ...fix, id: candidate };
  });

  const finalGenerated =
    idRemap.size === 0
      ? uniqued
      : uniqued.map((fix) => ({
          ...fix,
          nextFixtureId: fix.nextFixtureId ? (idRemap.get(fix.nextFixtureId) ?? fix.nextFixtureId) : fix.nextFixtureId
        }));

  const combined =
    mode === "roundrobin"
      ? [...finalGenerated, ...preserved]
      : [...preserved, ...finalGenerated];

  return { ok: true, fixtures: combined, generatedCount: finalGenerated.length };
}

function getEffectiveStage(fixture: Fixture): FixtureStage {
  if (fixture.stage) return fixture.stage;
  if (fixture.format === "knockout") {
    const label = fixture.roundLabel.toLowerCase();
    if (label.includes("quarter")) return "Quarter-final";
    if (label.includes("semi")) return "Semi-final";
    if (label.includes("final")) return "Final";
    return "Custom";
  }
  return "League";
}

function mapStageToFormatAndRound(
  stage: FixtureStage,
  roundLabel: string
): { format: FixtureFormat; roundNumber: number } {
  if (stage === "Quarter-final") return { format: "knockout", roundNumber: 1 };
  if (stage === "Semi-final") return { format: "knockout", roundNumber: 2 };
  if (stage === "Final") return { format: "knockout", roundNumber: 3 };
  const numMatch = roundLabel.match(/\d+/);
  return {
    format: "roundrobin",
    roundNumber: numMatch ? Math.max(1, Number(numMatch[0])) : 1
  };
}

function normalizedPairKey(teamAId: string | null, teamAName: string, teamBId: string | null, teamBName: string): string {
  const a = (teamAId || teamAName.trim().toLowerCase());
  const b = (teamBId || teamBName.trim().toLowerCase());
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

function generateUniqueFixtureId(seed: string, existingFixtures: Fixture[]): string {
  const used = new Set(existingFixtures.map((f) => f.id));
  let candidate = makeDeterministicId("fixc", seed);
  let counter = 1;
  while (used.has(candidate)) {
    candidate = makeDeterministicId("fixc", `${seed}:${counter}`);
    counter += 1;
  }
  return candidate;
}

export function validateCustomFixtureForm(
  teams: Team[],
  existingFixtures: Fixture[],
  input: CustomFixtureInput,
  options?: { editFixtureId?: string }
): {
  ok: true;
  errors: CustomFixtureFieldErrors;
  team1: Team;
  team2: Team;
  sanitized: CustomFixtureInput;
} | {
  ok: false;
  errors: CustomFixtureFieldErrors;
} {
  const errors: CustomFixtureFieldErrors = {};
  const editTarget = options?.editFixtureId
    ? existingFixtures.find((f) => f.id === options.editFixtureId)
    : undefined;

  if (options?.editFixtureId && !editTarget) {
    errors.general = "Target fixture no longer exists.";
    return { ok: false, errors };
  }

  const team1 = teams.find((t) => t.id === input.team1Id);
  const team2 = teams.find((t) => t.id === input.team2Id);

  if (!team1) {
    errors.team1Id = "Select a valid Team A.";
  } else if (
    isTeamDisqualifiedForTournament(team1) &&
    (!editTarget || editTarget.status === "Upcoming")
  ) {
    errors.team1Id = `${team1.name} is disqualified and cannot be scheduled in upcoming fixtures.`;
  }
  if (!team2) {
    errors.team2Id = "Select a valid Team B.";
  } else if (
    isTeamDisqualifiedForTournament(team2) &&
    (!editTarget || editTarget.status === "Upcoming")
  ) {
    errors.team2Id = `${team2.name} is disqualified and cannot be scheduled in upcoming fixtures.`;
  }
  if (team1 && team2 && team1.id === team2.id) {
    errors.team2Id = "Team A and Team B must be different.";
  }

  const matchDate = input.matchDate.trim();
  if (matchDate && !isValidIsoDateString(matchDate)) {
    errors.matchDate = "Enter a valid date (YYYY-MM-DD).";
  }

  const matchTime = input.matchTime.trim();
  if (matchTime && !isValidTime24String(matchTime)) {
    errors.matchTime = "Enter a valid 24-hour time (HH:MM).";
  }

  if (!FIXTURE_STAGES.includes(input.stage)) {
    errors.stage = "Select a valid match stage.";
  }

  const roundLabel = input.roundLabel.trim() || input.stage;
  if (!roundLabel) {
    errors.roundLabel = "Round name is required.";
  } else if (roundLabel.length > 60) {
    errors.roundLabel = "Round name cannot exceed 60 characters.";
  }

  const venue = input.venue.trim();
  if (venue.length > 100) {
    errors.venue = "Venue cannot exceed 100 characters.";
  }

  const court = input.court.trim();
  if (court.length > 40) {
    errors.court = "Court name/number cannot exceed 40 characters.";
  }

  const matchNumber = input.matchNumber.trim();
  if (matchNumber.length > 20) {
    errors.matchNumber = "Match number cannot exceed 20 characters.";
  } else if (
    matchNumber &&
    existingFixtures.some(
      (f) =>
        f.id !== options?.editFixtureId &&
        (f.matchNumber ?? "").trim().toLowerCase() === matchNumber.toLowerCase()
    )
  ) {
    errors.matchNumber = `Match number "${matchNumber}" is already assigned to another fixture.`;
  }

  const notes = input.notes.trim();
  if (notes.length > 300) {
    errors.notes = "Notes cannot exceed 300 characters.";
  }

  if (editTarget && hasProtectedMatchRecords([editTarget])) {
    const existingStage = getEffectiveStage(editTarget);
    if (
      (team1 && editTarget.team1Id !== team1.id) ||
      (team2 && editTarget.team2Id !== team2.id) ||
      input.stage !== existingStage
    ) {
      errors.general =
        "Teams and stage cannot be changed once a match is Live or Completed. Schedule, venue, court, match number, and notes can still be updated safely.";
    }
  }

  if (team1 && team2 && team1.id !== team2.id && !errors.matchDate) {
    const candidatePair = normalizedPairKey(team1.id, team1.name, team2.id, team2.name);
    const duplicate = existingFixtures.some((f) => {
      if (f.id === options?.editFixtureId) return false;
      if (f.status === "Abandoned") return false;
      const otherPair = normalizedPairKey(f.team1Id, f.team1Name, f.team2Id, f.team2Name);
      if (otherPair !== candidatePair) return false;
      return getEffectiveStage(f) === input.stage && (f.matchDate ?? "").trim() === matchDate;
    });

    if (duplicate) {
      errors.general =
        "Duplicate fixture: a non-abandoned fixture between these two teams already exists for this stage and date.";
    }
  }

  if (Object.keys(errors).length > 0 || !team1 || !team2) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: {},
    team1,
    team2,
    sanitized: {
      team1Id: team1.id,
      team2Id: team2.id,
      matchDate,
      matchTime,
      venue,
      court,
      matchNumber,
      stage: input.stage,
      roundLabel,
      notes
    }
  };
}

export function createCustomFixture(
  teams: Team[],
  existingFixtures: Fixture[],
  input: CustomFixtureInput
):
  | { ok: true; fixtures: Fixture[]; created: Fixture }
  | { ok: false; errors: CustomFixtureFieldErrors } {
  const checked = validateCustomFixtureForm(teams, existingFixtures, input);
  if (!checked.ok) {
    return { ok: false, errors: checked.errors };
  }

  const { team1, team2, sanitized } = checked;
  const { format, roundNumber } = mapStageToFormatAndRound(sanitized.stage, sanitized.roundLabel);
  const id = generateUniqueFixtureId(
    `${team1.id}:${team2.id}:${sanitized.stage}:${sanitized.matchDate}:${Date.now()}`,
    existingFixtures
  );

  const created: Fixture = {
    id,
    format,
    roundNumber,
    roundLabel: sanitized.roundLabel,
    isCustom: true,
    stage: sanitized.stage,
    ...(sanitized.matchDate ? { matchDate: sanitized.matchDate } : {}),
    ...(sanitized.matchTime ? { matchTime: sanitized.matchTime } : {}),
    ...(sanitized.venue ? { venue: sanitized.venue } : {}),
    ...(sanitized.court ? { court: sanitized.court } : {}),
    ...(sanitized.matchNumber ? { matchNumber: sanitized.matchNumber } : {}),
    ...(sanitized.notes ? { notes: sanitized.notes } : {}),
    team1Id: team1.id,
    team2Id: team2.id,
    team1Name: team1.name,
    team2Name: team2.name,
    status: "Upcoming",
    score1: null,
    score2: null,
    winnerTeamName: null,
    breakdown: null,
    liveState: null,
    timer: createDefaultTimerState(),
    completedAt: null
  };

  return { ok: true, fixtures: [...existingFixtures, created], created };
}

export function updateFixtureDetails(
  teams: Team[],
  existingFixtures: Fixture[],
  fixtureId: string,
  input: CustomFixtureInput
):
  | { ok: true; fixtures: Fixture[]; updated: Fixture }
  | { ok: false; errors: CustomFixtureFieldErrors } {
  const target = existingFixtures.find((f) => f.id === fixtureId);
  if (!target) {
    return { ok: false, errors: { general: "Fixture not found." } };
  }

  const checked = validateCustomFixtureForm(teams, existingFixtures, input, {
    editFixtureId: fixtureId
  });
  if (!checked.ok) {
    return { ok: false, errors: checked.errors };
  }

  const { team1, team2, sanitized } = checked;
  const isProtected = hasProtectedMatchRecords([target]);
  const formatAndRound = target.isCustom
    ? mapStageToFormatAndRound(sanitized.stage, sanitized.roundLabel)
    : { format: target.format, roundNumber: target.roundNumber };

  const updated: Fixture = {
    ...target,
    format: isProtected ? target.format : formatAndRound.format,
    roundNumber: isProtected ? target.roundNumber : formatAndRound.roundNumber,
    roundLabel: sanitized.roundLabel,
    stage: isProtected ? target.stage : sanitized.stage,
    team1Id: isProtected ? target.team1Id : team1.id,
    team2Id: isProtected ? target.team2Id : team2.id,
    team1Name: isProtected ? target.team1Name : team1.name,
    team2Name: isProtected ? target.team2Name : team2.name,
    matchDate: sanitized.matchDate || undefined,
    matchTime: sanitized.matchTime || undefined,
    venue: sanitized.venue || undefined,
    court: sanitized.court || undefined,
    matchNumber: sanitized.matchNumber || undefined,
    notes: sanitized.notes || undefined
  };

  return {
    ok: true,
    fixtures: existingFixtures.map((f) => (f.id === fixtureId ? updated : f)),
    updated
  };
}

export function rescheduleFixture(
  existingFixtures: Fixture[],
  fixtureId: string,
  patch: {
    matchDate: string;
    matchTime: string;
    venue?: string;
    court?: string;
  }
):
  | { ok: true; fixtures: Fixture[]; updated: Fixture }
  | { ok: false; errors: CustomFixtureFieldErrors } {
  const target = existingFixtures.find((f) => f.id === fixtureId);
  if (!target) {
    return { ok: false, errors: { general: "Fixture not found." } };
  }

  const errors: CustomFixtureFieldErrors = {};
  const matchDate = patch.matchDate.trim();
  const matchTime = patch.matchTime.trim();
  const venue = (patch.venue ?? target.venue ?? "").trim();
  const court = (patch.court ?? target.court ?? "").trim();

  if (matchDate && !isValidIsoDateString(matchDate)) {
    errors.matchDate = "Enter a valid date (YYYY-MM-DD).";
  }
  if (matchTime && !isValidTime24String(matchTime)) {
    errors.matchTime = "Enter a valid 24-hour time (HH:MM).";
  }
  if (venue.length > 100) {
    errors.venue = "Venue cannot exceed 100 characters.";
  }
  if (court.length > 40) {
    errors.court = "Court name/number cannot exceed 40 characters.";
  }

  if (matchDate && target.team1Id && target.team2Id && target.status !== "Abandoned") {
    const pair = normalizedPairKey(target.team1Id, target.team1Name, target.team2Id, target.team2Name);
    const stage = getEffectiveStage(target);
    const conflict = existingFixtures.some((f) => {
      if (f.id === target.id || f.status === "Abandoned") return false;
      const otherPair = normalizedPairKey(f.team1Id, f.team1Name, f.team2Id, f.team2Name);
      return (
        otherPair === pair &&
        getEffectiveStage(f) === stage &&
        (f.matchDate ?? "").trim() === matchDate
      );
    });
    if (conflict) {
      errors.general =
        "Another non-abandoned fixture with the same teams and stage is already scheduled on this date.";
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  const updated: Fixture = {
    ...target,
    matchDate: matchDate || undefined,
    matchTime: matchTime || undefined,
    venue: venue || undefined,
    court: court || undefined
  };

  return {
    ok: true,
    fixtures: existingFixtures.map((f) => (f.id === fixtureId ? updated : f)),
    updated
  };
}

export function canDeleteFixture(
  fixture: Fixture,
  allFixtures: Fixture[]
): { allowed: true } | { allowed: false; reason: string } {
  if (hasProtectedMatchRecords([fixture])) {
    return {
      allowed: false,
      reason: `Cannot delete "${fixture.team1Name} vs ${fixture.team2Name}" because it has Live or Completed match records.`
    };
  }
  if (
    fixture.format === "knockout" &&
    allFixtures.some((f) => f.nextFixtureId === fixture.id && f.status !== "Abandoned")
  ) {
    return {
      allowed: false,
      reason: `Cannot delete "${fixture.roundLabel}" individually because earlier bracket matches feed into it.`
    };
  }
  return { allowed: true };
}

export function deleteFixtureSafely(
  fixtures: Fixture[],
  fixtureId: string
): { ok: true; fixtures: Fixture[] } | { ok: false; error: string } {
  const target = fixtures.find((f) => f.id === fixtureId);
  if (!target) {
    return { ok: false, error: "Fixture not found." };
  }
  const guard = canDeleteFixture(target, fixtures);
  if (!guard.allowed) {
    return { ok: false, error: guard.reason };
  }
  return {
    ok: true,
    fixtures: fixtures.filter((f) => f.id !== fixtureId)
  };
}

export function changeFixtureStatusSafely(
  fixtures: Fixture[],
  fixtureId: string,
  nextStatus: MatchStatus,
  nowMs: number = Date.now()
): { ok: true; fixtures: Fixture[]; message: string } | { ok: false; error: string } {
  const target = fixtures.find((f) => f.id === fixtureId);
  if (!target) {
    return { ok: false, error: "Fixture not found." };
  }
  if (target.status === nextStatus) {
    return { ok: true, fixtures, message: `Status already ${nextStatus}.` };
  }

  if (target.status === "Completed") {
    if (nextStatus === "Abandoned") {
      return {
        ok: false,
        error: "Completed matches cannot be marked Abandoned directly. Reopen the match first."
      };
    }
    try {
      const reopenedFixtures = reopenMatchInFixtures(fixtures, fixtureId, nowMs).map((f) => {
        if (f.id !== fixtureId || nextStatus !== "Upcoming") return f;
        return { ...f, status: "Upcoming" as const };
      });
      return {
        ok: true,
        fixtures: reopenedFixtures,
        message:
          target.format === "knockout" && target.nextFixtureId
            ? `Reopened "${target.roundLabel}" and cleared downstream bracket slot.`
            : `Reopened match "${target.team1Name} vs ${target.team2Name}".`
      };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Cannot reopen completed match."
      };
    }
  }

  if (nextStatus === "Completed") {
    return {
      ok: false,
      error: "Matches cannot be forced to Completed without verified match scores (Group 5)."
    };
  }

  if (nextStatus === "Live") {
    if (!target.team1Id || !target.team2Id || target.team1Name === "TBD" || target.team2Name === "TBD") {
      return {
        ok: false,
        error: "Both teams must be assigned before marking a fixture Live."
      };
    }
    return {
      ok: true,
      fixtures: fixtures.map((f) => (f.id === fixtureId ? { ...f, status: "Live" } : f)),
      message: `Marked "${target.team1Name} vs ${target.team2Name}" as Live.`
    };
  }

  if (target.status === "Live" && nextStatus === "Upcoming") {
    const hasEventsOrScore =
      target.score1 !== null ||
      target.score2 !== null ||
      Boolean(target.liveState && target.liveState.events.length > 0);
    if (hasEventsOrScore) {
      return {
        ok: false,
        error:
          "Cannot revert an active match with recorded scoring events back to Upcoming. Mark it Abandoned or manage it in Live Match."
      };
    }
    return {
      ok: true,
      fixtures: fixtures.map((f) => (f.id === fixtureId ? { ...f, status: "Upcoming" } : f)),
      message: `Moved "${target.team1Name} vs ${target.team2Name}" back to Upcoming.`
    };
  }

  // Remaining valid transitions: Upcoming <-> Abandoned, Live -> Abandoned
  return {
    ok: true,
    fixtures: fixtures.map((f) => (f.id === fixtureId ? { ...f, status: nextStatus } : f)),
    message: `Updated match status to ${nextStatus}.`
  };
}

export function filterFixtures(
  fixtures: Fixture[],
  criteria: FixtureFilterCriteria
): Fixture[] {
  const q = criteria.search.trim().toLowerCase();
  const status = criteria.status.trim();
  const round = criteria.round.trim();
  const date = criteria.date.trim();
  const stage = criteria.stage.trim();

  return fixtures.filter((f) => {
    if (status && status !== "all" && f.status !== status) return false;
    if (round && round !== "all" && f.roundLabel !== round) return false;
    if (date && (f.matchDate ?? "").trim() !== date) return false;
    if (stage && stage !== "all" && getEffectiveStage(f) !== stage) return false;
    if (!q) return true;

    const haystack = [
      f.team1Name,
      f.team2Name,
      f.roundLabel,
      f.stage ?? "",
      f.matchNumber ?? "",
      f.venue ?? "",
      f.court ?? "",
      f.matchDate ?? "",
      f.notes ?? ""
    ]
      .join(" ")
      .toLowerCase();

    return haystack.includes(q);
  });
}

export type FixtureCreationMode = "roundrobin" | "knockout" | "custom";

export interface FixtureWizardConfig {
  mode: FixtureCreationMode;
  participatingTeamIds: string[];
  roundsCount: 1 | 2;
  matchDate: string;
  matchTime: string;
  venue: string;
  court: string;
  startMatchNumber: string;
  replaceExisting: boolean;
  customInput: CustomFixtureInput;
}

export interface ByeDetail {
  teamName: string;
  description: string;
}

export interface FixturePreviewResult {
  ok: boolean;
  blockingError?: string;
  fieldErrors: CustomFixtureFieldErrors;
  warnings: string[];
  proposedFixtures: Fixture[];
  byeDetails: ByeDetail[];
  existingAutoCount: number;
  hasProtectedExisting: boolean;
}

function formatSequentialMatchNumber(startRaw: string, offset: number): string {
  const trimmed = startRaw.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^(.*?)(\d+)$/);
  if (!match) {
    return `${trimmed}-${offset + 1}`;
  }
  const prefix = match[1] ?? "";
  const digits = match[2]!;
  const num = Number(digits) + offset;
  return `${prefix}${String(num).padStart(digits.length, "0")}`;
}

export function computeKnockoutByeDetails(fixtures: Fixture[]): ByeDetail[] {
  const auto = fixtures.filter((f) => f.format === "knockout" && !f.isCustom);
  const r1 = auto.filter((f) => f.roundNumber === 1);
  const r2 = auto.filter((f) => f.roundNumber === 2);
  const details: ByeDetail[] = [];

  for (const match of r2) {
    const has1 = r1.some((m) => m.nextFixtureId === match.id && m.nextSlot === 1);
    const has2 = r1.some((m) => m.nextFixtureId === match.id && m.nextSlot === 2);
    if (!has1 && match.team1Id && match.team1Name !== "TBD") {
      details.push({
        teamName: match.team1Name,
        description: `Auto-advanced via Round 1 BYE directly to ${match.roundLabel}`
      });
    }
    if (!has2 && match.team2Id && match.team2Name !== "TBD") {
      details.push({
        teamName: match.team2Name,
        description: `Auto-advanced via Round 1 BYE directly to ${match.roundLabel}`
      });
    }
  }
  return details;
}

/**
 * Builds a complete non-destructive preview of proposed fixtures, schedule metadata,
 * BYE details, warnings, and blocking errors without mutating existing fixtures.
 */
export function buildFixturePreview(
  teams: Team[],
  existingFixtures: Fixture[],
  config: FixtureWizardConfig
): FixturePreviewResult {
  const warnings: string[] = [];

  if (config.mode === "custom") {
    const customAttempt = createCustomFixture(teams, existingFixtures, config.customInput);
    if (!customAttempt.ok) {
      const firstErr =
        customAttempt.errors.general ??
        Object.values(customAttempt.errors).find(Boolean) ??
        "Fix validation errors before generating the custom fixture.";
      return {
        ok: false,
        blockingError: firstErr,
        fieldErrors: customAttempt.errors,
        warnings,
        proposedFixtures: [],
        byeDetails: [],
        existingAutoCount: 0,
        hasProtectedExisting: false
      };
    }

    const created = customAttempt.created;
    const t1 = teams.find((t) => t.id === created.team1Id);
    const t2 = teams.find((t) => t.id === created.team2Id);
    if (t1 && t1.players.length < 7) {
      warnings.push(`"${t1.name}" has ${t1.players.length} player(s); minimum 7 recommended for match readiness.`);
    }
    if (t2 && t2.players.length < 7) {
      warnings.push(`"${t2.name}" has ${t2.players.length} player(s); minimum 7 recommended for match readiness.`);
    }
    if (created.stage === "Friendly" || created.stage === "Custom") {
      warnings.push(`${created.stage} fixtures are excluded from official League Points Table totals.`);
    }
    if (!created.matchDate) {
      warnings.push("No match date specified; you can reschedule anytime after creation.");
    }

    return {
      ok: true,
      fieldErrors: {},
      warnings,
      proposedFixtures: [created],
      byeDetails: [],
      existingAutoCount: 0,
      hasProtectedExisting: false
    };
  }

  const teamMap = new Map(teams.map((t) => [t.id, t]));
  const seenTeamIds = new Set<string>();
  const selectedTeams: Team[] = [];
  for (const id of config.participatingTeamIds) {
    const team = teamMap.get(id);
    if (team && !seenTeamIds.has(id)) {
      seenTeamIds.add(id);
      selectedTeams.push(team);
    }
  }

  const fieldErrors: CustomFixtureFieldErrors = {};
  const matchDate = config.matchDate.trim();
  const matchTime = config.matchTime.trim();
  const venue = config.venue.trim();
  const court = config.court.trim();

  if (matchDate && !isValidIsoDateString(matchDate)) {
    fieldErrors.matchDate = "Enter a valid schedule date (YYYY-MM-DD).";
  }
  if (matchTime && !isValidTime24String(matchTime)) {
    fieldErrors.matchTime = "Enter a valid 24-hour time (HH:MM).";
  }
  if (venue.length > 100) {
    fieldErrors.venue = "Venue cannot exceed 100 characters.";
  }
  if (court.length > 40) {
    fieldErrors.court = "Court name/number cannot exceed 40 characters.";
  }

  if (selectedTeams.length < 2) {
    fieldErrors.general = "Select at least 2 participating teams to preview fixtures.";
  }
  const dqSelected = selectedTeams.filter((t) => isTeamDisqualifiedForTournament(t));
  if (dqSelected.length > 0) {
    fieldErrors.general = `Disqualified team(s) cannot participate in new fixture generation: ${dqSelected.map((t) => t.name).join(", ")}.`;
  }

  const targetFormat: FixtureFormat = config.mode;
  const existingAuto = existingFixtures.filter(
    (f) => f.format === targetFormat && !f.isCustom
  );
  const existingAutoCount = existingAuto.length;
  const hasProtectedExisting = hasProtectedMatchRecords(existingAuto);
  const preservedFixtures = existingFixtures.filter(
    (f) => !(f.format === targetFormat && !f.isCustom)
  );

  if (existingAutoCount > 0) {
    if (hasProtectedExisting) {
      warnings.push(
        `Existing ${targetFormat === "roundrobin" ? "Round Robin" : "Knockout"} schedule includes Live or Completed matches and cannot be overwritten.`
      );
      fieldErrors.general =
        "Cannot replace existing fixtures because Live or Completed match records exist.";
    } else {
      warnings.push(
        `${existingAutoCount} existing ${targetFormat === "roundrobin" ? "Round Robin" : "Knockout"} fixture(s) are already in the schedule.${
          config.replaceExisting
            ? " Confirming will replace only those upcoming auto-generated matches (custom fixtures stay preserved)."
            : " Check 'Replace existing unstarted fixtures' to regenerate safely."
        }`
      );
      if (!config.replaceExisting) {
        fieldErrors.general =
          `Existing ${targetFormat === "roundrobin" ? "Round Robin" : "Knockout"} fixtures detected. Enable replacement to regenerate or click Cancel.`;
      }
    }
  }

  if (preservedFixtures.length > 0) {
    warnings.push(
      `${preservedFixtures.length} other/custom fixture(s) in the workspace will remain untouched.`
    );
  }

  for (const t of selectedTeams) {
    if (t.players.length < 7) {
      warnings.push(
        `"${t.name}" has ${t.players.length} player(s) (minimum 7 recommended).`
      );
    }
  }

  let proposedFixtures: Fixture[] = [];
  let byeDetails: ByeDetail[] = [];

  if (selectedTeams.length >= 2) {
    if (targetFormat === "roundrobin") {
      const leg1 = generateRoundRobinFixtures(selectedTeams);
      let allLegs = [...leg1];
      if (config.roundsCount === 2) {
        const leg1Rounds = leg1.reduce((m, f) => Math.max(m, f.roundNumber), 0);
        const leg2 = leg1.map((f, idx) => ({
          ...f,
          id: makeDeterministicId("rr2", `${f.id}:${idx}`),
          roundNumber: f.roundNumber + leg1Rounds,
          roundLabel: `Round ${f.roundNumber + leg1Rounds}`,
          team1Id: f.team2Id,
          team2Id: f.team1Id,
          team1Name: f.team2Name,
          team2Name: f.team1Name
        }));
        allLegs = [...leg1, ...leg2];
      }
      proposedFixtures = allLegs;
      if (selectedTeams.length % 2 !== 0) {
        byeDetails = selectedTeams.map((t) => ({
          teamName: t.name,
          description: "Receives 1 rest/BYE round during odd-team Round Robin rotation"
        }));
      }
    } else {
      proposedFixtures = generateKnockoutBracket(selectedTeams, (items) => items);
      byeDetails = computeKnockoutByeDetails(proposedFixtures);
      if (byeDetails.length > 0) {
        warnings.push(
          `${byeDetails.length} team(s) receive a Round 1 BYE and advance automatically.`
        );
      }
    }

    // Apply preview schedule metadata & ensure unique IDs against preserved fixtures
    const usedIds = new Set(preservedFixtures.map((f) => f.id));
    const idRemap = new Map<string, string>();
    const preservedMatchNumbers = new Set(
      preservedFixtures
        .map((f) => (f.matchNumber ?? "").trim().toLowerCase())
        .filter(Boolean)
    );

    proposedFixtures = proposedFixtures.map((fix, idx) => {
      let nextId = fix.id;
      let salt = 1;
      while (usedIds.has(nextId)) {
        nextId = makeDeterministicId(
          targetFormat === "roundrobin" ? "rr" : "ko",
          `${fix.id}:${idx}:${salt}`
        );
        salt += 1;
      }
      usedIds.add(nextId);
      if (nextId !== fix.id) idRemap.set(fix.id, nextId);

      const matchNumber = formatSequentialMatchNumber(config.startMatchNumber, idx);
      if (matchNumber && preservedMatchNumbers.has(matchNumber.toLowerCase())) {
        fieldErrors.matchNumber = `Generated match number "${matchNumber}" conflicts with an existing preserved fixture.`;
      }

      return {
        ...fix,
        id: nextId,
        ...(matchDate ? { matchDate } : {}),
        ...(matchTime ? { matchTime } : {}),
        ...(venue ? { venue } : {}),
        ...(court ? { court } : {}),
        ...(matchNumber ? { matchNumber } : {})
      };
    });

    if (idRemap.size > 0) {
      proposedFixtures = proposedFixtures.map((fix) => ({
        ...fix,
        nextFixtureId: fix.nextFixtureId
          ? (idRemap.get(fix.nextFixtureId) ?? fix.nextFixtureId)
          : fix.nextFixtureId
      }));
    }
  }

  const firstErr =
    fieldErrors.general ??
    fieldErrors.matchDate ??
    fieldErrors.matchTime ??
    fieldErrors.venue ??
    fieldErrors.court ??
    fieldErrors.matchNumber;

  return {
    ok: !firstErr,
    blockingError: firstErr,
    fieldErrors,
    warnings,
    proposedFixtures,
    byeDetails,
    existingAutoCount,
    hasProtectedExisting
  };
}

/**
 * Re-validates the configured preview against live workspace fixtures and produces
 * the final committed fixture list. Guards against repeated Confirm clicks.
 */
export function commitFixtureBatch(
  teams: Team[],
  existingFixtures: Fixture[],
  config: FixtureWizardConfig,
  expectedProposedIds?: string[]
):
  | { ok: true; fixtures: Fixture[]; addedCount: number; replacedCount: number }
  | { ok: false; error: string; fieldErrors: CustomFixtureFieldErrors } {
  if (
    expectedProposedIds &&
    expectedProposedIds.length > 0 &&
    expectedProposedIds.every((id) => existingFixtures.some((f) => f.id === id))
  ) {
    return {
      ok: false,
      error: "These fixtures have already been generated and saved.",
      fieldErrors: { general: "These fixtures have already been generated and saved." }
    };
  }

  const preview = buildFixturePreview(teams, existingFixtures, config);
  if (!preview.ok) {
    return {
      ok: false,
      error: preview.blockingError ?? "Validation failed.",
      fieldErrors: preview.fieldErrors
    };
  }

  if (config.mode === "custom") {
    return {
      ok: true,
      fixtures: [...existingFixtures, ...preview.proposedFixtures],
      addedCount: preview.proposedFixtures.length,
      replacedCount: 0
    };
  }

  const targetFormat: FixtureFormat = config.mode;
  const replacedCount = existingFixtures.filter(
    (f) => f.format === targetFormat && !f.isCustom
  ).length;
  const preserved = existingFixtures.filter(
    (f) => !(f.format === targetFormat && !f.isCustom)
  );
  const nextFixtures =
    targetFormat === "roundrobin"
      ? [...preview.proposedFixtures, ...preserved]
      : [...preserved, ...preview.proposedFixtures];

  return {
    ok: true,
    fixtures: nextFixtures,
    addedCount: preview.proposedFixtures.length,
    replacedCount
  };
}

/**
 * Completes a Live match and, for Knockout bracket matches, validates no draw
 * and automatically propagates the winner to the next bracket match.
 */
export function completeLiveMatchAndAdvance(
  fixtures: Fixture[],
  fixtureId: string,
  teams: Team[],
  nowMs: number
): Fixture[] {
  const target = fixtures.find((f) => f.id === fixtureId);
  if (!target) {
    throw new Error("Fixture not found.");
  }
  if (target.status !== "Live" || !target.liveState) {
    throw new Error("Match must be Live before completing.");
  }

  const { r1, d1, a1, e1, r2, d2, a2, e2 } = target.liveState.liveScore;
  const s1 = r1 + d1 + a1 + e1;
  const s2 = r2 + d2 + a2 + e2;
  if (target.format === "knockout" && s1 === s2) {
    throw new Error(
      "Knockout match cannot end in a tie. Play extra time or record a tie-breaker point before completing."
    );
  }

  const completed = completeMatch(target, nowMs);
  const updatedList = fixtures.map((f) => (f.id === fixtureId ? completed : f));
  return completed.format === "knockout"
    ? propagateKnockoutWinner(updatedList, fixtureId, teams)
    : updatedList;
}

export interface TeamMatchBalanceSummary {
  teamId: string;
  teamName: string;
  group?: string;
  disqualified: boolean;
  completedCount: number;
  liveCount: number;
  upcomingBefore: number;
  upcomingAfter: number;
  totalBefore: number;
  totalAfter: number;
}

export interface TeamDisqualificationRebalancePreview {
  ok: boolean;
  error?: string;
  targetTeam: Team;
  reason: string;
  affectedUpcomingFixtures: Fixture[];
  preservedCompletedCount: number;
  preservedLiveCount: number;
  cancelledFixtures: Fixture[];
  addedFixtures: Fixture[];
  unchangedUpcomingCount: number;
  byeTeams: Array<{ roundLabel: string; teamName: string; group?: string }>;
  balanceBeforeAfter: TeamMatchBalanceSummary[];
  resultingFixtures: Fixture[];
  warnings: string[];
}

function fixtureReferencesAnyTeam(fixture: Fixture, teamIds: Set<string>, teamNames: Set<string>): boolean {
  const t1Match = Boolean(fixture.team1Id && teamIds.has(fixture.team1Id)) || teamNames.has(fixture.team1Name);
  const t2Match = Boolean(fixture.team2Id && teamIds.has(fixture.team2Id)) || teamNames.has(fixture.team2Name);
  return t1Match || t2Match;
}

function fixtureInvolvesTeam(fixture: Fixture, team: Team): boolean {
  return (
    fixture.team1Id === team.id ||
    fixture.team2Id === team.id ||
    fixture.team1Name === team.name ||
    fixture.team2Name === team.name
  );
}

function isByeOrTbdName(name: string | null | undefined): boolean {
  const norm = (name ?? "").trim().toLowerCase();
  return !norm || norm === "bye" || norm === "tbd";
}

function validateRebalancedSchedule(
  originalFixtures: Fixture[],
  resultingFixtures: Fixture[],
  dqIds: Set<string>,
  dqNames: Set<string>,
  maxExpectedLegsPerPair: number
): string | null {
  const seenIds = new Set<string>();
  const resultingById = new Map<string, Fixture>();

  for (const fix of resultingFixtures) {
    if (seenIds.has(fix.id)) {
      return `Duplicate fixture ID generated during rebalance: ${fix.id}`;
    }
    seenIds.add(fix.id);
    resultingById.set(fix.id, fix);

    if (fix.status === "Upcoming" && fixtureReferencesAnyTeam(fix, dqIds, dqNames)) {
      return `Upcoming fixture "${fix.team1Name} vs ${fix.team2Name}" still references a disqualified team.`;
    }
  }

  for (const orig of originalFixtures) {
    if (orig.status === "Completed" || orig.status === "Live") {
      const preserved = resultingById.get(orig.id);
      if (
        !preserved ||
        preserved.status !== orig.status ||
        preserved.team1Id !== orig.team1Id ||
        preserved.team2Id !== orig.team2Id ||
        preserved.score1 !== orig.score1 ||
        preserved.score2 !== orig.score2
      ) {
        return `Protected ${orig.status} match (${orig.team1Name} vs ${orig.team2Name}) would be altered.`;
      }
    }
  }

  const pairCounts = new Map<string, number>();
  const legLimit = Math.max(1, maxExpectedLegsPerPair);
  for (const fix of resultingFixtures) {
    if (fix.format !== "roundrobin" || fix.isCustom || fix.status === "Abandoned") continue;
    const key = normalizedPairKey(fix.team1Id, fix.team1Name, fix.team2Id, fix.team2Name);
    const nextCount = (pairCounts.get(key) ?? 0) + 1;
    if (nextCount > legLimit) {
      return `Duplicate Round-Robin pairing detected for ${fix.team1Name} vs ${fix.team2Name}.`;
    }
    pairCounts.set(key, nextCount);
  }

  return null;
}

/**
 * Computes a complete, non-destructive preview for disqualifying a team and rebalancing
 * all remaining eligible teams' upcoming fixtures atomically.
 */
export function previewTeamDisqualificationRebalance(
  teams: Team[],
  fixtures: Fixture[],
  disqualifiedTeamId: string,
  reason: string,
  options?: {
    tournamentId?: string;
    policy?: DisqualifiedTeamPolicy;
    forceInvalidTestFailure?: boolean;
  }
): TeamDisqualificationRebalancePreview {
  const targetTeam = teams.find((t) => t.id === disqualifiedTeamId);
  const cleanReason = reason.trim();
  const fallbackTeam: Team = targetTeam ?? { id: disqualifiedTeamId, name: "Unknown Team", players: [] };

  if (!targetTeam) {
    return {
      ok: false,
      error: "Selected team not found.",
      targetTeam: fallbackTeam,
      reason: cleanReason,
      affectedUpcomingFixtures: [],
      preservedCompletedCount: fixtures.filter((f) => f.status === "Completed").length,
      preservedLiveCount: fixtures.filter((f) => f.status === "Live").length,
      cancelledFixtures: [],
      addedFixtures: [],
      unchangedUpcomingCount: 0,
      byeTeams: [],
      balanceBeforeAfter: [],
      resultingFixtures: fixtures,
      warnings: []
    };
  }

  if (!cleanReason) {
    return {
      ok: false,
      error: "Disqualification reason is required.",
      targetTeam,
      reason: cleanReason,
      affectedUpcomingFixtures: [],
      preservedCompletedCount: fixtures.filter((f) => f.status === "Completed").length,
      preservedLiveCount: fixtures.filter((f) => f.status === "Live").length,
      cancelledFixtures: [],
      addedFixtures: [],
      unchangedUpcomingCount: 0,
      byeTeams: [],
      balanceBeforeAfter: [],
      resultingFixtures: fixtures,
      warnings: []
    };
  }

  const simulatedRes = setTeamDisqualifiedState(teams, disqualifiedTeamId, {
    disqualified: true,
    reason: cleanReason,
    tournamentId: options?.tournamentId
  });
  const simulatedTeams = simulatedRes.ok ? simulatedRes.teams : teams;

  const dqTeams = simulatedTeams.filter((t) =>
    isTeamDisqualifiedForTournament(t, options?.tournamentId)
  );
  const dqIds = new Set(dqTeams.map((t) => t.id));
  const dqNames = new Set(dqTeams.map((t) => t.name));
  const eligibleTeams = simulatedTeams.filter((t) => !dqIds.has(t.id));
  const teamById = new Map(simulatedTeams.map((t) => [t.id, t]));
  const teamByName = new Map(simulatedTeams.map((t) => [t.name, t]));

  const preservedCompletedCount = fixtures.filter((f) => f.status === "Completed").length;
  const preservedLiveCount = fixtures.filter((f) => f.status === "Live").length;
  const affectedUpcomingFixtures = fixtures.filter(
    (f) => f.status === "Upcoming" && fixtureReferencesAnyTeam(f, dqIds, dqNames)
  );

  const policy: DisqualifiedTeamPolicy = options?.policy ?? "exclude_future_preserve_past";
  const cancelledFixtures: Fixture[] = [];
  const addedFixtures: Fixture[] = [];
  const warnings: string[] = [];
  const usedIds = new Set(fixtures.map((f) => f.id));

  // Step 1: Handle every fixture deterministically without mutating Completed/Live matches.
  let working: Fixture[] = [];

  for (const fix of fixtures) {
    if (fix.status === "Completed" || fix.status === "Live" || fix.status === "Abandoned") {
      working.push(fix);
      continue;
    }

    // Upcoming fixture
    const t1Dq = Boolean((fix.team1Id && dqIds.has(fix.team1Id)) || dqNames.has(fix.team1Name));
    const t2Dq = Boolean((fix.team2Id && dqIds.has(fix.team2Id)) || dqNames.has(fix.team2Name));

    if (!t1Dq && !t2Dq) {
      working.push(fix);
      continue;
    }

    if (fix.format === "knockout" && !fix.isCustom) {
      // Clear only DQ slot(s) from future bracket matches without fabricating scores.
      cancelledFixtures.push(fix);
      const nextFix: Fixture = {
        ...fix,
        team1Id: t1Dq ? null : fix.team1Id,
        team1Name: t1Dq ? "BYE" : fix.team1Name,
        team2Id: t2Dq ? null : fix.team2Id,
        team2Name: t2Dq ? "BYE" : fix.team2Name
      };

      const slot1IsEmpty = isByeOrTbdName(nextFix.team1Name);
      const slot2IsEmpty = isByeOrTbdName(nextFix.team2Name);

      if (t1Dq && t2Dq) {
        working.push({
          ...nextFix,
          status: "Abandoned",
          notes: "Cancelled: Both teams disqualified"
        });
      } else if (
        (t1Dq && !slot2IsEmpty) ||
        (t2Dq && !slot1IsEmpty)
      ) {
        working.push({
          ...nextFix,
          status: "Abandoned",
          winnerTeamName: t1Dq ? nextFix.team2Name : nextFix.team1Name,
          notes: "Walkover (DQ) — opponent advanced cleanly to next round"
        });
      } else {
        // Other slot is still TBD waiting on an upstream live/upcoming match -> cannot be Upcoming with DQ team!
        working.push({
          ...nextFix,
          status: "Abandoned",
          notes: "Walkover slot cleared after opponent disqualification"
        });
      }
      continue;
    }

    // Round Robin or Custom Upcoming fixture involving a DQ team
    cancelledFixtures.push(fix);
    if (fix.format === "roundrobin" && !fix.isCustom && policy === "walkover_losses_remaining") {
      working.push({
        ...fix,
        status: "Abandoned",
        notes: "Walkover (DQ) — forfeited due to team disqualification"
      });
    }
  }

  // Step 2: Advance eligible knockout walkovers into Upcoming downstream brackets safely
  // (only modifying downstream fixtures whose own status === "Upcoming"!).
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    const byId = new Map(working.map((f) => [f.id, f]));
    working = working.map((fix) => {
      if (fix.format !== "knockout" || fix.status !== "Upcoming") return fix;
      const incoming = working.filter((u) => u.nextFixtureId === fix.id);
      let next1Id = fix.team1Id;
      let next1Name = fix.team1Name;
      let next2Id = fix.team2Id;
      let next2Name = fix.team2Name;

      for (const up of incoming) {
        if (up.status !== "Abandoned" || !up.winnerTeamName) continue;
        const winner = teamByName.get(up.winnerTeamName);
        if (!winner || dqIds.has(winner.id)) continue;
        if (up.nextSlot === 1 && (next1Name === "TBD" || next1Name === "BYE")) {
          next1Id = winner.id;
          next1Name = winner.name;
          changed = true;
        } else if (up.nextSlot === 2 && (next2Name === "TBD" || next2Name === "BYE")) {
          next2Id = winner.id;
          next2Name = winner.name;
          changed = true;
        }
      }

      if (byId.has(fix.id) && (next1Id !== fix.team1Id || next2Id !== fix.team2Id)) {
        return {
          ...fix,
          team1Id: next1Id,
          team1Name: next1Name,
          team2Id: next2Id,
          team2Name: next2Name
        };
      }
      return fix;
    });
    if (!changed) break;
  }

  // Step 3: For Round-Robin tournaments (including Group stages), check pair coverage & balance
  const autoRrFixtures = fixtures.filter((f) => f.format === "roundrobin" && !f.isCustom);
  let maxLegsDetected = 1;
  if (autoRrFixtures.length > 0 && eligibleTeams.length >= 2) {
    const existingAllPairCounts = new Map<string, number>();
    for (const f of autoRrFixtures) {
      if (f.status === "Abandoned") continue;
      const key = normalizedPairKey(f.team1Id, f.team1Name, f.team2Id, f.team2Name);
      const count = (existingAllPairCounts.get(key) ?? 0) + 1;
      existingAllPairCounts.set(key, count);
      if (count > maxLegsDetected) maxLegsDetected = count;
    }

    // Group eligible teams by team.group (or empty string if single-league)
    const groupsMap = new Map<string, Team[]>();
    for (const t of eligibleTeams) {
      const gKey = (t.group ?? "").trim();
      const arr = groupsMap.get(gKey) ?? [];
      arr.push(t);
      groupsMap.set(gKey, arr);
    }

    const activeRrInWorking = working.filter(
      (f) => f.format === "roundrobin" && !f.isCustom && f.status !== "Abandoned"
    );

    // Track per-pair count already present in Completed + Live + preserved Upcoming
    const currentPairCount = new Map<string, number>();
    const roundBusy = new Map<number, Set<string>>();
    let maxRound = 0;

    for (const f of activeRrInWorking) {
      if (f.roundNumber > maxRound) maxRound = f.roundNumber;
      const key = normalizedPairKey(f.team1Id, f.team1Name, f.team2Id, f.team2Name);
      currentPairCount.set(key, (currentPairCount.get(key) ?? 0) + 1);
      const busySet = roundBusy.get(f.roundNumber) ?? new Set<string>();
      if (f.team1Id) busySet.add(f.team1Id);
      if (f.team2Id) busySet.add(f.team2Id);
      roundBusy.set(f.roundNumber, busySet);
    }

    for (const [groupName, groupTeams] of groupsMap.entries()) {
      if (groupTeams.length < 2) continue;

      // Only generate missing pairings within groups that actually participate in Round Robin
      const groupTeamIds = new Set(groupTeams.map((t) => t.id));
      const groupHadFixtures = autoRrFixtures.some(
        (f) =>
          (f.team1Id && groupTeamIds.has(f.team1Id)) ||
          (f.team2Id && groupTeamIds.has(f.team2Id)) ||
          (groupName && (f.group ?? "").trim() === groupName)
      );
      if (!groupHadFixtures && groupsMap.size > 1) continue;

      const sortedTeams = [...groupTeams].sort((a, b) => a.name.localeCompare(b.name));
      for (let i = 0; i < sortedTeams.length; i++) {
        for (let j = i + 1; j < sortedTeams.length; j++) {
          const tA = sortedTeams[i]!;
          const tB = sortedTeams[j]!;
          const pKey = normalizedPairKey(tA.id, tA.name, tB.id, tB.name);
          const count = currentPairCount.get(pKey) ?? 0;
          if (count >= 1) continue;

          // Find earliest round >= 1 where neither tA nor tB already plays in this group/round
          let chosenRound = 1;
          while (chosenRound <= Math.max(1, maxRound)) {
            const busy = roundBusy.get(chosenRound);
            if (!busy || (!busy.has(tA.id) && !busy.has(tB.id))) {
              break;
            }
            chosenRound += 1;
          }
          if (chosenRound > maxRound) maxRound = chosenRound;
          const busySet = roundBusy.get(chosenRound) ?? new Set<string>();
          busySet.add(tA.id);
          busySet.add(tB.id);
          roundBusy.set(chosenRound, busySet);
          currentPairCount.set(pKey, count + 1);

          let newId = makeDeterministicId(
            "rebal",
            `${tA.id}:${tB.id}:r${chosenRound}:${groupName}`
          );
          let suffix = 1;
          while (usedIds.has(newId)) {
            newId = makeDeterministicId(
              "rebal",
              `${tA.id}:${tB.id}:r${chosenRound}:${groupName}:${suffix}`
            );
            suffix += 1;
          }
          usedIds.add(newId);

          const newFixture: Fixture = {
            id: newId,
            format: "roundrobin",
            roundNumber: chosenRound,
            roundLabel: groupName ? `${groupName} — Round ${chosenRound}` : `Round ${chosenRound}`,
            ...(groupName ? { group: groupName } : {}),
            stage: "League",
            team1Id: tA.id,
            team2Id: tB.id,
            team1Name: tA.name,
            team2Name: tB.name,
            status: "Upcoming",
            score1: null,
            score2: null,
            winnerTeamName: null,
            breakdown: null,
            liveState: null,
            timer: createDefaultTimerState(),
            completedAt: null
          };

          addedFixtures.push(newFixture);
          working.push(newFixture);
        }
      }
    }
  }

  // Step 4: Compute odd-team BYEs per round & before/after match balance summary
  const byeTeams: Array<{ roundLabel: string; teamName: string; group?: string }> = [];
  if (autoRrFixtures.length > 0 && eligibleTeams.length >= 2) {
    const groupsMap = new Map<string, Team[]>();
    for (const t of eligibleTeams) {
      const gKey = (t.group ?? "").trim();
      const arr = groupsMap.get(gKey) ?? [];
      arr.push(t);
      groupsMap.set(gKey, arr);
    }
    const activeRr = working.filter(
      (f) => f.format === "roundrobin" && !f.isCustom && f.status !== "Abandoned"
    );
    const roundNumbers = Array.from(new Set(activeRr.map((f) => f.roundNumber))).sort((a, b) => a - b);

    for (const [groupName, gTeams] of groupsMap.entries()) {
      if (gTeams.length < 3 || gTeams.length % 2 === 0) continue;
      const gSet = new Set(gTeams.map((t) => t.id));
      for (const rNum of roundNumbers) {
        const roundMatches = activeRr.filter(
          (f) =>
            f.roundNumber === rNum &&
            ((f.team1Id && gSet.has(f.team1Id)) || (f.team2Id && gSet.has(f.team2Id)))
        );
        if (roundMatches.length === 0) continue;
        const playingIds = new Set<string>();
        for (const m of roundMatches) {
          if (m.team1Id) playingIds.add(m.team1Id);
          if (m.team2Id) playingIds.add(m.team2Id);
        }
        for (const gt of gTeams) {
          if (!playingIds.has(gt.id)) {
            byeTeams.push({
              roundLabel: groupName ? `${groupName} — Round ${rNum}` : `Round ${rNum}`,
              teamName: gt.name,
              ...(groupName ? { group: groupName } : {})
            });
          }
        }
      }
    }
  }

  const unchangedUpcomingCount = working.filter(
    (f) => f.status === "Upcoming" && !addedFixtures.some((a) => a.id === f.id)
  ).length;

  const balanceBeforeAfter: TeamMatchBalanceSummary[] = simulatedTeams.map((team) => {
    const completedCount = fixtures.filter(
      (f) => f.status === "Completed" && fixtureInvolvesTeam(f, team)
    ).length;
    const liveCount = fixtures.filter(
      (f) => f.status === "Live" && fixtureInvolvesTeam(f, team)
    ).length;
    const upcomingBefore = fixtures.filter(
      (f) => f.status === "Upcoming" && fixtureInvolvesTeam(f, team)
    ).length;
    const upcomingAfter = working.filter(
      (f) => f.status === "Upcoming" && fixtureInvolvesTeam(f, team)
    ).length;

    return {
      teamId: team.id,
      teamName: team.name,
      ...(team.group ? { group: team.group } : {}),
      disqualified: Boolean(teamById.get(team.id)?.disqualified) || dqIds.has(team.id),
      completedCount,
      liveCount,
      upcomingBefore,
      upcomingAfter,
      totalBefore: completedCount + liveCount + upcomingBefore,
      totalAfter: completedCount + liveCount + upcomingAfter
    };
  });

  if (preservedCompletedCount > 0 || preservedLiveCount > 0) {
    warnings.push(
      `${preservedCompletedCount} Completed and ${preservedLiveCount} Live fixture(s) are preserved untouched.`
    );
  }
  if (byeTeams.length > 0) {
    warnings.push(
      `With ${eligibleTeams.length} eligible team(s), ${byeTeams.length} round BYE assignment(s) apply cleanly.`
    );
  }

  const validationError = options?.forceInvalidTestFailure
    ? "Simulated atomic validation failure: schedule rollback triggered."
    : validateRebalancedSchedule(fixtures, working, dqIds, dqNames, maxLegsDetected);

  if (validationError) {
    return {
      ok: false,
      error: validationError,
      targetTeam,
      reason: cleanReason,
      affectedUpcomingFixtures,
      preservedCompletedCount,
      preservedLiveCount,
      cancelledFixtures: [],
      addedFixtures: [],
      unchangedUpcomingCount: fixtures.filter((f) => f.status === "Upcoming").length,
      byeTeams: [],
      balanceBeforeAfter,
      resultingFixtures: fixtures,
      warnings: [validationError]
    };
  }

  return {
    ok: true,
    targetTeam,
    reason: cleanReason,
    affectedUpcomingFixtures,
    preservedCompletedCount,
    preservedLiveCount,
    cancelledFixtures,
    addedFixtures,
    unchangedUpcomingCount,
    byeTeams,
    balanceBeforeAfter,
    resultingFixtures: working,
    warnings
  };
}

/**
 * Atomically disqualifies a team and applies the validated fixture rebalance.
 * If validation fails at any step, leaves original teams and fixtures untouched.
 */
export function applyTeamDisqualificationRebalance(
  teams: Team[],
  fixtures: Fixture[],
  disqualifiedTeamId: string,
  reason: string,
  options?: {
    tournamentId?: string;
    nowIso?: string;
    policy?: DisqualifiedTeamPolicy;
    forceInvalidTestFailure?: boolean;
  }
):
  | {
      ok: true;
      teams: Team[];
      fixtures: Fixture[];
      preview: TeamDisqualificationRebalancePreview;
    }
  | { ok: false; error: string; preview: TeamDisqualificationRebalancePreview } {
  const preview = previewTeamDisqualificationRebalance(teams, fixtures, disqualifiedTeamId, reason, {
    tournamentId: options?.tournamentId,
    policy: options?.policy,
    forceInvalidTestFailure: options?.forceInvalidTestFailure
  });

  if (!preview.ok) {
    return {
      ok: false,
      error: preview.error ?? "Fixture rebalance validation failed.",
      preview
    };
  }

  const teamRes = setTeamDisqualifiedState(teams, disqualifiedTeamId, {
    disqualified: true,
    reason: preview.reason,
    nowIso: options?.nowIso,
    tournamentId: options?.tournamentId
  });
  if (!teamRes.ok) {
    return {
      ok: false,
      error: teamRes.error,
      preview: { ...preview, ok: false, error: teamRes.error, resultingFixtures: fixtures }
    };
  }

  return {
    ok: true,
    teams: teamRes.teams,
    fixtures: preview.resultingFixtures,
    preview
  };
}
