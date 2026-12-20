import type { FixtureStage, Team } from "../../domain/models.ts";
import { FIXTURE_STAGES } from "../../domain/validation.ts";
import type {
  CustomFixtureFieldErrors,
  CustomFixtureInput
} from "../../domain/fixturesEngine.ts";
import { FormField, FormSection } from "../../components/index.ts";

export interface CustomFixtureFormSectionsProps {
  idPrefix: string;
  teams: Team[];
  values: CustomFixtureInput;
  errors: CustomFixtureFieldErrors;
  isProtected?: boolean;
  onChangeField: <K extends keyof CustomFixtureInput>(
    key: K,
    value: CustomFixtureInput[K]
  ) => void;
  onChangeStage: (stage: FixtureStage) => void;
}

export function CustomFixtureFormSections({
  idPrefix,
  teams,
  values,
  errors,
  isProtected = false,
  onChangeField,
  onChangeStage
}: CustomFixtureFormSectionsProps) {
  const sameTeamSelected =
    Boolean(values.team1Id) && Boolean(values.team2Id) && values.team1Id === values.team2Id;
  const teamBError =
    errors.team2Id ??
    (sameTeamSelected ? "Team A and Team B must be different teams." : undefined);

  return (
    <>
      <FormSection
        title="Section A — Teams"
        description="Choose two distinct teams participating in this fixture."
      >
        <div className="form-grid">
          <FormField
            label="Team A"
            htmlFor={`${idPrefix}-team-a`}
            required
            error={errors.team1Id}
          >
            <select
              id={`${idPrefix}-team-a`}
              value={values.team1Id}
              disabled={isProtected}
              aria-invalid={Boolean(errors.team1Id)}
              onChange={(e) => onChangeField("team1Id", e.target.value)}
            >
              <option value="">Select Team A</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id} disabled={Boolean(t.disqualified) && !isProtected}>
                  {t.name}{t.disqualified ? " (DISQUALIFIED)" : ""}
                </option>
              ))}
            </select>
          </FormField>

          <FormField
            label="Team B"
            htmlFor={`${idPrefix}-team-b`}
            required
            error={teamBError}
          >
            <select
              id={`${idPrefix}-team-b`}
              value={values.team2Id}
              disabled={isProtected}
              aria-invalid={Boolean(teamBError)}
              onChange={(e) => onChangeField("team2Id", e.target.value)}
            >
              <option value="">Select Team B</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id} disabled={Boolean(t.disqualified) && !isProtected}>
                  {t.name}{t.disqualified ? " (DISQUALIFIED)" : ""}
                </option>
              ))}
            </select>
          </FormField>
        </div>
      </FormSection>

      <FormSection
        title="Section B — Match Details"
        description="Define stage classification, round title, match number, and referee notes."
      >
        <div className="form-grid">
          <FormField
            label="Stage"
            htmlFor={`${idPrefix}-stage`}
            required
            error={errors.stage}
          >
            <select
              id={`${idPrefix}-stage`}
              value={values.stage}
              disabled={isProtected}
              aria-invalid={Boolean(errors.stage)}
              onChange={(e) => onChangeStage(e.target.value as FixtureStage)}
            >
              {FIXTURE_STAGES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </FormField>

          <FormField
            label="Round Name"
            htmlFor={`${idPrefix}-round`}
            required
            error={errors.roundLabel}
          >
            <input
              id={`${idPrefix}-round`}
              type="text"
              value={values.roundLabel}
              aria-invalid={Boolean(errors.roundLabel)}
              onChange={(e) => onChangeField("roundLabel", e.target.value)}
              placeholder="e.g. League Match 1 or Pool A"
            />
          </FormField>

          <FormField
            label="Match Number"
            htmlFor={`${idPrefix}-number`}
            error={errors.matchNumber}
            hint="Optional unique identifier (e.g. CF-01)"
          >
            <input
              id={`${idPrefix}-number`}
              type="text"
              value={values.matchNumber}
              aria-invalid={Boolean(errors.matchNumber)}
              onChange={(e) => onChangeField("matchNumber", e.target.value)}
              placeholder="CF-01"
            />
          </FormField>
        </div>

        <FormField
          label="Optional Match Notes"
          htmlFor={`${idPrefix}-notes`}
          error={errors.notes}
        >
          <textarea
            id={`${idPrefix}-notes`}
            rows={3}
            value={values.notes}
            aria-invalid={Boolean(errors.notes)}
            onChange={(e) => onChangeField("notes", e.target.value)}
            placeholder="Opening tie, floodlight mat schedule, special official note..."
          />
        </FormField>
      </FormSection>

      <FormSection
        title="Section C — Schedule"
        description="Assign match date and kickoff time."
      >
        <div className="form-grid">
          <FormField
            label="Match Date"
            htmlFor={`${idPrefix}-date`}
            error={errors.matchDate}
          >
            <input
              id={`${idPrefix}-date`}
              type="date"
              value={values.matchDate}
              aria-invalid={Boolean(errors.matchDate)}
              onChange={(e) => onChangeField("matchDate", e.target.value)}
            />
          </FormField>

          <FormField
            label="Match Time"
            htmlFor={`${idPrefix}-time`}
            error={errors.matchTime}
          >
            <input
              id={`${idPrefix}-time`}
              type="time"
              value={values.matchTime}
              aria-invalid={Boolean(errors.matchTime)}
              onChange={(e) => onChangeField("matchTime", e.target.value)}
            />
          </FormField>
        </div>
      </FormSection>

      <FormSection
        title="Section D — Venue"
        description="Specify stadium ground and court or mat number."
      >
        <div className="form-grid">
          <FormField
            label="Venue"
            htmlFor={`${idPrefix}-venue`}
            error={errors.venue}
          >
            <input
              id={`${idPrefix}-venue`}
              type="text"
              value={values.venue}
              aria-invalid={Boolean(errors.venue)}
              onChange={(e) => onChangeField("venue", e.target.value)}
              placeholder="Indoor Stadium / Ground"
            />
          </FormField>

          <FormField
            label="Court / Mat"
            htmlFor={`${idPrefix}-court`}
            error={errors.court}
          >
            <input
              id={`${idPrefix}-court`}
              type="text"
              value={values.court}
              aria-invalid={Boolean(errors.court)}
              onChange={(e) => onChangeField("court", e.target.value)}
              placeholder="Mat 1 / Court A"
            />
          </FormField>
        </div>
      </FormSection>
    </>
  );
}
