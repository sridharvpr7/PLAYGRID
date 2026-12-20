import { CheckCircle2, RotateCcw, Users } from "lucide-react";
import type { CardType, Fixture, MatchPlayerStat } from "../../domain/models.ts";
import { getLiveScoreTotals } from "../../domain/scoringEngine.ts";
import { isPlayerSuspended } from "../../domain/timerEngine.ts";
import { PlayerAvatar } from "../../components/index.ts";
import type { PlayerRoleInfo } from "./liveRoleLookup.ts";
import { LiveTeamActionsPanel } from "./LiveTeamActionsPanel.tsx";

export interface LiveRosterAndEventsProps {
  fixture: Fixture;
  nowMs: number;
  playerRoles: Map<string, PlayerRoleInfo>;
  onSelectPlayerForConsole: (teamSide: 1 | 2, playerId: string) => void;
  onSubstitute: (teamSide: 1 | 2, outPlayerId: string, inPlayerId: string) => void;
  onRequestCard: (teamSide: 1 | 2, player: MatchPlayerStat, cardType: CardType) => void;
  onRequestClearTeam: (teamSide: 1 | 2) => void;
  onRequestCompleteMatch: () => void;
  onRequestReopenMatch: () => void;
}

interface RosterGroupProps {
  title: string;
  players: MatchPlayerStat[];
  teamSide: 1 | 2;
  outQueue: string[];
  nowMs: number;
  selectedId: string | null | undefined;
  playerRoles: Map<string, PlayerRoleInfo>;
  onSelectPlayer: (teamSide: 1 | 2, playerId: string) => void;
}

