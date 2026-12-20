import { useEffect, useState, type FormEvent } from "react";
import { Award, Edit3, FolderPlus, Loader2, Lock, LogIn, Plus, Save, ShieldCheck, Trash2, Users, WifiOff, X } from "lucide-react";
import type {
  KabaddiRulesConfig,
  TournamentInfo,
  TournamentSettings,
  TournamentWorkspace
} from "../../domain/models.ts";
import { validateTournamentForm, type TournamentFieldErrors } from "../../domain/validation.ts";
import { StateBanner } from "../../components/index.ts";
import type { AppRouteId } from "../../app/routes.ts";
import type { AuthStatus, AuthUser } from "../../services/authService.ts";
import { KabaddiRulesEditor } from "./KabaddiRulesEditor.tsx";

export interface TournamentPageProps {
  workspace: TournamentWorkspace;
  onSaveTournament: (info: TournamentInfo, settings: TournamentSettings) => Promise<void>;
  onSaveRules?: (rules: KabaddiRulesConfig) => Promise<void>;
  onNavigate: (route: AppRouteId) => void;
  authUser?: AuthUser | null;
  authStatus?: AuthStatus;
  cloudConfigured?: boolean;
  isOnline?: boolean;
  authError?: string | null;
  authBusy?: boolean;
  onSignInWithGoogle?: () => void;
  onRequestNewTournament?: () => void;
}

interface DraftPrize {
  name: string;
  amount: string;
}

interface DraftState {
  tournamentName: string;
  organizer: string;
  venue: string;
  startDate: string;
  endDate: string;
  entryFee: string;
  prizeAmount: string;
  donor: string;
  committee: string[];
  umpires: string[];
  prizes: DraftPrize[];
  maxPlayers: string;
  weightLimitKg: string;
  disqualifiedTeamPolicy: NonNullable<TournamentSettings["disqualifiedTeamPolicy"]>;
}

function toDraft(workspace: TournamentWorkspace): DraftState {
  const { info, settings } = workspace;
  return {
    tournamentName: info.tournamentName,
    organizer: info.organizer,
    venue: info.venue,
    startDate: info.startDate,
    endDate: info.endDate,
    entryFee: String(info.entryFee),
    prizeAmount: String(info.prizeAmount),
    donor: info.donor,
    committee: [...info.committee],
    umpires: [...info.umpires],
    prizes: info.prizes.map((p) => ({ name: p.name, amount: String(p.amount) })),
    maxPlayers: String(settings.maxPlayers),
    weightLimitKg: String(settings.weightLimitKg),
    disqualifiedTeamPolicy: settings.disqualifiedTeamPolicy ?? "exclude_future_preserve_past"
  };
}

