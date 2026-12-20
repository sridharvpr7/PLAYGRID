import type { DisqualifiedTeamPolicy, Fixture, StandingRow, Team } from "./models.ts";
import { isTeamDisqualifiedForTournament } from "./rosterEngine.ts";

export interface StandingsComputationOptions {
  tournamentId?: string;
  policy?: DisqualifiedTeamPolicy;
}

/**
 * Computes League Points Table from completed Round-Robin fixtures, applying the configured
 * tournament disqualification policy cleanly without fabricating match scores.
 */
export function computeLeagueStandings(
  teams: Team[],
  fixtures: Fixture[],
  options: StandingsComputationOptions = {}
): StandingRow[] {
  const table = new Map<string, StandingRow>();
  const dqSet = new Set<string>();
  const policy: DisqualifiedTeamPolicy = options.policy ?? "exclude_future_preserve_past";

  for (const team of teams) {
    const isDq = isTeamDisqualifiedForTournament(team, options.tournamentId);
    if (isDq) {
      dqSet.add(team.id);
      dqSet.add(team.name);
    }
    table.set(team.name, {
      teamId: team.id,
      teamName: team.name,
      disqualified: isDq,
      played: 0,
      won: 0,
      lost: 0,
      draw: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      scoreDiff: 0,
      pts: 0
    });
  }

  for (const match of fixtures) {
    if (match.format !== "roundrobin") continue;
    if (match.stage === "Friendly" || match.stage === "Custom") continue;

    const t1 = table.get(match.team1Name);
    const t2 = table.get(match.team2Name);
    if (!t1 || !t2) continue;

    if (match.status === "Completed" && match.score1 !== null && match.score2 !== null) {
      t1.played += 1;
      t2.played += 1;
      t1.pointsFor += match.score1;
      t1.pointsAgainst += match.score2;
      t2.pointsFor += match.score2;
      t2.pointsAgainst += match.score1;

      if (match.score1 > match.score2) {
        t1.won += 1;
        t1.pts += 5;
        t2.lost += 1;
      } else if (match.score2 > match.score1) {
        t2.won += 1;
        t2.pts += 5;
        t1.lost += 1;
      } else {
        t1.draw += 1;
        t2.draw += 1;
        t1.pts += 3;
        t2.pts += 3;
      }
      continue;
    }

    // Explicit opt-in policy only: walkover credit for unplayed/walkover-cancelled fixtures vs DQ team,
    // without fabricating match scores (PF/PA remain unchanged).
    if (
      policy === "walkover_losses_remaining" &&
      (match.status === "Upcoming" ||
        (match.status === "Abandoned" && Boolean(match.notes?.includes("Walkover (DQ)"))))
    ) {
      const t1Dq = Boolean(t1.disqualified) || dqSet.has(match.team1Name);
      const t2Dq = Boolean(t2.disqualified) || dqSet.has(match.team2Name);
      if (t1Dq !== t2Dq) {
        const winner = t1Dq ? t2 : t1;
        const loser = t1Dq ? t1 : t2;
        winner.played += 1;
        winner.won += 1;
        winner.pts += 5;
        loser.played += 1;
        loser.lost += 1;
      }
    }
  }

  const rows = Array.from(table.values()).map((r) => ({
    ...r,
    scoreDiff: r.pointsFor - r.pointsAgainst
  }));

  rows.sort((a, b) => {
    if (Boolean(a.disqualified) !== Boolean(b.disqualified)) {
      return a.disqualified ? 1 : -1;
    }
    if (b.pts !== a.pts) return b.pts - a.pts;
    if (b.won !== a.won) return b.won - a.won;
    if (b.scoreDiff !== a.scoreDiff) return b.scoreDiff - a.scoreDiff;
    if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    return a.teamName.localeCompare(b.teamName);
  });

  return rows;
}

export function getTournamentChampion(
  standings: StandingRow[],
  fixtures: Fixture[],
  teams: Team[] = [],
  tournamentId?: string
): string | null {
  const dqNames = new Set(
    teams
      .filter((t) => isTeamDisqualifiedForTournament(t, tournamentId))
      .map((t) => t.name)
  );

  const knockoutMatches = fixtures.filter((f) => f.format === "knockout");
  if (knockoutMatches.length > 0) {
    const finalRound = Math.max(...knockoutMatches.map((m) => m.roundNumber));
    const finalMatch = knockoutMatches.find((m) => m.roundNumber === finalRound);
    if (
      finalMatch?.status === "Completed" &&
      finalMatch.winnerTeamName &&
      !dqNames.has(finalMatch.winnerTeamName)
    ) {
      return finalMatch.winnerTeamName;
    }
    return null;
  }

  const hasCompletedLeague = fixtures.some(
    (f) => f.format === "roundrobin" && f.status === "Completed"
  );
  if (!hasCompletedLeague) return null;

  const eligibleTop = standings.find((row) => !row.disqualified && !dqNames.has(row.teamName));
  return eligibleTop?.teamName ?? null;
}
