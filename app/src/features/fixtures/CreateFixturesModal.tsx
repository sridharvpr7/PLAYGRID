import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarPlus,
  CheckCircle2,
  Eye,
  GitBranch,
  Plus,
  RotateCcw,
  Shuffle,
  X
} from "lucide-react";
import type { Fixture, FixtureStage, Team } from "../../domain/models.ts";
import {
  buildFixturePreview,
  type CustomFixtureInput,
  type FixtureCreationMode,
  type FixtureWizardConfig
} from "../../domain/fixturesEngine.ts";
import { FormField, FormSection } from "../../components/index.ts";
import { CustomFixtureFormSections } from "./CustomFixtureFormSections.tsx";

export type CommitFixturesOutcome =
  | { ok: true; saved: true; addedCount: number; replacedCount: number }
  | { ok: true; saved: false; error: string }
  | { ok: false; error: string };

export interface CreateFixturesModalProps {
  open: boolean;
  initialMode?: FixtureCreationMode;
  teams: Team[];
  existingFixtures: Fixture[];
  defaultVenue?: string;
  onConfirmGenerate: (
    config: FixtureWizardConfig,
    expectedProposedIds: string[]
  ) => Promise<CommitFixturesOutcome>;
  onClose: () => void;
}

function makeDefaultCustomInput(teams: Team[], defaultVenue?: string): CustomFixtureInput {
  const eligible = teams.filter((t) => !t.disqualified);
  return {
    team1Id: eligible[0]?.id ?? teams[0]?.id ?? "",
    team2Id: eligible[1]?.id ?? teams[1]?.id ?? "",
    matchDate: "",
    matchTime: "",
    venue: defaultVenue ?? "",
    court: "",
    matchNumber: "",
    stage: "League",
    roundLabel: "League",
    notes: ""
  };
}

function makeInitialConfig(
  mode: FixtureCreationMode,
  teams: Team[],
  defaultVenue?: string
): FixtureWizardConfig {
  return {
    mode,
    participatingTeamIds: teams.filter((t) => !t.disqualified).map((t) => t.id),
    roundsCount: 1,
    matchDate: "",
    matchTime: "",
    venue: defaultVenue ?? "",
    court: "",
    startMatchNumber: "",
    replaceExisting: false,
    customInput: makeDefaultCustomInput(teams, defaultVenue)
  };
}

