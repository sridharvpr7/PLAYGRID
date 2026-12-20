import { useEffect, useState } from "react";
import {
  Clock,
  Flag,
  MapPin,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sliders,
  SlidersHorizontal,
  Timer
} from "lucide-react";
import type { Fixture, TournamentWorkspace } from "../../domain/models.ts";
import { getMatchRules, getTournamentRules } from "../../domain/rulesConfig.ts";
import {
  getBreakRemainingSeconds,
  getConfiguredRaidDuration,
  getHalfRemainingSeconds,
  getRaidRemainingSeconds
} from "../../domain/timerEngine.ts";
import { getLiveScoreTotals } from "../../domain/scoringEngine.ts";
import { getTeamLogoUrl } from "./liveRoleLookup.ts";

export interface LiveScoreboardHeaderProps {
  workspace: TournamentWorkspace;
  fixture: Fixture;
  nowMs: number;
  autoPauseOnTabHide: boolean;
  onToggleAutoPauseOnTabHide: (enabled: boolean) => void;
  onStartMatch: () => void;
  onConfigureTimers: (halfMin: number, breakMin: number, raidSec: number) => void;
  onStartHalf: () => void;
  onPauseHalf: () => void;
  onResumeHalf: () => void;
  onResetHalf: () => void;
  onAddExtraMinute: () => void;
  onStartBreak: () => void;
  onFinishBreak: () => void;
  onStartRaidClock: () => void;
  onPauseRaidClock: () => void;
  onResumeRaidClock: () => void;
  onResetRaidClock: () => void;
  onRequestMatchRulesSync?: () => void;
}

