import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { BarChart3, Edit3, ImagePlus, Plus, RotateCcw, ShieldAlert, Trash2, UserPlus, Users, X } from "lucide-react";
import type { Player, Team, TournamentWorkspace } from "../../domain/models.ts";
import type { PlayerFieldErrors, PlayerInput } from "../../domain/validation.ts";
import {
  canDeleteTeam,
  getTeamParticipationSummary,
  isPlayerDisqualifiedForTournament,
  isTeamDisqualifiedForTournament
} from "../../domain/rosterEngine.ts";
import { ConfirmModal, PlayerAvatar, StateBanner } from "../../components/index.ts";
import { PlayerFormModal } from "./PlayerFormModal.tsx";
import {
  PlayerDisqualifyModal,
  TeamDisqualifyRebalanceModal
} from "./DisqualificationModals.tsx";
import type { AppRouteId } from "../../app/routes.ts";

export interface TeamsPageProps {
  workspace: TournamentWorkspace;
  onCreateTeam: (name: string, logoDataUrl?: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUpdateTeam: (
    teamId: string,
    name: string,
    logoDataUrl?: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onDeleteTeam: (teamId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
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
  onDisqualifyTeamAndRebalance?: (
    teamId: string,
    reason: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onReinstateTeam?: (teamId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onOpenTeamProgress?: (teamId: string) => void;
  onNavigate: (route: AppRouteId) => void;
}

function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });
}

export function TeamsPage({
  workspace,
  onCreateTeam,
  onUpdateTeam,
  onDeleteTeam,
  onSavePlayer,
  onDeletePlayer,
  onDisqualifyPlayer,
  onReinstatePlayer,
  onDisqualifyTeamAndRebalance,
  onReinstateTeam,
  onOpenTeamProgress,
  onNavigate
}: TeamsPageProps) {
  const [newTeamName, setNewTeamName] = useState("");
  const [newLogoUrl, setNewLogoUrl] = useState<string | undefined>(undefined);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editingTeam, setEditingTeam] = useState<Team | null>(null);
  const [editName, setEditName] = useState("");
  const [editLogoUrl, setEditLogoUrl] = useState<string | undefined>(undefined);
  const [editError, setEditError] = useState<string | null>(null);

  const [deleteCandidate, setDeleteCandidate] = useState<Team | null>(null);
  const [selectedSquadTeamId, setSelectedSquadTeamId] = useState<string | null>(null);

  const [playerModalOpen, setPlayerModalOpen] = useState(false);
  const [playerModalTeamId, setPlayerModalTeamId] = useState<string>("");
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
  const [deletePlayerCandidate, setDeletePlayerCandidate] = useState<{
    teamId: string;
    player: Player;
  } | null>(null);
  const [dqTeamCandidate, setDqTeamCandidate] = useState<Team | null>(null);
  const [reinstateTeamCandidate, setReinstateTeamCandidate] = useState<Team | null>(null);
  const [dqPlayerCandidate, setDqPlayerCandidate] = useState<{
    team: Team;
    player: Player;
  } | null>(null);
  const [reinstatePlayerCandidate, setReinstatePlayerCandidate] = useState<{
    teamId: string;
    player: Player;
  } | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const createSubmitSeqRef = useRef(0);

  useEffect(() => {
    if (!editingTeam) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setEditingTeam(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editingTeam]);

  const handleNewLogoChange = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setNewLogoUrl(dataUrl);
      setCreateError(null);
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : "Invalid logo image.");
    }
  };

  const handleEditLogoChange = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setEditLogoUrl(dataUrl);
      setEditError(null);
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : "Invalid logo image.");
    }
  };

  const handleCreateSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    const submitSeq = ++createSubmitSeqRef.current;
    const res = await onCreateTeam(newTeamName, newLogoUrl);
    if (!res.ok) {
      setCreateError(res.error);
      return;
    }
    if (createSubmitSeqRef.current !== submitSeq) {
      return;
    }
    setCreateError(null);
    setNewTeamName("");
    setNewLogoUrl(undefined);
  };

  const startEditTeam = (team: Team) => {
    setEditingTeam(team);
    setEditName(team.name);
    setEditLogoUrl(team.logoDataUrl);
    setEditError(null);
  };

  const handleEditSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!editingTeam) return;
    const res = await onUpdateTeam(editingTeam.id, editName, editLogoUrl);
    if (!res.ok) {
      setEditError(res.error);
      return;
    }
    setEditingTeam(null);
    setEditError(null);
  };

  const handleConfirmDeleteTeam = async () => {
    if (!deleteCandidate) return;
    const res = await onDeleteTeam(deleteCandidate.id);
    if (!res.ok) {
      setPageError(res.error);
    } else {
      if (selectedSquadTeamId === deleteCandidate.id) {
        setSelectedSquadTeamId(null);
      }
      setPageError(null);
    }
    setDeleteCandidate(null);
  };

  const handleConfirmDeletePlayer = async () => {
    if (!deletePlayerCandidate) return;
    const res = await onDeletePlayer(deletePlayerCandidate.teamId, deletePlayerCandidate.player.id);
    if (!res.ok) {
      setPageError(res.error);
    } else {
      setPageError(null);
    }
    setDeletePlayerCandidate(null);
  };

  const selectedSquadTeam = workspace.teams.find((t) => t.id === selectedSquadTeamId) ?? null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {pageError ? (
        <StateBanner tone="error" message={pageError} onDismiss={() => setPageError(null)} />
      ) : null}

      <section className="card">
        <div className="section-header">
          <h2 className="section-heading">
            <Plus size={18} color="var(--accent-primary)" />
            Add New Team
          </h2>
          <span className="badge">
            Min 7 players · Max {workspace.settings.maxPlayers} players
          </span>
        </div>

        <form onSubmit={handleCreateSubmit} noValidate style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="dynamic-row">
            <input
              type="text"
              className={`form-input ${createError ? "invalid" : ""}`}
              aria-label="New team name"
              aria-invalid={Boolean(createError)}
              placeholder="Enter team name"
              value={newTeamName}
              onChange={(e) => setNewTeamName(e.target.value)}
            />
            <label className="btn" style={{ cursor: "pointer" }}>
              <ImagePlus size={15} />
              <span>{newLogoUrl ? "Change Logo" : "Team Logo"}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={handleNewLogoChange}
              />
            </label>
            {newLogoUrl ? (
              <button
                type="button"
                className="btn"
                aria-label="Clear team logo"
                onClick={() => setNewLogoUrl(undefined)}
              >
                <X size={15} />
              </button>
            ) : null}
            <button type="submit" className="btn primary">
              <Plus size={15} />
              Add Team
            </button>
          </div>

          {newLogoUrl ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <img src={newLogoUrl} alt="New team logo preview" className="team-logo-img" />
              <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Logo attached</span>
            </div>
          ) : null}

          {createError ? (
            <span className="field-error" role="alert">
              {createError}
            </span>
          ) : null}
        </form>
      </section>

      {workspace.teams.length === 0 ? (
        <section className="card">
          <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
            No teams registered yet. Add at least 2 teams above to build squads and generate fixtures.
          </p>
        </section>
      ) : (
        <section className="team-cards-grid" aria-label="Registered Teams">
          {workspace.teams.map((team) => {
            const summary = getTeamParticipationSummary(team, workspace.fixtures, workspace.id);
            const deleteGuard = canDeleteTeam(team, workspace.fixtures);
            const isTeamDq = isTeamDisqualifiedForTournament(team, workspace.id);
            const captain = team.players.find((p) => p.captain && !isPlayerDisqualifiedForTournament(p, workspace.id));

            return (
              <article key={team.id} className="card team-card-pro" data-testid={`team-card-${team.id}`}>
                <div className="team-card-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    {team.logoDataUrl ? (
                      <img src={team.logoDataUrl} alt={`${team.name} logo`} className="team-logo-img" />
                    ) : (
                      <div className="team-logo-fallback" aria-hidden="true">
                        {team.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <h3 className="team-card-title">{team.name}</h3>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        Captain: {captain ? `#${captain.jnum} ${captain.name}` : "Unassigned"}
                        {team.group ? ` · Group ${team.group}` : ""}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {isTeamDq ? (
                      <span className="badge danger" data-testid={`team-dq-badge-${team.id}`}>
                        DISQUALIFIED
                      </span>
                    ) : (
                      <span className={`badge ${summary.isMatchReady ? "success" : "warning"}`}>
                        {summary.isMatchReady
                          ? "Match Ready (7+)"
                          : `Need ${summary.playersNeeded} more`}
                      </span>
                    )}
                  </div>
                </div>

                {isTeamDq && team.disqualificationReason ? (
                  <div className="warning-panel" style={{ padding: "8px 10px", fontSize: 12 }}>
                    <ShieldAlert size={14} style={{ flexShrink: 0 }} />
                    <span>
                      <strong>Disqualified:</strong> {team.disqualificationReason}
                    </span>
                  </div>
                ) : null}

                <div className="team-meta-grid">
                  <div className="info-item">
                    <div className="info-item-label">Squad (Eligible/Total)</div>
                    <div className="info-item-val">
                      {summary.eligibleCount}/{summary.squadCount} · Max {workspace.settings.maxPlayers}
                    </div>
                  </div>
                  <div className="info-item">
                    <div className="info-item-label">Matches</div>
                    <div className="info-item-val">
                      {summary.matchesScheduled} sched · {summary.matchesWon} won
                    </div>
                  </div>
                </div>

                <div className="team-card-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => {
                      setPlayerModalTeamId(team.id);
                      setEditingPlayer(null);
                      setPlayerModalOpen(true);
                    }}
                  >
                    <UserPlus size={14} />
                    Add Player
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setSelectedSquadTeamId((cur) => (cur === team.id ? null : team.id))
                    }
                  >
                    <Users size={14} />
                    {selectedSquadTeamId === team.id ? "Hide Squad" : `Squad (${team.players.length})`}
                  </button>
                  {onOpenTeamProgress ? (
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Progress for ${team.name}`}
                      onClick={() => onOpenTeamProgress(team.id)}
                    >
                      <BarChart3 size={14} />
                      Progress
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn"
                    aria-label={`Edit team ${team.name}`}
                    onClick={() => startEditTeam(team)}
                  >
                    <Edit3 size={14} />
                    Edit
                  </button>
                  {!isTeamDq && onDisqualifyTeamAndRebalance ? (
                    <button
                      type="button"
                      className="btn danger"
                      data-testid={`disqualify-team-btn-${team.id}`}
                      aria-label={`Disqualify team ${team.name}`}
                      onClick={() => setDqTeamCandidate(team)}
                    >
                      <ShieldAlert size={14} />
                      Disqualify Team
                    </button>
                  ) : isTeamDq && onReinstateTeam ? (
                    <button
                      type="button"
                      className="btn"
                      data-testid={`reinstate-team-btn-${team.id}`}
                      aria-label={`Reinstate team ${team.name}`}
                      onClick={() => setReinstateTeamCandidate(team)}
                    >
                      <RotateCcw size={14} />
                      Reinstate Team
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn danger"
                    aria-label={`Delete team ${team.name}`}
                    disabled={!deleteGuard.allowed}
                    title={deleteGuard.allowed ? "Delete team" : deleteGuard.reason}
                    onClick={() => setDeleteCandidate(team)}
                  >
                    <Trash2 size={14} />
                    Delete
                  </button>
                </div>

                {!deleteGuard.allowed ? (
                  <div className="team-lock-note">
                    <ShieldAlert size={13} />
                    <span>Protected: {deleteGuard.fixtureCount} match record(s) linked</span>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
      )}

      {selectedSquadTeam ? (
        <section className="card" aria-label={`Squad roster for ${selectedSquadTeam.name}`}>
          <div className="section-header">
            <h2 className="section-heading">
              <Users size={18} color="var(--accent-info)" />
              {selectedSquadTeam.name} — Squad Roster ({selectedSquadTeam.players.length}/
              {workspace.settings.maxPlayers})
            </h2>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setPlayerModalTeamId(selectedSquadTeam.id);
                  setEditingPlayer(null);
                  setPlayerModalOpen(true);
                }}
              >
                <UserPlus size={15} />
                Add Player
              </button>
              <button type="button" className="btn" onClick={() => onNavigate("players")}>
                Open All Players
              </button>
            </div>
          </div>

          {selectedSquadTeam.players.length === 0 ? (
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              No players in {selectedSquadTeam.name} yet.
            </p>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Jersey</th>
                    <th>Name</th>
                    <th>Position</th>
                    <th>Weight</th>
                    <th>Role</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedSquadTeam.players.map((player, idx) => (
                    <tr key={player.id}>
                      <td>{idx + 1}</td>
                      <td>#{player.jnum}</td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <PlayerAvatar
                            name={player.name}
                            jnum={player.jnum}
                            photoDataUrl={player.photoDataUrl}
                            size="sm"
                          />
                          <span style={{ fontWeight: 700 }}>{player.name}</span>
                        </div>
                      </td>
                      <td style={{ textTransform: "capitalize" }}>{player.position}</td>
                      <td>{player.weightKg} kg</td>
                      <td>
                        {isPlayerDisqualifiedForTournament(player, workspace.id) ? (
                          <span className="badge danger" title={player.disqualificationReason}>
                            DISQUALIFIED
                          </span>
                        ) : player.captain ? (
                          "Captain"
                        ) : player.vicecaptain ? (
                          "Vice Captain"
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="btn"
                            aria-label={`Edit player ${player.name}`}
                            onClick={() => {
                              setPlayerModalTeamId(selectedSquadTeam.id);
                              setEditingPlayer(player);
                              setPlayerModalOpen(true);
                            }}
                          >
                            Edit
                          </button>
                          {!isPlayerDisqualifiedForTournament(player, workspace.id) &&
                          onDisqualifyPlayer ? (
                            <button
                              type="button"
                              className="btn danger"
                              aria-label={`Disqualify player ${player.name}`}
                              onClick={() =>
                                setDqPlayerCandidate({ team: selectedSquadTeam, player })
                              }
                            >
                              Disqualify
                            </button>
                          ) : isPlayerDisqualifiedForTournament(player, workspace.id) &&
                            onReinstatePlayer ? (
                            <button
                              type="button"
                              className="btn"
                              aria-label={`Reinstate player ${player.name}`}
                              onClick={() =>
                                setReinstatePlayerCandidate({
                                  teamId: selectedSquadTeam.id,
                                  player
                                })
                              }
                            >
                              Reinstate
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="btn danger"
                            aria-label={`Delete player ${player.name}`}
                            onClick={() =>
                              setDeletePlayerCandidate({ teamId: selectedSquadTeam.id, player })
                            }
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {editingTeam ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-team-title"
        >
          <div className="modal-panel modal-shell">
            <div className="modal-header">
              <h2 id="edit-team-title" style={{ fontSize: 18, fontWeight: 800 }}>
                Edit Team
              </h2>
              <button
                type="button"
                className="btn"
                aria-label="Close edit team modal"
                onClick={() => setEditingTeam(null)}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleEditSubmit} noValidate style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: "1 1 auto" }}>
              <div className="modal-body">
                <div className="form-field">
                  <label className="form-label" htmlFor="edit-team-name">
                    Team Name *
                  </label>
                  <input
                    id="edit-team-name"
                    type="text"
                    className={`form-input ${editError ? "invalid" : ""}`}
                    aria-invalid={Boolean(editError)}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                  {editError ? (
                    <span className="field-error" role="alert">
                      {editError}
                    </span>
                  ) : null}
                </div>

                <div className="dynamic-row">
                  <label className="btn" style={{ cursor: "pointer" }}>
                    <ImagePlus size={15} />
                    <span>{editLogoUrl ? "Change Logo" : "Upload Logo"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      hidden
                      onChange={handleEditLogoChange}
                    />
                  </label>
                  {editLogoUrl ? (
                    <>
                      <img src={editLogoUrl} alt="Team logo preview" className="team-logo-img" />
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setEditLogoUrl(undefined)}
                      >
                        Remove Logo
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="modal-footer">
                <span className="field-hint">Team changes update fixtures and standings automatically.</span>
                <div style={{ display: "flex", gap: 10 }}>
                  <button type="button" className="btn" onClick={() => setEditingTeam(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn primary">
                    Save Changes
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <PlayerFormModal
        open={playerModalOpen}
        teams={workspace.teams}
        initialTeamId={playerModalTeamId || (workspace.teams[0]?.id ?? "")}
        editingPlayer={editingPlayer}
        settings={workspace.settings}
        onSubmit={onSavePlayer}
        onClose={() => {
          setPlayerModalOpen(false);
          setEditingPlayer(null);
        }}
      />

      <ConfirmModal
        open={Boolean(deleteCandidate)}
        title="Delete Team?"
        message={`Delete "${deleteCandidate?.name ?? ""}" and all ${deleteCandidate?.players.length ?? 0} player(s) in its squad?`}
        confirmLabel="Yes, Delete Team"
        danger
        onConfirm={() => void handleConfirmDeleteTeam()}
        onCancel={() => setDeleteCandidate(null)}
      />

      <ConfirmModal
        open={Boolean(deletePlayerCandidate)}
        title="Delete Player?"
        message={`Remove #${deletePlayerCandidate?.player.jnum ?? ""} ${deletePlayerCandidate?.player.name ?? ""} from the team?`}
        confirmLabel="Yes, Delete Player"
        danger
        onConfirm={() => void handleConfirmDeletePlayer()}
        onCancel={() => setDeletePlayerCandidate(null)}
      />

      {onDisqualifyPlayer ? (
        <PlayerDisqualifyModal
          open={Boolean(dqPlayerCandidate)}
          team={dqPlayerCandidate?.team ?? null}
          player={dqPlayerCandidate?.player ?? null}
          onConfirm={onDisqualifyPlayer}
          onClose={() => setDqPlayerCandidate(null)}
        />
      ) : null}

      <ConfirmModal
        open={Boolean(reinstatePlayerCandidate)}
        title="Reinstate Player?"
        message={`Reinstate #${reinstatePlayerCandidate?.player.jnum ?? ""} ${reinstatePlayerCandidate?.player.name ?? ""} for upcoming lineups and substitutions? Historical matches will not be rewritten.`}
        confirmLabel="Confirm Reinstate"
        onConfirm={() => {
          if (!reinstatePlayerCandidate || !onReinstatePlayer) return;
          const { teamId, player } = reinstatePlayerCandidate;
          setReinstatePlayerCandidate(null);
          void onReinstatePlayer(teamId, player.id).then((res) => {
            if (!res.ok) setPageError(res.error);
          });
        }}
        onCancel={() => setReinstatePlayerCandidate(null)}
      />

      {onDisqualifyTeamAndRebalance ? (
        <TeamDisqualifyRebalanceModal
          open={Boolean(dqTeamCandidate)}
          team={dqTeamCandidate}
          teams={workspace.teams}
          fixtures={workspace.fixtures}
          tournamentId={workspace.id}
          policy={workspace.settings.disqualifiedTeamPolicy}
          onConfirmApply={onDisqualifyTeamAndRebalance}
          onClose={() => setDqTeamCandidate(null)}
        />
      ) : null}

      <ConfirmModal
        open={Boolean(reinstateTeamCandidate)}
        title="Reinstate Team?"
        message={`Reinstate "${reinstateTeamCandidate?.name ?? ""}" for future fixture selection in this tournament? Historical matches and completed points remain preserved.`}
        confirmLabel="Confirm Reinstate"
        onConfirm={() => {
          if (!reinstateTeamCandidate || !onReinstateTeam) return;
          const t = reinstateTeamCandidate;
          setReinstateTeamCandidate(null);
          void onReinstateTeam(t.id).then((res) => {
            if (!res.ok) setPageError(res.error);
          });
        }}
        onCancel={() => setReinstateTeamCandidate(null)}
      />
    </div>
  );
}
