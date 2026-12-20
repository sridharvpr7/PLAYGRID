import { useMemo } from "react";
import { Info, Table2, Trophy } from "lucide-react";
import type { TournamentWorkspace } from "../../domain/models.ts";
import { computeLeagueStandings, getTournamentChampion } from "../../domain/standingsEngine.ts";
import { StateBanner } from "../../components/index.ts";
import type { AppRouteId } from "../../app/routes.ts";

export interface PointsPageProps {
  workspace: TournamentWorkspace;
  onNavigate: (route: AppRouteId) => void;
  onOpenTeamProgress?: (teamId: string) => void;
}

function formatDiff(diff: number): string {
  if (diff > 0) return `+${diff}`;
  return String(diff);
}

export function PointsPage({ workspace, onNavigate, onOpenTeamProgress }: PointsPageProps) {
  const dqPolicy = workspace.settings.disqualifiedTeamPolicy ?? "exclude_future_preserve_past";
  const standings = computeLeagueStandings(workspace.teams, workspace.fixtures, {
    tournamentId: workspace.id,
    policy: dqPolicy
  });
  const champion = getTournamentChampion(
    standings,
    workspace.fixtures,
    workspace.teams,
    workspace.id
  );
  const dqTeamsCount = standings.filter((s) => s.disqualified).length;
  const logoMap = useMemo(
    () => new Map(workspace.teams.map((t) => [t.id, t.logoDataUrl] as const)),
    [workspace.teams]
  );

  const completedLeagueMatches = workspace.fixtures.filter(
    (f) =>
      f.format === "roundrobin" &&
      f.stage !== "Friendly" &&
      f.stage !== "Custom" &&
      f.status === "Completed"
  );
  const excludedMatches = workspace.fixtures.filter(
    (f) =>
      f.status === "Abandoned" ||
      f.status === "Live" ||
      f.status === "Upcoming" ||
      f.format === "knockout" ||
      f.stage === "Friendly" ||
      f.stage === "Custom"
  );
  const abandonedCount = workspace.fixtures.filter((f) => f.status === "Abandoned").length;
  const incompleteLeagueCount = workspace.fixtures.filter(
    (f) =>
      f.format === "roundrobin" &&
      f.stage !== "Friendly" &&
      f.stage !== "Custom" &&
      (f.status === "Upcoming" || f.status === "Live")
  ).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {workspace.teams.length === 0 ? (
        <StateBanner
          tone="info"
          message="No teams registered yet. Add teams and league fixtures to track standings."
          action={
            <button type="button" className="btn primary" onClick={() => onNavigate("teams")}>
              Manage Teams
            </button>
          }
        />
      ) : null}

      <section className="card">
        <div className="section-header" style={{ marginBottom: 10 }}>
          <div>
            <h2 className="section-heading">
              <Table2 size={20} color="var(--accent-gold)" />
              League Points Table
            </h2>
            <p style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4 }}>
              Scoring: Win = <strong>5 pts</strong> · Draw = <strong>3 pts</strong> · Loss = <strong>0 pts</strong>. Tie-breakers: Points → Wins → Score Diff → Points For → Team Name.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <span className="badge success">{completedLeagueMatches.length} Counted Matches</span>
            {champion ? (
              <span className="badge warning" data-testid="points-champion-badge">
                <Trophy size={13} />
                {champion}
              </span>
            ) : null}
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 12, color: "var(--text-secondary)", marginBottom: 14 }}>
          <span className="badge">
            <Info size={13} />
            Incomplete ({incompleteLeagueCount}) &amp; Abandoned ({abandonedCount}) matches excluded
          </span>
          {excludedMatches.some((m) => m.stage === "Friendly" || m.stage === "Custom") ? (
            <span className="badge">Friendly/Custom exhibition ties excluded from League Pts</span>
          ) : null}
          {dqTeamsCount > 0 ? (
            <span className="badge danger" data-testid="points-dq-policy-note">
              DQ Policy ({dqTeamsCount} team):{" "}
              {dqPolicy === "walkover_losses_remaining"
                ? "Past points preserved · unplayed vs DQ awarded walkover (no scores fabricated)"
                : "Past completed points preserved · future fixtures rebalanced"}
            </span>
          ) : null}
          <button
            type="button"
            className="btn"
            style={{ marginLeft: "auto" }}
            onClick={() => onNavigate("fixtures")}
          >
            Open Fixtures
          </button>
        </div>

        {standings.length === 0 ? (
          <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
            Standings will populate once teams are added.
          </p>
        ) : (
          <>
            <div className="table-wrap desktop-table-only">
              <table className="data-table" aria-label="League Points Table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Team</th>
                    <th title="Matches Played">P</th>
                    <th title="Won">W</th>
                    <th title="Lost">L</th>
                    <th title="Draw">D</th>
                    <th title="Points Scored (For)">PF</th>
                    <th title="Points Conceded (Against)">PA</th>
                    <th title="Score Difference">SD</th>
                    <th title="Tournament Points">PTS</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((row, index) => (
                    <tr
                      key={row.teamId}
                      className={index === 0 && row.played > 0 ? "points-leader-row" : undefined}
                      data-testid={`standings-row-${row.teamId}`}
                    >
                      <td>
                        <strong>{index + 1}</strong>
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          {logoMap.get(row.teamId) ? (
                            <img src={logoMap.get(row.teamId)} alt="" className="team-logo-mini" />
                          ) : null}
                          {onOpenTeamProgress ? (
                            <button
                              type="button"
                              className="player-name-link"
                              onClick={() => onOpenTeamProgress(row.teamId)}
                              aria-label={`Open team progress for ${row.teamName}`}
                            >
                              {row.teamName}
                            </button>
                          ) : (
                            <strong>{row.teamName}</strong>
                          )}
                          {index < 4 && row.played > 0 && !row.disqualified ? (
                            <span className="badge success" style={{ padding: "2px 7px", fontSize: 11 }}>
                              Q{index + 1}
                            </span>
                          ) : null}
                          {row.disqualified ? (
                            <span className="badge danger" style={{ padding: "2px 7px", fontSize: 11 }}>
                              DISQUALIFIED
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td>{row.played}</td>
                      <td>{row.won}</td>
                      <td>{row.lost}</td>
                      <td>{row.draw}</td>
                      <td>{row.pointsFor}</td>
                      <td>{row.pointsAgainst}</td>
                      <td
                        className={
                          row.scoreDiff > 0
                            ? "diff-positive"
                            : row.scoreDiff < 0
                              ? "diff-negative"
                              : undefined
                        }
                      >
                        {formatDiff(row.scoreDiff)}
                      </td>
                      <td>
                        <strong>{row.pts}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mobile-cards-only" aria-label="League Points Cards">
              {standings.map((row, index) => (
                <article
                  key={row.teamId}
                  className="card"
                  style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                      {logoMap.get(row.teamId) ? (
                        <img src={logoMap.get(row.teamId)} alt="" className="team-logo-mini" />
                      ) : null}
                      {onOpenTeamProgress ? (
                        <button
                          type="button"
                          className="player-name-link"
                          onClick={() => onOpenTeamProgress(row.teamId)}
                        >
                          #{index + 1} · {row.teamName}
                        </button>
                      ) : (
                        <strong>
                          #{index + 1} · {row.teamName}
                        </strong>
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      {row.disqualified ? (
                        <span className="badge danger">DISQUALIFIED</span>
                      ) : null}
                      <span className="badge success">{row.pts} pts</span>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 12, color: "var(--text-secondary)" }}>
                    <span>P: {row.played}</span>
                    <span>W: {row.won}</span>
                    <span>L: {row.lost}</span>
                    <span>D: {row.draw}</span>
                    <span>PF/PA: {row.pointsFor}/{row.pointsAgainst}</span>
                    <span className={row.scoreDiff > 0 ? "diff-positive" : row.scoreDiff < 0 ? "diff-negative" : undefined}>
                      SD: {formatDiff(row.scoreDiff)}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
