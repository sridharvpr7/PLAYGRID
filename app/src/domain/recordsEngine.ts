import type { AggregatedPlayerStat, Fixture, Team } from "./models.ts";
import { aggregatePlayerTournamentStats } from "./scoringEngine.ts";

export interface TopPerformers {
  topRaider: AggregatedPlayerStat | null;
  topDefender: AggregatedPlayerStat | null;
  topAllRounder: AggregatedPlayerStat | null;
}

export interface TeamRecordMetric {
  teamName: string;
  value: number;
}

export interface TournamentRecordsSummary {
  topRaiders: AggregatedPlayerStat[];
  topDefenders: AggregatedPlayerStat[];
  topAllRounders: AggregatedPlayerStat[];
  mvpRace: AggregatedPlayerStat[];
  mvp: AggregatedPlayerStat | null;
  highestMatch: Fixture | null;
  lowestMatch: Fixture | null;
  dominantMatch: Fixture | null;
  closestMatch: Fixture | null;
  highestScoringTeam: TeamRecordMetric | null;
  lowestScoringTeam: TeamRecordMetric | null;
  mostWins: TeamRecordMetric | null;
  mostLosses: TeamRecordMetric | null;
  mostDraws: TeamRecordMetric | null;
  bestTeamAvg: TeamRecordMetric | null;
  bestFormTeam: TeamRecordMetric | null;
  bestCaptain: { captainName: string; teamName: string; wins: number } | null;
  totalRaidPoints: number;
  totalDefencePoints: number;
  totalMatchesPlayed: number;
  progressPercent: number;
  longestStreakTeam: string | null;
  longestStreak: number;
  avgMatchTotalScore: number;
}

export function computeTopPerformers(
  teams: Team[],
  fixtures: Fixture[]
): TopPerformers {
  const all = aggregatePlayerTournamentStats(teams, fixtures);
  if (all.length === 0) {
    return { topRaider: null, topDefender: null, topAllRounder: null };
  }

  const topRaider = [...all].sort((a, b) => b.raidPoints - a.raidPoints)[0] ?? null;
  const topDefender = [...all].sort((a, b) => b.defencePoints - a.defencePoints)[0] ?? null;
  const topAllRounder = [...all].sort((a, b) => b.totalPoints - a.totalPoints)[0] ?? null;

  return { topRaider, topDefender, topAllRounder };
}

