// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import type { AuthListener, AuthService, AuthStateSnapshot } from "../../src/services/authService.ts";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";

function makeSignedInAuthService(): AuthService {
  const state: AuthStateSnapshot = {
    status: "authenticated",
    user: { id: "uid_tour_tester", email: "organizer@example.com", name: "Organizer" },
    cloudConfigured: true,
    isOnline: true,
    error: null
  };
  const listeners = new Set<AuthListener>();
  return {
    isCloudConfigured: () => true,
    getState: () => state,
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    initialize: async () => state,
    signInWithGoogle: async () => ({ ok: true }),
    signOut: async () => ({ ok: true }),
    clearError: () => undefined
  };
}

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Phase 2 Group 2 — Tournament Creation & Management", () => {
  it("validates inline errors, supports dynamic Committee/Umpire/Prize CRUD, persists to IndexedDB, and syncs Dashboard immediately", async () => {
    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group2_tournament_ui"
    });
    const authService = makeSignedInAuthService();

    const { unmount } = render(<App storageAdapter={adapter} authService={authService} />);

    // Navigate from Dashboard Overview Manage button to Tournament page
    await screen.findByText(/No tournament teams or fixtures loaded yet/i);
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    expect(await screen.findByRole("heading", { name: "Create Tournament" })).toBeInTheDocument();

    // Submit blank tournament name + invalid maxPlayers -> inline validation errors shown
    fireEvent.change(screen.getByLabelText("Max Players Per Team (7–30) *"), {
      target: { value: "5" }
    });
    fireEvent.change(screen.getByLabelText("Entry Fee (₹)"), {
      target: { value: "-100" }
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Tournament/i }));

    expect(await screen.findByText("Tournament name is required.")).toBeInTheDocument();
    expect(screen.getByText(/Max players per team must be an integer between 7 and 30/i)).toBeInTheDocument();
    expect(screen.getByText("Entry fee cannot be negative.")).toBeInTheDocument();

    // Fill valid tournament details + settings
    fireEvent.change(screen.getByLabelText("Tournament Name *"), {
      target: { value: "தமிழ்நாடு கபடி கோப்பை 2026" }
    });
    fireEvent.change(screen.getByLabelText("Organizer Name"), {
      target: { value: "State Sports Club" }
    });
    fireEvent.change(screen.getByLabelText("Venue / Place"), {
      target: { value: "Madurai Indoor" }
    });
    fireEvent.change(screen.getByLabelText("Sponsor / Donor"), {
      target: { value: "Kaveri Trust" }
    });
    fireEvent.change(screen.getByLabelText("Start Date"), {
      target: { value: "2026-12-20" }
    });
    fireEvent.change(screen.getByLabelText("End Date"), {
      target: { value: "2026-12-22" }
    });
    fireEvent.change(screen.getByLabelText("Entry Fee (₹)"), {
      target: { value: "1500" }
    });
    fireEvent.change(screen.getByLabelText("Total Prize Pool (₹)"), {
      target: { value: "75000" }
    });
    fireEvent.change(screen.getByLabelText("Max Players Per Team (7–30) *"), {
      target: { value: "14" }
    });
    fireEvent.change(screen.getByLabelText("Weight Limit (kg, 0 = No Limit)"), {
      target: { value: "75" }
    });

    // Dynamic Committee Members: add 2, edit 1st, delete 2nd
    fireEvent.click(screen.getByRole("button", { name: /Add Committee Member/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add Committee Member/i }));
    fireEvent.change(screen.getByLabelText("Committee member 1"), {
      target: { value: "R. Karthik" }
    });
    fireEvent.change(screen.getByLabelText("Committee member 2"), {
      target: { value: "Delete Me" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove committee member 2" }));
    expect(screen.queryByLabelText("Committee member 2")).not.toBeInTheDocument();

    // Dynamic Umpires: add 2, delete 1st
    fireEvent.click(screen.getByRole("button", { name: /Add Umpire/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add Umpire/i }));
    fireEvent.change(screen.getByLabelText("Match umpire 1"), {
      target: { value: "Temp Umpire" }
    });
    fireEvent.change(screen.getByLabelText("Match umpire 2"), {
      target: { value: "S. Muthu" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove umpire 1" }));

    // Dynamic Prizes: add 2, edit & delete 2nd
    fireEvent.click(screen.getByRole("button", { name: /Add Prize/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add Prize/i }));
    fireEvent.change(screen.getByLabelText("Prize name 1"), { target: { value: "Champion" } });
    fireEvent.change(screen.getByLabelText("Prize amount 1"), { target: { value: "50000" } });
    fireEvent.change(screen.getByLabelText("Prize name 2"), { target: { value: "Runner" } });
    fireEvent.change(screen.getByLabelText("Prize amount 2"), { target: { value: "25000" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove prize 2" }));

    // Save tournament -> View Mode
    fireEvent.click(screen.getByRole("button", { name: /Save Tournament/i }));
    expect(await screen.findByRole("heading", { name: "தமிழ்நாடு கபடி கோப்பை 2026" })).toBeInTheDocument();
    expect(screen.getByText("1. R. Karthik")).toBeInTheDocument();
    expect(screen.getByText("1. S. Muthu")).toBeInTheDocument();
    expect(screen.getByText("₹50000")).toBeInTheDocument();
    expect(screen.getByText("Max 14 players · 75 kg")).toBeInTheDocument();

    // Switch to Dashboard -> reflects updates immediately
    fireEvent.click(screen.getByRole("button", { name: "View Dashboard" }));
    expect(await screen.findByRole("heading", { name: "தமிழ்நாடு கபடி கோப்பை 2026" })).toBeInTheDocument();
    expect(screen.getByText("State Sports Club")).toBeInTheDocument();
    expect(screen.getByText("Madurai Indoor")).toBeInTheDocument();
    expect(screen.getByText("Max 14 players · 75 kg")).toBeInTheDocument();

    // Edit Tournament pre-fills existing values & updates cleanly
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(await screen.findByRole("button", { name: /Edit Tournament/i }));
    expect(screen.getByLabelText("Tournament Name *")).toHaveValue("தமிழ்நாடு கபடி கோப்பை 2026");
    fireEvent.change(screen.getByLabelText("Venue / Place"), {
      target: { value: "Trichy Arena" }
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Tournament/i }));
    await waitFor(() => {
      expect(screen.getByText("Trichy Arena")).toBeInTheDocument();
    });

    // Unmount and remount fresh App with new adapter against same IDBFactory -> persistence verified
    unmount();
    const freshAdapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "group2_tournament_ui"
    });
    render(<App storageAdapter={freshAdapter} authService={authService} />);
    expect(await screen.findByText("Trichy Arena")).toBeInTheDocument();
    expect(screen.getByText("Max 14 players · 75 kg")).toBeInTheDocument();
  });
});
