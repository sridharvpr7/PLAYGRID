import { useEffect, useMemo, useRef, useState } from "react";
import { Radio, X } from "lucide-react";
import type {
  CardCounts,
  CardType,
  Fixture,
  Team,
  TournamentWorkspace
} from "../../domain/models.ts";
import { getTournamentRules } from "../../domain/rulesConfig.ts";
import {
  clearTeamMatchData,
  setLiveMatchSelection,
  startMatchLive,
  updateMatchRulesSnapshot,
  executeAllOut,
  executeBonusPoint,
  executeDoOrDieFail,
  executeEmptyRaid,
  executeExtraOrPenaltyPoint,
  executeGiveCard,
  executeOfficialTimeout,
  executeSuccessfulRaid,
  executeSubstitution,
  executeTackleOut,
  executeTeamTimeout,
  getLiveScoreTotals,
  undoLastMatchAction
} from "../../domain/scoringEngine.ts";
import { completeLiveMatchAndAdvance } from "../../domain/fixturesEngine.ts";
import {
  addExtraMinutes,
  clearExpiredSuspensions,
  evaluateTimerTick,
  finishBreakTimer,
  pauseHalfTimer,
  pauseRaidTimer,
  resetHalfTimer,
  resetRaidTimer,
  resumeHalfTimer,
  resumeRaidTimer,
  setMatchDuration,
  startBreakTimer,
  startHalfTimer,
  startRaidTimer
} from "../../domain/timerEngine.ts";
import { ConfirmModal, StateBanner } from "../../components/index.ts";
import type { AppRouteId } from "../../app/routes.ts";
import { buildPlayerRoleMap } from "./liveRoleLookup.ts";
import { LiveScoreboardHeader } from "./LiveScoreboardHeader.tsx";
import { LiveScoringControls } from "./LiveScoringControls.tsx";
import { LiveMatchTimeline } from "./LiveMatchTimeline.tsx";
import { LiveRosterAndEvents } from "./LiveRosterAndEvents.tsx";

