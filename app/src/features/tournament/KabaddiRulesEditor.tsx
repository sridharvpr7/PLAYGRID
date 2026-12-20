import { useEffect, useState } from "react";
import { AlertTriangle, RotateCcw, Sliders } from "lucide-react";
import type { GreenCardBehavior, KabaddiRulesConfig, TournamentWorkspace } from "../../domain/models.ts";
import {
  createDefaultKabaddiRules,
  getTournamentRules,
  validateKabaddiRules,
  type RulesFieldErrors
} from "../../domain/rulesConfig.ts";
import { ConfirmModal } from "../../components/index.ts";

export interface KabaddiRulesEditorProps {
  workspace: TournamentWorkspace;
  onSaveRules: (rules: KabaddiRulesConfig) => Promise<void>;
}

const SPECIAL_RULE_SWITCHES: Array<{
  key: keyof Pick<
    KabaddiRulesConfig,
    | "enableBonus"
    | "enableDoOrDie"
    | "enableSuperTackle"
    | "enableAllOut"
    | "enableRevival"
    | "enableTechnicalPoints"
    | "enableCards"
    | "enableGoldenRaid"
    | "enableFiveRaidShootout"
    | "allowOperatorOverrides"
  >;
  label: string;
  hint: string;
}> = [
  { key: "enableBonus", label: "Enable Bonus Line (+1)", hint: "Bonus eligible when defenders >= minimum threshold" },
  { key: "enableDoOrDie", label: "Enable Do-or-Die Raids", hint: "Armed automatically after consecutive empty raids" },
  { key: "enableSuperTackle", label: "Enable Super Tackle", hint: "Extra points when reduced defense tackles raider" },
  { key: "enableAllOut", label: "Enable All-Out (Lona)", hint: "Bonus points and full revival when team is wiped out" },
  { key: "enableRevival", label: "Enable Revival System", hint: "FIFO revival on touch, bonus, and tackle points" },
  { key: "enableTechnicalPoints", label: "Enable Technical Points", hint: "Allow technical/penalty point adjustments" },
  { key: "enableCards", label: "Enable Disciplinary Cards", hint: "Allow Green, Yellow, and Red card enforcement" },
  { key: "enableGoldenRaid", label: "Enable Golden Raid", hint: "Enable tie-breaker Golden Raid option" },
  { key: "enableFiveRaidShootout", label: "Enable 5-Raid Shootout", hint: "Enable 5-raid tie-breaker option" },
  { key: "allowOperatorOverrides", label: "Allow Operator Overrides", hint: "Permit audited rule override with reason" }
];

