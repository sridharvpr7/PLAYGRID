import { useState } from "react";
import { ArrowLeftRight, CheckCircle2, CreditCard } from "lucide-react";
import type { CardType, Fixture, MatchPlayerStat } from "../../domain/models.ts";
import { getMatchRules } from "../../domain/rulesConfig.ts";
import { isPlayerSuspended } from "../../domain/timerEngine.ts";
import { PlayerAvatar } from "../../components/index.ts";
import type { PlayerRoleInfo } from "./liveRoleLookup.ts";

export interface LiveTeamActionsPanelProps {
  fixture: Fixture;
  nowMs: number;
  disabled: boolean;
  playerRoles: Map<string, PlayerRoleInfo>;
  onSubstitute: (teamSide: 1 | 2, outPlayerId: string, inPlayerId: string) => void;
  onRequestCard: (teamSide: 1 | 2, player: MatchPlayerStat, cardType: CardType) => void;
}

function formatRoleSuffix(role: PlayerRoleInfo | undefined): string {
  if (role?.captain) return " (C)";
  if (role?.vicecaptain) return " (VC)";
  return "";
}

function describeCardStatus(player: MatchPlayerStat | null, nowMs: number): string {
  if (!player) return "Select a player to inspect card status";
  const parts: string[] = [];
  if (player.cards.red > 0) parts.push(`Red Card (${player.cards.red}) · Ejected`);
  if (player.cards.yellow > 0) {
    if (isPlayerSuspended(player.suspendedUntilMs, nowMs)) {
      const rem = Math.ceil(((player.suspendedUntilMs ?? nowMs) - nowMs) / 1000);
      parts.push(`Yellow (${player.cards.yellow}) · Suspended ${rem}s`);
    } else {
      parts.push(`Yellow (${player.cards.yellow})`);
    }
  }
  if (player.cards.green > 0) parts.push(`Green (${player.cards.green})`);
  return parts.length > 0 ? parts.join(" · ") : "Clean (0 cards)";
}

