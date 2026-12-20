import { useEffect, useMemo, useState } from "react";
import { Edit3, Eye, RotateCcw, Search, ShieldAlert, Trash2, UserCheck, UserPlus, X } from "lucide-react";
import type { Player, PlayerPosition, Team, TournamentWorkspace } from "../../domain/models.ts";
import type { PlayerFieldErrors, PlayerInput } from "../../domain/validation.ts";
import { aggregatePlayerTournamentStats } from "../../domain/scoringEngine.ts";
import { isPlayerDisqualifiedForTournament } from "../../domain/rosterEngine.ts";
import { ConfirmModal, PlayerAvatar, StateBanner } from "../../components/index.ts";
import { PlayerFormModal } from "../teams/PlayerFormModal.tsx";
import { PlayerDisqualifyModal } from "../teams/DisqualificationModals.tsx";
import type { AppRouteId } from "../../app/routes.ts";

export interface PlayersPageProps {
  workspace: TournamentWorkspace;
  onSavePlayer: (
    teamId: string,
    input: PlayerInput,
    editPlayerId?: string
  ) => Promise<{ ok: true } | { ok: false; errors: PlayerFieldErrors }>;
  onDeletePlayer: (teamId: string, playerId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onDisqualifyPlayer?: (
    teamId: string,
    playerId: string,
    reason: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onReinstatePlayer?: (
    teamId: string,
    playerId: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onNavigate: (route: AppRouteId) => void;
}

interface RosterRow {
  team: Team;
  player: Player;
  raidPoints: number;
  defencePoints: number;
  totalPoints: number;
}

export function PlayersPage({
  workspace,
  onSavePlayer,
  onDeletePlayer,
  onDisqualifyPlayer,
  onReinstatePlayer,
  onNavigate
}: PlayersPageProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [teamFilter, setTeamFilter] = useState<string>("all");
  const [positionFilter, setPositionFilter] = useState<PlayerPosition | "all">("all");
  const [roleFilter, setRoleFilter] = useState<"all" | "captain" | "vicecaptain">("all");

  const [modalOpen, setModalOpen] = useState(false);
  const [modalTeamId, setModalTeamId] = useState("");
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
  const [profileTarget, setProfileTarget] = useState<RosterRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ teamId: string; player: Player } | null>(null);
  const [dqTarget, setDqTarget] = useState<{ team: Team; player: Player } | null>(null);
  const [reinstateTarget, setReinstateTarget] = useState<{ teamId: string; player: Player } | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const statsMap = useMemo(() => {
    const agg = aggregatePlayerTournamentStats(workspace.teams, workspace.fixtures);
    return new Map(agg.map((a) => [a.playerId, a]));
  }, [workspace.teams, workspace.fixtures]);

  const rows: RosterRow[] = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: RosterRow[] = [];

    for (const team of workspace.teams) {
      if (teamFilter !== "all" && team.id !== teamFilter) continue;
      for (const player of team.players) {
        if (positionFilter !== "all" && player.position !== positionFilter) continue;
        if (roleFilter === "captain" && !player.captain) continue;
        if (roleFilter === "vicecaptain" && !player.vicecaptain) continue;

        if (q) {
          const haystack = `${player.name} ${player.jnum} ${team.name} ${player.place} ${player.position}`.toLowerCase();
          if (!haystack.includes(q)) continue;
        }

        const st = statsMap.get(player.id);
        list.push({
          team,
          player,
          raidPoints: st?.raidPoints ?? 0,
          defencePoints: st?.defencePoints ?? 0,
          totalPoints: st?.totalPoints ?? 0
        });
      }
    }

    return list;
  }, [workspace.teams, teamFilter, positionFilter, roleFilter, searchQuery, statsMap]);