export function TournamentPage({
  workspace,
  onSaveTournament,
  onSaveRules,
  onNavigate,
  authUser = null,
  authStatus = "unauthenticated",
  cloudConfigured = false,
  isOnline = true,
  authError = null,
  authBusy = false,
  onSignInWithGoogle,
  onRequestNewTournament
}: TournamentPageProps) {
  const hasSavedTournament = workspace.info.tournamentName.trim().length > 0;
  const [editing, setEditing] = useState<boolean>(() => !hasSavedTournament && Boolean(authUser));
  const [draft, setDraft] = useState<DraftState>(() => toDraft(workspace));
  const [errors, setErrors] = useState<TournamentFieldErrors>({});
  const [saving, setSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(toDraft(workspace));
    if (!workspace.info.tournamentName.trim()) {
      setEditing(Boolean(authUser));
    }
  }, [workspace, authUser]);

  const startEdit = () => {
    setDraft(toDraft(workspace));
    setErrors({});
    setSaveError(null);
    setEditing(true);
  };

  const cancelEdit = () => {
    setDraft(toDraft(workspace));
    setErrors({});
    setSaveError(null);
    setEditing(false);
  };

  // Phase 1 Firebase Auth Gate: Require authentication before creating a new tournament
  if (!hasSavedTournament && authStatus === "loading") {
    return (
      <section className="card" aria-busy="true" data-testid="auth-loading-state">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Loader2 size={18} className="spin" color="var(--accent-info)" />
          <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
            Checking Firebase Google Authentication status...
          </p>
        </div>
      </section>
    );
  }

  if (!hasSavedTournament && !authUser) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <section
          className="card auth-gate-card"
          aria-label="Sign in to create tournament"
          data-testid="auth-create-tournament-prompt"
        >
          <div className="section-header">
            <h2 className="section-heading">
              <Lock size={20} color="var(--accent-gold)" />
              Sign in with Google to Create a Tournament
            </h2>
            <span className="badge warning">Authentication Required</span>
          </div>

          <p style={{ color: "var(--text-secondary)", fontSize: 14, lineHeight: 1.55 }}>
            Authentication with Google is required before creating a new tournament. Your existing local IndexedDB tournaments remain accessible offline and are never deleted or overwritten.
          </p>

          {authStatus === "session_expired" ? (
            <StateBanner
              tone="error"
              message="Your session ended or expired. Sign in with Google again to create a new tournament."
            />
          ) : null}

          {!isOnline ? (
            <StateBanner
              tone="error"
              message="You are currently offline. Local IndexedDB data remains preserved; reconnect to sign in with Google."
            />
          ) : null}

          {!cloudConfigured ? (
            <div className="warning-callout" role="status" data-testid="firebase-config-missing-notice">
              <div className="warning-callout-head">Firebase Configuration Not Set</div>
              <p style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                Configure <code>VITE_FIREBASE_API_KEY</code>, <code>VITE_FIREBASE_AUTH_DOMAIN</code>,{" "}
                <code>VITE_FIREBASE_PROJECT_ID</code>, and <code>VITE_FIREBASE_APP_ID</code> in{" "}
                <code>app/.env.local</code> to enable Google Sign-In.
              </p>
            </div>
          ) : null}

          {authError ? <StateBanner tone="error" message={authError} /> : null}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 4 }}>
            <button
              type="button"
              className="btn primary"
              data-testid="tournament-google-login-btn"
              disabled={authBusy || !isOnline}
              onClick={() => onSignInWithGoogle?.()}
            >
              <LogIn size={16} />
              {authBusy ? "Signing in with Google..." : "Sign in with Google"}
            </button>
            <button type="button" className="btn" onClick={() => onNavigate("dashboard")}>
              Back to Dashboard
            </button>
          </div>
        </section>
      </div>
    );
  }

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    setSaveError(null);

    const candidateInfo: TournamentInfo = {
      tournamentName: draft.tournamentName,
      organizer: draft.organizer,
      venue: draft.venue,
      startDate: draft.startDate,
      endDate: draft.endDate,
      entryFee: draft.entryFee.trim() === "" ? 0 : Number(draft.entryFee),
      prizeAmount: draft.prizeAmount.trim() === "" ? 0 : Number(draft.prizeAmount),
      donor: draft.donor,
      committee: draft.committee,
      umpires: draft.umpires,
      prizes: draft.prizes.map((p) => ({
        name: p.name,
        amount: p.amount.trim() === "" ? NaN : Number(p.amount)
      }))
    };

    const candidateSettings: TournamentSettings = {
      maxPlayers: Number(draft.maxPlayers),
      weightLimitKg: draft.weightLimitKg.trim() === "" ? 0 : Number(draft.weightLimitKg),
      disqualifiedTeamPolicy: draft.disqualifiedTeamPolicy
    };

    const validated = validateTournamentForm(candidateInfo, candidateSettings, workspace.teams);
    if (!validated.ok || !validated.value) {
      setErrors(validated.errors);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      await onSaveTournament(validated.value.info, validated.value.settings);
      setEditing(false);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Failed to save tournament.");
    } finally {
      setSaving(false);
    }
  };

  if (!editing && hasSavedTournament) {
    const { info, settings } = workspace;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <section className="card">
          <div className="section-header">
            <div>
              <h2 className="section-heading">
                <Award size={20} color="var(--accent-gold)" />
                {info.tournamentName}
              </h2>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
                <span className="badge" data-testid="tournament-local-badge">
                  Local IndexedDB Storage
                </span>
                {authUser ? (
                  <span className="badge success" data-testid="tournament-owner-badge">
                    Signed in: {authUser.email || authUser.name}
                  </span>
                ) : null}
                {!isOnline ? (
                  <span className="badge">
                    <WifiOff size={12} /> Offline
                  </span>
                ) : null}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn" onClick={() => onNavigate("dashboard")}>
                View Dashboard
              </button>
              {onRequestNewTournament ? (
                <button
                  type="button"
                  className="btn"
                  data-testid="create-new-tournament-btn"
                  onClick={onRequestNewTournament}
                >
                  <FolderPlus size={15} />
                  New Tournament
                </button>
              ) : null}
              <button
                type="button"
                className="btn primary"
                onClick={startEdit}
              >
                <Edit3 size={15} />
                Edit Tournament
              </button>
            </div>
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
              <div className="info-item-label">Start Date</div>
              <div className="info-item-val">{info.startDate || "-"}</div>
            </div>
            <div className="info-item">
              <div className="info-item-label">End Date</div>
              <div className="info-item-val">{info.endDate || "-"}</div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Entry Fee</div>
              <div className="info-item-val">₹{info.entryFee}</div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Prize Pool</div>
              <div className="info-item-val">₹{info.prizeAmount}</div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Sponsor / Donor</div>
              <div className="info-item-val">{info.donor || "-"}</div>
            </div>
            <div className="info-item">
              <div className="info-item-label">Squad &amp; Weight Rules</div>
              <div className="info-item-val">
                Max {settings.maxPlayers} players ·{" "}
                {settings.weightLimitKg > 0 ? `${settings.weightLimitKg} kg` : "No weight limit"}
              </div>
            </div>
            <div className="info-item">
              <div className="info-item-label">DQ Standings Policy</div>
              <div className="info-item-val">
                {settings.disqualifiedTeamPolicy === "walkover_losses_remaining"
                  ? "Walkover Wins for Unplayed vs DQ"
                  : "Exclude Future · Preserve Past"}
              </div>
            </div>
          </div>
        </section>

        <section className="performer-grid">
          <article className="card">
            <div className="section-header">
              <h3 className="section-heading">
                <Users size={17} color="var(--accent-info)" />
                Committee Members ({info.committee.length})
              </h3>
            </div>
            {info.committee.length === 0 ? (
              <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                No committee members added.
              </p>
            ) : (
              <ul className="pill-list">
                {info.committee.map((member, idx) => (
                  <li key={`${member}-${idx}`}>
                    <span>
                      {idx + 1}. {member}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </article>

          <article className="card">
            <div className="section-header">
              <h3 className="section-heading">
                <ShieldCheck size={17} color="var(--accent-success)" />
                Match Umpires ({info.umpires.length})
              </h3>
            </div>
            {info.umpires.length === 0 ? (
              <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                No match umpires added.
              </p>
            ) : (
              <ul className="pill-list">
                {info.umpires.map((umpire, idx) => (
                  <li key={`${umpire}-${idx}`}>
                    <span>
                      {idx + 1}. {umpire}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </article>

          <article className="card">
            <div className="section-header">
              <h3 className="section-heading">
                <Award size={17} color="var(--accent-gold)" />
                Prize Breakdown ({info.prizes.length})
              </h3>
            </div>
            {info.prizes.length === 0 ? (
              <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                No individual prizes listed.
              </p>
            ) : (
              <ul className="pill-list">
                {info.prizes.map((prize, idx) => (
                  <li key={`${prize.name}-${idx}`}>
                    <span>{prize.name}</span>
                    <strong>₹{prize.amount}</strong>
                  </li>
                ))}
              </ul>
            )}
          </article>
        </section>

        {onSaveRules ? (
          <KabaddiRulesEditor workspace={workspace} onSaveRules={onSaveRules} />
        ) : null}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {saveError ? <StateBanner tone="error" message={saveError} /> : null}
      {Object.keys(errors).length > 0 ? (
        <StateBanner
          tone="error"
          message="Please fix the highlighted tournament fields before saving."
        />
      ) : null}

      <section className="card">
        <div className="section-header">
          <div>
            <h2 className="section-heading">
              <Award size={20} color="var(--accent-gold)" />
              {hasSavedTournament ? "Edit Tournament Details" : "Create Tournament"}
            </h2>
            {authUser ? (
              <p style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>
                Authenticated Owner: {authUser.name} ({authUser.email ?? authUser.id})
              </p>
            ) : null}
          </div>
          {hasSavedTournament ? (
            <button type="button" className="btn" onClick={cancelEdit}>
              <X size={15} />
              Cancel
            </button>
          ) : null}
        </div>

        <div className="form-grid">
          <div className="form-field">
            <label className="form-label" htmlFor="tour-name">
              Tournament Name *
            </label>
            <input
              id="tour-name"
              type="text"
              className={`form-input ${errors.tournamentName ? "invalid" : ""}`}
              aria-invalid={Boolean(errors.tournamentName)}
              placeholder="e.g., Pro Kabaddi District Cup"
              value={draft.tournamentName}
              onChange={(e) => setDraft((prev) => ({ ...prev, tournamentName: e.target.value }))}
            />
            {errors.tournamentName ? (
              <span className="field-error" role="alert">
                {errors.tournamentName}
              </span>
            ) : null}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-organizer">
              Organizer Name
            </label>
            <input
              id="tour-organizer"
              type="text"
              className="form-input"
              placeholder="Organizer or Association"
              value={draft.organizer}
              onChange={(e) => setDraft((prev) => ({ ...prev, organizer: e.target.value }))}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-venue">
              Venue / Place
            </label>
            <input
              id="tour-venue"
              type="text"
              className="form-input"
              placeholder="Stadium or Ground"
              value={draft.venue}
              onChange={(e) => setDraft((prev) => ({ ...prev, venue: e.target.value }))}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-donor">
              Sponsor / Donor
            </label>
            <input
              id="tour-donor"
              type="text"
              className="form-input"
              placeholder="Sponsor Name"
              value={draft.donor}
              onChange={(e) => setDraft((prev) => ({ ...prev, donor: e.target.value }))}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-start-date">
              Start Date
            </label>
            <input
              id="tour-start-date"
              type="date"
              className="form-input"
              value={draft.startDate}
              onChange={(e) => setDraft((prev) => ({ ...prev, startDate: e.target.value }))}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-end-date">
              End Date
            </label>
            <input
              id="tour-end-date"
              type="date"
              className={`form-input ${errors.dateRange ? "invalid" : ""}`}
              aria-invalid={Boolean(errors.dateRange)}
              value={draft.endDate}
              onChange={(e) => setDraft((prev) => ({ ...prev, endDate: e.target.value }))}
            />
            {errors.dateRange ? (
              <span className="field-error" role="alert">
                {errors.dateRange}
              </span>
            ) : null}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-entry-fee">
              Entry Fee (₹)
            </label>
            <input
              id="tour-entry-fee"
              type="number"
              min={0}
              className={`form-input ${errors.entryFee ? "invalid" : ""}`}
              aria-invalid={Boolean(errors.entryFee)}
              value={draft.entryFee}
              onChange={(e) => setDraft((prev) => ({ ...prev, entryFee: e.target.value }))}
            />
            {errors.entryFee ? (
              <span className="field-error" role="alert">
                {errors.entryFee}
              </span>
            ) : null}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-prize-amount">
              Total Prize Pool (₹)
            </label>
            <input
              id="tour-prize-amount"
              type="number"
              min={0}
              className={`form-input ${errors.prizeAmount ? "invalid" : ""}`}
              aria-invalid={Boolean(errors.prizeAmount)}
              value={draft.prizeAmount}
              onChange={(e) => setDraft((prev) => ({ ...prev, prizeAmount: e.target.value }))}
            />
            {errors.prizeAmount ? (
              <span className="field-error" role="alert">
                {errors.prizeAmount}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-header">
          <h3 className="section-heading">
            <ShieldCheck size={18} color="var(--accent-info)" />
            Team Squad &amp; Weight Rules
          </h3>
        </div>

        <div className="form-grid">
          <div className="form-field">
            <label className="form-label" htmlFor="tour-max-players">
              Max Players Per Team (7–30) *
            </label>
            <input
              id="tour-max-players"
              type="number"
              min={7}
              max={30}
              className={`form-input ${errors.maxPlayers ? "invalid" : ""}`}
              aria-invalid={Boolean(errors.maxPlayers)}
              value={draft.maxPlayers}
              onChange={(e) => setDraft((prev) => ({ ...prev, maxPlayers: e.target.value }))}
            />
            {errors.maxPlayers ? (
              <span className="field-error" role="alert">
                {errors.maxPlayers}
              </span>
            ) : null}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-weight-limit">
              Weight Limit (kg, 0 = No Limit)
            </label>
            <input
              id="tour-weight-limit"
              type="number"
              min={0}
              max={250}
              className={`form-input ${errors.weightLimitKg ? "invalid" : ""}`}
              aria-invalid={Boolean(errors.weightLimitKg)}
              value={draft.weightLimitKg}
              onChange={(e) => setDraft((prev) => ({ ...prev, weightLimitKg: e.target.value }))}
            />
            {errors.weightLimitKg ? (
              <span className="field-error" role="alert">
                {errors.weightLimitKg}
              </span>
            ) : null}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="tour-dq-policy">
              Disqualified Team Standings Policy
            </label>
            <select
              id="tour-dq-policy"
              className="form-input"
              value={draft.disqualifiedTeamPolicy}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  disqualifiedTeamPolicy: e.target.value as NonNullable<
                    TournamentSettings["disqualifiedTeamPolicy"]
                  >
                }))
              }
            >
              <option value="exclude_future_preserve_past">
                Exclude Future Fixtures · Preserve Past Results (Default)
              </option>
              <option value="walkover_losses_remaining">
                Award Walkover Pts for Remaining Unplayed DQ Matches
              </option>
            </select>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-header">
          <h3 className="section-heading">Committee Members</h3>
          <button
            type="button"
            className="btn"
            onClick={() => setDraft((prev) => ({ ...prev, committee: [...prev.committee, ""] }))}
          >
            <Plus size={15} />
            Add Committee Member
          </button>
        </div>

        {draft.committee.length === 0 ? (
          <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
            No committee members yet. Click &ldquo;Add Committee Member&rdquo; to add one.
          </p>
        ) : (
          <div className="dynamic-list">
            {draft.committee.map((member, idx) => (
              <div key={idx} className="dynamic-row">
                <input
                  type="text"
                  className="form-input"
                  aria-label={`Committee member ${idx + 1}`}
                  placeholder={`Committee Member ${idx + 1}`}
                  value={member}
                  onChange={(e) => {
                    const value = e.target.value;
                    setDraft((prev) => {
                      const next = [...prev.committee];
                      next[idx] = value;
                      return { ...prev, committee: next };
                    });
                  }}
                />
                <button
                  type="button"
                  className="btn danger"
                  aria-label={`Remove committee member ${idx + 1}`}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      committee: prev.committee.filter((_, i) => i !== idx)
                    }))
                  }
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="section-header">
          <h3 className="section-heading">Match Umpires</h3>
          <button
            type="button"
            className="btn"
            onClick={() => setDraft((prev) => ({ ...prev, umpires: [...prev.umpires, ""] }))}
          >
            <Plus size={15} />
            Add Umpire
          </button>
        </div>

        {draft.umpires.length === 0 ? (
          <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
            No umpires added yet. Click &ldquo;Add Umpire&rdquo; to add one.
          </p>
        ) : (
          <div className="dynamic-list">
            {draft.umpires.map((umpire, idx) => (
              <div key={idx} className="dynamic-row">
                <input
                  type="text"
                  className="form-input"
                  aria-label={`Match umpire ${idx + 1}`}
                  placeholder={`Match Umpire ${idx + 1}`}
                  value={umpire}
                  onChange={(e) => {
                    const value = e.target.value;
                    setDraft((prev) => {
                      const next = [...prev.umpires];
                      next[idx] = value;
                      return { ...prev, umpires: next };
                    });
                  }}
                />
                <button
                  type="button"
                  className="btn danger"
                  aria-label={`Remove umpire ${idx + 1}`}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      umpires: prev.umpires.filter((_, i) => i !== idx)
                    }))
                  }
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="section-header">
          <h3 className="section-heading">Prize Details</h3>
          <button
            type="button"
            className="btn"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                prizes: [...prev.prizes, { name: "", amount: "" }]
              }))
            }
          >
            <Plus size={15} />
            Add Prize
          </button>
        </div>

        {errors.prizes ? (
          <p className="field-error" role="alert" style={{ marginBottom: 8 }}>
            {errors.prizes}
          </p>
        ) : null}

        {draft.prizes.length === 0 ? (
          <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
            No prizes added yet. Click &ldquo;Add Prize&rdquo; to define awards.
          </p>
        ) : (
          <div className="dynamic-list">
            {draft.prizes.map((prize, idx) => (
              <div key={idx} className="dynamic-row">
                <input
                  type="text"
                  className="form-input"
                  aria-label={`Prize name ${idx + 1}`}
                  placeholder="Prize Name (e.g., 1st Place)"
                  value={prize.name}
                  onChange={(e) => {
                    const value = e.target.value;
                    setDraft((prev) => {
                      const next = [...prev.prizes];
                      const current = next[idx];
                      if (current) next[idx] = { ...current, name: value };
                      return { ...prev, prizes: next };
                    });
                  }}
                />
                <input
                  type="number"
                  min={0}
                  className="form-input"
                  aria-label={`Prize amount ${idx + 1}`}
                  placeholder="Amount (₹)"
                  value={prize.amount}
                  onChange={(e) => {
                    const value = e.target.value;
                    setDraft((prev) => {
                      const next = [...prev.prizes];
                      const current = next[idx];
                      if (current) next[idx] = { ...current, amount: value };
                      return { ...prev, prizes: next };
                    });
                  }}
                />
                <button
                  type="button"
                  className="btn danger"
                  aria-label={`Remove prize ${idx + 1}`}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      prizes: prev.prizes.filter((_, i) => i !== idx)
                    }))
                  }
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
        {hasSavedTournament ? (
          <button type="button" className="btn" onClick={cancelEdit}>
            Cancel
          </button>
        ) : null}
        <button type="submit" className="btn primary" disabled={saving}>
          <Save size={16} />
          {saving ? "Saving..." : "Save Tournament"}
        </button>
      </div>
    </form>
  );
}
