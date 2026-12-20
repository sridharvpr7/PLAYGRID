import type { Fixture, Player, Team, TournamentSettings } from "./models.ts";
import {
  makeDeterministicId,
  validatePlayerForm,
  validateTeamLogoDataUrl,
  validateTeamName,
  type PlayerFieldErrors,
  type PlayerInput
} from "./validation.ts";

export interface TeamParticipationSummary {
  squadCount: number;
  eligibleCount: number;
  minRequired: number;
  isMatchReady: boolean;
  playersNeeded: number;
  matchesScheduled: number;
  matchesCompleted: number;
  matchesWon: number;
}

export function isPlayerDisqualifiedForTournament(
  player: Player,
  tournamentId?: string
): boolean {
  if (!player.disqualified) return false;
  if (!tournamentId || !player.disqualifiedTournamentId) return true;
  return player.disqualifiedTournamentId === tournamentId;
}

export function isTeamDisqualifiedForTournament(
  team: Team,
  tournamentId?: string
): boolean {
  if (!team.disqualified) return false;
  if (!tournamentId || !team.disqualifiedTournamentId) return true;
  return team.disqualifiedTournamentId === tournamentId;
}

function generateUniqueId(prefix: string, seed: string, existingIds: Set<string>): string {
  let candidate = makeDeterministicId(prefix, seed);
  let counter = 1;
  while (existingIds.has(candidate)) {
    candidate = makeDeterministicId(prefix, `${seed}:${counter}`);
    counter += 1;
  }
  return candidate;
}

export function createTeam(
  teams: Team[],
  name: string,
  logoDataUrl?: string
): { ok: true; teams: Team[]; created: Team } | { ok: false; error: string } {
  const nameRes = validateTeamName(name, teams);
  if (!nameRes.ok || !nameRes.value) {
    return { ok: false, error: nameRes.error ?? "Invalid team name." };
  }
  const logoRes = validateTeamLogoDataUrl(logoDataUrl);
  if (!logoRes.ok) {
    return { ok: false, error: logoRes.error ?? "Invalid team logo." };
  }

  const existingIds = new Set(teams.map((t) => t.id));
  const id = generateUniqueId("team", `${nameRes.value}:${Date.now()}`, existingIds);
  const created: Team = {
    id,
    name: nameRes.value,
    ...(logoRes.value ? { logoDataUrl: logoRes.value } : {}),
    players: []
  };

  return { ok: true, teams: [...teams, created], created };
}

export function updateTeam(
  teams: Team[],
  fixtures: Fixture[],
  teamId: string,
  newName: string,
  logoDataUrl?: string
):
  | { ok: true; teams: Team[]; fixtures: Fixture[]; updated: Team }
  | { ok: false; error: string } {
  const target = teams.find((t) => t.id === teamId);
  if (!target) {
    return { ok: false, error: "Team not found." };
  }

  const nameRes = validateTeamName(newName, teams, teamId);
  if (!nameRes.ok || !nameRes.value) {
    return { ok: false, error: nameRes.error ?? "Invalid team name." };
  }
  const logoRes = validateTeamLogoDataUrl(logoDataUrl);
  if (!logoRes.ok) {
    return { ok: false, error: logoRes.error ?? "Invalid team logo." };
  }

  const oldName = target.name;
  const nextName = nameRes.value;
  const updated: Team = {
    ...target,
    name: nextName,
    logoDataUrl: logoRes.value
  };

  const nextTeams = teams.map((t) => (t.id === teamId ? updated : t));
  const nextFixtures =
    oldName === nextName
      ? fixtures
      : fixtures.map((f) => ({
          ...f,
          team1Name: f.team1Id === teamId || f.team1Name === oldName ? nextName : f.team1Name,
          team2Name: f.team2Id === teamId || f.team2Name === oldName ? nextName : f.team2Name,
          winnerTeamName: f.winnerTeamName === oldName ? nextName : f.winnerTeamName
        }));

  return { ok: true, teams: nextTeams, fixtures: nextFixtures, updated };
}

export function canDeleteTeam(
  team: Team,
  fixtures: Fixture[]
): { allowed: true } | { allowed: false; fixtureCount: number; reason: string } {
  const referenced = fixtures.filter(
    (f) =>
      f.team1Id === team.id ||
      f.team2Id === team.id ||
      f.team1Name === team.name ||
      f.team2Name === team.name
  );

  if (referenced.length > 0) {
    return {
      allowed: false,
      fixtureCount: referenced.length,
      reason: `Cannot delete "${team.name}" because ${referenced.length} fixture(s)/match record(s) reference this team.`
    };
  }
  return { allowed: true };
}

export function deleteTeamSafely(
  teams: Team[],
  fixtures: Fixture[],
  teamId: string
): { ok: true; teams: Team[] } | { ok: false; error: string } {
  const target = teams.find((t) => t.id === teamId);
  if (!target) {
    return { ok: false, error: "Team not found." };
  }
  const guard = canDeleteTeam(target, fixtures);
  if (!guard.allowed) {
    return { ok: false, error: guard.reason };
  }
  return { ok: true, teams: teams.filter((t) => t.id !== teamId) };
}

