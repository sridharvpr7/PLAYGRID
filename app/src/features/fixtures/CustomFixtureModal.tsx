import { useEffect, useState, type FormEvent } from "react";
import { CalendarClock, X } from "lucide-react";
import type { Fixture, FixtureStage, Team } from "../../domain/models.ts";
import {
  hasProtectedMatchRecords,
  type CustomFixtureFieldErrors,
  type CustomFixtureInput
} from "../../domain/fixturesEngine.ts";
import { FormField, FormSection } from "../../components/index.ts";
import { CustomFixtureFormSections } from "./CustomFixtureFormSections.tsx";

export type FixtureModalMode = "create" | "edit" | "reschedule";

export interface CustomFixtureModalProps {
  open: boolean;
  mode: FixtureModalMode;
  teams: Team[];
  defaultVenue?: string;
  editingFixture: Fixture | null;
  onSaveCreateOrEdit: (
    input: CustomFixtureInput,
    editFixtureId?: string
  ) => Promise<{ ok: true } | { ok: false; errors: CustomFixtureFieldErrors }>;
  onReschedule: (
    fixtureId: string,
    patch: { matchDate: string; matchTime: string; venue?: string; court?: string }
  ) => Promise<{ ok: true } | { ok: false; errors: CustomFixtureFieldErrors }>;
  onClose: () => void;
}

function inferStage(fixture: Fixture | null): FixtureStage {
  if (!fixture) return "League";
  if (fixture.stage) return fixture.stage;
  if (fixture.format === "knockout") {
    const l = fixture.roundLabel.toLowerCase();
    if (l.includes("quarter")) return "Quarter-final";
    if (l.includes("semi")) return "Semi-final";
    if (l.includes("final")) return "Final";
    return "Custom";
  }
  return "League";
}

