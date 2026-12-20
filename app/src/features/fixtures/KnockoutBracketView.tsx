import { GitBranch, RotateCcw, Trophy } from "lucide-react";
import type { Fixture } from "../../domain/models.ts";
import { StatusBadge } from "../../components/index.ts";

export interface KnockoutBracketViewProps {
  fixtures: Fixture[];
  onReopenMatch: (fixtureId: string) => void;
  onGenerateKnockout: () => void;
}

export function KnockoutBracketView({
  fixtures,
  onReopenMatch,
  onGenerateKnockout
}: KnockoutBracketViewProps) {
  const knockoutFixtures = fixtures.filter((f) => f.format === "knockout");

  if (knockoutFixtures.length === 0) {
    return (
      <section className="card" data-testid="empty-bracket-state">
        <div className="section-header">
          <h3 className="section-heading">
            <GitBranch size={18} color="var(--accent-gold)" />
            Knockout Bracket
          </h3>
          <button type="button" className="btn primary" onClick={onGenerateKnockout}>
            Create Knockout Fixtures
          </button>
        </div>
        <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
          No knockout fixtures generated yet. Click <strong>Create Knockout Fixtures</strong> to configure teams, preview BYEs, and confirm bracket creation.
        </p>
      </section>
    );
  }

  const autoTreeMatches = knockoutFixtures.filter((f) => !f.isCustom);
  const customKnockouts = knockoutFixtures.filter((f) => f.isCustom);

  const roundsMap = new Map<number, Fixture[]>();
  for (const m of autoTreeMatches) {
    const arr = roundsMap.get(m.roundNumber) ?? [];
    arr.push(m);
    roundsMap.set(m.roundNumber, arr);
  }

  // Compute BYE advancements shown in Round 1 when Round 2 slots already hold seeded teams without an R1 feeder match
  const r2Matches = roundsMap.get(2) ?? [];
  const r1Matches = roundsMap.get(1) ?? [];
  const byeAdvances: Array<{ teamName: string; targetRound: string; slotLabel: string }> = [];

  for (const r2 of r2Matches) {
    const hasSlot1Feeder = r1Matches.some(
      (r1) => r1.nextFixtureId === r2.id && r1.nextSlot === 1
    );
    const hasSlot2Feeder = r1Matches.some(
      (r1) => r1.nextFixtureId === r2.id && r1.nextSlot === 2
    );
    if (!hasSlot1Feeder && r2.team1Id && r2.team1Name !== "TBD") {
      byeAdvances.push({
        teamName: r2.team1Name,
        targetRound: r2.roundLabel,
        slotLabel: `Match Slot ${(r2.bracketSlot ?? 0) + 1}`
      });
    }
    if (!hasSlot2Feeder && r2.team2Id && r2.team2Name !== "TBD") {
      byeAdvances.push({
        teamName: r2.team2Name,
        targetRound: r2.roundLabel,
        slotLabel: `Match Slot ${(r2.bracketSlot ?? 0) + 1}`
      });
    }
  }

  const sortedRounds = Array.from(roundsMap.entries()).sort((a, b) => a[0] - b[0]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {sortedRounds.length > 0 ? (
        <section className="card" aria-label="Knockout Visual Bracket">
          <div className="section-header">
            <h3 className="section-heading">
              <Trophy size={18} color="var(--accent-gold)" />
              Knockout Bracket Progression
            </h3>
            <span className="badge warning">{autoTreeMatches.length} Bracket Matches</span>
          </div>

          <div className="bracket-scroll">
            <div className="bracket-grid">
              {sortedRounds.map(([roundNum, matches]) => {
                const colTitle = matches[0]?.roundLabel ?? `Round ${roundNum}`;
                const sortedMatches = [...matches].sort(
                  (a, b) => (a.bracketSlot ?? 0) - (b.bracketSlot ?? 0)
                );
                return (
                  <div key={roundNum} className="bracket-column" data-testid={`bracket-round-${roundNum}`}>
                    <div className="bracket-col-title">{colTitle}</div>

                    {sortedMatches.map((match) => {
                      const t1Win =
                        match.status === "Completed" && match.winnerTeamName === match.team1Name;
                      const t2Win =
                        match.status === "Completed" && match.winnerTeamName === match.team2Name;
                      const canReopen = match.status === "Completed";

                      return (
                        <article key={match.id} className="bracket-card" data-testid={`bracket-match-${match.id}`}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                            <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 700 }}>
                              {match.matchNumber ? `${match.matchNumber} · ` : ""}
                              {match.roundLabel}
                            </span>
                            <StatusBadge status={match.status} />
                          </div>

                          <div className={`bracket-team-row ${t1Win ? "winner" : ""}`}>
                            <span>{match.team1Name}</span>
                            <span>{match.score1 ?? "-"}</span>
                          </div>
                          <div className={`bracket-team-row ${t2Win ? "winner" : ""}`}>
                            <span>{match.team2Name}</span>
                            <span>{match.score2 ?? "-"}</span>
                          </div>

                          {match.matchDate || match.court ? (
                            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                              {[match.matchDate, match.matchTime, match.court].filter(Boolean).join(" · ")}
                            </div>
                          ) : null}

                          {canReopen ? (
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: "5px 10px", minHeight: 30, fontSize: 12 }}
                              onClick={() => onReopenMatch(match.id)}
                            >
                              <RotateCcw size={13} />
                              Reopen Match
                            </button>
                          ) : null}
                        </article>
                      );
                    })}

                    {roundNum === 1 && byeAdvances.length > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {byeAdvances.map((b, idx) => (
                          <div key={`${b.teamName}-${idx}`} className="bracket-bye-card" data-testid="bracket-bye-slot">
                            <strong>{b.teamName}</strong> — BYE
                            <div>Auto-advanced to {b.targetRound}</div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      ) : null}

      {customKnockouts.length > 0 ? (
        <section className="card" aria-label="Custom Knockout Matches">
          <div className="section-header">
            <h3 className="section-heading">Custom Knockout Fixtures</h3>
            <span className="badge">{customKnockouts.length} Custom</span>
          </div>
          <div className="fixture-cards-grid">
            {customKnockouts.map((match) => (
              <article key={match.id} className="bracket-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span className="badge warning">{match.stage ?? match.roundLabel}</span>
                  <StatusBadge status={match.status} />
                </div>
                <div className="bracket-team-row">
                  <span>{match.team1Name}</span>
                  <span>{match.score1 ?? "-"}</span>
                </div>
                <div className="bracket-team-row">
                  <span>{match.team2Name}</span>
                  <span>{match.score2 ?? "-"}</span>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