export interface LiveMatchPageProps {
  workspace: TournamentWorkspace;
  selectedFixtureId: string | null;
  onSelectFixtureId: (fixtureId: string) => void;
  onMutateWorkspaceFixtures: (
    mutator: (fixtures: Fixture[], teams: Team[]) => Fixture[],
    successLabel?: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onReopenCompletedMatch: (
    fixtureId: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onNavigate: (route: AppRouteId) => void;
}

interface PendingCardState {
  teamSide: 1 | 2;
  playerId: string;
  playerName: string;
  jnum: string;
  cardType: CardType;
  currentCards: CardCounts;
}

export function LiveMatchPage({
  workspace,
  selectedFixtureId,
  onSelectFixtureId,
  onMutateWorkspaceFixtures,
  onReopenCompletedMatch,
  onNavigate
}: LiveMatchPageProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [autoPauseOnTabHide, setAutoPauseOnTabHide] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [timerAlert, setTimerAlert] = useState<string | null>(null);

  const [confirmCompleteOpen, setConfirmCompleteOpen] = useState(false);
  const [confirmReopenOpen, setConfirmReopenOpen] = useState(false);
  const [confirmUndoOpen, setConfirmUndoOpen] = useState(false);
  const [confirmResetHalfOpen, setConfirmResetHalfOpen] = useState(false);
  const [pendingCard, setPendingCard] = useState<PendingCardState | null>(null);
  const [confirmClearTeamSide, setConfirmClearTeamSide] = useState<1 | 2 | null>(null);
  const [rulesSyncOpen, setRulesSyncOpen] = useState(false);
  const [rulesSyncOperator, setRulesSyncOperator] = useState("");
  const [rulesSyncReason, setRulesSyncReason] = useState("");
  const [rulesSyncError, setRulesSyncError] = useState<string | null>(null);

  const playableFixtures = useMemo(
    () =>
      workspace.fixtures.filter(
        (f) =>
          f.status !== "Abandoned" &&
          f.team1Name.toLowerCase() !== "bye" &&
          f.team2Name.toLowerCase() !== "bye" &&
          f.team1Name !== "TBD" &&
          f.team2Name !== "TBD"
      ),
    [workspace.fixtures]
  );

  const activeFixture = useMemo(() => {
    if (selectedFixtureId) {
      const explicit = playableFixtures.find((f) => f.id === selectedFixtureId);
      if (explicit) return explicit;
    }
    const currentlyLive = playableFixtures.find((f) => f.status === "Live");
    if (currentlyLive) return currentlyLive;
    const nextUpcoming = playableFixtures.find((f) => f.status === "Upcoming");
    return nextUpcoming ?? playableFixtures[0] ?? null;
  }, [playableFixtures, selectedFixtureId]);

  const activeFixtureRef = useRef<Fixture | null>(activeFixture);
  activeFixtureRef.current = activeFixture;
  const expiryInFlightRef = useRef(false);

  const playerRoles = useMemo(
    () =>
      activeFixture
        ? buildPlayerRoleMap(workspace, activeFixture)
        : new Map(),
    [workspace, activeFixture]
  );

  const runFixtureTransform = (
    fixtureId: string,
    transform: (fix: Fixture, teams: Team[]) => Fixture,
    label?: string
  ) => {
    setLiveError(null);
    void onMutateWorkspaceFixtures(
      (fixtures, teams) =>
        fixtures.map((f) => (f.id === fixtureId ? transform(f, teams) : f)),
      label
    ).then((res) => {
      if (!res.ok) setLiveError(res.error);
    });
  };

  // Wall-clock tick loop (no drift: elapsed seconds derive solely from epoch timestamps)
  useEffect(() => {
    if (!activeFixture || activeFixture.status !== "Live") return;

    const timerActive =
      activeFixture.timer.status === "running" ||
      activeFixture.timer.status === "break" ||
      activeFixture.timer.raidRunning;

    const hasSuspension = Boolean(
      activeFixture.liveState &&
        Object.values(activeFixture.liveState.playerStats).some(
          (p) => p.suspendedUntilMs !== null
        )
    );

    if (!timerActive && !hasSuspension) return;

    const handleClockCheck = () => {
      const current = activeFixtureRef.current;
      if (!current || current.status !== "Live") return;
      const now = Date.now();
      setNowMs(now);

      if (!expiryInFlightRef.current) {
        const tick = evaluateTimerTick(current.timer, now);
        const suspCleared = current.liveState
          ? clearExpiredSuspensions(current.liveState, now)
          : current.liveState;
        const suspChanged = Boolean(suspCleared !== current.liveState);

        if (tick.transition !== "none" || tick.raidExpired || suspChanged) {
          expiryInFlightRef.current = true;
          if (tick.transition === "half_time_break") {
            setTimerAlert("Half 1 expired — Half-Time Break started automatically.");
          } else if (tick.transition === "match_time_expired") {
            setTimerAlert("Regulation match time expired!");
          } else if (tick.transition === "break_finished") {
            setTimerAlert("Half-Time Break completed — Half 2 ready.");
          } else if (tick.raidExpired) {
            setTimerAlert("Raid clock expired (0s)!");
          }

          void onMutateWorkspaceFixtures((fixtures) =>
            fixtures.map((f) => {
              if (f.id !== current.id) return f;
              const reTick = evaluateTimerTick(f.timer, now);
              const reSusp = f.liveState ? clearExpiredSuspensions(f.liveState, now) : null;
              return {
                ...f,
                timer: reTick.timer,
                liveState: reSusp
              };
            })
          ).finally(() => {
            expiryInFlightRef.current = false;
          });
        }
      }
    };

    handleClockCheck();
    const id = window.setInterval(handleClockCheck, 250);
    return () => window.clearInterval(id);
  }, [
    activeFixture?.id,
    activeFixture?.status,
    activeFixture?.timer.status,
    activeFixture?.timer.raidRunning,
    onMutateWorkspaceFixtures
  ]);

  // Tab visibility change handler (wall-clock sync on resume + optional auto-pause on tab hide)
  useEffect(() => {
    const onVisibility = () => {
      const current = activeFixtureRef.current;
      if (!current || current.status !== "Live") return;
      const now = Date.now();
      setNowMs(now);

      if (document.hidden && autoPauseOnTabHide) {
        if (current.timer.status === "running" || current.timer.raidRunning) {
          setTimerAlert("Timers auto-paused cleanly when browser tab became inactive.");
          void onMutateWorkspaceFixtures((fixtures) =>
            fixtures.map((f) =>
              f.id === current.id
                ? {
                    ...f,
                    timer: pauseRaidTimer(pauseHalfTimer(f.timer, now), now)
                  }
                : f
            )
          );
        }
        return;
      }

      if (!document.hidden) {
        const tick = evaluateTimerTick(current.timer, now);
        if (tick.transition !== "none" || tick.raidExpired) {
          if (tick.transition === "half_time_break") {
            setTimerAlert("Half 1 expired while tab was inactive — Half-Time Break active.");
          } else if (tick.transition === "match_time_expired") {
            setTimerAlert("Match time expired while tab was inactive.");
          } else if (tick.raidExpired) {
            setTimerAlert("Raid timer expired while tab was inactive.");
          }
          void onMutateWorkspaceFixtures((fixtures) =>
            fixtures.map((f) =>
              f.id === current.id ? { ...f, timer: evaluateTimerTick(f.timer, now).timer } : f
            )
          );
        }
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [autoPauseOnTabHide, onMutateWorkspaceFixtures]);

  if (playableFixtures.length === 0) {
    return (
      <section className="card" data-testid="empty-live-match-state">
        <div className="section-header">
          <h2 className="section-heading">
            <Radio size={20} color="var(--accent-primary)" />
            Live Match Console
          </h2>
          <button
            type="button"
            className="btn primary"
            onClick={() => onNavigate("fixtures")}
          >
            Go to Fixtures
          </button>
        </div>
        <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
          No scheduled or live matches with assigned teams found. Create teams and generate or create fixtures first.
        </p>
      </section>
    );
  }

  const fixture = activeFixture!;

  const handleStartMatch = () => {
    const now = Date.now();
    runFixtureTransform(fixture.id, (fix, teams) => {
      const t1 = teams.find((t) => t.id === fix.team1Id) ?? null;
      const t2 = teams.find((t) => t.id === fix.team2Id) ?? null;
      const started = startMatchLive(fix, t1, t2, now, workspace.id, workspace.settings);
      const tourRules = getTournamentRules(workspace.settings);
      return started.timer.halfDurationSec > 0
        ? started
        : {
            ...started,
            timer: setMatchDuration(
              started.timer,
              tourRules.halfDurationMin,
              tourRules.halfTimeBreakMin,
              tourRules.raidDurationSec
            )
          };
    });
  };

  const handleCompleteConfirmed = () => {
    setConfirmCompleteOpen(false);
    setLiveError(null);
    const now = Date.now();
    void onMutateWorkspaceFixtures(
      (fixtures, teams) => completeLiveMatchAndAdvance(fixtures, fixture.id, teams, now),
      "Match completed & saved"
    ).then((res) => {
      if (!res.ok) setLiveError(res.error);
    });
  };

  const handleReopenConfirmed = () => {
    setConfirmReopenOpen(false);
    setLiveError(null);
    void onReopenCompletedMatch(fixture.id).then((res) => {
      if (!res.ok) setLiveError(res.error);
    });
  };

  const handleUndoConfirmed = () => {
    setConfirmUndoOpen(false);
    if (!fixture.liveState?.undoStack?.length) return;
    runFixtureTransform(fixture.id, (fix) => undoLastMatchAction(fix).fixture);
  };

  const handleClearTeamConfirmed = () => {
    if (!confirmClearTeamSide) return;
    const side = confirmClearTeamSide;
    setConfirmClearTeamSide(null);
    const now = Date.now();
    runFixtureTransform(fixture.id, (fix, teams) => {
      const teamId = side === 1 ? fix.team1Id : fix.team2Id;
      const teamObj = teams.find((t) => t.id === teamId) ?? null;
      return clearTeamMatchData(fix, side, teamObj, now);
    });
  };

  const handleCardConfirmed = () => {
    if (!pendingCard) return;
    const { teamSide, playerId, cardType } = pendingCard;
    setPendingCard(null);
    const now = Date.now();
    setNowMs(now);
    runFixtureTransform(fixture.id, (fix) =>
      executeGiveCard(fix, teamSide, playerId, cardType, now)
    );
  };

  // Build rich confirmation context for End Match, Cards, and Undo Safety
  const { score1, score2 } = getLiveScoreTotals(fixture);
  const ls = fixture.liveState?.liveScore ?? { r1: 0, d1: 0, a1: 0, e1: 0, r2: 0, d2: 0, a2: 0, e2: 0 };
  const isKnockoutTie = fixture.format === "knockout" && score1 === score2;
  const winnerPreview =
    score1 > score2
      ? `${fixture.team1Name} leads (${score1}–${score2})`
      : score2 > score1
        ? `${fixture.team2Name} leads (${score2}–${score1})`
        : `Tied (${score1}–${score2})`;

  const completeSummaryMessage = isKnockoutTie
    ? `Current score: ${fixture.team1Name} ${score1} – ${score2} ${fixture.team2Name}. Knockout matches cannot end in a draw — record a tie-breaker point or play extra time before completing.`
    : `Summary: ${fixture.team1Name} ${score1} – ${score2} ${fixture.team2Name} (${winnerPreview}). Breakdown: Raid ${ls.r1}-${ls.r2}, Tackle ${ls.d1}-${ls.d2}, All-Out ${ls.a1}-${ls.a2}, Extra ${ls.e1}-${ls.e2}. ${
        fixture.format === "knockout" && fixture.nextFixtureId
          ? "Winner will advance automatically in the Knockout Bracket."
          : "Points Table standings will update automatically."
      }`;

  const undoStack = fixture.liveState?.undoStack ?? [];
  const latestUndo = undoStack[undoStack.length - 1] ?? null;
  const latestEvent = fixture.liveState?.events[fixture.liveState.events.length - 1] ?? null;
  const isLatestEventWithoutSnapshot =
    Boolean(latestEvent) &&
    (latestEvent?.type === "clear_team" ||
      latestEvent?.type === "match_reopen" ||
      latestEvent?.type === "match_start") &&
    Boolean(!latestUndo || (latestEvent && latestEvent.timestampMs >= latestUndo.timestampMs));
  const isUnsafeUndo = !latestUndo || isLatestEventWithoutSnapshot;

  return (
    <div className="live-page-stack">
      <section className="card live-match-selector-bar">
        <div className="live-match-selector-inner">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Radio size={18} color="var(--accent-primary)" />
            <strong>Match Console</strong>
          </div>
          <select
            aria-label="Select match for Live Console"
            className="live-match-select"
            value={fixture.id}
            onChange={(e) => {
              setLiveError(null);
              setTimerAlert(null);
              onSelectFixtureId(e.target.value);
            }}
          >
            {playableFixtures.map((f) => (
              <option key={f.id} value={f.id}>
                [{f.status === "Upcoming" ? "Scheduled" : f.status}] {f.roundLabel}: {f.team1Name} vs {f.team2Name}
              </option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => onNavigate("fixtures")}>
            All Fixtures
          </button>
        </div>
      </section>

      {liveError ? (
        <StateBanner tone="error" message={liveError} onDismiss={() => setLiveError(null)} />
      ) : null}

      {timerAlert ? (
        <StateBanner tone="info" message={timerAlert} onDismiss={() => setTimerAlert(null)} />
      ) : null}

      <LiveScoreboardHeader
        workspace={workspace}
        fixture={fixture}
        nowMs={nowMs}
        autoPauseOnTabHide={autoPauseOnTabHide}
        onToggleAutoPauseOnTabHide={setAutoPauseOnTabHide}
        onStartMatch={handleStartMatch}
        onConfigureTimers={(h, b, r) =>
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: setMatchDuration(fix.timer, h, b, r)
          }))
        }
        onStartHalf={() => {
          setTimerAlert(null);
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: startHalfTimer(fix.timer, now)
          }));
        }}
        onPauseHalf={() => {
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: pauseHalfTimer(fix.timer, now)
          }));
        }}
        onResumeHalf={() => {
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: resumeHalfTimer(fix.timer, now)
          }));
        }}
        onResetHalf={() => {
          if (fixture.timer.status === "running" || fixture.timer.remainingSec < fixture.timer.halfDurationSec) {
            setConfirmResetHalfOpen(true);
            return;
          }
          setTimerAlert(null);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: resetHalfTimer(fix.timer)
          }));
        }}
        onAddExtraMinute={() => {
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: addExtraMinutes(fix.timer, 1, now)
          }));
        }}
        onStartBreak={() => {
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: startBreakTimer(
              fix.timer,
              fix.timer.breakDurationSec || 300,
              "Half-Time Break",
              "half2",
              now
            )
          }));
        }}
        onFinishBreak={() => {
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: finishBreakTimer(fix.timer, now)
          }));
        }}
        onStartRaidClock={() => {
          setTimerAlert(null);
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: startRaidTimer(fix.timer, now)
          }));
        }}
        onPauseRaidClock={() => {
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: pauseRaidTimer(fix.timer, now)
          }));
        }}
        onResumeRaidClock={() => {
          const now = Date.now();
          setNowMs(now);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: resumeRaidTimer(fix.timer, now)
          }));
        }}
        onResetRaidClock={() => {
          setTimerAlert(null);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: resetRaidTimer(fix.timer)
          }));
        }}
        onRequestMatchRulesSync={() => {
          setRulesSyncOperator("");
          setRulesSyncReason("");
          setRulesSyncError(null);
          setRulesSyncOpen(true);
        }}
      />

      {fixture.status !== "Upcoming" && fixture.liveState ? (
        <div className="live-workbench-grid">
          <div className="live-workbench-main">
            <LiveScoringControls
              fixture={fixture}
              nowMs={nowMs}
              playerRoles={playerRoles}
              tournamentSettings={workspace.settings}
              onChangeSelection={(updates) =>
                runFixtureTransform(fixture.id, (fix) => setLiveMatchSelection(fix, updates))
              }
              onRecordRaidSuccess={(params) => {
                const now = Date.now();
                runFixtureTransform(
                  fixture.id,
                  (fix) => executeSuccessfulRaid(fix, { ...params, nowMs: now }).fixture
                );
              }}
              onRecordBonusPoint={(side, raiderId, bonusOverride) => {
                const now = Date.now();
                runFixtureTransform(
                  fixture.id,
                  (fix) =>
                    executeBonusPoint(fix, side, raiderId, now, { bonusOverride }).fixture
                );
              }}
              onRecordEmptyRaid={(side) => {
                const now = Date.now();
                runFixtureTransform(
                  fixture.id,
                  (fix) => executeEmptyRaid(fix, side, now).fixture
                );
              }}
              onRecordDoOrDieFail={(side, raiderId) => {
                const now = Date.now();
                runFixtureTransform(
                  fixture.id,
                  (fix) => executeDoOrDieFail(fix, side, raiderId, now).fixture
                );
              }}
              onRecordTackle={(params) => {
                const now = Date.now();
                runFixtureTransform(
                  fixture.id,
                  (fix) => executeTackleOut(fix, { ...params, nowMs: now }).fixture
                );
              }}
              onRecordAllOut={(scoringSide) => {
                const now = Date.now();
                runFixtureTransform(fixture.id, (fix) => executeAllOut(fix, scoringSide, now));
              }}
              onRecordExtraPoint={(side, delta, reason) => {
                const now = Date.now();
                runFixtureTransform(fixture.id, (fix) =>
                  executeExtraOrPenaltyPoint(fix, side, delta, reason, now)
                );
              }}
              onUseTeamTimeout={(side) => {
                const now = Date.now();
                setNowMs(now);
                runFixtureTransform(fixture.id, (fix) => executeTeamTimeout(fix, side, now));
              }}
              onUseOfficialTimeout={() => {
                const now = Date.now();
                setNowMs(now);
                runFixtureTransform(fixture.id, (fix) => executeOfficialTimeout(fix, now));
              }}
              onRequestUndo={() => setConfirmUndoOpen(true)}
            />
          </div>

          <div className="live-workbench-side">
            <LiveMatchTimeline fixture={fixture} onRequestUndo={() => setConfirmUndoOpen(true)} />
          </div>
        </div>
      ) : (
        <LiveScoringControls
          fixture={fixture}
          nowMs={nowMs}
          playerRoles={playerRoles}
          tournamentSettings={workspace.settings}
          onChangeSelection={(updates) =>
            runFixtureTransform(fixture.id, (fix) => setLiveMatchSelection(fix, updates))
          }
          onRecordRaidSuccess={(params) => {
            const now = Date.now();
            runFixtureTransform(
              fixture.id,
              (fix) => executeSuccessfulRaid(fix, { ...params, nowMs: now }).fixture
            );
          }}
          onRecordBonusPoint={(side, raiderId, bonusOverride) => {
            const now = Date.now();
            runFixtureTransform(
              fixture.id,
              (fix) => executeBonusPoint(fix, side, raiderId, now, { bonusOverride }).fixture
            );
          }}
          onRecordEmptyRaid={(side) => {
            const now = Date.now();
            runFixtureTransform(
              fixture.id,
              (fix) => executeEmptyRaid(fix, side, now).fixture
            );
          }}
          onRecordDoOrDieFail={(side, raiderId) => {
            const now = Date.now();
            runFixtureTransform(
              fixture.id,
              (fix) => executeDoOrDieFail(fix, side, raiderId, now).fixture
            );
          }}
          onRecordTackle={(params) => {
            const now = Date.now();
            runFixtureTransform(
              fixture.id,
              (fix) => executeTackleOut(fix, { ...params, nowMs: now }).fixture
            );
          }}
          onRecordAllOut={(scoringSide) => {
            const now = Date.now();
            runFixtureTransform(fixture.id, (fix) => executeAllOut(fix, scoringSide, now));
          }}
          onRecordExtraPoint={(side, delta, reason) => {
            const now = Date.now();
            runFixtureTransform(fixture.id, (fix) =>
              executeExtraOrPenaltyPoint(fix, side, delta, reason, now)
            );
          }}
          onUseTeamTimeout={(side) => {
            const now = Date.now();
            setNowMs(now);
            runFixtureTransform(fixture.id, (fix) => executeTeamTimeout(fix, side, now));
          }}
          onUseOfficialTimeout={() => {
            const now = Date.now();
            setNowMs(now);
            runFixtureTransform(fixture.id, (fix) => executeOfficialTimeout(fix, now));
          }}
          onRequestUndo={() => setConfirmUndoOpen(true)}
        />
      )}

      <LiveRosterAndEvents
        fixture={fixture}
        nowMs={nowMs}
        playerRoles={playerRoles}
        onSelectPlayerForConsole={(side, playerId) => {
          if (fixture.status !== "Live" || !fixture.liveState) return;
          const raidingSide = fixture.liveState.raidingTeamSide ?? 1;
          runFixtureTransform(fixture.id, (fix) =>
            setLiveMatchSelection(
              fix,
              side === raidingSide ? { activeRaiderId: playerId } : { activeDefenderId: playerId }
            )
          );
        }}
        onSubstitute={(side, outId, inId) => {
          const now = Date.now();
          runFixtureTransform(fixture.id, (fix) =>
            executeSubstitution(fix, side, outId, inId, now)
          );
        }}
        onRequestCard={(side, player, cardType) => {
          setPendingCard({
            teamSide: side,
            playerId: player.playerId,
            playerName: player.name,
            jnum: player.jnum,
            cardType,
            currentCards: player.cards
          });
        }}
        onRequestClearTeam={(side) => setConfirmClearTeamSide(side)}
        onRequestCompleteMatch={() => setConfirmCompleteOpen(true)}
        onRequestReopenMatch={() => setConfirmReopenOpen(true)}
      />

      <ConfirmModal
        open={confirmCompleteOpen}
        title={isKnockoutTie ? "Knockout Match Cannot End Tied" : "End & Complete Match?"}
        message={completeSummaryMessage}
        confirmLabel={isKnockoutTie ? "Try Complete Anyway" : "Yes, Complete Match"}
        onConfirm={handleCompleteConfirmed}
        onCancel={() => setConfirmCompleteOpen(false)}
      />

      <ConfirmModal
        open={confirmReopenOpen}
        title="Reopen Completed Match?"
        message={`Reopen "${fixture.team1Name} vs ${fixture.team2Name}" for live edits? Any unstarted downstream knockout slot fed by this match will be reset to TBD.`}
        confirmLabel="Yes, Reopen Match"
        onConfirm={handleReopenConfirmed}
        onCancel={() => setConfirmReopenOpen(false)}
      />

      <ConfirmModal
        open={confirmUndoOpen}
        title={isUnsafeUndo ? "Action Cannot Be Safely Undone Directly" : "Undo Last Live Action?"}
        message={
          isUnsafeUndo
            ? latestUndo
              ? `The latest event ("${latestEvent?.type ?? "reset"}") does not support direct snapshot rollback (for example Reset Team or Match Start/Reopen). Confirming will undo the earlier snapshot "${latestUndo.label}", which may override changes since then.`
              : `There are no safe rollback snapshots available for the recorded events (${latestEvent?.type ?? "match state"}). Use Reset Team or adjust scores explicitly.`
            : `Revert "${latestUndo!.label}" and restore exact pre-action scores, player statistics, and revival queues? (Match & raid clocks remain independent.)`
        }
        confirmLabel={
          isUnsafeUndo
            ? latestUndo
              ? "Undo Earlier Snapshot Anyway"
              : "Close Notice"
            : "Yes, Undo Action"
        }
        danger={Boolean(latestUndo)}
        onConfirm={latestUndo ? handleUndoConfirmed : () => setConfirmUndoOpen(false)}
        onCancel={() => setConfirmUndoOpen(false)}
      />

      <ConfirmModal
        open={Boolean(pendingCard)}
        title={
          pendingCard
            ? `Issue ${pendingCard.cardType.toUpperCase()} Card?`
            : "Issue Card?"
        }
        message={
          pendingCard
            ? `Apply ${pendingCard.cardType.toUpperCase()} Card to #${pendingCard.jnum} ${pendingCard.playerName}? Current cards: G:${pendingCard.currentCards.green} / Y:${pendingCard.currentCards.yellow} / R:${pendingCard.currentCards.red}. ${
                pendingCard.cardType === "green"
                  ? "Green Card logs an official warning."
                  : pendingCard.cardType === "yellow"
                    ? "Yellow Card imposes a 2-minute active suspension."
                    : "Red Card ejects the player for the remainder of the match and excludes them from revivals."
              }`
            : ""
        }
        confirmLabel={
          pendingCard
            ? `Confirm ${pendingCard.cardType.charAt(0).toUpperCase() + pendingCard.cardType.slice(1)} Card`
            : "Confirm Card"
        }
        danger={pendingCard?.cardType === "red"}
        onConfirm={handleCardConfirmed}
        onCancel={() => setPendingCard(null)}
      />

      <ConfirmModal
        open={confirmResetHalfOpen}
        title="Reset Half Clock?"
        message={`Reset Half ${fixture.timer.half} clock back to ${Math.round(fixture.timer.halfDurationSec / 60)} minutes? Match score and player stats will remain intact.`}
        confirmLabel="Yes, Reset Half"
        danger
        onConfirm={() => {
          setConfirmResetHalfOpen(false);
          setTimerAlert(null);
          runFixtureTransform(fixture.id, (fix) => ({
            ...fix,
            timer: resetHalfTimer(fix.timer)
          }));
        }}
        onCancel={() => setConfirmResetHalfOpen(false)}
      />

      <ConfirmModal
        open={Boolean(confirmClearTeamSide)}
        title="Reset Team Live Data?"
        message={
          confirmClearTeamSide
            ? `Reset all live points and player match stats for ${confirmClearTeamSide === 1 ? fixture.team1Name : fixture.team2Name} in this match?`
            : ""
        }
        confirmLabel="Reset Team Stats"
        danger
        onConfirm={handleClearTeamConfirmed}
        onCancel={() => setConfirmClearTeamSide(null)}
      />

      {rulesSyncOpen ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sync-rules-modal-title"
          data-testid="sync-match-rules-modal"
        >
          <div className="modal-panel modal-shell">
            <div className="modal-header">
              <h2 id="sync-rules-modal-title" style={{ fontSize: 18, fontWeight: 800 }}>
                Authorize Match-Level Rules Update
              </h2>
              <button
                type="button"
                className="btn"
                aria-label="Close modal"
                onClick={() => setRulesSyncOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                Applying updated Tournament Settings rules to this live match updates its snapshotted ruleset (such as bonus minimum defenders, Do-or-Die threshold, and point values) and writes an audit entry in the match timeline without changing past scored points.
              </p>
              <div className="form-field">
                <label className="form-label" htmlFor="sync-rules-operator">Authorized Operator Name *</label>
                <input
                  id="sync-rules-operator"
                  data-testid="sync-rules-operator-input"
                  type="text"
                  className="form-input"
                  placeholder="Match referee / official name"
                  value={rulesSyncOperator}
                  onChange={(e) => {
                    setRulesSyncOperator(e.target.value);
                    setRulesSyncError(null);
                  }}
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="sync-rules-reason">Audit Reason *</label>
                <input
                  id="sync-rules-reason"
                  data-testid="sync-rules-reason-input"
                  type="text"
                  className="form-input"
                  placeholder="Reason for updating running match rules"
                  value={rulesSyncReason}
                  onChange={(e) => {
                    setRulesSyncReason(e.target.value);
                    setRulesSyncError(null);
                  }}
                />
              </div>
              {rulesSyncError ? <span className="field-error" role="alert">{rulesSyncError}</span> : null}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setRulesSyncOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                data-testid="confirm-sync-match-rules-btn"
                onClick={() => {
                  if (!rulesSyncOperator.trim() || !rulesSyncReason.trim()) {
                    setRulesSyncError("Operator name and audit reason are required.");
                    return;
                  }
                  const now = Date.now();
                  const updatedRules = getTournamentRules(workspace.settings);
                  setRulesSyncOpen(false);
                  runFixtureTransform(
                    fixture.id,
                    (fix) => updateMatchRulesSnapshot(fix, updatedRules, rulesSyncOperator, rulesSyncReason, now),
                    "Match rules updated"
                  );
                }}
              >
                Confirm &amp; Update Match Rules
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