export function formatClockMMSS(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getConsoleMatchStatusLabel(fixture: Fixture): {
  label: "Scheduled" | "Live" | "Half Time" | "Completed" | "Abandoned";
  variant: "upcoming" | "live" | "warning" | "success" | "danger";
} {
  if (fixture.status === "Completed") return { label: "Completed", variant: "success" };
  if (fixture.status === "Abandoned") return { label: "Abandoned", variant: "danger" };
  if (fixture.status === "Live") {
    if (fixture.timer.status === "break") {
      return { label: "Half Time", variant: "warning" };
    }
    return { label: "Live", variant: "live" };
  }
  return { label: "Scheduled", variant: "upcoming" };
}

export function LiveScoreboardHeader({
  workspace,
  fixture,
  nowMs,
  autoPauseOnTabHide,
  onToggleAutoPauseOnTabHide,
  onStartMatch,
  onConfigureTimers,
  onStartHalf,
  onPauseHalf,
  onResumeHalf,
  onResetHalf,
  onAddExtraMinute,
  onStartBreak,
  onFinishBreak,
  onStartRaidClock,
  onPauseRaidClock,
  onResumeRaidClock,
  onResetRaidClock,
  onRequestMatchRulesSync
}: LiveScoreboardHeaderProps) {
  const [halfInput, setHalfInput] = useState(() =>
    fixture.timer.halfDurationSec > 0 ? String(Math.round(fixture.timer.halfDurationSec / 60)) : "20"
  );
  const [breakInput, setBreakInput] = useState(() =>
    fixture.timer.breakDurationSec > 0 ? String(Math.round(fixture.timer.breakDurationSec / 60)) : "5"
  );
  const [raidInput, setRaidInput] = useState(() =>
    String(getConfiguredRaidDuration(fixture.timer))
  );

  useEffect(() => {
    setHalfInput(
      fixture.timer.halfDurationSec > 0
        ? String(Math.round(fixture.timer.halfDurationSec / 60))
        : "20"
    );
    setBreakInput(
      fixture.timer.breakDurationSec > 0
        ? String(Math.round(fixture.timer.breakDurationSec / 60))
        : "5"
    );
    setRaidInput(String(getConfiguredRaidDuration(fixture.timer)));
  }, [
    fixture.id,
    fixture.timer.halfDurationSec,
    fixture.timer.breakDurationSec,
    fixture.timer.raidDurationSec
  ]);

  const { score1, score2 } = getLiveScoreTotals(fixture);
  const ls = fixture.liveState?.liveScore ?? {
    r1: 0,
    d1: 0,
    a1: 0,
    e1: 0,
    r2: 0,
    d2: 0,
    a2: 0,
    e2: 0
  };
  const bonus1 = fixture.liveState?.bonusPoints1 ?? 0;
  const bonus2 = fixture.liveState?.bonusPoints2 ?? 0;
  const raidingSide = fixture.liveState?.raidingTeamSide ?? 1;
  const raidNumber = fixture.liveState?.raidNumber ?? 1;

  const statusMeta = getConsoleMatchStatusLabel(fixture);
  const halfRemSec = getHalfRemainingSeconds(fixture.timer, nowMs);
  const breakRemSec = getBreakRemainingSeconds(fixture.timer, nowMs);
  const raidRemSec = getRaidRemainingSeconds(fixture.timer, nowMs);
  const isBreak = fixture.timer.status === "break";
  const hasDuration = fixture.timer.halfDurationSec > 0;
  const isLive = fixture.status === "Live";
  const configuredRaidSec = getConfiguredRaidDuration(fixture.timer);
  const matchRules = getMatchRules(fixture, workspace.settings);
  const tourRules = getTournamentRules(workspace.settings);
  const rulesDifferFromTournament =
    isLive && JSON.stringify(matchRules) !== JSON.stringify(tourRules);

  const logo1 = getTeamLogoUrl(workspace, fixture.team1Id);
  const logo2 = getTeamLogoUrl(workspace, fixture.team2Id);

  return (
    <section className="card live-header-card" aria-label="Match Header & Scoreboard">
      <div className="live-meta-bar">
        <div className="live-meta-primary">
          <span className={`badge ${statusMeta.variant}`} data-testid="live-match-status-badge">
            {statusMeta.label}
          </span>
          {fixture.matchNumber ? <span className="badge">{fixture.matchNumber}</span> : null}
          <span className="badge upcoming">{fixture.roundLabel}</span>
          {fixture.stage ? <span className="badge">{fixture.stage}</span> : null}
          {workspace.info.tournamentName ? (
            <span className="live-tournament-title">{workspace.info.tournamentName}</span>
          ) : null}
        </div>

        <div className="live-meta-secondary">
          <span className="badge">Half {fixture.timer.half}</span>
          <span className="badge">Raid #{raidNumber}</span>
          {fixture.venue || fixture.court ? (
            <span className="live-meta-detail">
              <MapPin size={12} />
              {[fixture.venue, fixture.court].filter(Boolean).join(" · ")}
            </span>
          ) : null}
          {fixture.matchDate || fixture.matchTime ? (
            <span className="live-meta-detail">
              <Clock size={12} />
              {[fixture.matchDate, fixture.matchTime].filter(Boolean).join(" · ")}
            </span>
          ) : null}

          {fixture.status === "Upcoming" ? (
            <button
              type="button"
              className="btn primary"
              data-testid="start-live-match-btn"
              onClick={onStartMatch}
            >
              <Play size={15} />
              Start Live Match
            </button>
          ) : null}
        </div>
      </div>

      <div className="live-hero-board">
        <div
          className={`live-team-panel ${isLive && raidingSide === 1 ? "is-raiding" : ""}`}
          data-testid="scoreboard-team1-panel"
        >
          <div className="live-team-heading">
            {logo1 ? (
              <img src={logo1} alt="" className="live-team-logo" />
            ) : (
              <span className="live-team-initials" aria-hidden="true">
                {fixture.team1Name.slice(0, 2).toUpperCase()}
              </span>
            )}
            <span className="live-team-name">{fixture.team1Name}</span>
            {isLive ? (
              <span className={`badge ${raidingSide === 1 ? "live" : "upcoming"}`}>
                {raidingSide === 1 ? "ATTACKING" : "DEFENDING"}
              </span>
            ) : null}
          </div>
          <div className="live-score-big" data-testid="live-score-team1">
            {score1}
          </div>
          <div className="live-cat-strip">
            <span>Raid {ls.r1}</span>
            <span>· Bonus {bonus1}</span>
            <span>· Tackle {ls.d1}</span>
            <span>· All-Out {ls.a1}</span>
            <span>· Extra {ls.e1}</span>
            {(fixture.liveState?.superTackles1 ?? 0) > 0 ? (
              <span>· ST {fixture.liveState!.superTackles1}</span>
            ) : null}
          </div>
        </div>

        <div className="live-center-clock">
          <span className="live-clock-eyebrow">
            {isBreak ? fixture.timer.breakLabel || "Half-Time Break" : `Half ${fixture.timer.half} Clock`}
          </span>
          <div className="clock-readout" data-testid="match-clock-readout">
            {isBreak
              ? formatClockMMSS(breakRemSec)
              : hasDuration
                ? formatClockMMSS(halfRemSec)
                : "--:--"}
          </div>

          <div className="raid-clock-pill" data-testid="raid-clock-readout">
            Raid Timer: {String(raidRemSec).padStart(2, "0")}s
          </div>

          <span className="live-clock-state">
            Clock: {fixture.timer.status.toUpperCase()} · Rules: {matchRules.presetMode.toUpperCase()}
          </span>

          {isLive ? (
            <div className="live-quick-clock-actions" aria-label="Match & Raid Timer Controls">
              {isBreak ? (
                <button type="button" className="btn primary" onClick={onFinishBreak}>
                  <Play size={14} />
                  End Break / Half 2
                </button>
              ) : fixture.timer.status === "running" ? (
                <button
                  type="button"
                  className="btn"
                  data-testid="pause-match-timer-btn"
                  onClick={onPauseHalf}
                >
                  <Pause size={14} />
                  Pause Match
                </button>
              ) : fixture.timer.status === "paused" && hasDuration ? (
                <button
                  type="button"
                  className="btn primary"
                  data-testid="resume-match-timer-btn"
                  onClick={onResumeHalf}
                >
                  <Play size={14} />
                  Resume Match
                </button>
              ) : (
                <button
                  type="button"
                  className="btn primary"
                  data-testid="start-match-timer-btn"
                  disabled={!hasDuration || fixture.timer.status === "completed"}
                  onClick={onStartHalf}
                >
                  <Play size={14} />
                  Start Match
                </button>
              )}

              {fixture.timer.raidRunning ? (
                <button
                  type="button"
                  className="btn"
                  data-testid="pause-raid-timer-btn"
                  onClick={onPauseRaidClock}
                >
                  <Pause size={14} />
                  Pause Raid
                </button>
              ) : fixture.timer.raidRemainingSec > 0 &&
                fixture.timer.raidRemainingSec < configuredRaidSec ? (
                <button
                  type="button"
                  className="btn primary"
                  data-testid="resume-raid-timer-btn"
                  onClick={onResumeRaidClock}
                >
                  <Play size={14} />
                  Resume Raid
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  data-testid="start-raid-timer-btn"
                  onClick={onStartRaidClock}
                >
                  <Play size={14} />
                  Start Raid ({configuredRaidSec}s)
                </button>
              )}

              <button
                type="button"
                className="btn"
                data-testid="reset-raid-timer-btn"
                onClick={onResetRaidClock}
                title="Reset Raid Timer"
              >
                <RotateCcw size={14} />
                Reset Raid
              </button>
            </div>
          ) : null}
        </div>

        <div
          className={`live-team-panel right ${isLive && raidingSide === 2 ? "is-raiding" : ""}`}
          data-testid="scoreboard-team2-panel"
        >
          <div className="live-team-heading right">
            {isLive ? (
              <span className={`badge ${raidingSide === 2 ? "live" : "upcoming"}`}>
                {raidingSide === 2 ? "ATTACKING" : "DEFENDING"}
              </span>
            ) : null}
            <span className="live-team-name">{fixture.team2Name}</span>
            {logo2 ? (
              <img src={logo2} alt="" className="live-team-logo" />
            ) : (
              <span className="live-team-initials" aria-hidden="true">
                {fixture.team2Name.slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>
          <div className="live-score-big" data-testid="live-score-team2">
            {score2}
          </div>
          <div className="live-cat-strip right">
            <span>Raid {ls.r2}</span>
            <span>· Bonus {bonus2}</span>
            <span>· Tackle {ls.d2}</span>
            <span>· All-Out {ls.a2}</span>
            <span>· Extra {ls.e2}</span>
            {(fixture.liveState?.superTackles2 ?? 0) > 0 ? (
              <span>· ST {fixture.liveState!.superTackles2}</span>
            ) : null}
          </div>
        </div>
      </div>

      {rulesDifferFromTournament && onRequestMatchRulesSync ? (
        <div className="warning-panel" data-testid="match-rules-snapshot-notice">
          <Sliders size={15} style={{ flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <strong>Match Rules Snapshot Active:</strong> This live match is running on rules captured at kickoff, while Tournament Settings now has newer rules.
          </div>
          <button
            type="button"
            className="btn"
            data-testid="sync-match-rules-btn"
            onClick={onRequestMatchRulesSync}
          >
            Apply Updated Rules (Audit)
          </button>
        </div>
      ) : null}

      {isLive ? (
        <div className="live-timer-utility-bar" aria-label="Match & Raid Timer Settings">
          <div className="live-timer-inputs">
            <span className="live-utility-label">
              <SlidersHorizontal size={13} />
              Timer Setup
            </span>
            <div className="field live-timer-field">
              <label htmlFor="timer-half-min">Half (min)</label>
              <input
                id="timer-half-min"
                type="number"
                min={1}
                max={60}
                value={halfInput}
                onChange={(e) => setHalfInput(e.target.value)}
              />
            </div>
            <div className="field live-timer-field">
              <label htmlFor="timer-break-min">Break (min)</label>
              <input
                id="timer-break-min"
                type="number"
                min={1}
                max={30}
                value={breakInput}
                onChange={(e) => setBreakInput(e.target.value)}
              />
            </div>
            <div className="field live-timer-field">
              <label htmlFor="timer-raid-sec">Raid (sec)</label>
              <input
                id="timer-raid-sec"
                type="number"
                min={5}
                max={120}
                value={raidInput}
                onChange={(e) => setRaidInput(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn"
              onClick={() =>
                onConfigureTimers(
                  Number(halfInput),
                  Number(breakInput),
                  Number(raidInput)
                )
              }
            >
              <Timer size={14} />
              Set Clocks
            </button>
          </div>

          <div className="live-timer-adjustments">
            <button
              type="button"
              className="btn"
              disabled={!hasDuration}
              onClick={onResetHalf}
            >
              <RotateCcw size={14} />
              Reset Half
            </button>

            <button
              type="button"
              className="btn"
              disabled={!hasDuration || isBreak || fixture.timer.status === "completed"}
              onClick={onAddExtraMinute}
            >
              <Plus size={14} />
              +1 Min
            </button>

            {!isBreak && fixture.timer.half === 1 && hasDuration ? (
              <button type="button" className="btn" onClick={onStartBreak}>
                <Flag size={14} />
                Half Time Break
              </button>
            ) : null}

            <label className="checkbox-pill live-autopause-toggle">
              <input
                type="checkbox"
                checked={autoPauseOnTabHide}
                onChange={(e) => onToggleAutoPauseOnTabHide(e.target.checked)}
              />
              <span>Auto-pause when tab inactive</span>
            </label>
          </div>
        </div>
      ) : null}
    </section>
  );
}