export function LiveTeamActionsPanel({
  fixture,
  nowMs,
  disabled,
  playerRoles,
  onSubstitute,
  onRequestCard
}: LiveTeamActionsPanelProps) {
  const liveState = fixture.liveState;
  const [subSide, setSubSide] = useState<1 | 2>(1);
  const [subOutId, setSubOutId] = useState("");
  const [subInId, setSubInId] = useState("");

  const [cardSide, setCardSide] = useState<1 | 2>(1);
  const [cardPlayerId, setCardPlayerId] = useState("");

  if (!liveState) return null;

  const allPlayers = Object.values(liveState.playerStats);

  // Guided Substitution lists
  const subPlayers = allPlayers.filter((p) => p.teamSide === subSide);
  const onCourtEligible = subPlayers.filter(
    (p) => p.onCourt && !p.out && !p.disqualified && p.cards.red === 0 && !isPlayerSuspended(p.suspendedUntilMs, nowMs)
  );
  const benchEligible = subPlayers.filter(
    (p) => !p.onCourt && !p.out && !p.disqualified && p.cards.red === 0 && !isPlayerSuspended(p.suspendedUntilMs, nowMs)
  );

  const selectedOutPlayer =
    onCourtEligible.find((p) => p.playerId === subOutId) ?? onCourtEligible[0] ?? null;
  const selectedInPlayer =
    benchEligible.find((p) => p.playerId === subInId) ?? benchEligible[0] ?? null;

  const subValid = Boolean(!disabled && selectedOutPlayer && selectedInPlayer);

  // Card Management lists
  const cardTeamPlayers = allPlayers.filter((p) => p.teamSide === cardSide);
  const selectedCardPlayer =
    cardTeamPlayers.find((p) => p.playerId === cardPlayerId) ?? cardTeamPlayers[0] ?? null;
  const subTeamName = subSide === 1 ? fixture.team1Name : fixture.team2Name;
  const cardsDisabled = disabled || !getMatchRules(fixture).enableCards;

  return (
    <div className="live-operations-grid">
      {/* Guided Substitution Workflow */}
      <section className="card team-action-subcard" aria-label="Substitution Manager">
        <div className="subcard-title">
          <span className="section-heading" style={{ fontSize: 15 }}>
            <ArrowLeftRight size={16} color="var(--accent-primary)" />
            Substitution Workflow
          </span>
          <span className="badge">
            Court {onCourtEligible.length} · Bench {benchEligible.length}
          </span>
        </div>

        <div className="live-step-group">
          <span className="live-step-label">1. Select Team</span>
          <div className="live-raiding-switcher" role="group" aria-label="Substitution Team">
            <button
              type="button"
              disabled={disabled}
              className={`live-side-pill ${subSide === 1 ? "active" : ""}`}
              onClick={() => {
                setSubSide(1);
                setSubOutId("");
                setSubInId("");
              }}
            >
              {fixture.team1Name}
            </button>
            <button
              type="button"
              disabled={disabled}
              className={`live-side-pill ${subSide === 2 ? "active" : ""}`}
              onClick={() => {
                setSubSide(2);
                setSubOutId("");
                setSubInId("");
              }}
            >
              {fixture.team2Name}
            </button>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="guided-sub-out">2. Outgoing Court Player</label>
            <select
              id="guided-sub-out"
              disabled={disabled || onCourtEligible.length === 0}
              value={selectedOutPlayer?.playerId ?? ""}
              onChange={(e) => setSubOutId(e.target.value)}
            >
              {onCourtEligible.length === 0 ? (
                <option value="">No eligible court players</option>
              ) : (
                onCourtEligible.map((p) => (
                  <option key={p.playerId} value={p.playerId}>
                    #{p.jnum} {p.name}
                    {formatRoleSuffix(playerRoles.get(p.playerId))}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="field">
            <label htmlFor="guided-sub-in">3. Incoming Bench Player</label>
            <select
              id="guided-sub-in"
              disabled={disabled || benchEligible.length === 0}
              value={selectedInPlayer?.playerId ?? ""}
              onChange={(e) => setSubInId(e.target.value)}
            >
              {benchEligible.length === 0 ? (
                <option value="">No eligible bench players</option>
              ) : (
                benchEligible.map((p) => (
                  <option key={p.playerId} value={p.playerId}>
                    #{p.jnum} {p.name}
                    {formatRoleSuffix(playerRoles.get(p.playerId))}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        <div className="live-sub-review" role="status">
          <strong>4. Review:</strong>{" "}
          {selectedOutPlayer && selectedInPlayer ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <PlayerAvatar
                name={selectedOutPlayer.name}
                jnum={selectedOutPlayer.jnum}
                photoDataUrl={playerRoles.get(selectedOutPlayer.playerId)?.photoDataUrl}
                size="xs"
              />
              <span>
                #{selectedOutPlayer.jnum} {selectedOutPlayer.name} (Court) -&gt; Bench
              </span>
              <span>·</span>
              <PlayerAvatar
                name={selectedInPlayer.name}
                jnum={selectedInPlayer.jnum}
                photoDataUrl={playerRoles.get(selectedInPlayer.playerId)?.photoDataUrl}
                size="xs"
              />
              <span>
                #{selectedInPlayer.jnum} {selectedInPlayer.name} (Bench) -&gt; Court ({subTeamName})
              </span>
            </span>
          ) : (
            <span style={{ color: "var(--text-secondary)" }}>
              Requires both an eligible court player and an eligible bench substitute.
            </span>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            className="btn primary"
            data-testid={`sub-btn-team${subSide}`}
            disabled={!subValid}
            onClick={() => {
              if (!selectedOutPlayer || !selectedInPlayer) return;
              onSubstitute(subSide, selectedOutPlayer.playerId, selectedInPlayer.playerId);
              setSubOutId("");
              setSubInId("");
            }}
          >
            <CheckCircle2 size={14} />
            5. Confirm Substitution
          </button>
        </div>
      </section>

      {/* Discipline / Card Management */}
      <section className="card team-action-subcard" aria-label="Card & Discipline Management">
        <div className="subcard-title">
          <span className="section-heading" style={{ fontSize: 15 }}>
            <CreditCard size={16} color="var(--accent-gold)" />
            Card Management
          </span>
          <span className="badge">Confirmation Required</span>
        </div>

        <div className="live-step-group">
          <span className="live-step-label">1. Select Team &amp; Player</span>
          <div className="live-raiding-switcher" role="group" aria-label="Card Team">
            <button
              type="button"
              disabled={disabled}
              className={`live-side-pill ${cardSide === 1 ? "active" : ""}`}
              onClick={() => {
                setCardSide(1);
                setCardPlayerId("");
              }}
            >
              {fixture.team1Name}
            </button>
            <button
              type="button"
              disabled={disabled}
              className={`live-side-pill ${cardSide === 2 ? "active" : ""}`}
              onClick={() => {
                setCardSide(2);
                setCardPlayerId("");
              }}
            >
              {fixture.team2Name}
            </button>
          </div>
        </div>

        <div className="field">
          <label htmlFor="guided-card-player">Player</label>
          <select
            id="guided-card-player"
            disabled={disabled || cardTeamPlayers.length === 0}
            value={selectedCardPlayer?.playerId ?? ""}
            onChange={(e) => setCardPlayerId(e.target.value)}
          >
            {cardTeamPlayers.length === 0 ? (
              <option value="">No players registered</option>
            ) : (
              cardTeamPlayers.map((p) => (
                <option key={p.playerId} value={p.playerId}>
                  #{p.jnum} {p.name}
                  {formatRoleSuffix(playerRoles.get(p.playerId))}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="live-card-status-box">
          {selectedCardPlayer ? (
            <PlayerAvatar
              name={selectedCardPlayer.name}
              jnum={selectedCardPlayer.jnum}
              photoDataUrl={playerRoles.get(selectedCardPlayer.playerId)?.photoDataUrl}
              size="xs"
            />
          ) : null}
          <span className="live-step-label">Current Card Status:</span>
          <span>{describeCardStatus(selectedCardPlayer, nowMs)}</span>
        </div>

        <div className="live-card-buttons-row">
          <button
            type="button"
            className="btn defence-btn"
            data-testid="give-card-green-btn"
            disabled={cardsDisabled || !selectedCardPlayer}
            onClick={() => selectedCardPlayer && onRequestCard(cardSide, selectedCardPlayer, "green")}
          >
            Green Card (Warn)
          </button>
          <button
            type="button"
            className="btn bonus-btn"
            data-testid="give-card-yellow-btn"
            disabled={cardsDisabled || !selectedCardPlayer}
            onClick={() => selectedCardPlayer && onRequestCard(cardSide, selectedCardPlayer, "yellow")}
          >
            Yellow Card ({getMatchRules(fixture).yellowCardSuspensionSec}s Susp)
          </button>
          <button
            type="button"
            className="btn penalty-btn"
            data-testid="give-card-red-btn"
            disabled={cardsDisabled || !selectedCardPlayer}
            onClick={() => selectedCardPlayer && onRequestCard(cardSide, selectedCardPlayer, "red")}
          >
            Red Card (Eject)
          </button>
        </div>
      </section>
    </div>
  );
}
