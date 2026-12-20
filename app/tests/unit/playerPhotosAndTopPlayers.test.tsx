// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";
import {
  createDefaultTimerState,
  createEmptyTournamentWorkspace,
  parseBackupJson,
  validatePlayerPhotoDataUrl
} from "../../src/domain/validation.ts";
import { applyDefencePoint, applyRaidPoint, completeMatch, startMatchLive } from "../../src/domain/scoringEngine.ts";
import { exportBackupJsonString } from "../../src/services/backupService.ts";

const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SAMPLE_WEBP_DATA_URL =
  "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Player Photos, Top Players Display, Backup & Cross-Page Navigation", () => {
  it("validates allowed JPG/PNG/WebP photos, rejects SVG and >300 KB payloads, and sanitizes invalid optional photos in backups", () => {
    expect(validatePlayerPhotoDataUrl(SAMPLE_PNG_DATA_URL).ok).toBe(true);
    expect(validatePlayerPhotoDataUrl(SAMPLE_WEBP_DATA_URL).ok).toBe(true);
    expect(validatePlayerPhotoDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=").ok).toBe(false);
    expect(validatePlayerPhotoDataUrl("javascript:alert(1)").ok).toBe(false);

    const oversized = `data:image/jpeg;base64,${"A".repeat(420_000)}`;
    expect(validatePlayerPhotoDataUrl(oversized).ok).toBe(false);

    const ws = createEmptyTournamentWorkspace();
    ws.info.tournamentName = "Photo Backup Cup";
    ws.teams = [
      {
        id: "t1",
        name: "Titans",
        players: [
          {
            id: "p1",
            name: "Arjun",
            jnum: "7",
            age: 24,
            dob: "",
            heightCm: 178,
            weightKg: 72,
            contact: "9876543210",
            position: "raider",
            place: "Raider Left",
            captain: true,
            vicecaptain: false,
            photoDataUrl: SAMPLE_PNG_DATA_URL
          }
        ]
      }
    ];

    const exported = exportBackupJsonString(ws);
    const reimported = parseBackupJson(exported);
    expect(reimported.ok).toBe(true);
    expect(reimported.value?.workspace.teams[0]?.players[0]?.photoDataUrl).toBe(SAMPLE_PNG_DATA_URL);

    // Unsafe/corrupted optional photo in JSON should be stripped safely without failing import
    const unsafeRaw = JSON.parse(exported) as Record<string, unknown>;
    const tourney = unsafeRaw.tournament as { teams: Array<{ players: Array<Record<string, unknown>> }> };
    tourney.teams[0]!.players[0]!.photoDataUrl = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
    const sanitized = parseBackupJson(JSON.stringify(unsafeRaw));
    expect(sanitized.ok).toBe(true);
    expect(sanitized.value?.workspace.teams[0]?.players[0]?.photoDataUrl).toBeUndefined();
  });

  it("supports uploading, previewing, rejecting SVG, preserving on edit, replacing, removing, and persisting player photos across reload", async () => {
    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "player_photo_crud_ui"
    });
    const ws = createEmptyTournamentWorkspace();
    ws.info.tournamentName = "Photo UI Cup";
    ws.teams = [{ id: "t1", name: "Titans", players: [] }];
    await adapter.saveWorkspace(ws);

    const { unmount } = render(<App storageAdapter={adapter} />);
    await screen.findByRole("heading", { name: "Photo UI Cup" });

    fireEvent.click(screen.getAllByRole("button", { name: "Players" })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: /Add Player/i }));

    // Reject SVG upload inline
    const fileInput = screen.getByLabelText("Upload player photo");
    const svgFile = new File(["<svg></svg>"], "bad.svg", { type: "image/svg+xml" });
    fireEvent.change(fileInput, { target: { files: [svgFile] } });
    expect(await screen.findByText(/SVG files are not allowed/i)).toBeInTheDocument();

    // Upload valid PNG photo -> preview visible before save
    const pngBytes = Uint8Array.from(atob(SAMPLE_PNG_DATA_URL.split(",")[1]!), (c) => c.charCodeAt(0));
    const pngFile = new File([pngBytes], "arjun.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Remove player photo/i })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Player Name *"), { target: { value: "Arjun" } });
    fireEvent.change(screen.getByLabelText("Jersey Number *"), { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText("Age *"), { target: { value: "24" } });
    fireEvent.change(screen.getByLabelText("Mobile Contact (10 digits) *"), {
      target: { value: "9876543210" }
    });
    fireEvent.change(screen.getByLabelText("Height (cm) *"), { target: { value: "178" } });
    fireEvent.change(screen.getByLabelText("Weight (kg) *"), { target: { value: "72" } });
    fireEvent.change(screen.getByLabelText("Position *"), { target: { value: "raider" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Player" }));

    await waitFor(() => {
      expect(screen.getByTestId("save-status-badge")).toHaveTextContent("Saved");
    });

    // Reload cleanly and verify photo persisted in IndexedDB
    unmount();
    const reloaded = new IndexedDbStorageAdapter({ idbFactory, dbName: "player_photo_crud_ui" });
    const loaded = await reloaded.loadWorkspace();
    expect(loaded.teams[0]?.players[0]?.photoDataUrl).toContain("data:image/png;base64,");

    // Edit other details without touching photo -> photo preserved!
    window.location.hash = "#/players";
    render(<App storageAdapter={reloaded} />);
    await screen.findByText(/Players Roster/i);
    fireEvent.click(screen.getAllByRole("button", { name: "Edit Arjun" })[0]!);
    fireEvent.change(screen.getByLabelText("Weight (kg) *"), { target: { value: "73" } });
    fireEvent.click(screen.getByRole("button", { name: "Update Player" }));
    await waitFor(async () => {
      const afterEdit = await reloaded.loadWorkspace();
      expect(afterEdit.teams[0]?.players[0]?.weightKg).toBe(73);
      expect(afterEdit.teams[0]?.players[0]?.photoDataUrl).toContain("data:image/png;base64,");
    });

    // Replace photo & Remove photo
    fireEvent.click(screen.getAllByRole("button", { name: "Edit Arjun" })[0]!);
    const webpBytes = Uint8Array.from(atob(SAMPLE_WEBP_DATA_URL.split(",")[1]!), (c) => c.charCodeAt(0));
    fireEvent.change(screen.getByLabelText("Upload player photo"), {
      target: { files: [new File([webpBytes], "arjun.webp", { type: "image/webp" })] }
    });
    const editDialog = screen.getByRole("dialog");
    await waitFor(() => {
      expect(within(editDialog).getByRole("img", { name: "Arjun" })).toHaveAttribute("src", SAMPLE_WEBP_DATA_URL);
    });
    fireEvent.click(screen.getByRole("button", { name: /Remove player photo/i }));
    fireEvent.click(screen.getByRole("button", { name: "Update Player" }));
    await waitFor(async () => {
      const afterRemove = await reloaded.loadWorkspace();
      expect(afterRemove.teams[0]?.players[0]?.photoDataUrl).toBeUndefined();
    });
  }, 25000);

  it("displays photos in Dashboard Top Players, preserves Points Table -> Team Progress & Browser Back profile navigation", async () => {
    const adapter = new IndexedDbStorageAdapter({
      idbFactory: new IDBFactory(),
      dbName: "top_players_dashboard_nav"
    });
    const ws = createEmptyTournamentWorkspace();
    ws.info.tournamentName = "Super League";
    ws.teams = [
      {
        id: "t1",
        name: "Titans",
        players: [
          {
            id: "p1",
            name: "Arjun",
            jnum: "7",
            age: 24,
            dob: "",
            heightCm: 178,
            weightKg: 72,
            contact: "9876543210",
            position: "raider",
            place: "Left",
            captain: true,
            vicecaptain: false,
            photoDataUrl: SAMPLE_PNG_DATA_URL
          }
        ]
      },
      {
        id: "t2",
        name: "Warriors",
        players: [
          {
            id: "p2",
            name: "Vikram",
            jnum: "9",
            age: 25,
            dob: "",
            heightCm: 180,
            weightKg: 74,
            contact: "9123456789",
            position: "defender",
            place: "Corner",
            captain: true,
            vicecaptain: false
          }
        ]
      }
    ];

    let f = startMatchLive(
      {
        id: "f1",
        format: "roundrobin",
        roundNumber: 1,
        roundLabel: "Round 1",
        team1Id: "t1",
        team2Id: "t2",
        team1Name: "Titans",
        team2Name: "Warriors",
        status: "Upcoming",
        score1: null,
        score2: null,
        winnerTeamName: null,
        breakdown: null,
        liveState: null,
        timer: createDefaultTimerState(),
        completedAt: null
      },
      ws.teams[0]!,
      ws.teams[1]!,
      1000
    );
    f = applyRaidPoint(f, 1, "p1", 1, 1100).fixture;
    f = applyRaidPoint(f, 1, "p1", 1, 1200).fixture;
    f = applyDefencePoint(f, 2, "p2", 1, 1300).fixture;
    ws.fixtures = [completeMatch(f, 1400)];
    await adapter.saveWorkspace(ws);

    render(<App storageAdapter={adapter} />);
    await screen.findByTestId("top-players-section");

    const raiderCard = screen.getByTestId("top-raider-card");
    expect(within(raiderCard).getByRole("img", { name: "Arjun" })).toHaveAttribute(
      "src",
      SAMPLE_PNG_DATA_URL
    );
    expect(within(raiderCard).getByText("2 Raid Pts")).toBeInTheDocument();

    const topPlayers = screen.getByTestId("top-players-section");
    expect(within(topPlayers).getByTestId("top-raiders-list")).toHaveTextContent("Arjun");
    expect(within(topPlayers).getByTestId("top-defenders-list")).toHaveTextContent("Vikram");
    expect(within(topPlayers).getByTestId("top-allrounders-list")).toHaveTextContent("Arjun");

    // Clicking Top Raider opens Players profile modal; hashchange back closes modal cleanly
    fireEvent.click(within(raiderCard).getByRole("button", { name: /View profile Arjun/i }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("#7 Arjun");

    window.location.hash = "#/players";
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Points Table -> Team Progress navigation
    fireEvent.click(screen.getAllByRole("button", { name: "Points Table" })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Open team progress for Titans" }));
    expect(await screen.findByTestId("team-progress-page")).toBeInTheDocument();
    expect(screen.getByText("Titans", { selector: "h2" })).toBeInTheDocument();
  }, 20000);
});