function PlayerRosterGroup({
  title,
  players,
  teamSide,
  outQueue,
  nowMs,
  selectedId,
  playerRoles,
  onSelectPlayer
}: RosterGroupProps) {
  if (players.length === 0) return null;

  const getPlayerStatusBadge = (p: MatchPlayerStat) => {
    if (p.disqualified) {
      return <span className="badge danger">DISQUALIFIED</span>;
    }
    if (p.cards.red > 0) {
      return <span className="badge danger">Red Ejected</span>;
    }
    if (isPlayerSuspended(p.suspendedUntilMs, nowMs)) {
      const remSec = Math.ceil(((p.suspendedUntilMs ?? nowMs) - nowMs) / 1000);
      return <span className="badge warning">Suspended {remSec}s</span>;
    }
    if (p.out) {
      const qIdx = outQueue.indexOf(p.playerId);
      return <span className="badge danger">Out{qIdx >= 0 ? ` (#${qIdx + 1})` : ""}</span>;
    }
    if (p.onCourt) {
      return <span className="badge success">On Court</span>;
    }
    return <span className="badge">Substitute</span>;
  };

  return (
    <div className="live-roster-group">
      <div className="live-roster-group-title">{title}</div>
      <div className="live-roster-group-list">
        {players.map((p) => {
          const role = playerRoles.get(p.playerId);
          const isSelected = p.playerId === selectedId;
          const selectable =
            p.onCourt && !p.out && !p.disqualified && p.cards.red === 0 && !isPlayerSuspended(p.suspendedUntilMs, nowMs);
          return (
            <div
              key={p.playerId}
              className={`player-live-row ${p.out || p.cards.red > 0 || p.disqualified ? "is-out" : ""} ${isSelected ? "is-selected" : ""}`}
              data-testid={`live-player-row-${p.playerId}`}
              onClick={() => {
                if (selectable) onSelectPlayer(teamSide, p.playerId);
              }}
              style={{ cursor: selectable ? "pointer" : "default" }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <PlayerAvatar
                  name={p.name}
                  jnum={p.jnum}
                  photoDataUrl={role?.photoDataUrl}
                  size="sm"
                />
                <strong>
                  #{p.jnum} {p.name}
                </strong>
                {role?.captain ? <span className="player-role-pill">C</span> : null}
                {role?.vicecaptain ? <span className="player-role-pill">VC</span> : null}
                {getPlayerStatusBadge(p)}
                {p.cards.green > 0 ? <span className="badge success">G:{p.cards.green}</span> : null}
                {p.cards.yellow > 0 ? <span className="badge warning">Y:{p.cards.yellow}</span> : null}
              </div>
              <div className="live-player-stats">
                R:{p.raidPoints} · D:{p.defencePoints} · Tot:{p.totalPoints}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface TeamRosterCardProps {
  fixture: Fixture;
  teamSide: 1 | 2;
  teamName: string;
  nowMs: number;
  disabled: boolean;
  playerRoles: Map<string, PlayerRoleInfo>;
  onSelectPlayerForConsole: (teamSide: 1 | 2, playerId: string) => void;
  onRequestClearTeam: (teamSide: 1 | 2) => void;
}

function TeamRosterCard({
  fixture,
  teamSide,
  teamName,
  nowMs,
  disabled,
  playerRoles,
  onSelectPlayerForConsole,
  onRequestClearTeam
}: TeamRosterCardProps) {
  const state = fixture.liveState!;
  const players = Object.values(state.playerStats).filter((p) => p.teamSide === teamSide);
  const outQueue = teamSide === 1 ? state.team1OutQueue : state.team2OutQueue;
  const raidingSide = state.raidingTeamSide ?? 1;
  const selectedId = raidingSide === teamSide ? state.activeRaiderId : state.activeDefenderId;

  const activeCourt = players.filter(
    (p) => p.onCourt && !p.out && !p.disqualified && p.cards.red === 0 && !isPlayerSuspended(p.suspendedUntilMs, nowMs)
  );
  const substitutes = players.filter(
    (p) => !p.onCourt && !p.out && !p.disqualified && p.cards.red === 0 && !isPlayerSuspended(p.suspendedUntilMs, nowMs)
  );
  const unavailable = players.filter(
    (p) => p.out || p.disqualified || p.cards.red > 0 || isPlayerSuspended(p.suspendedUntilMs, nowMs)
  );

  return (
    <section
      className="card"
      style={{ display: "flex", flexDirection: "column", gap: 12 }}
      data-testid={`live-roster-team${teamSide}`}
    >
      <div className="section-header" style={{ marginBottom: 0 }}>
        <div>
          <h3 className="section-heading">
            <Users size={17} color="var(--accent-info)" />
            {teamName}
          </h3>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
            Court: {activeCourt.length} · Substitutes: {substitutes.length} · Out/Susp: {unavailable.length}
          </div>
        </div>
        <button
          type="button"
          className="btn danger"
          style={{ padding: "5px 10px", minHeight: 30, fontSize: 12 }}
          disabled={disabled}
          onClick={() => onRequestClearTeam(teamSide)}
        >
          <RotateCcw size={12} />
          Reset Team
        </button>
      </div>

      {players.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>
          No players registered in this team squad.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <PlayerRosterGroup
            title={`Active Court (${activeCourt.length})`}
            players={activeCourt}
            teamSide={teamSide}
            outQueue={outQueue}
            nowMs={nowMs}
            selectedId={selectedId}
            playerRoles={playerRoles}
            onSelectPlayer={onSelectPlayerForConsole}
          />
          <PlayerRosterGroup
            title={`Substitutes / Bench (${substitutes.length})`}
            players={substitutes}
            teamSide={teamSide}
            outQueue={outQueue}
            nowMs={nowMs}
            selectedId={selectedId}
            playerRoles={playerRoles}
            onSelectPlayer={onSelectPlayerForConsole}
          />
          <PlayerRosterGroup
            title={`Out / Suspended / Red-Carded / DQ (${unavailable.length})`}
            players={unavailable}
            teamSide={teamSide}
            outQueue={outQueue}
            nowMs={nowMs}
            selectedId={selectedId}
            playerRoles={playerRoles}
            onSelectPlayer={onSelectPlayerForConsole}
          />
        </div>
      )}
    </section>
  );
}

export function LiveRosterAndEvents({
  fixture,
  nowMs,
  playerRoles,
  onSelectPlayerForConsole,
  onSubstitute,
  onRequestCard,
  onRequestClearTeam,
  onRequestCompleteMatch,
  onRequestReopenMatch
}: LiveRosterAndEventsProps) {
  const liveState = fixture.liveState;
  if (!liveState) return null;

  const isCompleted = fixture.status === "Completed";
  const disabled = fixture.status !== "Live";
  const { score1, score2 } = getLiveScoreTotals(fixture);
  const isKnockoutTie = fixture.format === "knockout" && score1 === score2;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <LiveTeamActionsPanel
        fixture={fixture}
        nowMs={nowMs}
        disabled={disabled}
        playerRoles={playerRoles}
        onSubstitute={onSubstitute}
        onRequestCard={onRequestCard}
      />

      <div className="roster-split">
        <TeamRosterCard
          fixture={fixture}
          teamSide={1}
          teamName={fixture.team1Name}
          nowMs={nowMs}
          disabled={disabled}
          playerRoles={playerRoles}
          onSelectPlayerForConsole={onSelectPlayerForConsole}
          onRequestClearTeam={onRequestClearTeam}
        />
        <TeamRosterCard
          fixture={fixture}
          teamSide={2}
          teamName={fixture.team2Name}
          nowMs={nowMs}
          disabled={disabled}
          playerRoles={playerRoles}
          onSelectPlayerForConsole={onSelectPlayerForConsole}
          onRequestClearTeam={onRequestClearTeam}
        />
      </div>

      {/* Clearly Separated Match Completion Zone */}
      <section className="card live-completion-card" aria-label="Match Completion">
        <div className="live-completion-inner">
          <div>
            <h3 className="section-heading">
              <CheckCircle2 size={18} color="var(--accent-success)" />
              Match Completion &amp; Standings Finalization
            </h3>
            <p className="live-workflow-hint" style={{ marginTop: 4 }}>
              Current Tally: <strong>{fixture.team1Name} {score1}</strong> vs{" "}
              <strong>{score2} {fixture.team2Name}</strong> · Confirmation summary shown before finalizing Points Table / Knockout Bracket.
            </p>
            {isKnockoutTie && !isCompleted ? (
              <p className="field-error" style={{ marginTop: 6 }}>
                Knockout matches cannot end in a tie. Play extra time or award a tie-breaker point before completing.
              </p>
            ) : null}
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {fixture.status === "Live" ? (
              <button
                type="button"
                className="btn primary"
                data-testid="complete-match-btn"
                onClick={onRequestCompleteMatch}
              >
                <CheckCircle2 size={15} />
                End Match
              </button>
            ) : null}

            {isCompleted ? (
              <button
                type="button"
                className="btn"
                data-testid="reopen-match-btn"
                onClick={onRequestReopenMatch}
              >
                <RotateCcw size={15} />
                Reopen Match
              </button>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
