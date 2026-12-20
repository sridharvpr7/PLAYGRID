import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from "lucide-react";
import type { DisqualifiedTeamPolicy, Fixture, Player, Team } from "../../domain/models.ts";
import {
  previewTeamDisqualificationRebalance,
  type TeamDisqualificationRebalancePreview
} from "../../domain/fixturesEngine.ts";

export interface PlayerDisqualifyModalProps {
  open: boolean;
  team: Team | null;
  player: Player | null;
  onConfirm: (teamId: string, playerId: string, reason: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onClose: () => void;
}

export function PlayerDisqualifyModal({
  open,
  team,
  player,
  onConfirm,
  onClose
}: PlayerDisqualifyModalProps) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setReason("");
      setError(null);
      setSubmitting(false);
    }
  }, [open, player?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !team || !player) return null;

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    const clean = reason.trim();
    if (!clean) {
      setError("A disqualification reason is required.");
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await onConfirm(team.id, player.id, clean);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dq-player-modal-title"
      data-testid="dq-player-modal"
    >
      <div className="modal-panel modal-shell">
        <div className="modal-header">
          <h2 id="dq-player-modal-title" style={{ fontSize: 18, fontWeight: 800 }}>
            Disqualify Player
          </h2>
          <button type="button" className="btn" aria-label="Close modal" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: "1 1 auto" }}
        >
          <div className="modal-body">
            <div className="warning-panel" role="status">
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <div>
                <strong>
                  #{player.jnum} {player.name} ({team.name})
                </strong>{" "}
                will be marked <strong>DISQUALIFIED</strong>. Future lineups, substitutions, and active captaincy are blocked while historical match stats and events are preserved intact.
              </div>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="dq-player-reason">
                Disqualification Reason *
              </label>
              <textarea
                id="dq-player-reason"
                data-testid="dq-player-reason-input"
                className={`form-input ${error ? "invalid" : ""}`}
                rows={3}
                placeholder="e.g., Exceeded tournament weight limit / Disciplinary ruling"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(null);
                }}
              />
              {error ? (
                <span className="field-error" role="alert">
                  {error}
                </span>
              ) : null}
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger"
              data-testid="confirm-dq-player-btn"
              disabled={submitting}
            >
              Confirm Disqualify
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface TeamDisqualifyRebalanceModalProps {
  open: boolean;
  team: Team | null;
  teams: Team[];
  fixtures: Fixture[];
  tournamentId: string;
  policy?: DisqualifiedTeamPolicy;
  onConfirmApply: (teamId: string, reason: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onClose: () => void;
}

export function TeamDisqualifyRebalanceModal({
  open,
  team,
  teams,
  fixtures,
  tournamentId,
  policy,
  onConfirmApply,
  onClose
}: TeamDisqualifyRebalanceModalProps) {
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<TeamDisqualificationRebalancePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (open) {
      setReason("");
      setPreview(null);
      setError(null);
      setApplying(false);
    }
  }, [open, team?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !team) return null;

  const handlePreview = (ev: FormEvent) => {
    ev.preventDefault();
    const clean = reason.trim();
    if (!clean) {
      setError("Enter a disqualification reason before previewing the schedule rebalance.");
      return;
    }
    const res = previewTeamDisqualificationRebalance(teams, fixtures, team.id, clean, {
      tournamentId,
      policy
    });
    setPreview(res);
    setError(res.ok ? null : res.error ?? "Unable to compute fixture rebalance.");
  };

  const handleConfirmApply = async () => {
    if (!preview || !preview.ok || applying) return;
    setApplying(true);
    setError(null);
    const res = await onConfirmApply(team.id, preview.reason);
    setApplying(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dq-team-modal-title"
      data-testid="dq-team-modal"
    >
      <div className="modal-panel modal-shell modal-wide">
        <div className="modal-header">
          <h2 id="dq-team-modal-title" style={{ fontSize: 18, fontWeight: 800 }}>
            Disqualify Team &amp; Rebalance Fixtures — {team.name}
          </h2>
          <button type="button" className="btn" aria-label="Close modal" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="warning-panel" role="status">
            <ShieldAlert size={16} style={{ flexShrink: 0 }} />
            <div>
              No fixtures are modified until you review the rebalance plan and click{" "}
              <strong>Confirm &amp; Apply</strong>. All <strong>Completed</strong> and{" "}
              <strong>Live</strong> matches, players, logos, and historical statistics stay preserved.
            </div>
          </div>

          <form onSubmit={handlePreview} noValidate className="dq-preview-form">
            <div className="form-field">
              <label className="form-label" htmlFor="dq-team-reason">
                Tournament Disqualification Reason *
              </label>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <input
                  id="dq-team-reason"
                  data-testid="dq-team-reason-input"
                  type="text"
                  className={`form-input ${error ? "invalid" : ""}`}
                  style={{ flex: "1 1 260px" }}
                  placeholder="e.g., Rule breach / Official tournament withdrawal"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setError(null);
                  }}
                />
                <button
                  type="submit"
                  className="btn primary"
                  data-testid="preview-dq-rebalance-btn"
                >
                  {preview ? "Refresh Preview" : "Preview Rebalance"}
                </button>
              </div>
              {error ? (
                <span className="field-error" role="alert">
                  {error}
                </span>
              ) : null}
            </div>
          </form>

          {preview && preview.ok ? (
            <div className="dq-rebalance-summary" data-testid="dq-rebalance-preview-panel">
              <div className="dq-summary-metrics">
                <div className="info-item">
                  <div className="info-item-label">Upcoming Affected</div>
                  <div className="info-item-val">{preview.affectedUpcomingFixtures.length}</div>
                </div>
                <div className="info-item">
                  <div className="info-item-label">Completed Preserved</div>
                  <div className="info-item-val">{preview.preservedCompletedCount}</div>
                </div>
                <div className="info-item">
                  <div className="info-item-label">Live Preserved</div>
                  <div className="info-item-val">{preview.preservedLiveCount}</div>
                </div>
                <div className="info-item">
                  <div className="info-item-label">Cancelled / Walkover</div>
                  <div className="info-item-val">{preview.cancelledFixtures.length}</div>
                </div>
                <div className="info-item">
                  <div className="info-item-label">New Balanced Matches</div>
                  <div className="info-item-val">{preview.addedFixtures.length}</div>
                </div>
              </div>

              {preview.warnings.length > 0 ? (
                <ul className="dq-warnings-list">
                  {preview.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              ) : null}

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>
                  Team Match Balance (Before → After)
                </h3>
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Team</th>
                        <th>Status</th>
                        <th>Completed</th>
                        <th>Live</th>
                        <th>Before (Upc/Tot)</th>
                        <th>After (Upc/Tot)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.balanceBeforeAfter.map((row) => (
                        <tr key={row.teamId}>
                          <td>
                            <strong>{row.teamName}</strong>
                            {row.group ? ` (${row.group})` : ""}
                          </td>
                          <td>
                            {row.disqualified ? (
                              <span className="badge danger">DISQUALIFIED</span>
                            ) : (
                              <span className="badge success">Eligible</span>
                            )}
                          </td>
                          <td>{row.completedCount}</td>
                          <td>{row.liveCount}</td>
                          <td>
                            {row.upcomingBefore} / {row.totalBefore}
                          </td>
                          <td>
                            <strong>
                              {row.upcomingAfter} / {row.totalAfter}
                            </strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {preview.addedFixtures.length > 0 ? (
                <div>
                  <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>
                    New Balanced Fixtures ({preview.addedFixtures.length})
                  </h3>
                  <ul className="pill-list">
                    {preview.addedFixtures.map((f) => (
                      <li key={f.id}>
                        <span>
                          {f.roundLabel}: <strong>{f.team1Name}</strong> vs{" "}
                          <strong>{f.team2Name}</strong>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="modal-footer">
          <span className="field-hint">
            Atomic operation — original fixtures stay untouched on cancel or error.
          </span>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={onClose} disabled={applying}>
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              data-testid="confirm-apply-dq-rebalance-btn"
              disabled={!preview || !preview.ok || applying}
              onClick={() => void handleConfirmApply()}
            >
              <CheckCircle2 size={15} />
              Confirm &amp; Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
