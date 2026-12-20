import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  PlusCircle,
  RotateCcw,
  Shield,
  Sparkles,
  Swords,
  Trophy
} from "lucide-react";
import type { Fixture, TournamentSettings } from "../../domain/models.ts";
import { PlayerAvatar } from "../../components/index.ts";
import { getMatchRules } from "../../domain/rulesConfig.ts";
import {
  getActiveOnCourtPlayers,
  isAllOutEligible,
  isBonusEligible,
  isSuperTackleEligible,
  type OperatorOverrideAudit
} from "../../domain/scoringEngine.ts";
import type { PlayerRoleInfo } from "./liveRoleLookup.ts";

export interface LiveScoringControlsProps {
  fixture: Fixture;
  nowMs: number;
  playerRoles: Map<string, PlayerRoleInfo>;
  tournamentSettings?: TournamentSettings;
  onChangeSelection: (updates: {
    raidingTeamSide?: 1 | 2;
    activeRaiderId?: string | null;
    activeDefenderId?: string | null;
  }) => void;
  onRecordRaidSuccess: (params: {
    raidingSide: 1 | 2;
    raiderId: string;
    eliminatedDefenderIds: string[];
    bonusPoint: boolean;
    bonusOverride?: OperatorOverrideAudit;
  }) => void;
  onRecordBonusPoint: (
    raidingSide: 1 | 2,
    raiderId: string,
    bonusOverride?: OperatorOverrideAudit
  ) => void;
  onRecordEmptyRaid: (raidingSide: 1 | 2) => void;
  onRecordDoOrDieFail: (raidingSide: 1 | 2, raiderId: string) => void;
  onRecordTackle: (params: {
    defendingSide: 1 | 2;
    defenderId: string;
    tackledRaiderId: string;
    superTackle: boolean;
    raiderEarnedBonus?: boolean;
    bonusOverride?: OperatorOverrideAudit;
  }) => void;
  onRecordAllOut: (scoringSide: 1 | 2) => void;
  onRecordExtraPoint: (teamSide: 1 | 2, delta: number, reason: string) => void;
  onUseTeamTimeout: (teamSide: 1 | 2) => void;
  onUseOfficialTimeout: () => void;
  onRequestUndo: () => void;
}

function RoleTag({ role }: { role: PlayerRoleInfo | undefined }) {
  if (!role?.captain && !role?.vicecaptain) return null;
  return (
    <span className="player-role-pill" title={role.captain ? "Captain" : "Vice-Captain"}>
      {role.captain ? "C" : "VC"}
    </span>
  );
}

