// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";
import { createEmptyTournamentWorkspace, createDefaultTimerState } from "../../src/domain/validation.ts";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Phase 2 Group 3 — Teams & Players Management UI", () => {
  it("supports team/player CRUD, weight & role validation, search/filter, fixture-delete protection, and reload persistence", async () => {
    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group3_teams_players"
    });

    const initial = createEmptyTournamentWorkspace();
    initial.info.tournamentName = "District League";
    initial.settings = { maxPlayers: 12, weightLimitKg: 75 };
    await adapter.saveWorkspace(initial);

    const { unmount } = render(<App storageAdapter={adapter} />);
    await screen.findByRole("heading", { name: "District League" });

    // Navigate to Teams
    fireEvent.click(screen.getAllByRole("button", { name: "Teams" })[0]!);
    expect(await screen.findByLabelText("New team name")).toBeInTheDocument();

    // Add Team 1 & Team 2
    fireEvent.change(screen.getByLabelText("New team name"), { target: { value: "தமிழ் புயல்" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Team" }));
    expect(await screen.findByText("Need 7 more")).toBeInTheDocument();

    // Duplicate case-insensitive rejected inline
    fireEvent.change(screen.getByLabelText("New team name"), { target: { value: "தமிழ் புயல்" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Team" }));
    expect(await screen.findByText("Team already exists.")).toBeInTheDocument();

    // Edit team name
    fireEvent.click(screen.getByRole("button", { name: "Edit team தமிழ் புயல்" }));
    fireEvent.change(screen.getByLabelText("Team Name *"), { target: { value: "Tamil Puyal" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByRole("heading", { name: "Tamil Puyal" })).toBeInTheDocument();

    // Add Player -> verify weight limit & inline validation errors
    fireEvent.click(screen.getByRole("button", { name: /Add Player/i }));
    fireEvent.change(screen.getByLabelText("Player Name *"), { target: { value: "Arjun" } });
    fireEvent.change(screen.getByLabelText("Jersey Number *"), { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText("Age *"), { target: { value: "24" } });
    fireEvent.change(screen.getByLabelText("Gender"), { target: { value: "male" } });
    fireEvent.change(screen.getByLabelText("Mobile Contact (10 digits) *"), {
      target: { value: "9876543210" }
    });
    fireEvent.change(screen.getByLabelText("Height (cm) *"), { target: { value: "178" } });
    fireEvent.change(screen.getByLabelText("Weight (kg) *"), { target: { value: "80" } });
    fireEvent.change(screen.getByLabelText("Position *"), { target: { value: "raider" } });
    fireEvent.click(screen.getByLabelText("Team Captain"));
    fireEvent.click(screen.getByRole("button", { name: "Save Player" }));

    expect(await screen.findByText(/Weight limit exceeded/i)).toBeInTheDocument();

    // Fix weight to 72 kg & save
    fireEvent.change(screen.getByLabelText("Weight (kg) *"), { target: { value: "72" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Player" }));
    expect(await screen.findByText("Need 6 more")).toBeInTheDocument();

    // Open Players page -> verify player listed, add 2nd player, test search & filter
    fireEvent.click(screen.getAllByRole("button", { name: "Players" })[0]!);
    expect(await screen.findByText(/Players Roster/i)).toBeInTheDocument();
    expect(screen.getAllByText("Arjun").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: /Add Player/i }));
    fireEvent.change(screen.getByLabelText("Player Name *"), { target: { value: "Vikram" } });
    fireEvent.change(screen.getByLabelText("Jersey Number *"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Age *"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("Mobile Contact (10 digits) *"), {
      target: { value: "9123456789" }
    });
    fireEvent.change(screen.getByLabelText("Height (cm) *"), { target: { value: "180" } });
    fireEvent.change(screen.getByLabelText("Weight (kg) *"), { target: { value: "74" } });
    fireEvent.change(screen.getByLabelText("Position *"), { target: { value: "defender" } });
    fireEvent.click(screen.getByLabelText("Team Captain")); // 2nd captain blocked!
    fireEvent.click(screen.getByRole("button", { name: "Save Player" }));
    expect(await screen.findByText("This team already has a Captain.")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Team Captain"));
    fireEvent.click(screen.getByLabelText("Vice Captain"));
    fireEvent.click(screen.getByRole("button", { name: "Save Player" }));

    await waitFor(() => {
      expect(screen.getAllByText("Vikram").length).toBeGreaterThanOrEqual(1);
    });

    // Search filter narrows to Vikram only
    fireEvent.change(screen.getByLabelText("Search Players"), { target: { value: "Vikram" } });
    expect(screen.queryByText("Arjun")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search Players"), { target: { value: "" } });

    // Position filter: Defender only -> hides Arjun
    fireEvent.change(screen.getByLabelText("Filter by Position"), { target: { value: "defender" } });
    expect(screen.queryByText("Arjun")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Filter by Position"), { target: { value: "all" } });

    // Dashboard KPIs reflect 1 team, 2 players
    fireEvent.click(screen.getAllByRole("button", { name: "Dashboard" })[0]!);
    await waitFor(() => {
      expect(within(screen.getByTestId("kpi-teams")).getByText("1")).toBeInTheDocument();
      expect(within(screen.getByTestId("kpi-players")).getByText("2")).toBeInTheDocument();
    });

    // Verify fixture protection disables Delete button on referenced team
    const savedWs = await adapter.loadWorkspace();
    savedWs.fixtures = [
      {
        id: "f_guard",
        format: "roundrobin",
        roundNumber: 1,
        roundLabel: "Round 1",
        team1Id: savedWs.teams[0]!.id,
        team2Id: null,
        team1Name: "Tamil Puyal",
        team2Name: "Other",
        status: "Upcoming",
        score1: null,
        score2: null,
        winnerTeamName: null,
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: null
      }
    ];
    await adapter.saveWorkspace(savedWs);

    // Unmount and remount fresh App -> persistence + delete lock verified
    unmount();
    const reloadedAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group3_teams_players"
    });
    render(<App storageAdapter={reloadedAdapter} />);
    await waitFor(() => {
      expect(within(screen.getByTestId("kpi-players")).getByText("2")).toBeInTheDocument();
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Teams" })[0]!);
    const delBtn = await screen.findByRole("button", { name: "Delete team Tamil Puyal" });
    expect(delBtn).toBeDisabled();
  }, 30000);
});
