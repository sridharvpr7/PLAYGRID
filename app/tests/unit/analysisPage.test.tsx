// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AnalysisPage } from "../../src/features/analysis/AnalysisPage.tsx";
import { createDefaultTimerState, createEmptyTournamentWorkspace } from "../../src/domain/validation.ts";

function workspace() {
  const value = createEmptyTournamentWorkspace();
  value.info.tournamentName = "Test Cup";
  value.teams = [
    { id: "a", name: "Eagles", logoDataUrl: undefined, players: [{ id: "p1", name: "Arun Kumar", jnum: "7", age: 20, dob: "", heightCm: 0, weightKg: 0, contact: "", position: "raider", place: "", captain: false, vicecaptain: false, photoDataUrl: undefined }] },
    { id: "b", name: "Tigers", players: [] }
  ];
  value.fixtures = [{ id: "m1", format: "roundrobin", roundNumber: 1, roundLabel: "Round 1", team1Id: "a", team2Id: "b", team1Name: "Eagles", team2Name: "Tigers", status: "Completed", score1: 24, score2: 20, winnerTeamName: "Eagles", breakdown: { team1: { raid: 12, defence: 8, allout: 2, extra: 2 }, team2: { raid: 9, defence: 7, allout: 2, extra: 2 } }, liveState: null, timer: createDefaultTimerState(), completedAt: "2026-12-01T10:00:00Z", matchDate: "2026-12-01" }];
  return value;
}

describe("Analysis team progress navigation", () => {
  afterEach(() => { cleanup(); window.location.hash = ""; });

  it("opens a team from Analysis and shows saved match history and scores", () => {
    window.location.hash = "#/analysis";
    render(<AnalysisPage workspace={workspace()} onExportTournament={() => undefined} onExportMatch={() => undefined} />);
    fireEvent.click(screen.getAllByRole("button", { name: /Eagles/ })[0]!);
    expect(screen.getByTestId("team-progress-page")).toBeInTheDocument();
    expect(screen.getByText("Eagles", { selector: "h2" })).toBeInTheDocument();
    expect(screen.getAllByText("24–20")).toHaveLength(2);
    expect(window.location.hash).toBe("#/analysis?team=a");
    fireEvent.click(screen.getByRole("button", { name: /Back to Analysis/ }));
    expect(screen.getByTestId("analysis-page")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by team")).toHaveValue("a");
    expect(screen.getByTestId("scoring-trend-chart")).toHaveTextContent("Tournament scoring trend");
    expect(screen.getByTestId("scoring-trend-chart").querySelector(".analytics-trend-column")?.getAttribute("title")).toContain("44 total points");
    expect(screen.getByTestId("top-player-performance-chart")).toHaveTextContent("No recorded player points");
  });

  it("supports direct team progress navigation and empty data safely", () => {
    window.location.hash = "#/analysis?team=a";
    const empty = createEmptyTournamentWorkspace();
    empty.teams = [{ id: "a", name: "Eagles", players: [] }];
    render(<AnalysisPage workspace={empty} onExportTournament={() => undefined} onExportMatch={() => undefined} />);
    expect(screen.getByTestId("team-progress-page")).toBeInTheDocument();
    expect(screen.getByText(/No completed matches for this team/)).toBeInTheDocument();
  });

  it("opens team progress from the team points bar and returns to Analysis", () => {
    window.location.hash = "#/analysis";
    render(<AnalysisPage workspace={workspace()} onExportTournament={() => undefined} onExportMatch={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: /Eagles.*24 pts/ }));
    expect(screen.getByTestId("team-progress-page")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Back to Analysis/ }));
    expect(screen.getByTestId("analysis-page")).toBeInTheDocument();
  });

  it("renders Analysis & Insights header, empty match state, filter reset empty state, unavailable team state, and player click callback", () => {
    window.location.hash = "#/analysis";
    const emptyWs = createEmptyTournamentWorkspace();
    emptyWs.info.tournamentName = "Empty Cup";
    const { rerender } = render(
      <AnalysisPage workspace={emptyWs} onExportTournament={() => undefined} onExportMatch={() => undefined} />
    );
    expect(screen.getByRole("heading", { name: "Analysis & Insights" })).toBeInTheDocument();
    expect(screen.getByTestId("analysis-matches-empty")).toBeInTheDocument();

    // Seed live stats so Top Raiders / Performance charts display clickable player link
    const ws = workspace();
    ws.fixtures[0] = {
      ...ws.fixtures[0]!,
      liveState: {
        liveScore: { r1: 12, d1: 8, a1: 2, e1: 2, r2: 9, d2: 7, a2: 2, e2: 2 },
        superTackles1: 0,
        superTackles2: 0,
        officialTimeouts: 0,
        team1TimeoutsLeft: 2,
        team2TimeoutsLeft: 2,
        team1EmptyRaids: 0,
        team2EmptyRaids: 0,
        team1EmptyRaidsTotal: 0,
        team2EmptyRaidsTotal: 0,
        team1DoOrDie: false,
        team2DoOrDie: false,
        team1DoOrDieTriggerCount: 0,
        team2DoOrDieTriggerCount: 0,
        team1DoOrDieFailures: [],
        team2DoOrDieFailures: [],
        team1RaidAttempts: 5,
        team2RaidAttempts: 4,
        team1OutQueue: [],
        team2OutQueue: [],
        playerStats: {
          p1: {
            playerId: "p1",
            teamSide: 1,
            jnum: "7",
            name: "Arun Kumar",
            position: "raider",
            raidPoints: 9,
            defencePoints: 2,
            totalPoints: 11,
            onCourt: true,
            out: false,
            suspendedUntilMs: null,
            cards: { green: 0, yellow: 0, red: 0 }
          }
        },
        events: [
          { seq: 1, timestampMs: 1000, type: "raid_point", teamSide: 1, playerId: "p1", delta: 3 }
        ],
        raidingTeamSide: 1,
        activeRaiderId: "p1",
        activeDefenderId: null,
        raidNumber: 2,
        bonusPoints1: 0,
        bonusPoints2: 0,
        undoStack: []
      }
    };

    const openedPlayers: string[] = [];
    rerender(
      <AnalysisPage
        workspace={ws}
        onExportTournament={() => undefined}
        onExportMatch={() => undefined}
        onOpenPlayer={(id) => openedPlayers.push(id)}
      />
    );
    fireEvent.click(screen.getAllByRole("button", { name: /Arun Kumar/i })[0]!);
    expect(openedPlayers).toEqual(["p1"]);

    // Filter with status that yields 0 matches shows dedicated filter empty state + Reset
    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "Live" } });
    expect(screen.getByTestId("analysis-filter-empty")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset All Filters" }));
    expect(screen.queryByTestId("analysis-filter-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("scoring-trend-chart")).toBeInTheDocument();

    // Unavailable ?team= hash displays dedicated unavailable team state
    cleanup();
    window.location.hash = "#/analysis?team=missing_team";
    render(<AnalysisPage workspace={ws} onExportTournament={() => undefined} onExportMatch={() => undefined} />);
    expect(screen.getByTestId("team-progress-empty")).toBeInTheDocument();
  });
});
