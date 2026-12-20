import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Award,
  BarChart3,
  Calendar,
  CalendarCheck,
  FilterX,
  Flame,
  Goal,
  Shield,
  Trophy,
  Users
} from "lucide-react";
import type { TournamentWorkspace } from "../../domain/models.ts";
import { computeTournamentAnalytics } from "../../domain/analyticsEngine.ts";
import { isTeamDisqualifiedForTournament } from "../../domain/rosterEngine.ts";
import { PlayerAvatar } from "../../components/index.ts";

export interface AnalysisPageProps {
  workspace: TournamentWorkspace;
  onExportTournament: () => void;
  onExportMatch: (id: string) => void;
  onOpenPlayer?: (playerId: string) => void;
}

const CHART_COLORS = ["#38bdf8", "#34d399", "#fbbf24", "#a78bfa"];

function formatDateRangeLabel(fromDate: string, toDate: string): string {
  if (fromDate && toDate) return `${fromDate} to ${toDate}`;
  if (fromDate) return `From ${fromDate}`;
  if (toDate) return `Until ${toDate}`;
  return "All match dates";
}

export function AnalysisPage({
  workspace,
  onExportTournament,
  onExportMatch,
  onOpenPlayer
}: AnalysisPageProps) {
  const resolveTeamName = (id: string | null, savedName: string) =>
    id ? (workspace.teams.find((team) => team.id === id)?.name ?? "Unavailable team") : savedName;

  const [selectedTeamId, setSelectedTeamId] = useState(() =>
    typeof window !== "undefined"
      ? (new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("team") ?? "")
      : ""
  );
  const previousAnalysisHash = useRef<string | null>(null);
  const lastOpenedTeamId = useRef("");

  const [showAllRaiders, setShowAllRaiders] = useState(false);
  const [showAllDefenders, setShowAllDefenders] = useState(false);
  const [showAllRounders, setShowAllRounders] = useState(false);

  const [teamId, setTeamId] = useState("");
  const [playerId, setPlayerId] = useState("");
  const [matchId, setMatchId] = useState("");
  const [status, setStatus] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const data = useMemo(
    () =>
      computeTournamentAnalytics(workspace, {
        teamId: teamId || undefined,
        playerId: playerId || undefined,
        matchId: matchId || undefined,
        status: status || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined
      }),
    [workspace, teamId, playerId, matchId, status, fromDate, toDate]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncFromHash = () => {
      const team = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("team") ?? "";
      setSelectedTeamId(team);
      if (!team && lastOpenedTeamId.current) {
        setTeamId((current) => current || lastOpenedTeamId.current);
      }
    };
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);

  const photoMap = useMemo(
    () => new Map(workspace.teams.flatMap((t) => t.players.map((p) => [p.id, p.photoDataUrl] as const))),
    [workspace.teams]
  );

  const hasFilters = Boolean(teamId || playerId || matchId || status || fromDate || toDate);
  const activeFilterCount = [teamId, playerId, matchId, status, fromDate || toDate].filter(Boolean).length;

  const resetFilters = () => {
    setTeamId("");
    setPlayerId("");
    setMatchId("");
    setStatus("");
    setFromDate("");
    setToDate("");
  };

  const openTeam = (id: string) => {
    lastOpenedTeamId.current = id;
    setSelectedTeamId(id);
    if (typeof window !== "undefined") {
      if (!new URLSearchParams(window.location.hash.split("?")[1] ?? "").has("team")) {
        previousAnalysisHash.current = window.location.hash || "#/analysis";
      }
      window.location.hash = `#/analysis?team=${encodeURIComponent(id)}`;
    }
  };

  const backToAnalysis = () => {
    setSelectedTeamId("");
    setTeamId(selectedTeamId);
    if (typeof window !== "undefined") {
      if (
        previousAnalysisHash.current &&
        new URLSearchParams(window.location.hash.split("?")[1] ?? "").has("team")
      ) {
        window.history.back();
      } else {
        window.location.hash = "#/analysis";
      }
    }
  };

  const renderProgressBar = (value: number, max: number, color: string) => (
    <span className="analytics-bar-track">
      <span
        className="analytics-bar-fill"
        style={{
          width: `${max ? Math.max(3, (value / max) * 100) : 0}%`,
          background: color
        }}
      />
    </span>
  );

  const renderPlayerIdentityButton = (
    p: { playerId: string; name: string; jnum: string; teamName?: string },
    subtitle: string
  ) => {
    if (onOpenPlayer) {
      return (
        <button
          type="button"
          className="analytics-player-link"
          onClick={() => onOpenPlayer(p.playerId)}
          aria-label={`Open profile for ${p.name}`}
        >
          <PlayerAvatar
            name={p.name}
            jnum={p.jnum}
            photoDataUrl={photoMap.get(p.playerId)}
            size="sm"
          />
          <div className="analytics-player-info">
            <strong className="analytics-player-name">{p.name}</strong>
            <span>{p.teamName ? `${p.teamName} · #${p.jnum}` : `#${p.jnum}`}</span>
            <small>{subtitle}</small>
          </div>
        </button>
      );
    }

    return (
      <div className="analytics-player-static">
        <PlayerAvatar
          name={p.name}
          jnum={p.jnum}
          photoDataUrl={photoMap.get(p.playerId)}
          size="sm"
        />
        <div className="analytics-player-info">
          <strong>{p.name}</strong>
          <span>{p.teamName ? `${p.teamName} · #${p.jnum}` : `#${p.jnum}`}</span>
          <small>{subtitle}</small>
        </div>
      </div>
    );
  };

  const renderPlayerLeaderboard = (
    title: string,
    players: typeof data.playerSummaries,
    stat: "raidPoints" | "defencePoints" | "totalPoints",
    showAll: boolean,
    toggle: () => void,
    unitLabel: string
  ) => {
    const eligible = players.filter((p) => p[stat] > 0);
    const ranked = eligible.slice(0, showAll ? undefined : 3);
    return (
      <section className="card analytics-card">
        <div className="section-header" style={{ marginBottom: 10 }}>
          <div>
            <h3 className="section-heading">{title}</h3>
            <p className="analytics-subcaption">{eligible.length} ranked performers</p>
          </div>
          {eligible.length > 3 ? (
            <button className="btn analytics-compact-btn" type="button" onClick={toggle}>
              {showAll ? "Top 3" : `View all (${eligible.length})`}
            </button>
          ) : null}
        </div>
        {ranked.length ? (
          <div className="analytics-rank-list">
            {ranked.map((p, index) => {
              const events = data.playerEventCounts(p.playerId);
              const detailText =
                stat === "raidPoints"
                  ? `${events.successfulRaids} raids · ${events.superRaids} super · Tackle ${p.defencePoints}`
                  : stat === "defencePoints"
                    ? `${events.successfulTackles} tackles · ${events.superTackles} super · Raid ${p.raidPoints}`
                    : `Raid ${p.raidPoints} · Tackle ${p.defencePoints}`;
              return (
                <div
                  className={`analytics-player ${index === 0 ? "is-leader" : ""}`}
                  key={p.playerId}
                >
                  <b className={`analytics-rank rank-${index + 1}`}>#{index + 1}</b>
                  {renderPlayerIdentityButton(p, detailText)}
                  <div className="analytics-player-metric">
                    <b className="analytics-player-score">{p[stat]}</b>
                    <small>{unitLabel}</small>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="analytics-empty-box">
            <p className="analytics-empty">
              No recorded {title.toLowerCase()} statistics for these filters.
            </p>
          </div>
        )}
      </section>
    );
  };

  // Dedicated unavailable team URL state
  const selectedTeam = workspace.teams.find((t) => t.id === selectedTeamId);
  if (selectedTeamId && !selectedTeam) {
    return (
      <div className="page-stack analysis-page" data-testid="team-progress-empty">
        <div className="analysis-toolbar">
          <button type="button" className="btn" onClick={() => {
            setSelectedTeamId("");
            if (typeof window !== "undefined") window.location.hash = "#/analysis";
          }}>
            <ArrowLeft size={15} /> Back to Analysis
          </button>
        </div>
        <section className="card analytics-empty-state">
          <Users size={28} color="var(--accent-info)" />
          <h3>Team Not Found</h3>
          <p>
            The requested team profile is not available in the current tournament workspace. Select an active team from Analysis &amp; Insights.
          </p>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              setSelectedTeamId("");
              if (typeof window !== "undefined") window.location.hash = "#/analysis";
            }}
          >
            Return to Analysis &amp; Insights
          </button>
        </section>
      </div>
    );
  }

  // Team Progress View (#/analysis?team=<id>)
  if (selectedTeam) {
    const selectedRecord = data.teamRecords.find((t) => t.teamId === selectedTeamId);
    const teamMatches = data.completed.filter(
      (m) => m.team1Id === selectedTeamId || m.team2Id === selectedTeamId
    );
    const teamPlayers = data.playerSummaries.filter((p) => p.teamId === selectedTeamId);
    const teamPointsAgainst = teamMatches.reduce(
      (sum, m) => sum + (m.team1Id === selectedTeamId ? m.score2! : m.score1!),
      0
    );
    const teamScores = teamMatches.map((m) =>
      m.team1Id === selectedTeamId ? m.score1! : m.score2!
    );
    const teamHigh = teamScores.length ? Math.max(...teamScores) : null;
    const teamWins = teamMatches.filter((m) =>
      m.team1Id === selectedTeamId ? m.score1! > m.score2! : m.score2! > m.score1!
    );
    const teamAvgMargin = teamWins.length
      ? Math.round(
          (teamWins.reduce((sum, m) => sum + Math.abs(m.score1! - m.score2!), 0) /
            teamWins.length) *
            10
        ) / 10
      : null;

    const teamPosition = data.teamPerformance.findIndex((row) => row.teamId === selectedTeam.id) + 1;
    const teamTopRaider = [...teamPlayers].sort((a, b) => b.raidPoints - a.raidPoints)[0];
    const teamTopDefender = [...teamPlayers].sort((a, b) => b.defencePoints - a.defencePoints)[0];
    const teamTopAllRounder = [...teamPlayers].sort((a, b) => b.totalPoints - a.totalPoints)[0];
    const isDq = isTeamDisqualifiedForTournament(selectedTeam, workspace.id);

    return (
      <div className="page-stack analysis-page team-progress-page" data-testid="team-progress-page">
        <div className="analysis-toolbar">
          <button type="button" className="btn" onClick={backToAnalysis}>
            <ArrowLeft size={15} /> Back to Analysis
          </button>
          <button type="button" className="btn primary" onClick={onExportTournament}>
            Export Tournament PDF
          </button>
        </div>

        <section className="card team-progress-header">
          <div className="team-identity">
            {selectedTeam.logoDataUrl ? (
              <img src={selectedTeam.logoDataUrl} alt={selectedTeam.name} />
            ) : (
              <span>{selectedTeam.name.slice(0, 2).toUpperCase()}</span>
            )}
            <div>
              <span className="analysis-eyebrow">
                {workspace.info.tournamentName || "Current Tournament"}
              </span>
              <h2>
                {selectedTeam.name}{" "}
                {isDq ? (
                  <span className="badge danger" style={{ marginLeft: 8, verticalAlign: "middle" }}>
                    DISQUALIFIED
                  </span>
                ) : null}
              </h2>
              <p>
                Points table position {teamPosition || "—"} · {selectedRecord?.wins ?? 0}W /{" "}
                {selectedRecord?.losses ?? 0}L / {selectedRecord?.draws ?? 0}D ·{" "}
                {selectedRecord?.winPercent ?? 0}% win rate
                {isDq && selectedTeam.disqualificationReason
                  ? ` · Reason: ${selectedTeam.disqualificationReason}`
                  : ""}
              </p>
            </div>
          </div>
          <strong className="team-position">#{teamPosition || "—"}</strong>
        </section>

        <section className="analytics-kpis team-progress-kpis">
          {[
            ["Points scored", selectedRecord?.pointsFor ?? 0],
            ["Raid points", selectedRecord?.raid ?? 0],
            ["Tackle points", selectedRecord?.tackle ?? 0],
            ["Average / match", selectedRecord?.averagePoints ?? 0],
            ["Highest score", teamHigh ?? "—"],
            ["Avg winning margin", teamAvgMargin ?? "—"]
          ].map(([label, value]) => (
            <article className="card analytics-kpi analytics-kpi-compact" key={String(label)}>
              <span className="analytics-kpi-label">{label}</span>
              <strong>{value}</strong>
            </article>
          ))}
        </section>

        <section className="analytics-two-col">
          <article className="card analytics-card">
            <h3 className="section-heading">Match-by-match scoring</h3>
            {teamMatches.length ? (
              <div className="team-progress-bars">
                {teamMatches.map((m, i) => {
                  const own = m.team1Id === selectedTeam.id ? m.score1! : m.score2!;
                  const opp = m.team1Id === selectedTeam.id ? m.score2! : m.score1!;
                  const max = Math.max(1, ...teamMatches.flatMap((x) => [x.score1!, x.score2!]));
                  return (
                    <div
                      className="team-progress-match"
                      key={m.id}
                      title={`${selectedTeam.name}: ${own}; opponent: ${opp}`}
                    >
                      <span>#{i + 1}</span>
                      <strong>
                        {own}–{opp}
                      </strong>
                      {renderProgressBar(own, max, CHART_COLORS[0]!)}
                      <small>{m.matchDate || m.roundLabel}</small>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="analytics-empty">
                No completed matches for this team in the selected filters.
              </p>
            )}
          </article>

          <article className="card analytics-card">
            <h3 className="section-heading">Points scored vs conceded</h3>
            {selectedRecord?.played ? (
              <>
                <div className="analytics-team-bar">
                  <div>
                    <strong>Scored</strong>
                    <span>{selectedRecord.pointsFor} pts</span>
                  </div>
                  {renderProgressBar(
                    selectedRecord.pointsFor,
                    Math.max(selectedRecord.pointsFor, teamPointsAgainst),
                    CHART_COLORS[0]!
                  )}
                </div>
                <div className="analytics-team-bar">
                  <div>
                    <strong>Conceded</strong>
                    <span>{teamPointsAgainst} pts</span>
                  </div>
                  {renderProgressBar(
                    teamPointsAgainst,
                    Math.max(selectedRecord.pointsFor, teamPointsAgainst),
                    CHART_COLORS[1]!
                  )}
                </div>
                <div className="analytics-team-bar">
                  <div>
                    <strong>Raid / Tackle</strong>
                    <span>
                      {selectedRecord.raid} / {selectedRecord.tackle}
                    </span>
                  </div>
                  <div className="analytics-stacked">
                    <i
                      style={{
                        width: `${
                          selectedRecord.raid + selectedRecord.tackle
                            ? (selectedRecord.raid /
                                (selectedRecord.raid + selectedRecord.tackle)) *
                              100
                            : 0
                        }%`
                      }}
                    />
                    <i
                      style={{
                        width: `${
                          selectedRecord.raid + selectedRecord.tackle
                            ? (selectedRecord.tackle /
                                (selectedRecord.raid + selectedRecord.tackle)) *
                              100
                            : 0
                        }%`
                      }}
                    />
                  </div>
                </div>
              </>
            ) : (
              <p className="analytics-empty">No completed match breakdowns yet.</p>
            )}
          </article>

          <article className="card analytics-card analytics-wide">
            <h3 className="section-heading">Match history</h3>
            {teamMatches.length ? (
              teamMatches.map((m) => {
                const own = m.team1Id === selectedTeam.id ? m.score1! : m.score2!;
                const opp = m.team1Id === selectedTeam.id ? m.score2! : m.score1!;
                const opponent =
                  m.team1Id === selectedTeam.id
                    ? resolveTeamName(m.team2Id, m.team2Name)
                    : resolveTeamName(m.team1Id, m.team1Name);
                return (
                  <div className="team-history-row" key={m.id}>
                    <strong>{opponent}</strong>
                    <span>{m.matchDate || m.roundLabel}</span>
                    <b>
                      {own}–{opp}
                    </b>
                    <span
                      className={
                        own > opp ? "team-result-win" : own < opp ? "team-result-loss" : ""
                      }
                    >
                      {own > opp
                        ? `Win by ${own - opp}`
                        : own < opp
                          ? `Loss by ${opp - own}`
                          : "Draw"}
                    </span>
                    <button type="button" className="btn" onClick={() => onExportMatch(m.id)}>
                      Match PDF
                    </button>
                  </div>
                );
              })
            ) : (
              <p className="analytics-empty">No match history is available.</p>
            )}
          </article>

          <article className="card analytics-card analytics-wide">
            <h3 className="section-heading">Player contributions</h3>
            {teamPlayers.length ? (
              teamPlayers.slice(0, 8).map((p, i) => (
                <div className="analytics-player" key={p.playerId}>
                  <b className="analytics-rank">#{i + 1}</b>
                  {renderPlayerIdentityButton(
                    { playerId: p.playerId, name: p.name, jnum: p.jnum },
                    `Raid ${p.raidPoints} · Tackle ${p.defencePoints}`
                  )}
                  <div className="analytics-player-metric">
                    <b className="analytics-player-score">{p.totalPoints}</b>
                    <small>pts</small>
                  </div>
                </div>
              ))
            ) : (
              <p className="analytics-empty">No player scoring statistics recorded.</p>
            )}
            {teamPlayers.length ? (
              <p className="muted team-insight">
                Top raider:{" "}
                {teamTopRaider?.raidPoints
                  ? `${teamTopRaider.name} (${teamTopRaider.raidPoints})`
                  : "not recorded"}{" "}
                · Top defender:{" "}
                {teamTopDefender?.defencePoints
                  ? `${teamTopDefender.name} (${teamTopDefender.defencePoints})`
                  : "not recorded"}{" "}
                · Top all-rounder:{" "}
                {teamTopAllRounder?.totalPoints
                  ? `${teamTopAllRounder.name} (${teamTopAllRounder.totalPoints})`
                  : "not recorded"}
              </p>
            ) : null}
          </article>
        </section>
      </div>
    );
  }

  // Main Analysis & Insights View
  const maxTeamPoints = Math.max(0, ...data.teamRecords.map((t) => t.pointsFor));
  const maxScore = Math.max(0, ...data.completed.flatMap((m) => [m.score1 ?? 0, m.score2 ?? 0]));
  const totalResults =
    data.resultDistribution.team1Wins +
    data.resultDistribution.team2Wins +
    data.resultDistribution.draws;
  const highestTeamPoints = [...data.teamRecords].sort((a, b) => b.pointsFor - a.pointsFor)[0];
  const bestDefense = [...data.teamRecords]
    .filter((t) => t.played)
    .sort((a, b) => b.tackle - a.tackle)[0];
  const scoringTrend = [...data.completed]
    .sort(
      (a, b) =>
        (a.matchDate ?? a.completedAt ?? "").localeCompare(b.matchDate ?? b.completedAt ?? "") ||
        a.roundNumber - b.roundNumber
    )
    .map((match, index) => ({
      match,
      index: index + 1,
      points: match.score1! + match.score2!
    }));
  const topPerformance = data.playerSummaries.filter((player) => player.totalPoints > 0).slice(0, 5);
  const topRaider = data.topRaiders[0]?.raidPoints ? data.topRaiders[0] : null;
  const topDefender = data.topDefenders[0]?.defencePoints ? data.topDefenders[0] : null;

  const selectedTeamFilterName = workspace.teams.find((t) => t.id === teamId)?.name ?? null;
  const selectedPlayerFilterName =
    workspace.teams.flatMap((t) => t.players).find((p) => p.id === playerId)?.name ?? null;

  const kpiCards = [
    {
      label: "Total matches",
      value: data.totalFixtures,
      sub: `${data.tournamentProgress}% schedule progress`,
      icon: Calendar,
      tone: "info"
    },
    {
      label: "Completed matches",
      value: data.completedMatches,
      sub: `${data.totalPoints} total points scored`,
      icon: CalendarCheck,
      tone: "success"
    },
    {
      label: "Total teams",
      value: data.totalTeams,
      sub: data.mostSuccessfulTeam?.played
        ? `Leader: ${data.mostSuccessfulTeam.teamName}`
        : "No completed leader yet",
      icon: Users,
      tone: "primary"
    },
    {
      label: "Total players",
      value: data.totalPlayers,
      sub: `${data.averagePointsPerMatch} avg match pts`,
      icon: Activity,
      tone: "gold"
    },
    {
      label: "Top raider",
      value: topRaider ? topRaider.name : "—",
      sub: topRaider ? `${topRaider.raidPoints} raid points` : "No raid points recorded",
      icon: Flame,
      tone: "warning",
      playerId: topRaider?.playerId
    },
    {
      label: "Top defender",
      value: topDefender ? topDefender.name : "—",
      sub: topDefender ? `${topDefender.defencePoints} tackle points` : "No tackle points recorded",
      icon: Shield,
      tone: "info",
      playerId: topDefender?.playerId
    }
  ];

  const isWorkspaceEmpty = workspace.fixtures.length === 0;
  const isFilterEmpty = hasFilters && data.matches.length === 0;

  return (
    <div className="page-stack analysis-page" data-testid="analysis-page">
      {/* A. Page Header */}
      <section className="analysis-hero card">
        <div className="analysis-hero-copy">
          <div className="analysis-eyebrow-row">
            <span className="analysis-eyebrow">TOURNAMENT INTELLIGENCE</span>
            <span className="badge">
              {workspace.info.tournamentName || "Current Tournament"}
            </span>
          </div>
          <h2 className="analysis-page-title">Analysis &amp; Insights</h2>
          <p className="analysis-subtitle">
            Verified performance analytics across teams, raiders, defenders, standings, and completed matches.
          </p>
          <div className="analysis-context-pills" aria-label="Active analysis context">
            <span className="badge">
              {formatDateRangeLabel(fromDate, toDate)}
            </span>
            <span className="badge">
              {data.completedMatches} / {data.totalFixtures} completed
            </span>
            {selectedTeamFilterName ? <span className="badge upcoming">Team: {selectedTeamFilterName}</span> : null}
            {selectedPlayerFilterName ? <span className="badge upcoming">Player: {selectedPlayerFilterName}</span> : null}
            {status ? <span className="badge warning">Status: {status}</span> : null}
          </div>
        </div>
        <div className="analysis-hero-actions">
          {hasFilters ? (
            <button type="button" className="btn" onClick={resetFilters}>
              <FilterX size={15} /> Reset filters
            </button>
          ) : null}
          <button className="btn primary" type="button" onClick={onExportTournament}>
            Export Tournament PDF
          </button>
        </div>
      </section>

      {/* D. Filters */}
      <section className="card analytics-filters" aria-label="Analytics Filters">
        <div className="section-header">
          <div>
            <h3 className="section-heading">Filters</h3>
            <p className="muted">
              All KPI cards, charts, leaderboards, and match summaries update together.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {activeFilterCount > 0 ? (
              <span className="badge upcoming">{activeFilterCount} active</span>
            ) : null}
            {hasFilters ? (
              <button type="button" className="btn" onClick={resetFilters}>
                <FilterX size={15} /> Reset filters
              </button>
            ) : null}
          </div>
        </div>
        <div className="analytics-filter-grid">
          <label className="field">
            <span>Tournament</span>
            <input
              value={workspace.info.tournamentName || "Current tournament"}
              readOnly
              aria-label="Tournament"
            />
          </label>
          <label className="field">
            <span>Team</span>
            <select
              aria-label="Filter by team"
              value={teamId}
              onChange={(e) => {
                setTeamId(e.target.value);
                setPlayerId("");
              }}
            >
              <option value="">All teams</option>
              {workspace.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Player</span>
            <select
              aria-label="Filter by player"
              value={playerId}
              onChange={(e) => setPlayerId(e.target.value)}
            >
              <option value="">All players</option>
              {workspace.teams
                .filter((t) => !teamId || t.id === teamId)
                .flatMap((t) =>
                  t.players.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {t.name}
                    </option>
                  ))
                )}
            </select>
          </label>
          <label className="field">
            <span>Match status</span>
            <select
              aria-label="Filter by status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {["Upcoming", "Live", "Completed", "Abandoned"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>From</span>
            <input
              aria-label="Start date"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </label>
          <label className="field">
            <span>To</span>
            <input
              aria-label="End date"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </label>
          <label className="field analytics-filter-span-2">
            <span>Specific match</span>
            <select
              aria-label="Filter by match"
              value={matchId}
              onChange={(e) => setMatchId(e.target.value)}
            >
              <option value="">All matches</option>
              {data.matches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.team1Name} vs {m.team2Name} · {m.matchDate || m.status}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* B. KPI Section */}
      <section className="analytics-kpis" aria-label="Analytics Summary KPIs">
        {kpiCards.map(({ label, value, sub, icon: Icon, tone, playerId: targetPid }) => (
          <article className="card analytics-kpi" key={label}>
            <span className={`analytics-kpi-icon tone-${tone}`}>
              <Icon size={18} />
            </span>
            <div className="analytics-kpi-body">
              <span className="analytics-kpi-label">{label}</span>
              {targetPid && onOpenPlayer ? (
                <button
                  type="button"
                  className="player-name-link analytics-kpi-link"
                  onClick={() => onOpenPlayer(targetPid)}
                >
                  {value}
                </button>
              ) : (
                <strong>{value}</strong>
              )}
              <small className="analytics-kpi-sub">{sub}</small>
            </div>
          </article>
        ))}
      </section>

      {/* Filter / Global Empty State when no matches exist */}
      {isFilterEmpty ? (
        <section className="card analytics-empty-state" data-testid="analysis-filter-empty">
          <FilterX size={28} color="var(--accent-gold)" />
          <h3>No matches match the current filters</h3>
          <p>
            No fixtures or statistics match the selected team, player, status, or date range. Reset filters to view all saved tournament insights.
          </p>
          <button type="button" className="btn primary" onClick={resetFilters}>
            Reset All Filters
          </button>
        </section>
      ) : isWorkspaceEmpty ? (
        <section className="card analytics-empty-state" data-testid="analysis-matches-empty">
          <BarChart3 size={28} color="var(--accent-info)" />
          <h3>No Matches Recorded Yet</h3>
          <p>
            Generate fixtures and complete matches to unlock team comparisons, scoring trends, raider &amp; defender leaderboards, and points table rankings.
          </p>
        </section>
      ) : (
        <>
          {/* Match-Data Highlights */}
          <section className="analytics-insights card">
            <div className="section-header" style={{ marginBottom: 10 }}>
              <div>
                <span className="analysis-eyebrow">MATCH-DATA HIGHLIGHTS</span>
                <h3 className="section-heading">Tournament insights</h3>
              </div>
              <span className="badge">{data.averagePointsPerMatch} avg pts / match</span>
            </div>
            <div className="insight-grid">
              <p>
                <Trophy /> Highest scoring team{" "}
                <b>{highestTeamPoints?.played ? highestTeamPoints.teamName : "No team yet"}</b>
                <span>
                  {highestTeamPoints?.played
                    ? `${highestTeamPoints.pointsFor} points`
                    : "Complete a match to reveal this insight"}
                </span>
              </p>
              <p>
                <Goal /> Leading raider{" "}
                {topRaider && onOpenPlayer ? (
                  <button
                    type="button"
                    className="player-name-link"
                    onClick={() => onOpenPlayer(topRaider.playerId)}
                  >
                    {topRaider.name}
                  </button>
                ) : (
                  <b>{topRaider ? topRaider.name : "No raider yet"}</b>
                )}
                <span>
                  {topRaider ? `${topRaider.raidPoints} raid points` : "No player raid points recorded"}
                </span>
              </p>
              <p>
                <Shield /> Most tackle points{" "}
                <b>{bestDefense?.tackle ? bestDefense.teamName : "No team yet"}</b>
                <span>
                  {bestDefense?.tackle
                    ? `${bestDefense.tackle} recorded tackle points`
                    : "No tackle breakdowns recorded"}
                </span>
              </p>
              <p>
                <Activity /> Closest match{" "}
                <b>
                  {data.closestMatch
                    ? `${resolveTeamName(data.closestMatch.team1Id, data.closestMatch.team1Name)} vs ${resolveTeamName(data.closestMatch.team2Id, data.closestMatch.team2Name)}`
                    : "No match yet"}
                </b>
                <span>
                  {data.closestMatch
                    ? `Margin ${Math.abs(data.closestMatch.score1! - data.closestMatch.score2!)}`
                    : "Complete a match to reveal this insight"}
                </span>
              </p>
              <p>
                <Award /> Most wins{" "}
                <b>
                  {data.mostSuccessfulTeam?.played ? data.mostSuccessfulTeam.teamName : "No team yet"}
                </b>
                <span>
                  {data.mostSuccessfulTeam?.played
                    ? `${data.mostSuccessfulTeam.winPercent}% win rate`
                    : "No completed matches recorded"}
                </span>
              </p>
            </div>
          </section>

          {/* Team & Player Analytics Grid */}
          <div className="analytics-two-col">
            <section className="card analytics-card">
              <h3 className="section-heading">Team points comparison</h3>
              {data.teamRecords.some((t) => t.pointsFor > 0) ? (
                data.teamRecords.map((t, i) => (
                  <button
                    type="button"
                    className="analytics-team-bar analytics-team-link"
                    key={t.teamId}
                    onClick={() => openTeam(t.teamId)}
                  >
                    <div>
                      <strong>{t.teamName}</strong>
                      <span>
                        {t.pointsFor} pts · {t.wins}W {t.losses}L {t.draws}D · {t.winPercent}%
                      </span>
                    </div>
                    {renderProgressBar(t.pointsFor, maxTeamPoints, CHART_COLORS[i % CHART_COLORS.length]!)}
                  </button>
                ))
              ) : (
                <p className="analytics-empty">No completed scores are available for comparison.</p>
              )}
            </section>

            <section className="card analytics-card">
              <h3 className="section-heading">Raid vs tackle points</h3>
              {data.teamRecords.some((t) => t.raid + t.tackle > 0) ? (
                data.teamRecords.map((t) => (
                  <div className="analytics-team-bar" key={t.teamId}>
                    <div>
                      <strong>{t.teamName}</strong>
                      <span>
                        Raid {t.raid} · Tackle {t.tackle} · Avg {t.averagePoints}
                      </span>
                    </div>
                    <div className="analytics-stacked">
                      <i
                        style={{
                          width: `${t.raid + t.tackle ? (t.raid / (t.raid + t.tackle)) * 100 : 0}%`
                        }}
                      />
                      <i
                        style={{
                          width: `${t.raid + t.tackle ? (t.tackle / (t.raid + t.tackle)) * 100 : 0}%`
                        }}
                      />
                    </div>
                  </div>
                ))
              ) : (
                <p className="analytics-empty">
                  Score breakdowns were not recorded for the selected matches.
                </p>
              )}
              <div className="analytics-legend">
                <span>Raid</span>
                <span>Tackle</span>
              </div>
            </section>

            <div className="analytics-wide analytics-three-col">
              {renderPlayerLeaderboard(
                "Top Raiders",
                data.topRaiders,
                "raidPoints",
                showAllRaiders,
                () => setShowAllRaiders((v) => !v),
                "raid"
              )}
              {renderPlayerLeaderboard(
                "Top Defenders",
                data.topDefenders,
                "defencePoints",
                showAllDefenders,
                () => setShowAllDefenders((v) => !v),
                "tackle"
              )}
              {renderPlayerLeaderboard(
                "Top All-Rounders",
                data.playerSummaries,
                "totalPoints",
                showAllRounders,
                () => setShowAllRounders((v) => !v),
                "pts"
              )}
            </div>

            <section className="card analytics-card" data-testid="scoring-trend-chart">
              <div className="section-header" style={{ marginBottom: 8 }}>
                <h3 className="section-heading">Tournament scoring trend</h3>
                <span className="badge">{scoringTrend.length} matches</span>
              </div>
              {scoringTrend.length ? (
                <div className="analytics-trend" role="img" aria-label="Completed match total points trend">
                  {scoringTrend.map(({ match, index, points }) => {
                    const maxTrend = Math.max(...scoringTrend.map((entry) => entry.points));
                    return (
                      <div
                        className="analytics-trend-column"
                        key={match.id}
                        title={`${resolveTeamName(match.team1Id, match.team1Name)} ${match.score1}–${match.score2} ${resolveTeamName(match.team2Id, match.team2Name)}: ${points} total points`}
                      >
                        <em className="analytics-trend-value">{points}</em>
                        <span
                          style={{
                            height: `${Math.max(6, maxTrend ? (points / maxTrend) * 100 : 6)}%`
                          }}
                        />
                        <small>M{index}</small>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="analytics-empty">No completed match scores to show a scoring trend.</p>
              )}
            </section>

            <section className="card analytics-card" data-testid="top-player-performance-chart">
              <h3 className="section-heading">Top player performance</h3>
              {topPerformance.length ? (
                topPerformance.map((player, index) => {
                  const maxTotal = Math.max(...topPerformance.map((entry) => entry.totalPoints));
                  return (
                    <div
                      className="analytics-performance-row"
                      key={player.playerId}
                      title={`${player.name} · ${player.teamName}: ${player.totalPoints} total, ${player.raidPoints} raid, ${player.defencePoints} tackle`}
                    >
                      {onOpenPlayer ? (
                        <button
                          type="button"
                          className="player-name-link"
                          onClick={() => onOpenPlayer(player.playerId)}
                        >
                          {player.name}
                        </button>
                      ) : (
                        <strong>{player.name}</strong>
                      )}
                      <div className="analytics-performance-bars">
                        <span className="analytics-bar-track">
                          <span
                            className="analytics-bar-fill"
                            style={{
                              width: `${maxTotal ? (player.totalPoints / maxTotal) * 100 : 0}%`
                            }}
                          />
                        </span>
                        <small>
                          Raid {player.raidPoints} · Tackle {player.defencePoints}
                        </small>
                      </div>
                      <b>
                        #{index + 1} · {player.totalPoints}
                      </b>
                    </div>
                  );
                })
              ) : (
                <p className="analytics-empty">No recorded player points for these filters.</p>
              )}
            </section>

            <section className="card analytics-card">
              <h3 className="section-heading">Win / loss / draw distribution</h3>
              {totalResults ? (
                <>
                  <div className="analytics-result-bars">
                    {[
                      [
                        "Wins",
                        data.resultDistribution.team1Wins + data.resultDistribution.team2Wins,
                        CHART_COLORS[1]!
                      ],
                      ["Draws", data.resultDistribution.draws, CHART_COLORS[2]!]
                    ].map(([label, count, color]) => (
                      <div key={String(label)}>
                        <span>{label}</span>
                        {renderProgressBar(Number(count), totalResults, String(color))}
                        <b>{count}</b>
                      </div>
                    ))}
                  </div>
                  <small className="analytics-subcaption">
                    {totalResults} completed results · wins include either side
                  </small>
                </>
              ) : (
                <p className="analytics-empty">No completed match results yet.</p>
              )}
            </section>

            <section className="card analytics-card">
              <h3 className="section-heading">Highest scores and closest matches</h3>
              {data.completed.length ? (
                <div className="analytics-match-list">
                  {[...data.highestScoringMatches.slice(0, 3), ...(data.closestMatch ? [data.closestMatch] : [])]
                    .filter((m, i, a) => a.findIndex((x) => x.id === m.id) === i)
                    .map((m) => (
                      <div key={m.id}>
                        <strong>
                          {m.team1Name} {m.score1} — {m.score2} {m.team2Name}
                        </strong>
                        <span>
                          {m.score1! + m.score2!} total · margin {Math.abs(m.score1! - m.score2!)}
                        </span>
                        <button type="button" className="btn" onClick={() => onExportMatch(m.id)}>
                          PDF
                        </button>
                      </div>
                    ))}
                </div>
              ) : (
                <p className="analytics-empty">No match scores available.</p>
              )}
            </section>

            <section className="card analytics-card analytics-wide">
              <h3 className="section-heading">Team performance and table position</h3>
              <p className="muted">
                Select a team to open its match history, player contributions, and progress.
              </p>
              {data.teamRecords.some((t) => t.played) ? (
                <div className="analytics-standings-list">
                  {data.teamPerformance.map((row, i) => {
                    const record = data.teamRecords.find((t) => t.teamId === row.teamId);
                    return (
                      <button
                        type="button"
                        className="analytics-table-row analytics-team-link"
                        key={row.teamId}
                        onClick={() => openTeam(row.teamId)}
                      >
                        <b>#{i + 1}</b>
                        <strong>
                          {row.teamName}
                          {row.disqualified ? " (DISQUALIFIED)" : ""}
                        </strong>
                        <span>
                          {record?.wins ?? 0}W / {record?.losses ?? 0}L / {record?.draws ?? 0}D
                        </span>
                        <span>{record?.winPercent ?? 0}% wins</span>
                        <span>{record?.pointsFor ?? 0} PF</span>
                        <span>{row.pts} table pts</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="analytics-empty">Standings appear after completed league matches.</p>
              )}
            </section>

            <section className="card analytics-card analytics-wide">
              <h3 className="section-heading">Match score comparison</h3>
              {data.completed.length ? (
                data.completed.map((m) => (
                  <div className="analytics-match" key={m.id}>
                    <div>
                      <strong title={resolveTeamName(m.team1Id, m.team1Name)}>
                        {resolveTeamName(m.team1Id, m.team1Name)}
                      </strong>
                      <span>{m.score1}</span>
                      {renderProgressBar(m.score1!, maxScore, CHART_COLORS[0]!)}
                      <span>{m.score2}</span>
                      <strong title={resolveTeamName(m.team2Id, m.team2Name)}>
                        {resolveTeamName(m.team2Id, m.team2Name)}
                      </strong>
                    </div>
                    <small>
                      {m.roundLabel} · margin {Math.abs(m.score1! - m.score2!)}
                    </small>
                    <button className="btn" onClick={() => onExportMatch(m.id)} type="button">
                      Match PDF
                    </button>
                  </div>
                ))
              ) : (
                <p className="analytics-empty">
                  No completed matches with final scores. Half-time comparison is unavailable because half-time scores are not stored.
                </p>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
