import { History, RotateCcw } from "lucide-react";
import type { Fixture, MatchEvent } from "../../domain/models.ts";

export interface LiveMatchTimelineProps {
  fixture: Fixture;
  onRequestUndo: () => void;
}

interface DescribedEvent {
  typeLabel: string;
  teamLabel: string;
  playerLabel: string;
  pointsBadge: string | null;
  summary: string;
}

function describeEvent(ev: MatchEvent, fixture: Fixture): DescribedEvent {
  const state = fixture.liveState;
  const teamLabel =
    ev.teamSide === 1 ? fixture.team1Name : ev.teamSide === 2 ? fixture.team2Name : "Match";
  const player = ev.playerId && state ? state.playerStats[ev.playerId] : undefined;
  const playerLabel = player ? `#${player.jnum} ${player.name}` : "";
  const pts = ev.delta !== undefined && ev.delta !== 0
    ? ev.delta > 0
      ? `+${ev.delta}`
      : String(ev.delta)
    : null;

  switch (ev.type) {
    case "match_start":
      return { typeLabel: "Match", teamLabel: "Officials", playerLabel: "", pointsBadge: null, summary: "Match started Live" };
    case "match_complete":
      return { typeLabel: "Match", teamLabel: "Officials", playerLabel: "", pointsBadge: null, summary: "Match Completed" };
    case "match_reopen":
      return { typeLabel: "Match", teamLabel: "Officials", playerLabel: "", pointsBadge: null, summary: "Match Reopened" };
    case "raid_point":
      if (ev.note === "player_out") {
        return {
          typeLabel: "Out",
          teamLabel,
          playerLabel,
          pointsBadge: null,
          summary: `${playerLabel || "Player"} marked Out`
        };
      }
      return {
        typeLabel: "Raid",
        teamLabel,
        playerLabel,
        pointsBadge: pts,
        summary: `${teamLabel} Raid Point${playerLabel ? ` · ${playerLabel}` : ""}`
      };
    case "bonus_point":
      return {
        typeLabel: "Bonus",
        teamLabel,
        playerLabel,
        pointsBadge: pts ?? "+1",
        summary: `${teamLabel} Bonus${playerLabel ? ` · ${playerLabel}` : ""}`
      };
    case "defence_point":
      return {
        typeLabel: "Tackle",
        teamLabel,
        playerLabel,
        pointsBadge: pts ?? "+1",
        summary: `${teamLabel} Tackle${playerLabel ? ` · ${playerLabel}` : ""}`
      };
    case "super_tackle":
      return {
        typeLabel: "Super Tackle",
        teamLabel,
        playerLabel,
        pointsBadge: pts ?? "+2",
        summary: `${teamLabel} Super Tackle${playerLabel ? ` · ${playerLabel}` : ""}`
      };
    case "all_out":
      return {
        typeLabel: "All-Out",
        teamLabel,
        playerLabel: "",
        pointsBadge: pts ?? "+2",
        summary: `${teamLabel} All-Out & Revival`
      };
    case "extra_point":
      return {
        typeLabel: "Extra",
        teamLabel,
        playerLabel: "",
        pointsBadge: pts,
        summary: `${teamLabel} Extra / Penalty`
      };
    case "empty_raid":
      return {
        typeLabel: "Empty",
        teamLabel,
        playerLabel: "",
        pointsBadge: null,
        summary: `${teamLabel} Empty Raid`
      };
    case "dod_failed":
      return {
        typeLabel: "Do-or-Die",
        teamLabel,
        playerLabel,
        pointsBadge: "+1 Opp",
        summary: `${teamLabel} Do-or-Die Failed${playerLabel ? ` · ${playerLabel}` : ""}`
      };
    case "revival":
      return {
        typeLabel: "Revival",
        teamLabel,
        playerLabel,
        pointsBadge: null,
        summary: `${teamLabel} Revived ${playerLabel}`
      };
    case "substitution": {
      const outId = ev.note?.startsWith("out:") ? ev.note.slice(4) : "";
      const outP = outId && state ? state.playerStats[outId] : undefined;
      return {
        typeLabel: "Sub",
        teamLabel,
        playerLabel,
        pointsBadge: null,
        summary: `${teamLabel} Sub: ${playerLabel} in for ${outP ? `#${outP.jnum} ${outP.name}` : "Out player"}`
      };
    }
    case "card":
      return {
        typeLabel: `${String(ev.note ?? "").toUpperCase()} Card`,
        teamLabel,
        playerLabel,
        pointsBadge: null,
        summary: `${teamLabel} ${String(ev.note ?? "").toUpperCase()} Card -> ${playerLabel}`
      };
    case "timeout":
      return {
        typeLabel: "Timeout",
        teamLabel: ev.teamSide ? teamLabel : "Officials",
        playerLabel: "",
        pointsBadge: null,
        summary: ev.note || "Timeout"
      };
    case "clear_team":
      return {
        typeLabel: "Reset",
        teamLabel,
        playerLabel: "",
        pointsBadge: null,
        summary: `${teamLabel} live stats reset`
      };
    case "rules_update":
      return {
        typeLabel: "Rules",
        teamLabel: "Officials",
        playerLabel: "",
        pointsBadge: null,
        summary: ev.note || "Live match rules snapshot updated"
      };
    case "operator_override":
      return {
        typeLabel: "Override",
        teamLabel,
        playerLabel,
        pointsBadge: pts,
        summary: ev.note || `Operator override (${teamLabel})`
      };
    default:
      return {
        typeLabel: ev.type,
        teamLabel,
        playerLabel,
        pointsBadge: pts,
        summary: ev.type
      };
  }
}

