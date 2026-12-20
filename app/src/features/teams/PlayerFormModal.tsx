import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { ImagePlus, Save, Trash2, X } from "lucide-react";
import type { Player, PlayerGender, PlayerPosition, Team, TournamentSettings } from "../../domain/models.ts";
import type { PlayerFieldErrors, PlayerInput } from "../../domain/validation.ts";
import { PlayerAvatar } from "../../components/index.ts";
import { processPlayerPhotoFile } from "../../services/imageUpload.ts";

export interface PlayerFormModalProps {
  open: boolean;
  teams: Team[];
  initialTeamId: string;
  editingPlayer: Player | null;
  settings: TournamentSettings;
  onSubmit: (
    teamId: string,
    input: PlayerInput,
    editPlayerId?: string
  ) => Promise<{ ok: true } | { ok: false; errors: PlayerFieldErrors }>;
  onClose: () => void;
}

const POSITION_PLACES = [
  "Raider Left",
  "Raider Right",
  "Corner Left",
  "Corner Right",
  "Cover Left",
  "Cover Right",
  "Inner Position"
];

interface DraftPlayerForm {
  teamId: string;
  name: string;
  jnum: string;
  age: string;
  dob: string;
  gender: PlayerGender;
  contact: string;
  heightCm: string;
  weightKg: string;
  position: PlayerPosition | "";
  place: string;
  captain: boolean;
  vicecaptain: boolean;
  photoDataUrl?: string;
}

function buildDraft(teamId: string, player: Player | null): DraftPlayerForm {
  if (!player) {
    return {
      teamId,
      name: "",
      jnum: "",
      age: "",
      dob: "",
      gender: "",
      contact: "",
      heightCm: "",
      weightKg: "",
      position: "",
      place: "",
      captain: false,
      vicecaptain: false,
      photoDataUrl: undefined
    };
  }
  return {
    teamId,
    name: player.name,
    jnum: player.jnum,
    age: player.age ? String(player.age) : "",
    dob: player.dob,
    gender: player.gender ?? "",
    contact: player.contact,
    heightCm: player.heightCm ? String(player.heightCm) : "",
    weightKg: player.weightKg ? String(player.weightKg) : "",
    position: player.position,
    place: player.place,
    captain: player.captain,
    vicecaptain: player.vicecaptain,
    photoDataUrl: player.photoDataUrl
  };
}