export function computeTournamentRecords(
  teams: Team[],
  fixtures: Fixture[]
): TournamentRecordsSummary {
  const allPlayers = aggregatePlayerTournamentStats(teams, fixtures);
  const completed = fixtures.filter(
    (f) => f.status === "Completed" && f.score1 !== null && f.score2 !== null
  );

  const topRaiders = [...allPlayers].sort((a, b) => b.raidPoints - a.raidPoints).slice(0, 3);
  const topDefenders = [...allPlayers].sort((a, b) => b.defencePoints - a.defencePoints).slice(0, 3);
  const topAllRounders = [...allPlayers].sort((a, b) => b.totalPoints - a.totalPoints).slice(0, 3);
  const mvpRace = [...allPlayers].sort((a, b) => b.totalPoints - a.totalPoints).slice(0, 5);
  const mvp = topAllRounders[0] ?? null;

  let highestMatch: Fixture | null = null;
  let lowestMatch: Fixture | null = null;
  let dominantMatch: Fixture | null = null;
  let closestMatch: Fixture | null = null;

  if (completed.length > 0) {
    highestMatch = completed.reduce((a, b) =>
      (a.score1! + a.score2!) >= (b.score1! + b.score2!) ? a : b
    );
    lowestMatch = completed.reduce((a, b) =>
      (a.score1! + a.score2!) <= (b.score1! + b.score2!) ? a : b
    );
    dominantMatch = completed.reduce((a, b) =>
      Math.abs(a.score1! - a.score2!) >= Math.abs(b.score1! - b.score2!) ? a : b
    );
    closestMatch = completed.reduce((a, b) =>
      Math.abs(a.score1! - a.score2!) <= Math.abs(b.score1! - b.score2!) ? a : b
    );
  }

  const streaks = new Map<string, number>();
  for (const t of teams) streaks.set(t.name, 0);

  let longestStreakTeam: string | null = null;
  let longestStreak = 0;

  for (const m of completed) {
    if (m.score1! > m.score2!) {
      const next = (streaks.get(m.team1Name) ?? 0) + 1;
      streaks.set(m.team1Name, next);
      streaks.set(m.team2Name, 0);
      if (next > longestStreak) {
        longestStreak = next;
        longestStreakTeam = m.team1Name;
      }
    } else if (m.score2! > m.score1!) {
      const next = (streaks.get(m.team2Name) ?? 0) + 1;
      streaks.set(m.team2Name, next);
      streaks.set(m.team1Name, 0);
      if (next > longestStreak) {
        longestStreak = next;
        longestStreakTeam = m.team2Name;
      }
    }
  }

  const teamStats = new Map<
    string,
    { scored: number; wins: number; losses: number; draws: number; played: number }
  >();
  for (const t of teams) {
    teamStats.set(t.name, { scored: 0, wins: 0, losses: 0, draws: 0, played: 0 });
  }

  for (const m of completed) {
    const s1 = teamStats.get(m.team1Name);
    const s2 = teamStats.get(m.team2Name);
    if (s1) {
      s1.played += 1;
      s1.scored += m.score1!;
    }
    if (s2) {
      s2.played += 1;
      s2.scored += m.score2!;
    }
    if (m.score1! > m.score2!) {
      if (s1) s1.wins += 1;
      if (s2) s2.losses += 1;
    } else if (m.score2! > m.score1!) {
      if (s2) s2.wins += 1;
      if (s1) s1.losses += 1;
    } else {
      if (s1) s1.draws += 1;
      if (s2) s2.draws += 1;
    }
  }

  const teamEntries = Array.from(teamStats.entries());
  const pickMax = (fn: (v: { scored: number; wins: number; losses: number; draws: number; played: number }) => number): TeamRecordMetric | null => {
    if (teamEntries.length === 0) return null;
    const best = teamEntries.reduce((a, b) => (fn(a[1]) >= fn(b[1]) ? a : b));
    return { teamName: best[0], value: fn(best[1]) };
  };
  const pickMin = (fn: (v: { scored: number; wins: number; losses: number; draws: number; played: number }) => number): TeamRecordMetric | null => {
    if (teamEntries.length === 0) return null;
    const best = teamEntries.reduce((a, b) => (fn(a[1]) <= fn(b[1]) ? a : b));
    return { teamName: best[0], value: fn(best[1]) };
  };

  const highestScoringTeam = pickMax((v) => v.scored);
  const lowestScoringTeam = pickMin((v) => v.scored);
  const mostWins = pickMax((v) => v.wins);
  const mostLosses = pickMax((v) => v.losses);
  const mostDraws = pickMax((v) => v.draws);
  const bestTeamAvg = pickMax((v) => (v.played > 0 ? Number((v.scored / v.played).toFixed(1)) : 0));

  let bestFormTeam: TeamRecordMetric | null = null;
  for (const t of teams) {
    const recent = completed
      .filter((m) => m.team1Name === t.name || m.team2Name === t.name)
      .slice(-5);
    const pts = recent.reduce((acc, m) => {
      if (
        (m.team1Name === t.name && m.score1! > m.score2!) ||
        (m.team2Name === t.name && m.score2! > m.score1!)
      ) {
        return acc + 3;
      }
      if (m.score1 === m.score2) return acc + 1;
      return acc;
    }, 0);
    if (!bestFormTeam || pts > bestFormTeam.value) {
      bestFormTeam = { teamName: t.name, value: pts };
    }
  }

  let bestCaptain: { captainName: string; teamName: string; wins: number } | null = null;
  for (const t of teams) {
    const captain = t.players.find((p) => p.captain);
    if (!captain) continue;
    const wins = teamStats.get(t.name)?.wins ?? 0;
    if (!bestCaptain || wins > bestCaptain.wins) {
      bestCaptain = { captainName: captain.name, teamName: t.name, wins };
    }
  }

  const totalRaidPoints = allPlayers.reduce((sum, p) => sum + p.raidPoints, 0);
  const totalDefencePoints = allPlayers.reduce((sum, p) => sum + p.defencePoints, 0);
  const totalScoreSum = completed.reduce((sum, m) => sum + m.score1! + m.score2!, 0);
  const avgMatchTotalScore = completed.length
    ? Number((totalScoreSum / completed.length).toFixed(1))
    : 0;

  return {
    topRaiders,
    topDefenders,
    topAllRounders,
    mvpRace,
    mvp,
    highestMatch,
    lowestMatch,
    dominantMatch,
    closestMatch,
    highestScoringTeam,
    lowestScoringTeam,
    mostWins,
    mostLosses,
    mostDraws,
    bestTeamAvg,
    bestFormTeam,
    bestCaptain,
    totalRaidPoints,
    totalDefencePoints,
    totalMatchesPlayed: completed.length,
    progressPercent: fixtures.length ? Math.round((completed.length / fixtures.length) * 100) : 0,
    longestStreakTeam,
    longestStreak,
    avgMatchTotalScore
  };
}
