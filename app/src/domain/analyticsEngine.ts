import type { TournamentWorkspace } from "./models.ts";
import { aggregatePlayerTournamentStats } from "./scoringEngine.ts";
import { computeLeagueStandings } from "./standingsEngine.ts";

export interface AnalyticsFilters { teamId?: string; playerId?: string; matchId?: string; status?: string; fromDate?: string; toDate?: string }

/** Read-only analytics derived from the persisted tournament snapshot and shared scoring engine. */
export function computeTournamentAnalytics(workspace: TournamentWorkspace, filters: AnalyticsFilters = {}) {
  const teams = filters.teamId ? workspace.teams.filter((team) => team.id === filters.teamId) : workspace.teams;
  const teamIds = new Set(teams.map((team) => team.id));
  const allMatches = workspace.fixtures;
  const matches = allMatches.filter((match) => {
    if (filters.matchId && match.id !== filters.matchId) return false;
    if (filters.status && match.status !== filters.status) return false;
    if (filters.teamId && match.team1Id !== filters.teamId && match.team2Id !== filters.teamId) return false;
    const date = match.matchDate ?? match.completedAt?.slice(0, 10) ?? "";
    if (filters.fromDate && (!date || date < filters.fromDate)) return false;
    if (filters.toDate && (!date || date > filters.toDate)) return false;
    if (filters.playerId && !match.liveState?.playerStats?.[filters.playerId]) return false;
    return true;
  });
  const completed = matches.filter((match) => match.status === "Completed" && match.score1 !== null && match.score2 !== null);
  const playerStats = aggregatePlayerTournamentStats(workspace.teams, matches).filter((stat) =>
    (!filters.teamId || teamIds.has(stat.teamId)) && (!filters.playerId || stat.playerId === filters.playerId)
  );
  const standingsFixtures =
    workspace.settings.disqualifiedTeamPolicy === "walkover_losses_remaining"
      ? matches
      : completed;
  const standings = computeLeagueStandings(teams, standingsFixtures, {
    tournamentId: workspace.id,
    policy: workspace.settings.disqualifiedTeamPolicy
  });
  const winLoss = teams.map((team) => {
    const played = completed.filter((m) => (m.team1Id === team.id || m.team2Id === team.id));
    let wins = 0, losses = 0, draws = 0;
    for (const match of played) {
      const own = match.team1Id === team.id ? match.score1! : match.score2!;
      const opp = match.team1Id === team.id ? match.score2! : match.score1!;
      if (own > opp) wins++; else if (own < opp) losses++; else draws++;
    }
    const pointsFor = played.reduce((n, m) => n + (m.team1Id === team.id ? m.score1! : m.score2!), 0);
    const breakdown = played.reduce((acc, m) => {
      const side = m.team1Id === team.id ? m.breakdown?.team1 : m.breakdown?.team2;
      acc.raid += side?.raid ?? 0; acc.tackle += side?.defence ?? 0;
      return acc;
    }, { raid: 0, tackle: 0 });
    return { teamId: team.id, teamName: team.name, played: played.length, wins, losses, draws, winPercent: played.length ? Math.round(wins / played.length * 100) : 0, pointsFor, averagePoints: played.length ? Math.round(pointsFor / played.length * 10) / 10 : 0, ...breakdown };
  });
  const closest = [...completed].sort((a,b) => Math.abs(a.score1!-a.score2!)-Math.abs(b.score1!-b.score2!))[0] ?? null;
  const margins = completed.map((m) => Math.abs(m.score1!-m.score2!));
  const resultDistribution = { team1Wins: completed.filter((m) => m.score1! > m.score2!).length, team2Wins: completed.filter((m) => m.score2! > m.score1!).length, draws: completed.filter((m) => m.score1 === m.score2).length };
  const playerEventCounts = (playerId: string) => {
    const events = matches.flatMap((m) => m.liveState?.events ?? []).filter((e) => e.playerId === playerId);
    return { successfulRaids: events.filter((e) => e.type === "raid_point").length, superRaids: events.filter((e) => e.type === "raid_point" && (e.delta ?? 0) >= 3).length, successfulTackles: events.filter((e) => e.type === "defence_point" || e.type === "super_tackle").length, superTackles: events.filter((e) => e.type === "super_tackle").length };
  };
  return {
    totalTeams: teams.length,
    totalPlayers: teams.reduce((n, t) => n + t.players.length, 0),
    totalFixtures: matches.length,
    completedMatches: completed.length,
    totalPoints: completed.reduce((sum, m) => sum + m.score1! + m.score2!, 0),
    tournamentProgress: matches.length ? Math.round(completed.length / matches.length * 100) : 0,
    topRaiders: [...playerStats].sort((a, b) => b.raidPoints - a.raidPoints).slice(0, 5),
    topDefenders: [...playerStats].sort((a, b) => b.defencePoints - a.defencePoints).slice(0, 5),
    playerSummaries: [...playerStats].sort((a, b) => b.totalPoints - a.totalPoints),
    playerEventCounts,
    teamRecords: winLoss,
    teamPerformance: standings,
    highestScoringMatches: [...completed].sort((a, b) => (b.score1! + b.score2!) - (a.score1! + a.score2!)).slice(0, 5),
    closestMatch: closest,
    biggestVictoryMargin: margins.length ? Math.max(...margins) : null,
    averagePointsPerMatch: completed.length ? Math.round((completed.reduce((sum,m) => sum + m.score1! + m.score2!,0) / completed.length) * 10) / 10 : 0,
    mostSuccessfulTeam: [...winLoss].sort((a,b) => b.wins-a.wins || b.winPercent-a.winPercent)[0] ?? null,
    resultDistribution,
    matches,
    completed
  };
}
