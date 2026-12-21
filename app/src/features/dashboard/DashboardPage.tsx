import { useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  Award,
  Calendar,
  Flame,
  Shield,
  Star,
  Trophy,
  Users
} from "lucide-react";
import type { AggregatedPlayerStat, Fixture, TournamentWorkspace } from "../../domain/models.ts";
import { computeLeagueStandings, getTournamentChampion } from "../../domain/standingsEngine.ts";
import { computeTopPerformers, computeTournamentRecords } from "../../domain/recordsEngine.ts";
import { aggregatePlayerTournamentStats } from "../../domain/scoringEngine.ts";
import { KpiCard, PlayerAvatar, StateBanner, StatusBadge } from "../../components/index.ts";
import type { AppRouteId } from "../../app/routes.ts";

export interface DashboardPageProps {
  workspace: TournamentWorkspace;
  onNavigate: (route: AppRouteId) => void;
  onTriggerImport: () => void;
  onOpenLiveMatch?: (fixtureId: string) => void;
  onOpenPlayer?: (playerId: string) => void;
  onOpenTeamProgress?: (teamId: string) => void;
}

function getFixtureDisplayScores(match: Fixture): { s1: number; s2: number } {
  if (match.status === "Completed" && match.score1 !== null && match.score2 !== null) {
    return { s1: match.score1, s2: match.score2 };
  }
  if (match.status === "Live" && match.liveState) {
    const ls = match.liveState.liveScore;
    return {
      s1: ls.r1 + ls.d1 + ls.a1 + ls.e1,
      s2: ls.r2 + ls.d2 + ls.a2 + ls.e2
    };
  }
  return { s1: match.score1 ?? 0, s2: match.score2 ?? 0 };
}

function formatMatchPair(m: Fixture | null): string {
  if (!m) return "-";
  return `${m.team1Name} ${m.score1 ?? 0} - ${m.score2 ?? 0} ${m.team2Name}`;
}