export function KabaddiRulesEditor({ workspace, onSaveRules }: KabaddiRulesEditorProps) {
  const savedRules = getTournamentRules(workspace.settings);
  const [draft, setDraft] = useState<KabaddiRulesConfig>(savedRules);
  const [errors, setErrors] = useState<RulesFieldErrors>({});
  const [pendingCandidate, setPendingCandidate] = useState<KabaddiRulesConfig | null>(null);
  const [saving, setSaving] = useState(false);

  const liveMatchesCount = workspace.fixtures.filter((f) => f.status === "Live").length;
  const maxSquadInTeams = workspace.teams.reduce((m, t) => Math.max(m, t.players.length), 0);

  useEffect(() => {
    setDraft(getTournamentRules(workspace.settings));
  }, [workspace.settings]);

  const commitRulesChange = async (candidate: KabaddiRulesConfig, confirmedActiveMatch = false) => {
    const validated = validateKabaddiRules(candidate, maxSquadInTeams);
    if (!validated.ok || !validated.value) {
      setErrors(validated.errors);
      setDraft(candidate);
      return;
    }
    setErrors({});
    if (liveMatchesCount > 0 && !confirmedActiveMatch) {
      setPendingCandidate(validated.value);
      return;
    }
    setDraft(validated.value);
    setSaving(true);
    try {
      await onSaveRules(validated.value);
    } finally {
      setSaving(false);
    }
  };

  const applyNumericField = <K extends keyof KabaddiRulesConfig>(
    key: K,
    raw: string
  ) => {
    const num = Number(raw);
    const next: KabaddiRulesConfig = {
      ...draft,
      presetMode: "custom",
      [key]: Number.isFinite(num) ? num : NaN
    };
    setDraft(next);
    void commitRulesChange(next);
  };

  const applyToggle = (
    key: (typeof SPECIAL_RULE_SWITCHES)[number]["key"],
    checked: boolean
  ) => {
    const next: KabaddiRulesConfig = {
      ...draft,
      presetMode: "custom",
      [key]: checked
    };
    void commitRulesChange(next);
  };

  const handleRestoreDefaults = () => {
    const safeSquad = Math.max(12, maxSquadInTeams);
    const defaults = createDefaultKabaddiRules(safeSquad);
    void commitRulesChange(defaults);
  };

  const handlePresetSwitch = (preset: "default" | "custom") => {
    if (preset === "default") {
      handleRestoreDefaults();
      return;
    }
    void commitRulesChange({ ...draft, presetMode: "custom" });
  };

  return (
    <section className="card" data-testid="kabaddi-rules-section" aria-label="Kabaddi Rules Configuration">
      <div className="section-header" style={{ flexWrap: "wrap", gap: 10 }}>
        <div>
          <h3 className="section-heading">
            <Sliders size={18} color="var(--accent-info)" />
            Configurable Kabaddi Rules
          </h3>
          <p className="field-hint" style={{ marginTop: 4 }}>
            Changes auto-save to IndexedDB. Active matches keep their starting snapshot unless explicitly updated in the Live Match Console.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div className="live-raiding-switcher" role="group" aria-label="Rules Preset">
            <button
              type="button"
              data-testid="rules-preset-default-btn"
              className={`live-side-pill ${draft.presetMode === "default" ? "active" : ""}`}
              onClick={() => handlePresetSwitch("default")}
            >
              Default Rules
            </button>
            <button
              type="button"
              data-testid="rules-preset-custom-btn"
              className={`live-side-pill ${draft.presetMode === "custom" ? "active" : ""}`}
              onClick={() => handlePresetSwitch("custom")}
            >
              Custom Rules
            </button>
          </div>

          <button
            type="button"
            className="btn"
            data-testid="rules-restore-defaults-btn"
            disabled={saving}
            onClick={handleRestoreDefaults}
          >
            <RotateCcw size={14} />
            Restore Defaults
          </button>
        </div>
      </div>

      {liveMatchesCount > 0 ? (
        <div className="warning-panel" role="status" data-testid="rules-active-match-warning" style={{ marginBottom: 14 }}>
          <AlertTriangle size={16} style={{ flexShrink: 0 }} />
          <span>
            <strong>{liveMatchesCount} Live match(es) in progress:</strong> Ongoing matches use their snapshotted rules so live scores cannot drift silently. Updating tournament rules affects upcoming matches and requires confirmation.
          </span>
        </div>
      ) : null}

      <div className="rules-config-grid">
        <div className="rules-subpanel">
          <h4 className="rules-subpanel-title">Match Settings</h4>
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label" htmlFor="rule-players-on-court">Players on Court</label>
              <input
                id="rule-players-on-court"
                data-testid="rule-players-on-court"
                type="number"
                min={5}
                max={12}
                className={`form-input ${errors.playersOnCourt ? "invalid" : ""}`}
                value={Number.isNaN(draft.playersOnCourt) ? "" : draft.playersOnCourt}
                onChange={(e) => applyNumericField("playersOnCourt", e.target.value)}
              />
              {errors.playersOnCourt ? <span className="field-error" role="alert">{errors.playersOnCourt}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-squad-size">Registered Squad Size</label>
              <input
                id="rule-squad-size"
                data-testid="rule-squad-size"
                type="number"
                min={7}
                max={30}
                className={`form-input ${errors.registeredSquadSize ? "invalid" : ""}`}
                value={Number.isNaN(draft.registeredSquadSize) ? "" : draft.registeredSquadSize}
                onChange={(e) => applyNumericField("registeredSquadSize", e.target.value)}
              />
              {errors.registeredSquadSize ? <span className="field-error" role="alert">{errors.registeredSquadSize}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-half-duration">Half Duration (min)</label>
              <input
                id="rule-half-duration"
                data-testid="rule-half-duration"
                type="number"
                min={1}
                max={60}
                className={`form-input ${errors.halfDurationMin ? "invalid" : ""}`}
                value={Number.isNaN(draft.halfDurationMin) ? "" : draft.halfDurationMin}
                onChange={(e) => applyNumericField("halfDurationMin", e.target.value)}
              />
              {errors.halfDurationMin ? <span className="field-error" role="alert">{errors.halfDurationMin}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-halftime-break">Half-Time Break (min)</label>
              <input
                id="rule-halftime-break"
                data-testid="rule-halftime-break"
                type="number"
                min={1}
                max={30}
                className={`form-input ${errors.halfTimeBreakMin ? "invalid" : ""}`}
                value={Number.isNaN(draft.halfTimeBreakMin) ? "" : draft.halfTimeBreakMin}
                onChange={(e) => applyNumericField("halfTimeBreakMin", e.target.value)}
              />
              {errors.halfTimeBreakMin ? <span className="field-error" role="alert">{errors.halfTimeBreakMin}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-raid-duration">Raid Duration (sec)</label>
              <input
                id="rule-raid-duration"
                data-testid="rule-raid-duration"
                type="number"
                min={5}
                max={120}
                className={`form-input ${errors.raidDurationSec ? "invalid" : ""}`}
                value={Number.isNaN(draft.raidDurationSec) ? "" : draft.raidDurationSec}
                onChange={(e) => applyNumericField("raidDurationSec", e.target.value)}
              />
              {errors.raidDurationSec ? <span className="field-error" role="alert">{errors.raidDurationSec}</span> : null}
            </div>
          </div>
        </div>

        <div className="rules-subpanel">
          <h4 className="rules-subpanel-title">Scoring &amp; Thresholds</h4>
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label" htmlFor="rule-touch-pts">Touch Point Value</label>
              <input
                id="rule-touch-pts"
                data-testid="rule-touch-pts"
                type="number"
                min={1}
                max={5}
                className={`form-input ${errors.touchPointValue ? "invalid" : ""}`}
                value={Number.isNaN(draft.touchPointValue) ? "" : draft.touchPointValue}
                onChange={(e) => applyNumericField("touchPointValue", e.target.value)}
              />
              {errors.touchPointValue ? <span className="field-error" role="alert">{errors.touchPointValue}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-tackle-pts">Tackle Point Value</label>
              <input
                id="rule-tackle-pts"
                data-testid="rule-tackle-pts"
                type="number"
                min={1}
                max={5}
                className={`form-input ${errors.tacklePointValue ? "invalid" : ""}`}
                value={Number.isNaN(draft.tacklePointValue) ? "" : draft.tacklePointValue}
                onChange={(e) => applyNumericField("tacklePointValue", e.target.value)}
              />
              {errors.tacklePointValue ? <span className="field-error" role="alert">{errors.tacklePointValue}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-bonus-pts">Bonus Point Value</label>
              <input
                id="rule-bonus-pts"
                data-testid="rule-bonus-pts"
                type="number"
                min={1}
                max={5}
                className={`form-input ${errors.bonusPointValue ? "invalid" : ""}`}
                value={Number.isNaN(draft.bonusPointValue) ? "" : draft.bonusPointValue}
                onChange={(e) => applyNumericField("bonusPointValue", e.target.value)}
              />
              {errors.bonusPointValue ? <span className="field-error" role="alert">{errors.bonusPointValue}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-allout-pts">All-Out Bonus</label>
              <input
                id="rule-allout-pts"
                data-testid="rule-allout-pts"
                type="number"
                min={1}
                max={5}
                className={`form-input ${errors.allOutBonusPoints ? "invalid" : ""}`}
                value={Number.isNaN(draft.allOutBonusPoints) ? "" : draft.allOutBonusPoints}
                onChange={(e) => applyNumericField("allOutBonusPoints", e.target.value)}
              />
              {errors.allOutBonusPoints ? <span className="field-error" role="alert">{errors.allOutBonusPoints}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-supertackle-pts">Super Tackle Points</label>
              <input
                id="rule-supertackle-pts"
                data-testid="rule-supertackle-pts"
                type="number"
                min={1}
                max={5}
                className={`form-input ${errors.superTacklePoints ? "invalid" : ""}`}
                value={Number.isNaN(draft.superTacklePoints) ? "" : draft.superTacklePoints}
                onChange={(e) => applyNumericField("superTacklePoints", e.target.value)}
              />
              {errors.superTacklePoints ? <span className="field-error" role="alert">{errors.superTacklePoints}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-bonus-min-def">Min Defenders for Bonus</label>
              <input
                id="rule-bonus-min-def"
                data-testid="rule-bonus-min-def"
                type="number"
                min={1}
                max={draft.playersOnCourt || 12}
                className={`form-input ${errors.bonusMinDefenders ? "invalid" : ""}`}
                value={Number.isNaN(draft.bonusMinDefenders) ? "" : draft.bonusMinDefenders}
                onChange={(e) => applyNumericField("bonusMinDefenders", e.target.value)}
              />
              {errors.bonusMinDefenders ? <span className="field-error" role="alert">{errors.bonusMinDefenders}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-dod-empty">Empty Raids Before Do-or-Die</label>
              <input
                id="rule-dod-empty"
                data-testid="rule-dod-empty"
                type="number"
                min={1}
                max={5}
                className={`form-input ${errors.maxEmptyRaidsBeforeDoOrDie ? "invalid" : ""}`}
                value={Number.isNaN(draft.maxEmptyRaidsBeforeDoOrDie) ? "" : draft.maxEmptyRaidsBeforeDoOrDie}
                onChange={(e) => applyNumericField("maxEmptyRaidsBeforeDoOrDie", e.target.value)}
              />
              {errors.maxEmptyRaidsBeforeDoOrDie ? <span className="field-error" role="alert">{errors.maxEmptyRaidsBeforeDoOrDie}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-st-max-def">Super Tackle Max Defenders</label>
              <input
                id="rule-st-max-def"
                data-testid="rule-st-max-def"
                type="number"
                min={1}
                max={Math.max(1, (draft.playersOnCourt || 7) - 1)}
                className={`form-input ${errors.superTackleMaxDefenders ? "invalid" : ""}`}
                value={Number.isNaN(draft.superTackleMaxDefenders) ? "" : draft.superTackleMaxDefenders}
                onChange={(e) => applyNumericField("superTackleMaxDefenders", e.target.value)}
              />
              {errors.superTackleMaxDefenders ? <span className="field-error" role="alert">{errors.superTackleMaxDefenders}</span> : null}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="rule-super-raid-min">Super Raid Min Points</label>
              <input
                id="rule-super-raid-min"
                data-testid="rule-super-raid-min"
                type="number"
                min={2}
                max={10}
                className={`form-input ${errors.superRaidMinPoints ? "invalid" : ""}`}
                value={Number.isNaN(draft.superRaidMinPoints) ? "" : draft.superRaidMinPoints}
                onChange={(e) => applyNumericField("superRaidMinPoints", e.target.value)}
              />
              {errors.superRaidMinPoints ? <span className="field-error" role="alert">{errors.superRaidMinPoints}</span> : null}
            </div>
          </div>
        </div>
      </div>

      <div className="rules-subpanel" style={{ marginTop: 14 }}>
        <h4 className="rules-subpanel-title">Special Rules</h4>
        <div className="rules-switches-grid">
          {SPECIAL_RULE_SWITCHES.map((item) => (
            <label key={item.key} className="rules-switch-card">
              <input
                type="checkbox"
                data-testid={`rule-toggle-${item.key}`}
                checked={draft[item.key]}
                onChange={(e) => applyToggle(item.key, e.target.checked)}
              />
              <div>
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </div>
            </label>
          ))}
        </div>
      </div>

      <div className="rules-subpanel" style={{ marginTop: 14 }}>
        <h4 className="rules-subpanel-title">Card Rules</h4>
        <div className="form-grid">
          <div className="form-field">
            <label className="form-label" htmlFor="rule-green-behavior">Green Card Warning Behavior</label>
            <select
              id="rule-green-behavior"
              data-testid="rule-green-behavior"
              className="form-input"
              value={draft.greenCardBehavior}
              onChange={(e) =>
                void commitRulesChange({
                  ...draft,
                  presetMode: "custom",
                  greenCardBehavior: e.target.value as GreenCardBehavior
                })
              }
            >
              <option value="warning_only">Official Warning Only (Default)</option>
              <option value="deduct_point_1">Award Opponent +1 Technical Point</option>
              <option value="two_greens_yellow">2nd Green Escalates to Yellow Suspension</option>
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="rule-yellow-sec">Yellow Card Suspension (sec)</label>
            <input
              id="rule-yellow-sec"
              data-testid="rule-yellow-sec"
              type="number"
              min={30}
              max={600}
              className={`form-input ${errors.yellowCardSuspensionSec ? "invalid" : ""}`}
              value={Number.isNaN(draft.yellowCardSuspensionSec) ? "" : draft.yellowCardSuspensionSec}
              onChange={(e) => applyNumericField("yellowCardSuspensionSec", e.target.value)}
            />
            {errors.yellowCardSuspensionSec ? (
              <span className="field-error" role="alert">{errors.yellowCardSuspensionSec}</span>
            ) : null}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="rule-red-perm">Red Card Match Suspension</label>
            <label className="rules-switch-card" htmlFor="rule-red-perm">
              <input
                id="rule-red-perm"
                data-testid="rule-red-perm"
                type="checkbox"
                checked={draft.redCardPermanentSuspension}
                onChange={(e) =>
                  void commitRulesChange({
                    ...draft,
                    presetMode: "custom",
                    redCardPermanentSuspension: e.target.checked
                  })
                }
              />
              <div>
                <strong>Permanent Match Ejection</strong>
                <small>Exclude red-carded players from revival for remainder of match</small>
              </div>
            </label>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingCandidate)}
        title="Confirm Rules Change During Active Match?"
        message={`There is ${liveMatchesCount} Live match in progress. Updating tournament rules applies automatically to upcoming fixtures while keeping ongoing matches on their starting snapshot. Continue?`}
        confirmLabel="Confirm & Apply Rules"
        onConfirm={() => {
          if (!pendingCandidate) return;
          const next = pendingCandidate;
          setPendingCandidate(null);
          void commitRulesChange(next, true);
        }}
        onCancel={() => {
          setPendingCandidate(null);
          setDraft(getTournamentRules(workspace.settings));
        }}
      />
    </section>
  );
}