export function LiveScoringControls({
  fixture,
  nowMs,
  playerRoles,
  tournamentSettings,
  onChangeSelection,
  onRecordRaidSuccess,
  onRecordBonusPoint,
  onRecordEmptyRaid,
  onRecordDoOrDieFail,
  onRecordTackle,
  onRecordAllOut,
  onRecordExtraPoint,
  onUseTeamTimeout,
  onUseOfficialTimeout,
  onRequestUndo
}: LiveScoringControlsProps) {
  const [selectedEliminatedIds, setSelectedEliminatedIds] = useState<string[]>([]);
  const [includeBonusOnRaid, setIncludeBonusOnRaid] = useState(false);
  const [tackleWithBonus, setTackleWithBonus] = useState(false);
  const [overrideOperator, setOverrideOperator] = useState("");
  const [overrideReason, setOverrideReason] = useState("");

  const liveState = fixture.liveState;
  const isLive = fixture.status === "Live" && Boolean(liveState);

  const raidingSide: 1 | 2 = liveState?.raidingTeamSide ?? 1;
  const defendingSide: 1 | 2 = raidingSide === 1 ? 2 : 1;

  const activeRaiders = liveState
    ? getActiveOnCourtPlayers(liveState, raidingSide, nowMs)
    : [];
  const activeDefenders = liveState
    ? getActiveOnCourtPlayers(liveState, defendingSide, nowMs)
    : [];

  const selectedRaider =
    activeRaiders.find((p) => p.playerId === liveState?.activeRaiderId) ??
    activeRaiders[0] ??
    null;
  const selectedDefender =
    activeDefenders.find((p) => p.playerId === liveState?.activeDefenderId) ??
    activeDefenders[0] ??
    null;

  const selectedRaiderId = selectedRaider?.playerId ?? "";
  const selectedDefenderId = selectedDefender?.playerId ?? "";

  useEffect(() => {
    const validSet = new Set(activeDefenders.map((d) => d.playerId));
    setSelectedEliminatedIds((prev) => prev.filter((id) => validSet.has(id)));
  }, [activeDefenders.map((d) => d.playerId).join(",")]);

  const rules = getMatchRules(fixture, tournamentSettings);

  if (!liveState || fixture.status === "Upcoming") {
    return (
      <section className="card" aria-label="Live Kabaddi Scoring Controls">
        <h3 className="section-heading">
          <Swords size={18} color="var(--accent-primary)" />
          Operator Scoring Console
        </h3>
        <p style={{ color: "var(--text-secondary)", fontSize: 14, marginTop: 8 }}>
          Click <strong>Start Live Match</strong> in the Match Header above to snapshot Kabaddi rules ({rules.playersOnCourt} court players, {rules.halfDurationMin}m halves, {rules.raidDurationSec}s raid) and activate scoring controls.
        </p>
      </section>
    );
  }

  const bonusCheck = isBonusEligible(fixture, defendingSide, nowMs);
  const superTackleCheck = isSuperTackleEligible(fixture, defendingSide, nowMs);
  const allOutDefCheck = isAllOutEligible(fixture, defendingSide, nowMs);
  const allOutRaidingCheck = isAllOutEligible(fixture, raidingSide, nowMs);

  const emptyStreak =
    raidingSide === 1 ? liveState.team1EmptyRaids : liveState.team2EmptyRaids;
  const isDoOrDieActive =
    rules.enableDoOrDie &&
    (raidingSide === 1 ? liveState.team1DoOrDie : liveState.team2DoOrDie);

  const undoStack = liveState.undoStack ?? [];
  const latestUndo = undoStack[undoStack.length - 1] ?? null;
  const hasRecordedEvents = liveState.events.length > 0;
  const isCompleted = fixture.status === "Completed";
  const controlsDisabled = !isLive || isCompleted;

  const raidingTeamName =
    raidingSide === 1 ? fixture.team1Name : fixture.team2Name;
  const defendingTeamName =
    defendingSide === 1 ? fixture.team1Name : fixture.team2Name;

  const hasValidOverrideInput =
    rules.allowOperatorOverrides &&
    overrideOperator.trim().length > 0 &&
    overrideReason.trim().length > 0;

  const bonusRequested = includeBonusOnRaid;
  const bonusBlocked = bonusRequested && !bonusCheck.eligible;
  const bonusAllowedToApply =
    bonusRequested && (bonusCheck.eligible || hasValidOverrideInput);

  const effectiveDefenderTargets =
    selectedEliminatedIds.length > 0
      ? selectedEliminatedIds
      : includeBonusOnRaid
        ? []
        : selectedDefenderId
          ? [selectedDefenderId]
          : [];

  const touchPtsPreview = effectiveDefenderTargets.length * rules.touchPointValue;
  const bonusPtsPreview = bonusAllowedToApply ? rules.bonusPointValue : 0;
  const raidPreviewPoints = touchPtsPreview + bonusPtsPreview;

  const tackleBonusBlocked = tackleWithBonus && !bonusCheck.eligible;
  const tackleBonusAllowed =
    tackleWithBonus && (bonusCheck.eligible || hasValidOverrideInput);

  const raiderRole = selectedRaider ? playerRoles.get(selectedRaider.playerId) : undefined;
  const lastScoringLabel = latestUndo?.label ?? "Match Ready — No points recorded yet";

  const toggleDefenderElimination = (id: string) => {
    setSelectedEliminatedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const currentAudit: OperatorOverrideAudit | undefined = hasValidOverrideInput
    ? { operatorName: overrideOperator.trim(), reason: overrideReason.trim() }
    : undefined;

  return (
    <section
      className="card live-scoring-card"
      aria-label="Live Kabaddi Scoring Controls"
    >
      <div className="section-header" style={{ marginBottom: 0 }}>
        <div>
          <h3 className="section-heading">
            <Swords size={18} color="var(--accent-info)" />
            Operator Scoring Console
          </h3>
          <p className="live-workflow-hint" data-testid="live-guided-cue">
            1. Pick Raider · 2. Tap Defender(s) Out &amp;/or Bonus +1 · 3. Confirm Result
          </p>
        </div>

        <button
          type="button"
          className="btn danger"
          data-testid="undo-last-action-btn"
          disabled={isCompleted || !isLive || (!latestUndo && !hasRecordedEvents)}
          onClick={onRequestUndo}
          title={
            isCompleted
              ? "Completed match cannot be undone"
              : latestUndo
                ? `Undo: ${latestUndo.label}`
                : "Inspect undo safety status"
          }
        >
          <RotateCcw size={14} />
          {latestUndo ? `Undo (${latestUndo.label})` : "Undo Last Event"}
        </button>
      </div>

      {isCompleted ? (
        <div className="badge success" style={{ alignSelf: "flex-start" }}>
          Match Completed — scoring and undo are locked. Use Reopen Match below to adjust scores.
        </div>
      ) : null}

      {/* Current Raid Information Summary */}
      <div className="current-raid-info-bar" data-testid="current-raid-info">
        <div className="current-raid-raider">
          {selectedRaider ? (
            <PlayerAvatar
              name={selectedRaider.name}
              jnum={selectedRaider.jnum}
              photoDataUrl={raiderRole?.photoDataUrl}
              size="md"
            />
          ) : null}
          <div>
            <span className="current-raid-eyebrow">Current Raider ({raidingTeamName})</span>
            <strong>
              {selectedRaider ? `#${selectedRaider.jnum} ${selectedRaider.name}` : "None selected"}
            </strong>
          </div>
        </div>

        <div className="current-raid-metrics">
          <div className="current-raid-pill">
            <span>Defending</span>
            <strong>
              {defendingTeamName} ({activeDefenders.length} active)
            </strong>
          </div>
          <div className="current-raid-pill">
            <span>Empty Raids</span>
            <strong>
              {emptyStreak} / {rules.maxEmptyRaidsBeforeDoOrDie}
              {!rules.enableDoOrDie ? " (DoD Off)" : ""}
            </strong>
          </div>
          <div className="current-raid-pill">
            <span>Last Event</span>
            <strong>{lastScoringLabel}</strong>
          </div>
        </div>
      </div>

      {/* Turn Switcher */}
      <div className="live-raiding-bar">
        <div className="live-raiding-switcher" role="group" aria-label="Select Raiding Team">
          <button
            type="button"
            disabled={controlsDisabled}
            className={`live-side-pill ${raidingSide === 1 ? "active" : ""}`}
            onClick={() => onChangeSelection({ raidingTeamSide: 1 })}
          >
            {fixture.team1Name} Raiding
          </button>
          <button
            type="button"
            disabled={controlsDisabled}
            className={`live-side-pill ${raidingSide === 2 ? "active" : ""}`}
            onClick={() => onChangeSelection({ raidingTeamSide: 2 })}
          >
            {fixture.team2Name} Raiding
          </button>
        </div>

        <div className="live-context-badges">
          <button
            type="button"
            className="btn"
            style={{ minHeight: 34, padding: "5px 10px", fontSize: 12 }}
            disabled={controlsDisabled}
            onClick={() =>
              onChangeSelection({ raidingTeamSide: raidingSide === 1 ? 2 : 1 })
            }
          >
            <ArrowLeftRight size={13} />
            Switch Turn
          </button>
          <span className={`badge ${bonusCheck.eligible ? "success" : "warning"}`}>
            {bonusCheck.enabled
              ? bonusCheck.eligible
                ? `Bonus ON (${bonusCheck.activeDefenders}/${bonusCheck.minRequired} def)`
                : `Bonus OFF (${bonusCheck.activeDefenders}/${bonusCheck.minRequired} def)`
              : "Bonus Disabled"}
          </span>
        </div>
      </div>

      {isDoOrDieActive ? (
        <div className="dod-alert" role="status" data-testid="dod-active-banner">
          <AlertTriangle size={14} style={{ marginRight: 6, verticalAlign: "middle" }} />
          DO-OR-DIE RAID ACTIVE for {raidingTeamName} — Raider must score or mark Do-or-Die Fail!
        </div>
      ) : null}

      {/* Contextual Player Selection */}
      <div className="live-selector-grid">
        <div className="live-selector-box">
          <div className="live-selector-head">
            <span>1. Active Raider ({raidingTeamName})</span>
            <span className="field-hint">{activeRaiders.length} on court</span>
          </div>
          {activeRaiders.length === 0 ? (
            <div className="field-hint">
              0 active raiders on court — award All-Out (+{rules.allOutBonusPoints}) to {defendingTeamName}.
            </div>
          ) : (
            <div className="live-player-chip-grid" role="group" aria-label={`Active Raider for ${raidingTeamName}`}>
              {activeRaiders.map((p) => {
                const selected = p.playerId === selectedRaiderId;
                const role = playerRoles.get(p.playerId);
                return (
                  <button
                    key={p.playerId}
                    type="button"
                    disabled={controlsDisabled}
                    className={`live-player-chip ${selected ? "selected-raider" : ""}`}
                    onClick={() => onChangeSelection({ activeRaiderId: p.playerId })}
                  >
                    <PlayerAvatar
                      name={p.name}
                      jnum={p.jnum}
                      photoDataUrl={role?.photoDataUrl}
                      size="xs"
                    />
                    <strong>#{p.jnum}</strong>
                    <span>{p.name}</span>
                    <RoleTag role={role} />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="live-selector-box">
          <div className="live-selector-head">
            <span>2. Defenders Out ({defendingTeamName}) — Selected ({selectedEliminatedIds.length})</span>
            {selectedEliminatedIds.length > 0 ? (
              <button
                type="button"
                className="live-link-reset"
                onClick={() => setSelectedEliminatedIds([])}
              >
                Clear ({selectedEliminatedIds.length})
              </button>
            ) : null}
          </div>

          {activeDefenders.length === 0 ? (
            <div className="field-hint" style={{ color: "var(--accent-gold)" }}>
              0 defenders on court — award All-Out (+{rules.allOutBonusPoints}) to {raidingTeamName}!
            </div>
          ) : (
            <>
              <div className="live-player-chip-grid" role="group" aria-label={`Touched Defenders for ${defendingTeamName}`}>
                {activeDefenders.map((def) => {
                  const touched = selectedEliminatedIds.includes(def.playerId);
                  const role = playerRoles.get(def.playerId);
                  return (
                    <button
                      key={def.playerId}
                      type="button"
                      disabled={controlsDisabled}
                      aria-pressed={touched}
                      className={`live-player-chip ${touched ? "selected-target" : ""}`}
                      onClick={() => toggleDefenderElimination(def.playerId)}
                    >
                      <PlayerAvatar
                        name={def.name}
                        jnum={def.jnum}
                        photoDataUrl={role?.photoDataUrl}
                        size="xs"
                      />
                      <strong>#{def.jnum}</strong>
                      <span>{def.name}</span>
                      <RoleTag role={role} />
                    </button>
                  );
                })}
              </div>

              <div className="live-tackler-row">
                <label htmlFor="active-defender-select">Primary Tackler / Quick Touch:</label>
                <select
                  id="active-defender-select"
                  disabled={controlsDisabled}
                  value={selectedDefenderId}
                  onChange={(e) => onChangeSelection({ activeDefenderId: e.target.value || null })}
                >
                  {activeDefenders.map((p) => (
                    <option key={p.playerId} value={p.playerId}>
                      #{p.jnum} {p.name} ({p.position})
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Organized Scoring Groups */}
      <div className="live-action-tiers-stack">
        {/* RAIDING GROUP with Defender Out + Bonus +1 Flow */}
        <div className="live-action-tier" data-testid="scoring-category-raid">
          <div className="live-tier-header">
            <span>RAIDING ({raidingTeamName})</span>
            <label
              className={`checkbox-pill live-bonus-toggle ${includeBonusOnRaid ? "is-checked" : ""}`}
              style={!bonusCheck.enabled && !rules.allowOperatorOverrides ? { opacity: 0.55 } : undefined}
            >
              <input
                type="checkbox"
                data-testid="raid-bonus-checkbox"
                disabled={controlsDisabled || (!bonusCheck.enabled && !rules.allowOperatorOverrides)}
                checked={includeBonusOnRaid}
                onChange={(e) => setIncludeBonusOnRaid(e.target.checked)}
              />
              <span>
                Bonus +{rules.bonusPointValue}{" "}
                {bonusCheck.eligible
                  ? `(Active: ${bonusCheck.activeDefenders} def)`
                  : `(Invalid: ${bonusCheck.activeDefenders}/${bonusCheck.minRequired} def)`}
              </span>
            </label>
          </div>

          {bonusBlocked ? (
            <div className="warning-panel" role="alert" data-testid="bonus-validation-warning">
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <strong>Bonus Warning:</strong>{" "}
                {!bonusCheck.enabled
                  ? "Bonus points are disabled in current match rules."
                  : `Bonus requires at least ${bonusCheck.minRequired} active defenders (currently ${bonusCheck.activeDefenders}).`}
                {rules.allowOperatorOverrides
                  ? " Enter Operator Name & Override Reason below to record an audited override."
                  : " Bonus cannot be awarded because operator overrides are disallowed."}
              </div>
            </div>
          ) : null}

          {rules.allowOperatorOverrides && (bonusBlocked || tackleBonusBlocked) ? (
            <div className="form-grid" data-testid="bonus-override-fields">
              <div className="form-field">
                <label className="form-label" htmlFor="override-operator-input">Override Operator *</label>
                <input
                  id="override-operator-input"
                  data-testid="override-operator-input"
                  type="text"
                  className="form-input"
                  placeholder="Referee / Scorer name"
                  value={overrideOperator}
                  onChange={(e) => setOverrideOperator(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="override-reason-input">Override Reason *</label>
                <input
                  id="override-reason-input"
                  data-testid="override-reason-input"
                  type="text"
                  className="form-input"
                  placeholder="Why bonus override applies"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                />
              </div>
            </div>
          ) : null}

          {/* Live Scoring Preview */}
          <div className="raid-preview-banner" data-testid="raid-scoring-preview">
            <CheckCircle2 size={15} color="var(--accent-info)" />
            <span>
              <strong>Preview:</strong>{" "}
              {selectedRaider ? `#${selectedRaider.jnum} ${selectedRaider.name}` : "No raider"} →{" "}
              {effectiveDefenderTargets.length} Defender Out ({touchPtsPreview} Touch pt{touchPtsPreview === 1 ? "" : "s"})
              {bonusAllowedToApply ? ` + ${bonusPtsPreview} Bonus pt` : ""} ={" "}
              <strong>+{raidPreviewPoints} pt{raidPreviewPoints === 1 ? "" : "s"}</strong> to {raidingTeamName}
              {effectiveDefenderTargets.length > 0
                ? ` · Out: ${effectiveDefenderTargets
                    .map((id) => liveState.playerStats[id]?.name ?? id)
                    .join(", ")}`
                : ""}
            </span>
          </div>

          <div className="scoring-pad-grid">
            <button
              type="button"
              className="btn touch-score raid-btn"
              data-testid="raid-success-btn"
              disabled={
                controlsDisabled ||
                !selectedRaiderId ||
                raidPreviewPoints <= 0 ||
                (bonusBlocked && !hasValidOverrideInput)
              }
              onClick={() => {
                onRecordRaidSuccess({
                  raidingSide,
                  raiderId: selectedRaiderId,
                  eliminatedDefenderIds: effectiveDefenderTargets,
                  bonusPoint: bonusAllowedToApply,
                  ...(bonusBlocked && currentAudit ? { bonusOverride: currentAudit } : {})
                });
                setSelectedEliminatedIds([]);
                setIncludeBonusOnRaid(false);
                setOverrideReason("");
              }}
            >
              <Swords size={16} />
              <span className="score-btn-stack">
                <span>
                  {effectiveDefenderTargets.length > 0 && bonusAllowedToApply
                    ? `Bonus + Defender Out (+${raidPreviewPoints})`
                    : effectiveDefenderTargets.length > 0
                      ? `Defender Out / Touch (+${raidPreviewPoints})`
                      : bonusAllowedToApply
                        ? `Bonus Only (+${bonusPtsPreview})`
                        : "Confirm Raid Result"}
                </span>
                <small>
                  {selectedRaider ? `#${selectedRaider.jnum} ${selectedRaider.name}` : "Select raider"}
                </small>
              </span>
            </button>

            <button
              type="button"
              className="btn touch-score bonus-btn"
              data-testid="bonus-point-btn"
              disabled={
                controlsDisabled ||
                !selectedRaiderId ||
                (!bonusCheck.eligible && !hasValidOverrideInput)
              }
              onClick={() => {
                onRecordBonusPoint(
                  raidingSide,
                  selectedRaiderId,
                  !bonusCheck.eligible ? currentAudit : undefined
                );
                setOverrideReason("");
              }}
            >
              <Sparkles size={16} />
              <span className="score-btn-stack">
                <span>Bonus +{rules.bonusPointValue} Only</span>
                <small>
                  {bonusCheck.eligible
                    ? `Eligible (${bonusCheck.activeDefenders} defenders)`
                    : hasValidOverrideInput
                      ? "Override Ready"
                      : `Locked (${bonusCheck.activeDefenders}/${bonusCheck.minRequired} def)`}
                </small>
              </span>
            </button>

            <button
              type="button"
              className="btn touch-score"
              data-testid="empty-raid-btn"
              disabled={controlsDisabled || isDoOrDieActive}
              onClick={() => onRecordEmptyRaid(raidingSide)}
            >
              <Clock size={16} />
              <span className="score-btn-stack">
                <span>Empty Raid</span>
                <small>
                  {isDoOrDieActive
                    ? "Disabled on Do-or-Die"
                    : rules.enableDoOrDie
                      ? `Streak ${emptyStreak} → ${Math.min(rules.maxEmptyRaidsBeforeDoOrDie, emptyStreak + 1)}`
                      : `Logged (${emptyStreak + 1})`}
                </small>
              </span>
            </button>

            <button
              type="button"
              className={`btn touch-score ${isDoOrDieActive ? "penalty-btn is-highlighted" : ""}`}
              data-testid="dod-fail-btn"
              disabled={controlsDisabled || !rules.enableDoOrDie || !isDoOrDieActive || !selectedRaiderId}
              onClick={() => onRecordDoOrDieFail(raidingSide, selectedRaiderId)}
            >
              <AlertTriangle size={16} />
              <span className="score-btn-stack">
                <span>Do-or-Die Fail</span>
                <small>
                  {isDoOrDieActive ? `Raider Out · Defence +${rules.tacklePointValue}` : `Arms after ${rules.maxEmptyRaidsBeforeDoOrDie} empty`}
                </small>
              </span>
            </button>

            <button
              type="button"
              className="btn touch-score"
              data-testid="tech-point-raiding-btn"
              disabled={controlsDisabled || !rules.enableTechnicalPoints}
              onClick={() =>
                onRecordExtraPoint(raidingSide, 1, `Technical Point +1 (${raidingTeamName})`)
              }
            >
              <PlusCircle size={15} />
              <span className="score-btn-stack">
                <span>Technical Pt (+1)</span>
                <small>Award to {raidingTeamName}</small>
              </span>
            </button>
          </div>
        </div>

        {/* DEFENDING GROUP */}
        <div className="live-action-tier" data-testid="scoring-category-defence">
          <div className="live-tier-header">
            <span>DEFENDING ({defendingTeamName})</span>
            <label className={`checkbox-pill live-bonus-toggle ${tackleWithBonus ? "is-checked" : ""}`}>
              <input
                type="checkbox"
                data-testid="tackle-with-bonus-checkbox"
                disabled={controlsDisabled || (!bonusCheck.enabled && !rules.allowOperatorOverrides)}
                checked={tackleWithBonus}
                onChange={(e) => setTackleWithBonus(e.target.checked)}
              />
              <span>
                Raider Earned Bonus (+{rules.bonusPointValue}) Before Tackle
              </span>
            </label>
          </div>

          <div className="scoring-pad-grid">
            <button
              type="button"
              className="btn touch-score defence-btn"
              data-testid="tackle-point-btn"
              disabled={
                controlsDisabled ||
                !selectedDefenderId ||
                !selectedRaiderId ||
                (tackleBonusBlocked && !hasValidOverrideInput)
              }
              onClick={() => {
                onRecordTackle({
                  defendingSide,
                  defenderId: selectedDefenderId,
                  tackledRaiderId: selectedRaiderId,
                  superTackle: false,
                  raiderEarnedBonus: tackleBonusAllowed,
                  ...(tackleBonusBlocked && currentAudit ? { bonusOverride: currentAudit } : {})
                });
                setTackleWithBonus(false);
                setOverrideReason("");
              }}
            >
              <Shield size={16} />
              <span className="score-btn-stack">
                <span>
                  Raider Out / Tackle (+{rules.tacklePointValue})
                  {tackleBonusAllowed ? ` & Raider Bonus (+${rules.bonusPointValue})` : ""}
                </span>
                <small>
                  {selectedDefender ? `Tackler #${selectedDefender.jnum} ${selectedDefender.name}` : "Select defender"}
                </small>
              </span>
            </button>

            <button
              type="button"
              className={`btn touch-score defence-btn ${superTackleCheck.eligible ? "is-highlighted" : ""}`}
              data-testid="super-tackle-btn"
              disabled={
                controlsDisabled ||
                !selectedDefenderId ||
                !selectedRaiderId ||
                !superTackleCheck.eligible ||
                (tackleBonusBlocked && !hasValidOverrideInput)
              }
              onClick={() => {
                onRecordTackle({
                  defendingSide,
                  defenderId: selectedDefenderId,
                  tackledRaiderId: selectedRaiderId,
                  superTackle: true,
                  raiderEarnedBonus: tackleBonusAllowed,
                  ...(tackleBonusBlocked && currentAudit ? { bonusOverride: currentAudit } : {})
                });
                setTackleWithBonus(false);
                setOverrideReason("");
              }}
            >
              <Shield size={16} />
              <span className="score-btn-stack">
                <span>Super Tackle (+{rules.superTacklePoints})</span>
                <small>
                  {superTackleCheck.eligible
                    ? `Eligible (${superTackleCheck.activeDefenders} defenders left)`
                    : superTackleCheck.enabled
                      ? `Requires 1–${superTackleCheck.maxAllowed} def (now ${superTackleCheck.activeDefenders})`
                      : "Super Tackle Disabled"}
                </small>
              </span>
            </button>

            <button
              type="button"
              className="btn touch-score"
              data-testid="tech-point-defending-btn"
              disabled={controlsDisabled || !rules.enableTechnicalPoints}
              onClick={() =>
                onRecordExtraPoint(defendingSide, 1, `Technical Point +1 (${defendingTeamName})`)
              }
            >
              <PlusCircle size={15} />
              <span className="score-btn-stack">
                <span>Technical Pt (+1)</span>
                <small>Award to {defendingTeamName}</small>
              </span>
            </button>
          </div>
        </div>

        {/* MATCH EVENTS GROUP */}
        <div className="live-secondary-tier" data-testid="scoring-category-other">
          <div className="live-tier-header">
            <span>MATCH EVENTS · All-Out, Timeouts, Substitutions &amp; Cards</span>
          </div>

          <div className="live-secondary-controls">
            <button
              type="button"
              className={`btn touch-score bonus-btn ${allOutDefCheck.eligible || allOutRaidingCheck.eligible ? "is-highlighted" : ""}`}
              data-testid="all-out-btn"
              disabled={controlsDisabled || (!allOutDefCheck.eligible && !allOutRaidingCheck.eligible)}
              onClick={() => {
                if (allOutDefCheck.eligible) onRecordAllOut(raidingSide);
                else if (allOutRaidingCheck.eligible) onRecordAllOut(defendingSide);
              }}
            >
              <Trophy size={16} />
              <span>
                All-Out (+{rules.allOutBonusPoints} &amp; Revive){" "}
                {allOutDefCheck.eligible
                  ? `-> ${raidingTeamName}`
                  : allOutRaidingCheck.eligible
                    ? `-> ${defendingTeamName}`
                    : "(Unlocks at 0 players)"}
              </span>
            </button>

            <button
              type="button"
              className="btn"
              disabled={controlsDisabled || liveState.team1TimeoutsLeft <= 0}
              onClick={() => onUseTeamTimeout(1)}
            >
              <Clock size={14} />
              {fixture.team1Name} Timeout ({liveState.team1TimeoutsLeft})
            </button>

            <button
              type="button"
              className="btn"
              disabled={controlsDisabled || liveState.team2TimeoutsLeft <= 0}
              onClick={() => onUseTeamTimeout(2)}
            >
              <Clock size={14} />
              {fixture.team2Name} Timeout ({liveState.team2TimeoutsLeft})
            </button>

            <button
              type="button"
              className="btn"
              disabled={controlsDisabled}
              onClick={onUseOfficialTimeout}
            >
              <Clock size={14} />
              Official Timeout ({liveState.officialTimeouts})
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