export function DashboardPage({
  workspace,
  onNavigate,
  onTriggerImport,
  onOpenLiveMatch,
  onOpenPlayer,
  onOpenTeamProgress
}: DashboardPageProps) {
  const totalPlayers = workspace.teams.reduce((sum, t) => sum + t.players.length, 0);
  const completedCount = workspace.fixtures.filter((f) => f.status === "Completed").length;
  const liveCount = workspace.fixtures.filter((f) => f.status === "Live").length;

  const standings = computeLeagueStandings(workspace.teams, workspace.fixtures, {
    tournamentId: workspace.id,
    policy: workspace.settings.disqualifiedTeamPolicy
  });
  const top4 = standings.slice(0, 4);
  const champion = getTournamentChampion(
    standings,
    workspace.fixtures,
    workspace.teams,
    workspace.id
  );
  const performers = computeTopPerformers(workspace.teams, workspace.fixtures);
  const records = computeTournamentRecords(workspace.teams, workspace.fixtures);
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const allPlayerStats = useMemo(() => aggregatePlayerTournamentStats(workspace.teams, workspace.fixtures), [workspace.teams, workspace.fixtures]);

  const standingIcon = {
    raider: <Flame size={16} color="var(--accent-warning)" />,
    defender: <Shield size={16} color="var(--accent-info)" />,
    allrounder: <Star size={16} color="var(--accent-gold)" />
  };

  const photoMap = useMemo(() => {
    const map = new Map<string, string | undefined>();
    for (const team of workspace.teams) {
      for (const player of team.players) {
        if (player.photoDataUrl) {
          map.set(player.id, player.photoDataUrl);
        }
      }
    }
    return map;
  }, [workspace.teams]);

  const isEmpty = workspace.teams.length === 0 && workspace.fixtures.length === 0;
  const { info } = workspace;

  const renderSpotlight = (
    stat: AggregatedPlayerStat | null,
    label: string,
    metricText: string,
    emptyText: string,
    icon: ReactNode,
    testId: string
  ) => (
    <article className="card top-performer-card" data-testid={testId}>
      <div className="kpi-header">
        <span className="card-label">{label}</span>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {stat ? <span className="badge warning">#1</span> : null}
          {icon}
        </div>
      </div>

      {stat ? (
        <button type="button" className="top-performer-body top-performer-button" onClick={() => onOpenPlayer?.(stat.playerId)} aria-label={`View profile ${stat.name}`}>
          <PlayerAvatar
            name={stat.name}
            jnum={stat.jnum}
            photoDataUrl={photoMap.get(stat.playerId)}
            size="lg"
          />
          <div className="top-performer-info">
            <div className="top-performer-name">{stat.name}</div>
            <div className="top-performer-meta">
              <span>#{stat.jnum}</span>
              <span>· {stat.teamName}</span>
            </div>
            <div className="top-performer-stat">{metricText}</div>
          </div>
        </button>
      ) : (
        <>
          <div className="card-value" style={{ fontSize: 22 }}>
            -
          </div>
          <div className="card-sub">{emptyText}</div>
        </>
      )}
    </article>
  );

  const renderLeaderboardCategory = (
    title: string,
    icon: ReactNode,
    rows: AggregatedPlayerStat[],
    metricValue: (p: AggregatedPlayerStat) => string,
    emptyLabel: string,
    testId: string
  ) => (
    <div className="top-category-panel top-category-panel-pro" data-testid={testId}>
      <div className="top-category-header">
        <span className="section-heading" style={{ fontSize: 14 }}>
          {icon}
          {title}
        </span>
        <div className="top-category-actions">
          {allPlayerStats.length > 3 ? (
            <button type="button" className="btn" onClick={() => setShowAll((current) => ({ ...current, [testId]: !current[testId] }))}>
              {showAll[testId] ? "Top 3" : "View All"}
            </button>
          ) : null}
          <span className="badge">{rows.length}</span>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="field-hint">{emptyLabel}</p>
      ) : (
        <div className="top-rank-list">
          {(showAll[testId] ? [...allPlayerStats].sort((a,b) => (title.includes("Raider") ? b.raidPoints-a.raidPoints : title.includes("Defender") ? b.defencePoints-a.defencePoints : b.totalPoints-a.totalPoints)) : rows).map((p, idx) => (
            <button type="button" key={p.playerId} className={`top-rank-row top-rank-row-pro top-rank-button ${idx === 0 ? "leader" : ""}`} onClick={() => onOpenPlayer?.(p.playerId)} aria-label={`View profile ${p.name}`}>
              <div className="top-rank-left">
                <span className="top-rank-pos">#{idx + 1}</span>
                <PlayerAvatar
                  name={p.name}
                  jnum={p.jnum}
                  photoDataUrl={photoMap.get(p.playerId)}
                  size="sm"
                />
                <div className="top-rank-player">
                  <div className="top-rank-name">{p.name}</div>
                  <div className="top-rank-team">
                    #{p.jnum} · {p.teamName}
                  </div>
                </div>
              </div>
              <div className="top-rank-metric"><strong>{metricValue(p).split(" ")[0]}</strong><small>{metricValue(p).split(" ").slice(1).join(" ")}</small></div>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <section className="dashboard-brand" aria-label="PlayGrid tournament dashboard">
        <img src={`${import.meta.env.BASE_URL}assets/logo.webp`} alt="PlayGrid Logo" />
        <div><div className="dashboard-brand-name">PlayGrid</div><p>Every Game. One Platform.</p></div>
        <span className="dashboard-sport-pill"><Trophy size={14} /> Kabaddi</span>
      </section>
      {isEmpty ? (
        <StateBanner
          tone="info"
          message="No tournament teams or fixtures loaded yet. Set up your tournament, add teams, or import a JSON backup (v1/v2)."
          action={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn primary" onClick={() => onNavigate("tournament")}>
                Set Up Tournament
              </button>
              <button type="button" className="btn" onClick={onTriggerImport}>
                Import JSON Backup
              </button>
            </div>
          }
        />
      ) : null}

      <section className="card-grid" aria-label="Tournament KPIs">
        <KpiCard
          label="Total Teams"
          value={workspace.teams.length}
          subLabel={workspace.teams.length >= 2 ? "Ready for fixtures" : "Add at least 2 teams"}
          icon={<Users size={18} color="var(--accent-info)" />}
          testId="kpi-teams"
        />
        <KpiCard
          label="Total Players"
          value={totalPlayers}
          subLabel={`Max ${workspace.settings.maxPlayers} per team`}
          icon={<Activity size={18} color="var(--accent-success)" />}
          testId="kpi-players"
        />
        <KpiCard
          label="Total Matches"
          value={workspace.fixtures.length}
          subLabel={`${completedCount} Completed · ${liveCount} Live`}
          icon={<Calendar size={18} color="var(--accent-primary)" />}
          testId="kpi-matches"
        />
        <KpiCard
          label="Champion"
          value={champion ?? "---"}
          subLabel={champion ? "Tournament Leader / Winner" : "Pending match completion"}
          icon={<Trophy size={18} color="var(--accent-gold)" />}
          testId="kpi-champion"
        />
      </section>

      <section className="performer-grid" aria-label="Top Performers">
        {renderSpotlight(
          performers.topRaider,
          "Top Raider",
          performers.topRaider ? `${performers.topRaider.raidPoints} Raid Pts` : "",
          "No raid points recorded",
          <Flame size={18} color="var(--accent-warning)" />,
          "top-raider-card"
        )}
        {renderSpotlight(
          performers.topDefender,
          "Top Defender",
          performers.topDefender ? `${performers.topDefender.defencePoints} Defence Pts` : "",
          "No defence points recorded",
          <Shield size={18} color="var(--accent-info)" />,
          "top-defender-card"
        )}
        {renderSpotlight(
          performers.topAllRounder,
          "Top All Rounder",
          performers.topAllRounder ? `${performers.topAllRounder.totalPoints} Total Pts` : "",
          "No match points recorded",
          <Star size={18} color="var(--accent-gold)" />,
          "top-allrounder-card"
        )}
      </section>

      <section className="card" aria-label="Top Players" data-testid="top-players-section">
        <div className="section-header">
          <div><h2 className="section-heading"><Award size={18} color="var(--accent-gold)" />Top Players</h2><p className="top-players-caption">Tournament leaders ranked from recorded match performance</p></div>
          <button type="button" className="btn" onClick={() => onNavigate("players")}>
            All Players
          </button>
        </div>

        <div className="top-players-grid">
          {renderLeaderboardCategory(
            "Top Raiders",
            standingIcon.raider,
            records.topRaiders,
            (p) => `${p.raidPoints} Raid`,
            "No raiders ranked yet.",
            "top-raiders-list"
          )}
          {renderLeaderboardCategory(
            "Top Defenders",
            standingIcon.defender,
            records.topDefenders,
            (p) => `${p.defencePoints} Def`,
            "No defenders ranked yet.",
            "top-defenders-list"
          )}
          {renderLeaderboardCategory(
            "Top All-Rounders",
            standingIcon.allrounder,
            records.topAllRounders,
            (p) => `${p.totalPoints} Pts`,
            "No all-rounders ranked yet.",
            "top-allrounders-list"
          )}
        </div>
      </section>

      <section className="dashboard-split">
        <article className="card" aria-label="Top 4 Teams Standings">
          <div className="section-header">
            <h2 className="section-heading">
              <Trophy size={18} color="var(--accent-gold)" />
              Top 4 Teams
            </h2>
            <button type="button" className="btn" onClick={() => onNavigate("points")}>
              Full Table
            </button>
          </div>

          {top4.length === 0 ? (
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              No teams registered yet.
            </p>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Team</th>
                    <th>P</th>
                    <th>W</th>
                    <th>L</th>
                    <th>D</th>
                    <th>Diff</th>
                    <th>Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {top4.map((row, idx) => (
                    <tr key={row.teamId}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 700 }}>
                        {onOpenTeamProgress ? (
                          <button
                            type="button"
                            className="player-name-link"
                            onClick={() => onOpenTeamProgress(row.teamId)}
                          >
                            {row.teamName}
                          </button>
                        ) : (
                          row.teamName
                        )}
                      </td>
                      <td>{row.played}</td>
                      <td style={{ color: "var(--accent-success)" }}>{row.won}</td>
                      <td style={{ color: "var(--accent-danger)" }}>{row.lost}</td>
                      <td>{row.draw}</td>
                      <td>{row.scoreDiff >= 0 ? `+${row.scoreDiff}` : row.scoreDiff}</td>
                      <td style={{ fontWeight: 800 }}>{row.pts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>

        <article className="card" aria-label="Tournament Information">
          <div className="section-header">
            <h2 className="section-heading">
              <Award size={18} color="var(--accent-primary)" />
              {info.tournamentName || "Tournament Overview"}
            </h2>
            <button type="button" className="btn" onClick={() => onNavigate("tournament")}>
              Manage
            </button>
          </div>

          <div className="info-list">
            <div className="info-item">
              <div className="info-item-label">Organizer</div>
              <div className="info-item-val">{info.organizer || "-"}</div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Venue</div>
              <div className="info-item-val">{info.venue || "-"}</div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Schedule</div>
              <div className="info-item-val">
                {info.startDate ? `${info.startDate}${info.endDate ? ` → ${info.endDate}` : ""}` : "-"}
              </div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Entry Fee / Prize</div>
              <div className="info-item-val">
                ₹{info.entryFee} / ₹{info.prizeAmount}
              </div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Sponsor</div>
              <div className="info-item-val">{info.donor || "-"}</div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Rules</div>
              <div className="info-item-val">
                Max {workspace.settings.maxPlayers} players ·{" "}
                {workspace.settings.weightLimitKg > 0
                  ? `${workspace.settings.weightLimitKg} kg`
                  : "No weight limit"}
              </div>
            </div>
          </div>
        </article>
      </section>

      <section className="card match-center-card" aria-label="Match Center">
        <div className="section-header" style={{ marginBottom: 0 }}>
          <h2 className="section-heading">Match Center</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="badge warning">{workspace.fixtures.length} Matches</span>
            <button type="button" className="btn" onClick={() => onNavigate("fixtures")}>
              Open Fixtures
            </button>
          </div>
        </div>

        {workspace.fixtures.length === 0 ? (
          <p className="match-center-empty">
            No fixtures yet — generate fixtures to track live and completed matches here.
          </p>
        ) : (
          <div
            className="match-strip-scroll"
            data-testid="match-center-scroll"
            role="region"
            aria-label="Match Center Schedule List"
            tabIndex={0}
          >
            <div className="match-strip">
              {workspace.fixtures.map((match) => {
                const { s1, s2 } = getFixtureDisplayScores(match);
                return (
                  <article key={match.id} className="match-tile">
                    <div className="match-tile-teams">
                      <span>{match.team1Name}</span>
                      <span style={{ color: "var(--text-muted)", fontSize: 12 }}>VS</span>
                      <span>{match.team2Name}</span>
                    </div>
                    <div className="match-tile-score">
                      {s1} - {s2}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <StatusBadge status={match.status} />
                      <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {match.roundLabel}
                      </span>
                      {onOpenLiveMatch &&
                      match.status !== "Abandoned" &&
                      match.team1Name !== "TBD" &&
                      match.team2Name !== "TBD" ? (
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "3px 8px", minHeight: 26, fontSize: 11 }}
                          onClick={() => onOpenLiveMatch(match.id)}
                        >
                          {match.status === "Live" ? "Live Console" : match.status === "Completed" ? "Inspect" : "Score"}
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="Tournament Records">
        <div className="section-header">
          <h2 className="section-heading">Tournament Records</h2>
          <span className="badge">{records.progressPercent}% Complete</span>
        </div>

        <div style={{ marginBottom: 14 }}>
          <div className="progress-track" aria-label="Tournament completion progress">
            <div className="progress-fill" style={{ width: `${records.progressPercent}%` }} />
          </div>
        </div>

        <div className="records-grid">
          <div className="record-pill">
            <div className="record-pill-label">Highest Scoring Match</div>
            <div className="record-pill-value">{formatMatchPair(records.highestMatch)}</div>
          </div>
          <div className="record-pill">
            <div className="record-pill-label">Most Dominant Win</div>
            <div className="record-pill-value">{formatMatchPair(records.dominantMatch)}</div>
          </div>
          <div className="record-pill">
            <div className="record-pill-label">Highest Scoring Team</div>
            <div className="record-pill-value">
              {records.highestScoringTeam
                ? `${records.highestScoringTeam.teamName} (${records.highestScoringTeam.value} pts)`
                : "-"}
            </div>
          </div>
          <div className="record-pill">
            <div className="record-pill-label">Most Wins</div>
            <div className="record-pill-value">
              {records.mostWins ? `${records.mostWins.teamName} (${records.mostWins.value})` : "-"}
            </div>
          </div>
          <div className="record-pill">
            <div className="record-pill-label">Longest Win Streak</div>
            <div className="record-pill-value">
              {records.longestStreakTeam
                ? `${records.longestStreakTeam} (${records.longestStreak})`
                : "-"}
            </div>
          </div>
          <div className="record-pill">
            <div className="record-pill-label">Best Team Form (Last 5)</div>
            <div className="record-pill-value">
              {records.bestFormTeam
                ? `${records.bestFormTeam.teamName} (${records.bestFormTeam.value} pts)`
                : "-"}
            </div>
          </div>
          <div className="record-pill">
            <div className="record-pill-label">Total Raid / Defence Pts</div>
            <div className="record-pill-value">
              {records.totalRaidPoints} / {records.totalDefencePoints}
            </div>
          </div>
          <div className="record-pill">
            <div className="record-pill-label">MVP Leader</div>
            <div className="record-pill-value">
              {records.mvp ? `${records.mvp.name} (${records.mvp.totalPoints} pts)` : "-"}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