export function getTeamParticipationSummary(
  team: Team,
  fixtures: Fixture[],
  tournamentId?: string
): TeamParticipationSummary {
  const squadCount = team.players.length;
  const eligibleCount = team.players.filter(
    (p) => !isPlayerDisqualifiedForTournament(p, tournamentId)
  ).length;
  const minRequired = 7;
  const teamFixtures = fixtures.filter(
    (f) =>
      f.team1Id === team.id ||
      f.team2Id === team.id ||
      f.team1Name === team.name ||
      f.team2Name === team.name
  );
  const completed = teamFixtures.filter((f) => f.status === "Completed");
  const won = completed.filter((f) => f.winnerTeamName === team.name).length;

  return {
    squadCount,
    eligibleCount,
    minRequired,
    isMatchReady:
      !isTeamDisqualifiedForTournament(team, tournamentId) && eligibleCount >= minRequired,
    playersNeeded: Math.max(0, minRequired - eligibleCount),
    matchesScheduled: teamFixtures.length,
    matchesCompleted: completed.length,
    matchesWon: won
  };
}

export function addPlayerToTeam(
  teams: Team[],
  teamId: string,
  input: PlayerInput,
  settings: TournamentSettings
):
  | { ok: true; teams: Team[]; player: Player }
  | { ok: false; errors: PlayerFieldErrors } {
  const team = teams.find((t) => t.id === teamId);
  if (!team) {
    return { ok: false, errors: { squad: "Selected team not found." } };
  }

  const res = validatePlayerForm(input, team.players, {
    maxPlayers: settings.maxPlayers,
    weightLimitKg: settings.weightLimitKg
  });
  if (!res.ok || !res.value) {
    return { ok: false, errors: res.errors };
  }

  const allPlayerIds = new Set(teams.flatMap((t) => t.players.map((p) => p.id)));
  const id = generateUniqueId(
    "player",
    `${team.id}:${res.value.jnum}:${res.value.name}:${Date.now()}`,
    allPlayerIds
  );

  const player: Player = { id, ...res.value };
  const nextTeams = teams.map((t) =>
    t.id === teamId ? { ...t, players: [...t.players, player] } : t
  );

  return { ok: true, teams: nextTeams, player };
}

export function updatePlayerInTeam(
  teams: Team[],
  fixtures: Fixture[],
  teamId: string,
  playerId: string,
  input: PlayerInput,
  settings: TournamentSettings
):
  | { ok: true; teams: Team[]; fixtures: Fixture[]; player: Player }
  | { ok: false; errors: PlayerFieldErrors } {
  const team = teams.find((t) => t.id === teamId);
  if (!team) {
    return { ok: false, errors: { squad: "Selected team not found." } };
  }
  const existing = team.players.find((p) => p.id === playerId);
  if (!existing) {
    return { ok: false, errors: { squad: "Player not found in team." } };
  }

  const res = validatePlayerForm(input, team.players, {
    editPlayerId: playerId,
    maxPlayers: settings.maxPlayers,
    weightLimitKg: settings.weightLimitKg
  });
  if (!res.ok || !res.value) {
    return { ok: false, errors: res.errors };
  }

  const updated: Player = {
    id: playerId,
    ...res.value,
    ...(existing.disqualified
      ? {
          disqualified: true,
          disqualificationReason: existing.disqualificationReason,
          disqualifiedAt: existing.disqualifiedAt,
          ...(existing.disqualifiedTournamentId
            ? { disqualifiedTournamentId: existing.disqualifiedTournamentId }
            : {})
        }
      : {})
  };
  const nextTeams = teams.map((t) =>
    t.id === teamId
      ? { ...t, players: t.players.map((p) => (p.id === playerId ? updated : p)) }
      : t
  );

  // Keep player display metadata synced in uncompleted Live matches if present.
  const nextFixtures = fixtures.map((f) => {
    if (f.status !== "Live" || !f.liveState?.playerStats[playerId]) return f;
    const prevStat = f.liveState.playerStats[playerId]!;
    return {
      ...f,
      liveState: {
        ...f.liveState,
        playerStats: {
          ...f.liveState.playerStats,
          [playerId]: {
            ...prevStat,
            name: updated.name,
            jnum: updated.jnum,
            position: updated.position
          }
        }
      }
    };
  });

  return { ok: true, teams: nextTeams, fixtures: nextFixtures, player: updated };
}

export function isPlayerReferencedInLiveOrCompletedMatch(
  playerId: string,
  fixtures: Fixture[]
): { inLive: boolean; inCompleted: boolean } {
  let inLive = false;
  let inCompleted = false;
  for (const f of fixtures) {
    if (!f.liveState?.playerStats[playerId]) continue;
    if (f.status === "Live") inLive = true;
    if (f.status === "Completed") inCompleted = true;
  }
  return { inLive, inCompleted };
}