export function LiveMatchTimeline({ fixture, onRequestUndo }: LiveMatchTimelineProps) {
  const liveState = fixture.liveState;
  if (!liveState) return null;

  const isCompleted = fixture.status === "Completed";
  const undoStack = liveState.undoStack ?? [];
  const latestUndo = undoStack[undoStack.length - 1] ?? null;
  const hasEvents = liveState.events.length > 0;

  return (
    <section
      className="card live-timeline-card"
      aria-label="Match Event Timeline"
      data-testid="live-event-timeline"
    >
      <div className="section-header" style={{ marginBottom: 0 }}>
        <div>
          <h3 className="section-heading">
            <History size={18} color="var(--accent-gold)" />
            Match Timeline ({liveState.events.length})
          </h3>
          <p className="live-workflow-hint">
            Chronological log · event type, team, player &amp; points
          </p>
        </div>

        <button
          type="button"
          className="btn"
          style={{ minHeight: 34, padding: "6px 10px", fontSize: 12 }}
          data-testid="timeline-undo-btn"
          disabled={isCompleted || (!latestUndo && !hasEvents)}
          onClick={onRequestUndo}
          title={
            isCompleted
              ? "Completed match cannot be undone"
              : latestUndo
                ? `Undo: ${latestUndo.label}`
                : "Inspect undo status"
          }
        >
          <RotateCcw size={13} />
          Undo
        </button>
      </div>

      {liveState.events.length === 0 ? (
        <div className="event-timeline-empty">
          <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>No events recorded yet.</p>
        </div>
      ) : (
        <div
          className="event-timeline"
          data-testid="event-timeline-scroll"
          role="region"
          aria-label="Chronological Match Events"
          tabIndex={0}
        >
          {liveState.events.map((ev) => {
            const info = describeEvent(ev, fixture);
            return (
              <div key={ev.seq} className="event-item" data-testid={`event-item-${ev.seq}`}>
                <div className="event-item-main">
                  <span className="event-seq">#{ev.seq}</span>
                  <span className="badge">{info.typeLabel}</span>
                  <span className="event-summary">{info.summary}</span>
                </div>
                <div className="event-item-meta">
                  {info.pointsBadge ? (
                    <span className="badge live">{info.pointsBadge}</span>
                  ) : null}
                  <span className="event-time">
                    {new Date(ev.timestampMs).toLocaleTimeString()}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