  const totalPlayersCount = workspace.teams.reduce((sum, t) => sum + t.players.length, 0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncProfileFromHash = () => {
      const playerId = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("id");
      if (!playerId) {
        setProfileTarget(null);
        return;
      }
      const target = rows.find((row) => row.player.id === playerId);
      if (target) setProfileTarget(target);
    };
    syncProfileFromHash();
    window.addEventListener("hashchange", syncProfileFromHash);
    return () => window.removeEventListener("hashchange", syncProfileFromHash);
  }, [rows]);

  const closeProfile = () => {
    setProfileTarget(null);
    if (typeof window !== "undefined" && new URLSearchParams(window.location.hash.split("?")[1] ?? "").has("id")) {
      window.history.replaceState(null, "", "#/players");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const res = await onDeletePlayer(deleteTarget.teamId, deleteTarget.player.id);
    if (!res.ok) {
      setPageError(res.error);
    } else {
      setPageError(null);
    }
    setDeleteTarget(null);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {pageError ? (
        <StateBanner tone="error" message={pageError} onDismiss={() => setPageError(null)} />
      ) : null}

      <section className="card">
        <div className="section-header">
          <h2 className="section-heading">
            <UserCheck size={18} color="var(--accent-info)" />
            Players Roster ({rows.length} shown · {totalPlayersCount} total)
          </h2>
          {workspace.teams.length > 0 ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setModalTeamId(
                  teamFilter !== "all" ? teamFilter : (workspace.teams[0]?.id ?? "")
                );
                setEditingPlayer(null);
                setModalOpen(true);
              }}
            >
              <UserPlus size={15} />
              Add Player
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={() => onNavigate("teams")}>
              Create a Team First
            </button>
          )}
        </div>

        <div className="form-grid">
          <div className="form-field">
            <label className="form-label" htmlFor="players-search">
              Search Players
            </label>
            <div className="filter-search-wrap">
              <Search size={15} className="filter-search-icon" />
              <input
                id="players-search"
                type="search"
                className="form-input"
                placeholder="Name, jersey #, team, place..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="players-team-filter">
              Filter by Team
            </label>
            <select
              id="players-team-filter"
              className="form-input"
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
            >
              <option value="all">All Teams ({workspace.teams.length})</option>
              {workspace.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="players-position-filter">
              Filter by Position
            </label>
            <select
              id="players-position-filter"
              className="form-input"
              value={positionFilter}
              onChange={(e) => setPositionFilter(e.target.value as PlayerPosition | "all")}
            >
              <option value="all">All Positions</option>
              <option value="raider">Raider</option>
              <option value="defender">Defender</option>
              <option value="allrounder">All Rounder</option>
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="players-role-filter">
              Filter by Role
            </label>
            <select
              id="players-role-filter"
              className="form-input"
              value={roleFilter}
              onChange={(e) =>
                setRoleFilter(e.target.value as "all" | "captain" | "vicecaptain")
              }
            >
              <option value="all">All Roles</option>
              <option value="captain">Captains Only</option>
              <option value="vicecaptain">Vice Captains Only</option>
            </select>
          </div>
        </div>

        {searchQuery || teamFilter !== "all" || positionFilter !== "all" || roleFilter !== "all" ? (
          <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setSearchQuery("");
                setTeamFilter("all");
                setPositionFilter("all");
                setRoleFilter("all");
              }}
            >
              Clear Filters
            </button>
          </div>
        ) : null}
      </section>

      {workspace.teams.length === 0 ? (
        <section className="card">
          <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
            No teams registered yet. Add a team before registering players.
          </p>
        </section>
      ) : rows.length === 0 ? (
        <section className="card">
          <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
            No players match the current search or filters.
          </p>
        </section>
      ) : (
        <>
          <section className="card desktop-table-only players-desktop-only">
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Player</th>
                    <th>Team</th>
                    <th>Pos / Place</th>
                    <th>Age / Bio</th>
                    <th>Weight</th>
                    <th>Contact</th>
                    <th>Role</th>
                    <th>Stats (R / D / T)</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const { team, player, raidPoints, defencePoints, totalPoints } = row;
                    return (
                    <tr key={player.id}>
                      <td>#{player.jnum}</td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <PlayerAvatar
                            name={player.name}
                            jnum={player.jnum}
                            photoDataUrl={player.photoDataUrl}
                            size="sm"
                          />
                          <button
                            type="button"
                            className="player-name-link"
                            onClick={() => setProfileTarget(row)}
                          >
                            {player.name}
                          </button>
                        </div>
                      </td>
                      <td>{team.name}</td>
                      <td style={{ textTransform: "capitalize" }}>
                        {player.position}
                        {player.place ? ` · ${player.place}` : ""}
                      </td>
                      <td>
                        {player.age || "-"}y
                        {player.gender ? ` · ${player.gender}` : ""}
                        {player.heightCm ? ` · ${player.heightCm}cm` : ""}
                      </td>
                      <td>{player.weightKg} kg</td>
                      <td>{player.contact || "-"}</td>
                      <td>
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                          {isPlayerDisqualifiedForTournament(player, workspace.id) ? (
                            <span
                              className="badge danger"
                              data-testid={`player-dq-badge-${player.id}`}
                              title={player.disqualificationReason}
                            >
                              DISQUALIFIED
                            </span>
                          ) : player.captain ? (
                            <span className="badge warning">Captain</span>
                          ) : player.vicecaptain ? (
                            <span className="badge upcoming">Vice Capt</span>
                          ) : (
                            "-"
                          )}
                        </div>
                      </td>
                      <td>
                        {raidPoints} / {defencePoints} / <strong>{totalPoints}</strong>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="btn"
                            aria-label={`View profile ${player.name}`}
                            onClick={() => setProfileTarget(row)}
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn"
                            aria-label={`Edit ${player.name}`}
                            onClick={() => {
                              setModalTeamId(team.id);
                              setEditingPlayer(player);
                              setModalOpen(true);
                            }}
                          >
                            <Edit3 size={14} />
                          </button>
                          {!isPlayerDisqualifiedForTournament(player, workspace.id) &&
                          onDisqualifyPlayer ? (
                            <button
                              type="button"
                              className="btn danger"
                              data-testid={`disqualify-player-btn-${player.id}`}
                              aria-label={`Disqualify ${player.name}`}
                              onClick={() => setDqTarget({ team, player })}
                            >
                              <ShieldAlert size={14} />
                            </button>
                          ) : isPlayerDisqualifiedForTournament(player, workspace.id) &&
                            onReinstatePlayer ? (
                            <button
                              type="button"
                              className="btn"
                              data-testid={`reinstate-player-btn-${player.id}`}
                              aria-label={`Reinstate ${player.name}`}
                              onClick={() => setReinstateTarget({ teamId: team.id, player })}
                            >
                              <RotateCcw size={14} />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="btn danger"
                            aria-label={`Delete ${player.name}`}
                            onClick={() => setDeleteTarget({ teamId: team.id, player })}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );})}
                </tbody>
              </table>
            </div>
          </section>

          <section className="mobile-cards-only players-cards-only" aria-label="Players Mobile Roster">
            {rows.map((row) => {
              const { team, player, raidPoints, defencePoints, totalPoints } = row;
              return (
              <article key={player.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <PlayerAvatar
                      name={player.name}
                      jnum={player.jnum}
                      photoDataUrl={player.photoDataUrl}
                      size="md"
                    />
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: 16 }}>
                        #{player.jnum} {player.name}
                      </strong>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        {team.name} · {player.position}
                      </div>
                    </div>
                  </div>
                  {isPlayerDisqualifiedForTournament(player, workspace.id) ? (
                    <span className="badge danger">DISQUALIFIED</span>
                  ) : player.captain ? (
                    <span className="badge warning">Captain</span>
                  ) : player.vicecaptain ? (
                    <span className="badge upcoming">Vice Capt</span>
                  ) : null}
                </div>

                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  Age {player.age || "-"} · {player.weightKg} kg · {player.heightCm || "-"} cm · Stats:{" "}
                  <strong>
                    R:{raidPoints} D:{defencePoints} Total:{totalPoints}
                  </strong>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setProfileTarget(row)}
                  >
                    <Eye size={14} />
                    Profile
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1 }}
                    onClick={() => {
                      setModalTeamId(team.id);
                      setEditingPlayer(player);
                      setModalOpen(true);
                    }}
                  >
                    <Edit3 size={14} />
                    Edit
                  </button>
                  {!isPlayerDisqualifiedForTournament(player, workspace.id) &&
                  onDisqualifyPlayer ? (
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => setDqTarget({ team, player })}
                    >
                      <ShieldAlert size={14} />
                      Disqualify
                    </button>
                  ) : isPlayerDisqualifiedForTournament(player, workspace.id) &&
                    onReinstatePlayer ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setReinstateTarget({ teamId: team.id, player })}
                    >
                      <RotateCcw size={14} />
                      Reinstate
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn danger"
                    style={{ flex: 1 }}
                    onClick={() => setDeleteTarget({ teamId: team.id, player })}
                  >
                    <Trash2 size={14} />
                    Delete
                  </button>
                </div>
              </article>
            );})}
          </section>
        </>
      )}

      <PlayerFormModal
        open={modalOpen}
        teams={workspace.teams}
        initialTeamId={modalTeamId || (workspace.teams[0]?.id ?? "")}
        editingPlayer={editingPlayer}
        settings={workspace.settings}
        onSubmit={onSavePlayer}
        onClose={() => {
          setModalOpen(false);
          setEditingPlayer(null);
        }}
      />

      {profileTarget ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="player-profile-title"
        >
          <div className="modal-panel modal-shell">
            <div className="modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <PlayerAvatar
                  name={profileTarget.player.name}
                  jnum={profileTarget.player.jnum}
                  photoDataUrl={profileTarget.player.photoDataUrl}
                  size="xl"
                />
                <div>
                  <h2 id="player-profile-title" style={{ fontSize: 18, fontWeight: 800 }}>
                    #{profileTarget.player.jnum} {profileTarget.player.name}
                  </h2>
                  <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                    {profileTarget.team.name} · {profileTarget.player.position}
                    {profileTarget.player.captain ? " · Captain" : profileTarget.player.vicecaptain ? " · Vice Captain" : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="btn"
                aria-label="Close player profile"
                onClick={closeProfile}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              {isPlayerDisqualifiedForTournament(profileTarget.player, workspace.id) ? (
                <div className="warning-panel" role="status">
                  <ShieldAlert size={16} style={{ flexShrink: 0 }} />
                  <div>
                    <strong>DISQUALIFIED</strong>
                    {profileTarget.player.disqualificationReason
                      ? ` — ${profileTarget.player.disqualificationReason}`
                      : ""}
                    {profileTarget.player.disqualifiedAt
                      ? ` (${profileTarget.player.disqualifiedAt.slice(0, 10)})`
                      : ""}
                  </div>
                </div>
              ) : null}
              <div className="info-list">
                <div className="info-item">
                  <div className="info-item-label">Age / Gender</div>
                  <div className="info-item-val">
                    {profileTarget.player.age || "-"}y{profileTarget.player.gender ? ` · ${profileTarget.player.gender}` : ""}
                  </div>
                </div>
                <div className="info-item">
                  <div className="info-item-label">Height / Weight</div>
                  <div className="info-item-val">
                    {profileTarget.player.heightCm || "-"} cm · {profileTarget.player.weightKg} kg
                  </div>
                </div>
                <div className="info-item">
                  <div className="info-item-label">Playing Place</div>
                  <div className="info-item-val">{profileTarget.player.place || "-"}</div>
                </div>
                <div className="info-item">
                  <div className="info-item-label">Tournament Points</div>
                  <div className="info-item-val">
                    R {profileTarget.raidPoints} · D {profileTarget.defencePoints} · Tot {profileTarget.totalPoints}
                  </div>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={closeProfile}>
                Close
              </button>
              {!isPlayerDisqualifiedForTournament(profileTarget.player, workspace.id) &&
              onDisqualifyPlayer ? (
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => {
                    const current = profileTarget;
                    setProfileTarget(null);
                    setDqTarget({ team: current.team, player: current.player });
                  }}
                >
                  <ShieldAlert size={14} />
                  Disqualify Player
                </button>
              ) : isPlayerDisqualifiedForTournament(profileTarget.player, workspace.id) &&
                onReinstatePlayer ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const current = profileTarget;
                    setProfileTarget(null);
                    setReinstateTarget({ teamId: current.team.id, player: current.player });
                  }}
                >
                  <RotateCcw size={14} />
                  Reinstate Player
                </button>
              ) : null}
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  const current = profileTarget;
                  setProfileTarget(null);
                  setModalTeamId(current.team.id);
                  setEditingPlayer(current.player);
                  setModalOpen(true);
                }}
              >
                <Edit3 size={14} />
                Edit Player
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Player?"
        message={`Remove #${deleteTarget?.player.jnum ?? ""} ${deleteTarget?.player.name ?? ""} from the roster?`}
        confirmLabel="Yes, Delete Player"
        danger
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {onDisqualifyPlayer ? (
        <PlayerDisqualifyModal
          open={Boolean(dqTarget)}
          team={dqTarget?.team ?? null}
          player={dqTarget?.player ?? null}
          onConfirm={onDisqualifyPlayer}
          onClose={() => setDqTarget(null)}
        />
      ) : null}

      <ConfirmModal
        open={Boolean(reinstateTarget)}
        title="Reinstate Player?"
        message={`Reinstate #${reinstateTarget?.player.jnum ?? ""} ${reinstateTarget?.player.name ?? ""} so they can appear in upcoming lineups and substitutions? Historical matches will not be modified.`}
        confirmLabel="Confirm Reinstate"
        onConfirm={() => {
          if (!reinstateTarget || !onReinstatePlayer) return;
          const { teamId, player } = reinstateTarget;
          setReinstateTarget(null);
          void onReinstatePlayer(teamId, player.id).then((res) => {
            if (!res.ok) setPageError(res.error);
          });
        }}
        onCancel={() => setReinstateTarget(null)}
      />
    </div>
  );
}