function buildInitialDraft(
  teams: Team[],
  editingFixture: Fixture | null,
  defaultVenue?: string
): CustomFixtureInput {
  if (editingFixture) {
    const stage = inferStage(editingFixture);
    return {
      team1Id: editingFixture.team1Id ?? "",
      team2Id: editingFixture.team2Id ?? "",
      matchDate: editingFixture.matchDate ?? "",
      matchTime: editingFixture.matchTime ?? "",
      venue: editingFixture.venue ?? "",
      court: editingFixture.court ?? "",
      matchNumber: editingFixture.matchNumber ?? "",
      stage,
      roundLabel: editingFixture.roundLabel || stage,
      notes: editingFixture.notes ?? ""
    };
  }
  return {
    team1Id: teams[0]?.id ?? "",
    team2Id: teams[1]?.id ?? "",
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

export function CustomFixtureModal({
  open,
  mode,
  teams,
  defaultVenue,
  editingFixture,
  onSaveCreateOrEdit,
  onReschedule,
  onClose
}: CustomFixtureModalProps) {
  const [draft, setDraft] = useState<CustomFixtureInput>(() =>
    buildInitialDraft(teams, editingFixture, defaultVenue)
  );
  const [roundManuallyEdited, setRoundManuallyEdited] = useState(false);
  const [errors, setErrors] = useState<CustomFixtureFieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(buildInitialDraft(teams, editingFixture, defaultVenue));
    setRoundManuallyEdited(Boolean(editingFixture));
    setErrors({});
  }, [open, teams, editingFixture, defaultVenue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isReschedule = mode === "reschedule";
  const isProtected = editingFixture ? hasProtectedMatchRecords([editingFixture]) : false;
  const heading = isReschedule
    ? "Reschedule Match"
    : editingFixture
      ? "Edit Fixture Details"
      : "Create Custom Fixture";

  const handleStageChange = (stage: FixtureStage) => {
    setDraft((prev) => ({
      ...prev,
      stage,
      roundLabel: roundManuallyEdited ? prev.roundLabel : stage
    }));
  };

  const handleChangeField = <K extends keyof CustomFixtureInput>(
    key: K,
    value: CustomFixtureInput[K]
  ) => {
    if (key === "roundLabel") setRoundManuallyEdited(true);
    setDraft((p) => ({ ...p, [key]: value }));
  };

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    setSubmitting(true);
    try {
      if (isReschedule && editingFixture) {
        const res = await onReschedule(editingFixture.id, {
          matchDate: draft.matchDate,
          matchTime: draft.matchTime,
          venue: draft.venue,
          court: draft.court
        });
        if (!res.ok) {
          setErrors(res.errors);
        } else {
          setErrors({});
          onClose();
        }
        return;
      }

      const res = await onSaveCreateOrEdit(draft, editingFixture?.id);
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

  const formId = "custom-fixture-edit-form";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-fixture-modal-title"
      onClick={onClose}
    >
      <div
        className="modal-panel modal-panel-lg modal-shell"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 id="custom-fixture-modal-title" className="section-heading">
              <CalendarClock size={18} color="var(--accent-primary)" />
              {heading}
            </h3>
            {isReschedule && editingFixture ? (
              <p style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>
                {editingFixture.team1Name} vs {editingFixture.team2Name} · {editingFixture.roundLabel}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="btn"
            aria-label="Close fixture dialog"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <form id={formId} className="modal-body" onSubmit={(e) => void handleSubmit(e)}>
          {errors.general ? (
            <div
              className="state-banner error"
              role="alert"
              style={{ padding: "10px 12px", fontSize: 13 }}
            >
              {errors.general}
            </div>
          ) : null}

          {isProtected && !isReschedule ? (
            <div className="warning-callout">
              <div className="warning-callout-head">Teams &amp; Stage Locked</div>
              <p style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Match already has Live or Completed records. Schedule, venue, court, match number, and notes can still be updated without affecting scores.
              </p>
            </div>
          ) : null}

          {isReschedule ? (
            <>
              <FormSection
                title="Schedule"
                description="Update date and start time cleanly without modifying match records."
              >
                <div className="form-grid">
                  <FormField label="Match Date" htmlFor="fix-date" error={errors.matchDate}>
                    <input
                      id="fix-date"
                      type="date"
                      value={draft.matchDate}
                      aria-invalid={Boolean(errors.matchDate)}
                      onChange={(e) => handleChangeField("matchDate", e.target.value)}
                    />
                  </FormField>
                  <FormField label="Match Time" htmlFor="fix-time" error={errors.matchTime}>
                    <input
                      id="fix-time"
                      type="time"
                      value={draft.matchTime}
                      aria-invalid={Boolean(errors.matchTime)}
                      onChange={(e) => handleChangeField("matchTime", e.target.value)}
                    />
                  </FormField>
                </div>
              </FormSection>

              <FormSection title="Venue">
                <div className="form-grid">
                  <FormField label="Venue" htmlFor="fix-venue" error={errors.venue}>
                    <input
                      id="fix-venue"
                      type="text"
                      value={draft.venue}
                      aria-invalid={Boolean(errors.venue)}
                      onChange={(e) => handleChangeField("venue", e.target.value)}
                      placeholder="Indoor Stadium / Ground"
                    />
                  </FormField>
                  <FormField label="Court / Mat" htmlFor="fix-court" error={errors.court}>
                    <input
                      id="fix-court"
                      type="text"
                      value={draft.court}
                      aria-invalid={Boolean(errors.court)}
                      onChange={(e) => handleChangeField("court", e.target.value)}
                      placeholder="Mat 1 / Court A"
                    />
                  </FormField>
                </div>
              </FormSection>
            </>
          ) : (
            <CustomFixtureFormSections
              idPrefix="fix"
              teams={teams}
              values={draft}
              errors={errors}
              isProtected={isProtected}
              onChangeField={handleChangeField}
              onChangeStage={handleStageChange}
            />
          )}
        </form>

        <div className="modal-footer" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={submitting}>
            {submitting
              ? "Saving..."
              : isReschedule
                ? "Save Schedule"
                : editingFixture
                  ? "Save Fixture"
                  : "Create Fixture"}
          </button>
        </div>
      </div>
    </div>
  );
}