export function CreateFixturesModal({
  open,
  initialMode = "roundrobin",
  teams,
  existingFixtures,
  defaultVenue,
  onConfirmGenerate,
  onClose
}: CreateFixturesModalProps) {
  const [step, setStep] = useState<"configure" | "preview">("configure");
  const [config, setConfig] = useState<FixtureWizardConfig>(() =>
    makeInitialConfig(initialMode, teams, defaultVenue)
  );
  const [customRoundEdited, setCustomRoundEdited] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [canRetrySave, setCanRetrySave] = useState(false);

  const confirmLockRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setStep("configure");
    setConfig(makeInitialConfig(initialMode, teams, defaultVenue));
    setCustomRoundEdited(false);
    setConfirming(false);
    setCommitError(null);
    setCanRetrySave(false);
    confirmLockRef.current = false;
  }, [open, initialMode, teams, defaultVenue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !confirming) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, confirming, onClose]);

  const preview = useMemo(
    () => buildFixturePreview(teams, existingFixtures, config),
    [teams, existingFixtures, config]
  );

  if (!open) return null;

  const teamMap = new Map(teams.map((t) => [t.id, t]));
  const selectedTeamSet = new Set(config.participatingTeamIds);

  const handleModeSwitch = (mode: FixtureCreationMode) => {
    setCommitError(null);
    setCanRetrySave(false);
    setConfig((prev) => ({ ...prev, mode, replaceExisting: false }));
  };

  const toggleTeamSelection = (teamId: string) => {
    setCommitError(null);
    setConfig((prev) => {
      if (prev.participatingTeamIds.includes(teamId)) {
        return {
          ...prev,
          participatingTeamIds: prev.participatingTeamIds.filter((id) => id !== teamId)
        };
      }
      return {
        ...prev,
        participatingTeamIds: [...prev.participatingTeamIds, teamId]
      };
    });
  };

  const shuffleSeeds = () => {
    setConfig((prev) => {
      const next = [...prev.participatingTeamIds];
      for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [next[i], next[j]] = [next[j]!, next[i]!];
      }
      return { ...prev, participatingTeamIds: next };
    });
  };

  const updateCustomField = <K extends keyof CustomFixtureInput>(
    key: K,
    value: CustomFixtureInput[K]
  ) => {
    setCommitError(null);
    if (key === "roundLabel") setCustomRoundEdited(true);
    setConfig((prev) => ({
      ...prev,
      customInput: {
        ...prev.customInput,
        [key]: value
      }
    }));
  };

  const handleStageSelect = (stage: FixtureStage) => {
    setCommitError(null);
    setConfig((prev) => ({
      ...prev,
      customInput: {
        ...prev.customInput,
        stage,
        roundLabel: customRoundEdited ? prev.customInput.roundLabel : stage
      }
    }));
  };

  const handleGoToPreview = (ev: FormEvent) => {
    ev.preventDefault();
    setCommitError(null);
    setCanRetrySave(false);
    setStep("preview");
  };

  const handleConfirm = async () => {
    if (confirmLockRef.current || !preview.ok) return;
    confirmLockRef.current = true;
    setConfirming(true);
    setCommitError(null);
    setCanRetrySave(false);

    try {
      const proposedIds = preview.proposedFixtures.map((f) => f.id);
      const outcome = await onConfirmGenerate(config, proposedIds);

      if (!outcome.ok) {
        setCommitError(outcome.error);
        setCanRetrySave(false);
        return;
      }

      if (!outcome.saved) {
        setCommitError(
          `IndexedDB save failed: ${outcome.error}. Existing fixtures were preserved untouched.`
        );
        setCanRetrySave(true);
        return;
      }

      onClose();
    } finally {
      confirmLockRef.current = false;
      setConfirming(false);
    }
  };

  const configureFormId = "create-fixtures-configure-form";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-fixtures-wizard-title"
      onClick={() => {
        if (!confirming) onClose();
      }}
    >
      <div
        className="modal-panel modal-panel-xl modal-shell"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 id="create-fixtures-wizard-title" className="section-heading">
              <CalendarPlus size={19} color="var(--accent-primary)" />
              {step === "configure"
                ? "Create Fixtures — Configure & Schedule"
                : "Fixture Preview — Review Before Generating"}
            </h3>
            <p style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>
              Step {step === "configure" ? "1" : "2"} of 2 · No fixtures are saved until you explicitly confirm.
            </p>
          </div>
          <button
            type="button"
            className="btn"
            aria-label="Close fixture wizard"
            disabled={confirming}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div>
            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: "var(--text-secondary)",
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                marginBottom: 8
              }}
            >
              Fixture Type
            </div>
            <div className="mode-cards-grid" role="tablist" aria-label="Fixture Generation Type">
              <button
                type="button"
                role="tab"
                aria-selected={config.mode === "roundrobin"}
                className={`mode-card ${config.mode === "roundrobin" ? "active" : ""}`}
                disabled={confirming}
                onClick={() => handleModeSwitch("roundrobin")}
              >
                <div className="mode-card-head">
                  <Shuffle size={15} color="var(--accent-info)" />
                  <span>Automatic Round Robin</span>
                </div>
                <span className="mode-card-desc">
                  Balanced 1-leg or 2-leg league schedule for all selected teams.
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={config.mode === "knockout"}
                className={`mode-card ${config.mode === "knockout" ? "active" : ""}`}
                disabled={confirming}
                onClick={() => handleModeSwitch("knockout")}
              >
                <div className="mode-card-head">
                  <GitBranch size={15} color="var(--accent-gold)" />
                  <span>Knockout Bracket</span>
                </div>
                <span className="mode-card-desc">
                  Single-elimination tree with automatic BYE seeding &amp; winner links.
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={config.mode === "custom"}
                className={`mode-card ${config.mode === "custom" ? "active" : ""}`}
                disabled={confirming}
                onClick={() => handleModeSwitch("custom")}
              >
                <div className="mode-card-head">
                  <Plus size={15} color="var(--accent-success)" />
                  <span>Custom Fixture</span>
                </div>
                <span className="mode-card-desc">
                  Schedule an individual League, Knockout, or Friendly tie.
                </span>
              </button>
            </div>
          </div>

          {step === "configure" ? (
            <form
              id={configureFormId}
              onSubmit={handleGoToPreview}
              style={{ display: "flex", flexDirection: "column", gap: 4 }}
            >
              {config.mode !== "custom" ? (
                <>
                  <FormSection
                    title="Participating Teams"
                    description={`${selectedTeamSet.size} of ${teams.length} teams selected (minimum 2 required).`}
                  >
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: "5px 11px", minHeight: 32, fontSize: 12 }}
                        onClick={() =>
                          setConfig((p) => ({
                            ...p,
                            participatingTeamIds: teams.filter((t) => !t.disqualified).map((t) => t.id)
                          }))
                        }
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: "5px 11px", minHeight: 32, fontSize: 12 }}
                        onClick={() =>
                          setConfig((p) => ({ ...p, participatingTeamIds: [] }))
                        }
                      >
                        Clear
                      </button>
                      {config.mode === "knockout" ? (
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "5px 11px", minHeight: 32, fontSize: 12 }}
                          onClick={shuffleSeeds}
                        >
                          <Shuffle size={12} />
                          Shuffle Seeds
                        </button>
                      ) : null}
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {teams.map((team) => {
                        const checked = selectedTeamSet.has(team.id) && !team.disqualified;
                        return (
                          <label
                            key={team.id}
                            className={`checkbox-pill ${checked ? "is-checked" : ""}`}
                            style={team.disqualified ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={Boolean(team.disqualified)}
                              onChange={() => {
                                if (!team.disqualified) toggleTeamSelection(team.id);
                              }}
                            />
                            <span>
                              {team.name}
                              {team.disqualified ? " (DISQUALIFIED)" : ""}
                            </span>
                            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                              ({team.players.length}p)
                            </span>
                          </label>
                        );
                      })}
                    </div>

                    {config.mode === "knockout" && config.participatingTeamIds.length >= 2 ? (
                      <div className="field-hint">
                        Bracket Seed Order:{" "}
                        {config.participatingTeamIds
                          .map((id, idx) => `${idx + 1}. ${teamMap.get(id)?.name ?? id}`)
                          .join(" · ")}
                      </div>
                    ) : null}
                  </FormSection>

                  <FormSection
                    title="Rounds & Match Numbering"
                    description="Configure tournament legs and optional sequential match numbering."
                  >
                    <div className="form-grid">
                      {config.mode === "roundrobin" ? (
                        <FormField label="Round Format" htmlFor="wiz-rounds-count" required>
                          <select
                            id="wiz-rounds-count"
                            value={String(config.roundsCount)}
                            onChange={(e) =>
                              setConfig((p) => ({
                                ...p,
                                roundsCount: Number(e.target.value) === 2 ? 2 : 1
                              }))
                            }
                          >
                            <option value="1">Single Round Robin (1 Leg)</option>
                            <option value="2">Double Round Robin (2 Legs)</option>
                          </select>
                        </FormField>
                      ) : null}

                      <FormField
                        label="Starting Match Number"
                        htmlFor="wiz-start-num"
                        error={preview.fieldErrors.matchNumber}
                        hint="Optional sequence prefix (e.g. M-01 or KO-01)"
                      >
                        <input
                          id="wiz-start-num"
                          type="text"
                          value={config.startMatchNumber}
                          aria-invalid={Boolean(preview.fieldErrors.matchNumber)}
                          onChange={(e) =>
                            setConfig((p) => ({ ...p, startMatchNumber: e.target.value }))
                          }
                          placeholder={config.mode === "knockout" ? "KO-01" : "M-01"}
                        />
                      </FormField>
                    </div>
                  </FormSection>

                  <FormSection
                    title="Schedule & Venue"
                    description="Optional default schedule details applied to all generated matches."
                  >
                    <div className="form-grid">
                      <FormField
                        label="Default Match Date"
                        htmlFor="wiz-date"
                        error={preview.fieldErrors.matchDate}
                      >
                        <input
                          id="wiz-date"
                          type="date"
                          value={config.matchDate}
                          aria-invalid={Boolean(preview.fieldErrors.matchDate)}
                          onChange={(e) =>
                            setConfig((p) => ({ ...p, matchDate: e.target.value }))
                          }
                        />
                      </FormField>

                      <FormField
                        label="Default Start Time"
                        htmlFor="wiz-time"
                        error={preview.fieldErrors.matchTime}
                      >
                        <input
                          id="wiz-time"
                          type="time"
                          value={config.matchTime}
                          aria-invalid={Boolean(preview.fieldErrors.matchTime)}
                          onChange={(e) =>
                            setConfig((p) => ({ ...p, matchTime: e.target.value }))
                          }
                        />
                      </FormField>

                      <FormField label="Venue" htmlFor="wiz-venue" error={preview.fieldErrors.venue}>
                        <input
                          id="wiz-venue"
                          type="text"
                          value={config.venue}
                          onChange={(e) =>
                            setConfig((p) => ({ ...p, venue: e.target.value }))
                          }
                          placeholder="Indoor Stadium"
                        />
                      </FormField>

                      <FormField label="Court / Mat" htmlFor="wiz-court" error={preview.fieldErrors.court}>
                        <input
                          id="wiz-court"
                          type="text"
                          value={config.court}
                          onChange={(e) =>
                            setConfig((p) => ({ ...p, court: e.target.value }))
                          }
                          placeholder="Mat 1"
                        />
                      </FormField>
                    </div>
                  </FormSection>

                  {preview.existingAutoCount > 0 ? (
                    <div className="warning-callout" role="status">
                      <div className="warning-callout-head">
                        <AlertTriangle size={15} />
                        {preview.hasProtectedExisting
                          ? "Protected Match Records Present"
                          : `${preview.existingAutoCount} Existing Fixture(s) Present`}
                      </div>
                      <p style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                        {preview.hasProtectedExisting
                          ? "Existing fixtures already include Live or Completed matches and cannot be replaced automatically."
                          : "To avoid accidental duplicates or deletion, existing unstarted fixtures remain untouched unless you explicitly opt to replace them."}
                      </p>
                      {!preview.hasProtectedExisting ? (
                        <label
                          className={`checkbox-pill ${config.replaceExisting ? "is-checked" : ""}`}
                          style={{ alignSelf: "flex-start" }}
                        >
                          <input
                            type="checkbox"
                            checked={config.replaceExisting}
                            onChange={(e) =>
                              setConfig((p) => ({ ...p, replaceExisting: e.target.checked }))
                            }
                          />
                          <span>
                            Replace existing {preview.existingAutoCount} unstarted fixture(s)
                          </span>
                        </label>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : (
                <CustomFixtureFormSections
                  idPrefix="wiz-custom"
                  teams={teams}
                  values={config.customInput}
                  errors={preview.fieldErrors}
                  onChangeField={updateCustomField}
                  onChangeStage={handleStageSelect}
                />
              )}
            </form>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="fixture-preview-panel">
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span className="badge upcoming" data-testid="preview-total-count">
                  Total Proposed Matches: {preview.proposedFixtures.length}
                </span>
                <span className="badge">
                  Mode:{" "}
                  {config.mode === "roundrobin"
                    ? config.roundsCount === 2
                      ? "Double Round Robin"
                      : "Round Robin"
                    : config.mode === "knockout"
                      ? "Knockout"
                      : "Custom Fixture"}
                </span>
                {preview.byeDetails.length > 0 ? (
                  <span className="badge warning" data-testid="preview-bye-count">
                    {preview.byeDetails.length} BYE Assignment(s)
                  </span>
                ) : null}
              </div>

              {!preview.ok && preview.blockingError ? (
                <div className="state-banner error" role="alert" style={{ padding: "10px 14px", fontSize: 13 }}>
                  <span>
                    <strong>Validation Block:</strong> {preview.blockingError}
                  </span>
                </div>
              ) : null}

              {commitError ? (
                <div
                  className="state-banner error"
                  role="alert"
                  data-testid="preview-commit-error"
                  style={{ padding: "10px 14px", fontSize: 13 }}
                >
                  {commitError}
                </div>
              ) : null}

              {preview.warnings.length > 0 ? (
                <div className="warning-callout" data-testid="preview-warnings-box">
                  <div className="warning-callout-head">
                    <AlertTriangle size={15} />
                    Warnings &amp; Impact
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: 4 }}>
                    {preview.warnings.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                  {config.mode !== "custom" &&
                  preview.existingAutoCount > 0 &&
                  !preview.hasProtectedExisting ? (
                    <label
                      className={`checkbox-pill ${config.replaceExisting ? "is-checked" : ""}`}
                      style={{ marginTop: 2, alignSelf: "flex-start" }}
                    >
                      <input
                        type="checkbox"
                        checked={config.replaceExisting}
                        onChange={(e) =>
                          setConfig((p) => ({ ...p, replaceExisting: e.target.checked }))
                        }
                      />
                      <span>
                        Confirm replacing {preview.existingAutoCount} existing unstarted fixture(s)
                      </span>
                    </label>
                  ) : null}
                </div>
              ) : null}

              {preview.byeDetails.length > 0 ? (
                <div
                  style={{
                    padding: "12px 14px",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--bg-elevated)",
                    border: "1px solid var(--border-subtle)",
                    fontSize: 12
                  }}
                  data-testid="preview-bye-details"
                >
                  <strong style={{ color: "var(--accent-gold)", display: "block", marginBottom: 4 }}>
                    BYE Details
                  </strong>
                  {preview.byeDetails.map((b, i) => (
                    <div key={`${b.teamName}-${i}`}>
                      <strong>{b.teamName}</strong>: {b.description}
                    </div>
                  ))}
                </div>
              ) : null}

              {preview.proposedFixtures.length > 0 ? (
                <div className="table-wrap" style={{ maxHeight: 280, overflowY: "auto" }}>
                  <table className="data-table" aria-label="Fixture Preview Table">
                    <thead>
                      <tr>
                        <th>Match #</th>
                        <th>Teams</th>
                        <th>Round / Stage</th>
                        <th>Date</th>
                        <th>Time</th>
                        <th>Venue / Court</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.proposedFixtures.map((fix) => (
                        <tr key={fix.id}>
                          <td>{fix.matchNumber || "-"}</td>
                          <td>
                            <strong>
                              {fix.team1Name} vs {fix.team2Name}
                            </strong>
                          </td>
                          <td>
                            {fix.roundLabel}
                            {fix.stage ? ` (${fix.stage})` : ""}
                          </td>
                          <td>{fix.matchDate || "-"}</td>
                          <td>{fix.matchTime || "-"}</td>
                          <td>{[fix.venue, fix.court].filter(Boolean).join(" · ") || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="modal-footer">
          {step === "configure" ? (
            <>
              <span className="badge" data-testid="configure-proposed-badge">
                Proposed: {preview.proposedFixtures.length} match(es)
              </span>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginLeft: "auto" }}>
                <button type="button" className="btn" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="submit"
                  form={configureFormId}
                  className="btn primary"
                  data-testid="preview-fixtures-btn"
                >
                  <Eye size={15} />
                  Preview Fixtures ({preview.proposedFixtures.length})
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                disabled={confirming}
                onClick={() => {
                  setCommitError(null);
                  setCanRetrySave(false);
                  setStep("configure");
                }}
              >
                <ArrowLeft size={14} />
                Back
              </button>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginLeft: "auto" }}>
                <button
                  type="button"
                  className="btn"
                  disabled={confirming}
                  onClick={onClose}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={!preview.ok || confirming}
                  onClick={() => void handleConfirm()}
                >
                  {canRetrySave ? (
                    <>
                      <RotateCcw size={15} />
                      {confirming ? "Retrying Save..." : "Retry Save"}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={15} />
                      {confirming ? "Generating & Saving..." : "Confirm & Generate Fixtures"}
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
