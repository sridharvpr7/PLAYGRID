// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import type { Fixture, Team } from "../../src/domain/models.ts";
import {
  buildFixturePreview,
  changeFixtureStatusSafely,
  commitFixtureBatch,
  createCustomFixture,
  deleteFixtureSafely,
  filterFixtures,
  generateKnockoutBracket,
  generateScheduleSafely,
  propagateKnockoutWinner,
  rescheduleFixture,
  updateFixtureDetails,
  type FixtureWizardConfig
} from "../../src/domain/fixturesEngine.ts";
import type { StorageAdapter } from "../../src/platform/types.ts";
import { computeLeagueStandings } from "../../src/domain/standingsEngine.ts";
import { createEmptyTournamentWorkspace, createDefaultTimerState } from "../../src/domain/validation.ts";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";

function buildTeams(count: number): Team[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `t_${idx + 1}`,
    name: `Team ${idx + 1}`,
    players: []
  }));
}

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Phase 2 Group 4 — Fixtures, Custom Fixtures, Knockout Bracket & Points Table", () => {
  it("prevents duplicate auto-generation silently, preserves custom fixtures, and guards completed records", () => {
    const teams = buildTeams(4);
    const customRes = createCustomFixture(teams, [], {
      team1Id: "t_1",
      team2Id: "t_2",
      matchDate: "2026-12-20",
      matchTime: "18:30",
      venue: "Arena 1",
      court: "Mat 2",
      matchNumber: "EX-01",
      stage: "Friendly",
      roundLabel: "Exhibition Opener",
      notes: "Charity match"
    });
    expect(customRes.ok).toBe(true);
    if (!customRes.ok) return;

    // Generate Round Robin -> keeps custom Friendly fixture untouched
    const rr1 = generateScheduleSafely(customRes.fixtures, teams, "roundrobin");
    expect(rr1.ok).toBe(true);
    if (!rr1.ok) return;
    expect(rr1.generatedCount).toBe(6);
    expect(rr1.fixtures).toHaveLength(7);

    // Duplicate RR generation blocked unless explicitly confirmed
    const rrDup = generateScheduleSafely(rr1.fixtures, teams, "roundrobin");
    expect(rrDup.ok).toBe(false);
    if (!rrDup.ok) {
      expect(rrDup.reason).toBe("duplicate");
    }

    // Confirmed replacement succeeds when all auto matches are Upcoming & keeps custom fixture
    const rrReplaced = generateScheduleSafely(rr1.fixtures, teams, "roundrobin", {
      replaceExisting: true
    });
    expect(rrReplaced.ok).toBe(true);
    if (!rrReplaced.ok) return;
    expect(rrReplaced.fixtures).toHaveLength(7);
    expect(rrReplaced.fixtures.some((f) => f.isCustom && f.matchNumber === "EX-01")).toBe(true);

    // Protect regeneration when any auto RR match is Completed
    const withCompleted = rrReplaced.fixtures.map((f, i) =>
      i === 0 ? { ...f, status: "Completed" as const, score1: 32, score2: 20 } : f
    );
    const rrBlocked = generateScheduleSafely(withCompleted, teams, "roundrobin", {
      replaceExisting: true
    });
    expect(rrBlocked.ok).toBe(false);
    if (!rrBlocked.ok) {
      expect(rrBlocked.reason).toBe("protected");
    }
  });

  it("validates custom fixtures, prevents invalid dates/times/duplicates, protects completed matches, and reschedules safely", () => {
    const teams = buildTeams(3);

    // Reject same team & missing team
    const sameTeam = createCustomFixture(teams, [], {
      team1Id: "t_1",
      team2Id: "t_1",
      matchDate: "2026-12-10",
      matchTime: "10:00",
      venue: "",
      court: "",
      matchNumber: "",
      stage: "League",
      roundLabel: "League",
      notes: ""
    });
    expect(sameTeam.ok).toBe(false);
    if (!sameTeam.ok) {
      expect(sameTeam.errors.team2Id).toBe("Team A and Team B must be different.");
    }

    // Reject invalid calendar date & time
    const badDateTime = createCustomFixture(teams, [], {
      team1Id: "t_1",
      team2Id: "t_2",
      matchDate: "2026-02-30",
      matchTime: "25:99",
      venue: "",
      court: "",
      matchNumber: "",
      stage: "League",
      roundLabel: "League",
      notes: ""
    });
    expect(badDateTime.ok).toBe(false);
    if (!badDateTime.ok) {
      expect(badDateTime.errors.matchDate).toBeDefined();
      expect(badDateTime.errors.matchTime).toBeDefined();
    }

    // Create valid custom League fixture
    const created = createCustomFixture(teams, [], {
      team1Id: "t_1",
      team2Id: "t_2",
      matchDate: "2026-12-10",
      matchTime: "16:00",
      venue: "Main Hall",
      court: "Court 1",
      matchNumber: "M-101",
      stage: "League",
      roundLabel: "League Match 1",
      notes: "Opening tie"
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Duplicate swapped pairing (Team 2 vs Team 1) on same stage & date rejected
    const dupPair = createCustomFixture(teams, created.fixtures, {
      team1Id: "t_2",
      team2Id: "t_1",
      matchDate: "2026-12-10",
      matchTime: "19:00",
      venue: "Main Hall",
      court: "Court 2",
      matchNumber: "M-102",
      stage: "League",
      roundLabel: "Rematch",
      notes: ""
    });
    expect(dupPair.ok).toBe(false);
    if (!dupPair.ok) {
      expect(dupPair.errors.general).toMatch(/Duplicate fixture/i);
    }

    // Completed match protection: teams/stage locked, metadata edit & reschedule preserve scores
    const completedList: Fixture[] = created.fixtures.map((f) => ({
      ...f,
      status: "Completed",
      score1: 40,
      score2: 28,
      winnerTeamName: "Team 1",
      completedAt: "2026-12-10T17:00:00Z"
    }));

    const teamChangeAttempt = updateFixtureDetails(teams, completedList, created.created.id, {
      team1Id: "t_1",
      team2Id: "t_3",
      matchDate: "2026-12-10",
      matchTime: "16:00",
      venue: "Main Hall",
      court: "Court 1",
      matchNumber: "M-101",
      stage: "League",
      roundLabel: "League Match 1",
      notes: ""
    });
    expect(teamChangeAttempt.ok).toBe(false);

    const metadataUpdated = rescheduleFixture(completedList, created.created.id, {
      matchDate: "2026-12-11",
      matchTime: "17:30",
      venue: "Indoor Arena",
      court: "Mat 3"
    });
    expect(metadataUpdated.ok).toBe(true);
    if (!metadataUpdated.ok) return;
    expect(metadataUpdated.updated.score1).toBe(40);
    expect(metadataUpdated.updated.score2).toBe(28);
    expect(metadataUpdated.updated.winnerTeamName).toBe("Team 1");
    expect(metadataUpdated.updated.venue).toBe("Indoor Arena");

    // Delete protected on completed fixture
    const blockedDel = deleteFixtureSafely(metadataUpdated.fixtures, created.created.id);
    expect(blockedDel.ok).toBe(false);

    // Search & filter verification
    const filtered = filterFixtures(metadataUpdated.fixtures, {
      search: "Indoor",
      status: "Completed",
      round: "all",
      date: "2026-12-11",
      stage: "League"
    });
    expect(filtered).toHaveLength(1);
  });

  it("handles knockout reopening cleanly (clears downstream TBD) and excludes incomplete/abandoned/friendly matches from standings", () => {
    const teams = buildTeams(5);
    let bracket = generateKnockoutBracket(teams, (list) => list);
    const r1Match = bracket.find((m) => m.roundNumber === 1)!;
    const sf1Id = r1Match.nextFixtureId!;

    // Complete R1 & propagate winner into SF1
    bracket = bracket.map((m) =>
      m.id === r1Match.id
        ? { ...m, status: "Completed", score1: 35, score2: 22, winnerTeamName: r1Match.team1Name }
        : m
    );
    bracket = propagateKnockoutWinner(bracket, r1Match.id, teams);
    expect(bracket.find((m) => m.id === sf1Id)?.team1Name).toBe("Team 1");

    // Reopening upstream R1 clears downstream SF1 slot back to TBD
    const reopenRes = changeFixtureStatusSafely(bracket, r1Match.id, "Upcoming", 10000);
    expect(reopenRes.ok).toBe(true);
    if (!reopenRes.ok) return;
    expect(reopenRes.fixtures.find((m) => m.id === sf1Id)?.team1Name).toBe("TBD");
    expect(reopenRes.fixtures.find((m) => m.id === sf1Id)?.team1Id).toBeNull();

    // Direct Upcoming -> Completed status force rejected
    const badComplete = changeFixtureStatusSafely(reopenRes.fixtures, r1Match.id, "Completed");
    expect(badComplete.ok).toBe(false);

    // Standings: only Completed League/Round-Robin matches count; Abandoned, Live, Upcoming, Friendly excluded
    const leagueFixtures: Fixture[] = [
      {
        id: "l_done",
        format: "roundrobin",
        roundNumber: 1,
        roundLabel: "Round 1",
        stage: "League",
        team1Id: "t_1",
        team2Id: "t_2",
        team1Name: "Team 1",
        team2Name: "Team 2",
        status: "Completed",
        score1: 34,
        score2: 20,
        winnerTeamName: "Team 1",
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: "2026-12-01T12:00:00Z"
      },
      {
        id: "l_abandoned",
        format: "roundrobin",
        roundNumber: 1,
        roundLabel: "Round 1",
        stage: "League",
        team1Id: "t_3",
        team2Id: "t_4",
        team1Name: "Team 3",
        team2Name: "Team 4",
        status: "Abandoned",
        score1: 12,
        score2: 10,
        winnerTeamName: null,
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: null
      },
      {
        id: "l_live",
        format: "roundrobin",
        roundNumber: 2,
        roundLabel: "Round 2",
        stage: "League",
        team1Id: "t_2",
        team2Id: "t_3",
        team1Name: "Team 2",
        team2Name: "Team 3",
        status: "Live",
        score1: 15,
        score2: 14,
        winnerTeamName: null,
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: null
      },
      {
        id: "l_friendly",
        format: "roundrobin",
        roundNumber: 1,
        roundLabel: "Friendly",
        stage: "Friendly",
        isCustom: true,
        team1Id: "t_5",
        team2Id: "t_1",
        team1Name: "Team 5",
        team2Name: "Team 1",
        status: "Completed",
        score1: 45,
        score2: 10,
        winnerTeamName: "Team 5",
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: "2026-12-01T14:00:00Z"
      }
    ];

    const table = computeLeagueStandings(teams, leagueFixtures);
    expect(table[0]?.teamName).toBe("Team 1");
    expect(table[0]?.played).toBe(1);
    expect(table[0]?.pts).toBe(5);
    expect(table[0]?.pointsFor).toBe(34);
    expect(table.find((r) => r.teamName === "Team 3")?.played).toBe(0);
    expect(table.find((r) => r.teamName === "Team 5")?.played).toBe(0);
  });

  it("builds non-destructive previews with BYE details, warns before replacing existing fixtures, and blocks double confirm", () => {
    const teams = buildTeams(5);
    const existingFixtures: Fixture[] = [];

    const koConfig: FixtureWizardConfig = {
      mode: "knockout",
      participatingTeamIds: teams.map((t) => t.id),
      roundsCount: 1,
      matchDate: "2026-12-25",
      matchTime: "17:00",
      venue: "Indoor Stadium",
      court: "Court A",
      startMatchNumber: "KO-01",
      replaceExisting: false,
      customInput: {
        team1Id: "",
        team2Id: "",
        matchDate: "",
        matchTime: "",
        venue: "",
        court: "",
        matchNumber: "",
        stage: "League",
        roundLabel: "League",
        notes: ""
      }
    };

    const preview = buildFixturePreview(teams, existingFixtures, koConfig);
    expect(preview.ok).toBe(true);
    expect(preview.proposedFixtures).toHaveLength(4);
    expect(preview.byeDetails).toHaveLength(3);
    expect(preview.proposedFixtures[0]?.matchNumber).toBe("KO-01");
    // Preview must NEVER mutate existingFixtures
    expect(existingFixtures).toHaveLength(0);

    const expectedIds = preview.proposedFixtures.map((f) => f.id);
    const committed = commitFixtureBatch(teams, existingFixtures, koConfig, expectedIds);
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.fixtures).toHaveLength(4);

    // Repeating Confirm with same expectedProposedIds is blocked cleanly
    const doubleConfirm = commitFixtureBatch(teams, committed.fixtures, koConfig, expectedIds);
    expect(doubleConfirm.ok).toBe(false);

    // Re-previewing while existing Knockout fixtures exist warns & blocks unless replaceExisting: true
    const conflictPreview = buildFixturePreview(teams, committed.fixtures, {
      ...koConfig,
      replaceExisting: false
    });
    expect(conflictPreview.ok).toBe(false);
    expect(conflictPreview.existingAutoCount).toBe(4);
    expect(conflictPreview.warnings.some((w) => w.includes("4 existing"))).toBe(true);
  });

  it("enforces Create Fixtures -> Preview -> Cancel / Confirm, custom preview, save failure Retry preservation, Points Table, and reload in <App />", async () => {
    const idbFactory = new IDBFactory();
    const baseAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group4_fixtures_points_ui"
    });
    let failSave = false;
    const controllableAdapter: StorageAdapter = {
      driverName: baseAdapter.driverName,
      loadWorkspace: () => baseAdapter.loadWorkspace(),
      saveWorkspace: async (ws) => {
        if (failSave) throw new Error("Simulated write failure");
        return baseAdapter.saveWorkspace(ws);
      },
      replaceWorkspaceWithBackup: (r, w, o) => baseAdapter.replaceWorkspaceWithBackup(r, w, o),
      saveBackupSnapshot: (r, w) => baseAdapter.saveBackupSnapshot(r, w),
      listBackupSnapshots: () => baseAdapter.listBackupSnapshots(),
      restoreBackupSnapshot: (id) => baseAdapter.restoreBackupSnapshot(id),
      resetWorkspace: () => baseAdapter.resetWorkspace()
    };

    const initial = createEmptyTournamentWorkspace();
    initial.info.tournamentName = "Pro League Cup";
    initial.info.venue = "Nehru Stadium";
    initial.teams = buildTeams(3);
    initial.fixtures = [
      {
        id: "rr_seed_done",
        format: "roundrobin",
        roundNumber: 1,
        roundLabel: "Round 1",
        stage: "League",
        team1Id: "t_1",
        team2Id: "t_2",
        team1Name: "Team 1",
        team2Name: "Team 2",
        status: "Completed",
        score1: 30,
        score2: 20,
        winnerTeamName: "Team 1",
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: "2026-12-01T12:00:00Z"
      }
    ];
    await baseAdapter.saveWorkspace(initial);

    const { unmount } = render(<App storageAdapter={controllableAdapter} />);
    await screen.findByRole("heading", { name: "Pro League Cup" });

    // Navigate to Fixtures
    fireEvent.click(screen.getAllByRole("button", { name: "Fixtures" })[0]!);
    expect(await screen.findByText("Fixtures & Schedule Manager")).toBeInTheDocument();

    // 1. Open Create Fixtures -> Configure Knockout -> Preview -> Cancel preserves workspace untouched
    fireEvent.click(screen.getByTestId("create-fixtures-btn"));
    let wizard = screen.getByRole("dialog");
    fireEvent.click(within(wizard).getByRole("tab", { name: /Knockout Bracket/i }));
    fireEvent.click(within(wizard).getByTestId("preview-fixtures-btn"));

    expect(await within(wizard).findByTestId("fixture-preview-panel")).toBeInTheDocument();
    expect(within(wizard).getByTestId("preview-total-count")).toHaveTextContent(
      "Total Proposed Matches: 2"
    );
    expect(within(wizard).getByTestId("preview-bye-details")).toBeInTheDocument();

    // Cancel discards preview without saving anything
    fireEvent.click(within(wizard).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect((await baseAdapter.loadWorkspace()).fixtures).toHaveLength(1);

    // 2. Reopen Create Fixtures -> Configure Knockout -> Preview -> Confirm & Generate Fixtures
    fireEvent.click(screen.getByTestId("create-fixtures-btn"));
    wizard = screen.getByRole("dialog");
    fireEvent.click(within(wizard).getByRole("tab", { name: /Knockout Bracket/i }));
    fireEvent.click(within(wizard).getByTestId("preview-fixtures-btn"));
    fireEvent.click(within(wizard).getByRole("button", { name: /Confirm & Generate Fixtures/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
    });

    // Switch to Knockout Bracket tab -> confirm BYE slot renders visibly
    fireEvent.click(screen.getByRole("tab", { name: /Knockout Bracket/i }));
    expect(await screen.findByTestId("bracket-bye-slot")).toBeInTheDocument();

    // 3. Custom Fixture -> Preview -> Save Failure preserves existing fixtures -> Retry Save succeeds
    fireEvent.click(screen.getByRole("tab", { name: /Matches/i }));
    fireEvent.click(screen.getByTestId("create-fixtures-btn"));
    wizard = screen.getByRole("dialog");
    fireEvent.click(within(wizard).getByRole("tab", { name: /Custom Fixture/i }));

    // Same team validation blocked in preview
    fireEvent.change(within(wizard).getByLabelText("Team A *"), { target: { value: "t_2" } });
    fireEvent.change(within(wizard).getByLabelText("Team B *"), { target: { value: "t_2" } });
    fireEvent.click(within(wizard).getByTestId("preview-fixtures-btn"));
    expect(
      await within(wizard).findByText(/Team A and Team B must be different/i)
    ).toBeInTheDocument();
    expect(within(wizard).getByRole("button", { name: /Confirm & Generate Fixtures/i })).toBeDisabled();

    // Go back, fix Team B + schedule details, inject write failure on Confirm
    fireEvent.click(within(wizard).getByRole("button", { name: "Back" }));
    fireEvent.change(within(wizard).getByLabelText("Team B *"), { target: { value: "t_3" } });
    fireEvent.change(within(wizard).getByLabelText("Stage *"), { target: { value: "Friendly" } });
    fireEvent.change(within(wizard).getByLabelText("Match Date"), { target: { value: "2026-12-22" } });
    fireEvent.change(within(wizard).getByLabelText("Match Time"), { target: { value: "19:30" } });
    fireEvent.change(within(wizard).getByLabelText("Court / Mat"), { target: { value: "Mat 2" } });
    fireEvent.change(within(wizard).getByLabelText("Match Number"), { target: { value: "CF-01" } });
    fireEvent.click(within(wizard).getByTestId("preview-fixtures-btn"));

    failSave = true;
    fireEvent.click(within(wizard).getByRole("button", { name: /Confirm & Generate Fixtures/i }));

    // Failure stays in modal, shows error + Retry Save, and preserves existing 3 fixtures only
    expect(await within(wizard).findByTestId("preview-commit-error")).toHaveTextContent(
      /Simulated write failure/i
    );
    expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Save Failed");
    expect((await baseAdapter.loadWorkspace()).fixtures).toHaveLength(3);

    // Retry Save recovers cleanly
    failSave = false;
    fireEvent.click(within(wizard).getByRole("button", { name: /Retry Save/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByText("CF-01")).toBeInTheDocument();
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
    });

    // Reschedule the custom fixture
    fireEvent.click(screen.getByRole("button", { name: "Reschedule fixture Team 2 vs Team 3" }));
    const reschedDialog = screen.getByRole("dialog");
    fireEvent.change(within(reschedDialog).getByLabelText("Match Time"), { target: { value: "20:15" } });
    fireEvent.click(within(reschedDialog).getByRole("button", { name: "Save Schedule" }));
    await waitFor(() => {
      expect(screen.getByText(/2026-12-22 · 20:15/)).toBeInTheDocument();
    });

    // Navigate to Points Table -> verify Team 1 sits #1 with 5 pts and Score Diff +10
    fireEvent.click(screen.getAllByRole("button", { name: "Points Table" })[0]!);
    expect(await screen.findByText("League Points Table")).toBeInTheDocument();
    const row1 = screen.getByTestId("standings-row-t_1");
    expect(within(row1).getByText("+10")).toBeInTheDocument();
    expect(within(row1).getByText("5")).toBeInTheDocument();

    // Unmount and reload fresh <App /> -> verify all 4 matches persisted
    unmount();
    window.location.hash = "";
    const freshAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group4_fixtures_points_ui"
    });
    render(<App storageAdapter={freshAdapter} />);
    await waitFor(() => {
      expect(within(screen.getByTestId("kpi-matches")).getByText("4")).toBeInTheDocument();
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Fixtures" })[0]!);
    expect(await screen.findByText("CF-01")).toBeInTheDocument();
    expect(screen.getByText(/2026-12-22 · 20:15/)).toBeInTheDocument();
  }, 15000);
});