export function deletePlayerFromTeam(
  teams: Team[],
  fixtures: Fixture[],
  teamId: string,
  playerId: string
): { ok: true; teams: Team[] } | { ok: false; error: string } {
  const team = teams.find((t) => t.id === teamId);
  if (!team || !team.players.some((p) => p.id === playerId)) {
    return { ok: false, error: "Player not found." };
  }

  const ref = isPlayerReferencedInLiveOrCompletedMatch(playerId, fixtures);
  if (ref.inLive) {
    return {
      ok: false,
      error: "Cannot delete a player while they are active in a Live match."
    };
  }
  if (ref.inCompleted) {
    return {
      ok: false,
      error: "Cannot delete a player with recorded completed match statistics."
    };
  }

  return {
    ok: true,
    teams: teams.map((t) =>
      t.id === teamId ? { ...t, players: t.players.filter((p) => p.id !== playerId) } : t
    )
  };
}

export function disqualifyPlayerInTeam(
  teams: Team[],
  teamId: string,
  playerId: string,
  reason: string,
  nowIso: string = new Date().toISOString(),
  tournamentId?: string
): { ok: true; teams: Team[]; player: Player } | { ok: false; error: string } {
  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: "Disqualification reason is required." };
  }
  const team = teams.find((t) => t.id === teamId);
  if (!team) {
    return { ok: false, error: "Selected team not found." };
  }
  const player = team.players.find((p) => p.id === playerId);
  if (!player) {
    return { ok: false, error: "Player not found in team." };
  }
  if (isPlayerDisqualifiedForTournament(player, tournamentId)) {
    return { ok: false, error: "Player is already disqualified." };
  }

  const updatedPlayer: Player = {
    ...player,
    // Disqualified players cannot remain active Captain or Vice Captain.
    captain: false,
    vicecaptain: false,
    disqualified: true,
    disqualificationReason: cleanReason,
    disqualifiedAt: nowIso,
    ...(tournamentId ? { disqualifiedTournamentId: tournamentId } : {})
  };

  return {
    ok: true,
    player: updatedPlayer,
    teams: teams.map((t) =>
      t.id === teamId
        ? {
            ...t,
            players: t.players.map((p) => (p.id === playerId ? updatedPlayer : p))
          }
        : t
    )
  };
}

export function reinstatePlayerInTeam(
  teams: Team[],
  teamId: string,
  playerId: string
): { ok: true; teams: Team[]; player: Player } | { ok: false; error: string } {
  const team = teams.find((t) => t.id === teamId);
  if (!team) {
    return { ok: false, error: "Selected team not found." };
  }
  const player = team.players.find((p) => p.id === playerId);
  if (!player) {
    return { ok: false, error: "Player not found in team." };
  }
  if (!player.disqualified) {
    return { ok: false, error: "Player is not disqualified." };
  }

  const {
    disqualified: _dq,
    disqualificationReason: _reason,
    disqualifiedAt: _at,
    disqualifiedTournamentId: _tid,
    ...rest
  } = player;
  const reinstatedPlayer: Player = { ...rest };

  return {
    ok: true,
    player: reinstatedPlayer,
    teams: teams.map((t) =>
      t.id === teamId
        ? {
            ...t,
            players: t.players.map((p) => (p.id === playerId ? reinstatedPlayer : p))
          }
        : t
    )
  };
}

export function setTeamDisqualifiedState(
  teams: Team[],
  teamId: string,
  params: {
    disqualified: boolean;
    reason?: string;
    nowIso?: string;
    tournamentId?: string;
  }
): { ok: true; teams: Team[]; team: Team } | { ok: false; error: string } {
  const target = teams.find((t) => t.id === teamId);
  if (!target) {
    return { ok: false, error: "Team not found." };
  }

  if (params.disqualified) {
    const cleanReason = (params.reason ?? "").trim();
    if (!cleanReason) {
      return { ok: false, error: "Disqualification reason is required." };
    }
    const updatedTeam: Team = {
      ...target,
      disqualified: true,
      disqualificationReason: cleanReason,
      disqualifiedAt: params.nowIso ?? new Date().toISOString(),
      ...(params.tournamentId ? { disqualifiedTournamentId: params.tournamentId } : {})
    };
    return {
      ok: true,
      team: updatedTeam,
      teams: teams.map((t) => (t.id === teamId ? updatedTeam : t))
    };
  }

  if (!target.disqualified) {
    return { ok: false, error: "Team is not disqualified." };
  }

  const {
    disqualified: _dq,
    disqualificationReason: _reason,
    disqualifiedAt: _at,
    disqualifiedTournamentId: _tid,
    ...rest
  } = target;
  const reinstatedTeam: Team = { ...rest };
  return {
    ok: true,
    team: reinstatedTeam,
    teams: teams.map((t) => (t.id === teamId ? reinstatedTeam : t))
  };
}