export function PlayerFormModal({
  open,
  teams,
  initialTeamId,
  editingPlayer,
  settings,
  onSubmit,
  onClose
}: PlayerFormModalProps) {
  const [draft, setDraft] = useState<DraftPlayerForm>(() =>
    buildDraft(initialTeamId, editingPlayer)
  );
  const [errors, setErrors] = useState<PlayerFieldErrors>({});
  const [photoBusy, setPhotoBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(buildDraft(initialTeamId, editingPlayer));
    setErrors({});
    setPhotoBusy(false);
  }, [open, initialTeamId, editingPlayer]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isEdit = Boolean(editingPlayer);
  const selectedTeam = teams.find((t) => t.id === draft.teamId);

  const handlePhotoChange = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    setPhotoBusy(true);
    try {
      const processed = await processPlayerPhotoFile(file);
      setDraft((prev) => ({ ...prev, photoDataUrl: processed }));
      setErrors((prev) => ({ ...prev, photo: undefined }));
    } catch (err: unknown) {
      setErrors((prev) => ({
        ...prev,
        photo: err instanceof Error ? err.message : "Could not process player photo."
      }));
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    setSubmitting(true);
    try {
      const input: PlayerInput = {
        name: draft.name,
        jnum: draft.jnum,
        age: draft.age.trim() === "" ? NaN : Number(draft.age),
        dob: draft.dob,
        gender: draft.gender,
        heightCm: draft.heightCm.trim() === "" ? NaN : Number(draft.heightCm),
        weightKg: draft.weightKg.trim() === "" ? NaN : Number(draft.weightKg),
        contact: draft.contact,
        position: draft.position,
        place: draft.place,
        captain: draft.captain,
        vicecaptain: draft.vicecaptain,
        photoDataUrl: draft.photoDataUrl
      };

      const res = await onSubmit(draft.teamId, input, editingPlayer?.id);
      if (!res.ok) {
        setErrors(res.errors);
      } else {
        setErrors({});
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="player-modal-title"
    >
      <div className="modal-panel modal-panel-lg modal-shell">
        <div className="modal-header">
          <div>
            <h2 id="player-modal-title" style={{ fontSize: 18, fontWeight: 800 }}>
              {isEdit ? `Edit Player — ${selectedTeam?.name ?? ""}` : `Add Player — ${selectedTeam?.name ?? ""}`}
            </h2>
            <p style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
              Max squad: {settings.maxPlayers} ·{" "}
              {settings.weightLimitKg > 0
                ? `Weight limit: ${settings.weightLimitKg} kg`
                : "No weight limit"}
            </p>
          </div>
          <button type="button" className="btn" aria-label="Close player form" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: "1 1 auto" }}>
          <div className="modal-body">
            {errors.squad ? (
              <p className="field-error" role="alert">
                {errors.squad}
              </p>
            ) : null}

            <div className="player-photo-upload-card">
              <PlayerAvatar
                name={draft.name || "Player"}
                jnum={draft.jnum}
                photoDataUrl={draft.photoDataUrl}
                size="xl"
              />
              <div className="player-photo-upload-meta">
                <div className="form-label">Player Photo (Optional)</div>
                <p className="field-hint">
                  JPG, JPEG, PNG, or WebP · automatically resized &amp; compressed (max 300 KB).
                </p>
                <div className="dynamic-row" style={{ marginTop: 6 }}>
                  <label className="btn" style={{ cursor: photoBusy ? "wait" : "pointer" }}>
                    <ImagePlus size={15} />
                    <span>{photoBusy ? "Processing..." : draft.photoDataUrl ? "Replace Photo" : "Upload Photo"}</span>
                    <input
                      type="file"
                      aria-label="Upload player photo"
                      accept="image/jpeg,image/jpg,image/png,image/webp"
                      hidden
                      disabled={photoBusy}
                      onChange={handlePhotoChange}
                    />
                  </label>
                  {draft.photoDataUrl ? (
                    <button
                      type="button"
                      className="btn danger"
                      aria-label="Remove player photo"
                      onClick={() => {
                        setDraft((prev) => ({ ...prev, photoDataUrl: undefined }));
                        setErrors((prev) => ({ ...prev, photo: undefined }));
                      }}
                    >
                      <Trash2 size={14} />
                      Remove Photo
                    </button>
                  ) : null}
                </div>
                {errors.photo ? (
                  <span className="field-error" role="alert" style={{ marginTop: 4 }}>
                    {errors.photo}
                  </span>
                ) : null}
              </div>
            </div>
          {!isEdit && teams.length > 1 ? (
            <div className="form-field">
              <label className="form-label" htmlFor="player-team-select">
                Team *
              </label>
              <select
                id="player-team-select"
                className="form-input"
                value={draft.teamId}
                onChange={(e) => setDraft((prev) => ({ ...prev, teamId: e.target.value }))}
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.players.length}/{settings.maxPlayers})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="form-grid">
            <div className="form-field">
              <label className="form-label" htmlFor="player-name">
                Player Name *
              </label>
              <input
                id="player-name"
                type="text"
                className={`form-input ${errors.name ? "invalid" : ""}`}
                aria-invalid={Boolean(errors.name)}
                placeholder="Enter player name"
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
              />
              {errors.name ? (
                <span className="field-error" role="alert">
                  {errors.name}
                </span>
              ) : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-jersey">
                Jersey Number *
              </label>
              <input
                id="player-jersey"
                type="text"
                className={`form-input ${errors.jnum ? "invalid" : ""}`}
                aria-invalid={Boolean(errors.jnum)}
                placeholder="e.g., 7"
                value={draft.jnum}
                onChange={(e) => setDraft((prev) => ({ ...prev, jnum: e.target.value }))}
              />
              {errors.jnum ? (
                <span className="field-error" role="alert">
                  {errors.jnum}
                </span>
              ) : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-age">
                Age *
              </label>
              <input
                id="player-age"
                type="number"
                min={5}
                max={80}
                className={`form-input ${errors.age ? "invalid" : ""}`}
                aria-invalid={Boolean(errors.age)}
                value={draft.age}
                onChange={(e) => setDraft((prev) => ({ ...prev, age: e.target.value }))}
              />
              {errors.age ? (
                <span className="field-error" role="alert">
                  {errors.age}
                </span>
              ) : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-dob">
                Date of Birth
              </label>
              <input
                id="player-dob"
                type="date"
                className="form-input"
                value={draft.dob}
                onChange={(e) => setDraft((prev) => ({ ...prev, dob: e.target.value }))}
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-gender">
                Gender
              </label>
              <select
                id="player-gender"
                className="form-input"
                value={draft.gender}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, gender: e.target.value as PlayerGender }))
                }
              >
                <option value="">Select Gender</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-contact">
                Mobile Contact (10 digits) *
              </label>
              <input
                id="player-contact"
                type="tel"
                inputMode="numeric"
                className={`form-input ${errors.contact ? "invalid" : ""}`}
                aria-invalid={Boolean(errors.contact)}
                placeholder="10-digit number"
                value={draft.contact}
                onChange={(e) => setDraft((prev) => ({ ...prev, contact: e.target.value }))}
              />
              {errors.contact ? (
                <span className="field-error" role="alert">
                  {errors.contact}
                </span>
              ) : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-height">
                Height (cm) *
              </label>
              <input
                id="player-height"
                type="number"
                min={80}
                max={250}
                className={`form-input ${errors.heightCm ? "invalid" : ""}`}
                aria-invalid={Boolean(errors.heightCm)}
                value={draft.heightCm}
                onChange={(e) => setDraft((prev) => ({ ...prev, heightCm: e.target.value }))}
              />
              {errors.heightCm ? (
                <span className="field-error" role="alert">
                  {errors.heightCm}
                </span>
              ) : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-weight">
                Weight (kg) *
              </label>
              <input
                id="player-weight"
                type="number"
                min={1}
                max={250}
                className={`form-input ${errors.weightKg ? "invalid" : ""}`}
                aria-invalid={Boolean(errors.weightKg)}
                value={draft.weightKg}
                onChange={(e) => setDraft((prev) => ({ ...prev, weightKg: e.target.value }))}
              />
              {errors.weightKg ? (
                <span className="field-error" role="alert">
                  {errors.weightKg}
                </span>
              ) : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-position">
                Position *
              </label>
              <select
                id="player-position"
                className={`form-input ${errors.position ? "invalid" : ""}`}
                aria-invalid={Boolean(errors.position)}
                value={draft.position}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    position: e.target.value as PlayerPosition | ""
                  }))
                }
              >
                <option value="">Select Position</option>
                <option value="raider">Raider</option>
                <option value="defender">Defender</option>
                <option value="allrounder">All Rounder</option>
              </select>
              {errors.position ? (
                <span className="field-error" role="alert">
                  {errors.position}
                </span>
              ) : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="player-place">
                Playing Place
              </label>
              <select
                id="player-place"
                className="form-input"
                value={draft.place}
                onChange={(e) => setDraft((prev) => ({ ...prev, place: e.target.value }))}
              >
                <option value="">Select Place</option>
                {POSITION_PLACES.map((pl) => (
                  <option key={pl} value={pl}>
                    {pl}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="checkbox-row">
            <label className="checkbox-pill">
              <input
                type="checkbox"
                checked={draft.captain}
                onChange={(e) => setDraft((prev) => ({ ...prev, captain: e.target.checked }))}
              />
              <span>Team Captain</span>
            </label>
            <label className="checkbox-pill">
              <input
                type="checkbox"
                checked={draft.vicecaptain}
                onChange={(e) => setDraft((prev) => ({ ...prev, vicecaptain: e.target.checked }))}
              />
              <span>Vice Captain</span>
            </label>
          </div>
          {errors.role ? (
            <span className="field-error" role="alert">
              {errors.role}
            </span>
          ) : null}
          </div>

          <div className="modal-footer">
            <span className="field-hint">Photos and updates save automatically to IndexedDB.</span>
            <div style={{ display: "flex", gap: 10 }}>
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submitting || photoBusy}>
                <Save size={15} />
                {submitting ? "Saving..." : isEdit ? "Update Player" : "Save Player"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
