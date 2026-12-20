// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { App } from "../../src/app/App.tsx";
import { AuthProvider, useAuth } from "../../src/auth/AuthContext.tsx";
import { createEmptyTournamentWorkspace } from "../../src/domain/validation.ts";
import { IndexedDbStorageAdapter } from "../../src/platform/web/indexedDbAdapter.ts";
import {
  formatFirebaseAuthError,
  type AuthListener,
  type AuthService,
  type AuthStateSnapshot
} from "../../src/services/authService.ts";
import {
  readFirebaseEnvConfig,
  validateFirebaseConfig
} from "../../src/services/firebaseClient.ts";

class MockFirebaseAuthService implements AuthService {
  private state: AuthStateSnapshot;
  private listeners = new Set<AuthListener>();
  signInOutcome: { ok: true } | { ok: false; cancelled?: boolean; error: string } = { ok: true };

  constructor(initial?: Partial<AuthStateSnapshot>) {
    this.state = {
      status: "unauthenticated",
      user: null,
      cloudConfigured: true,
      isOnline: true,
      error: null,
      ...initial
    };
  }

  private emit(next: AuthStateSnapshot) {
    this.state = next;
    for (const l of this.listeners) l(this.state);
  }

  isCloudConfigured() {
    return this.state.cloudConfigured;
  }

  getState() {
    return this.state;
  }

  subscribe(listener: AuthListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async initialize() {
    return this.state;
  }

  async signInWithGoogle() {
    if (!this.state.cloudConfigured) {
      const error = "Firebase configuration missing.";
      this.emit({ ...this.state, status: "cloud_unavailable", error });
      return { ok: false as const, error };
    }
    if (!this.signInOutcome.ok) {
      this.emit({ ...this.state, error: this.signInOutcome.error });
      return this.signInOutcome;
    }
    this.emit({
      ...this.state,
      status: "authenticated",
      user: {
        id: "firebase_uid_123",
        email: "coach.kabbadi@example.com",
        name: "Coach Karthik",
        avatarUrl: null
      },
      error: null
    });
    return { ok: true as const };
  }

  async signOut() {
    this.emit({
      ...this.state,
      status: "unauthenticated",
      user: null,
      error: null
    });
    return { ok: true as const };
  }

  clearError() {
    this.emit({ ...this.state, error: null });
  }

  pushExternalState(partial: Partial<AuthStateSnapshot>) {
    this.emit({ ...this.state, ...partial });
  }
}

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("Firebase Integration (Phase 1) — Config, AuthProvider, Login/Logout & Tournament Gate", () => {
  it("validates Vite Firebase environment config and rejects missing fields or Admin SDK private keys", () => {
    const emptyCfg = readFirebaseEnvConfig({});
    const missing = validateFirebaseConfig(emptyCfg);
    expect(missing.valid).toBe(false);
    expect(missing.error).toContain("VITE_FIREBASE_API_KEY");

    const placeholderCfg = readFirebaseEnvConfig({
      VITE_FIREBASE_API_KEY: "your_firebase_api_key",
      VITE_FIREBASE_AUTH_DOMAIN: "your-project-id.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "your-project-id",
      VITE_FIREBASE_APP_ID: "1:000000000000:web:your_app_id"
    });
    expect(validateFirebaseConfig(placeholderCfg).valid).toBe(false);

    const leakedAdminKey = readFirebaseEnvConfig({
      VITE_FIREBASE_API_KEY: "AIzaSyPublicKey",
      VITE_FIREBASE_AUTH_DOMAIN: "kabbadi.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "kabbadi-pro",
      VITE_FIREBASE_APP_ID: "1:123456:web:abcdef",
      VITE_FIREBASE_STORAGE_BUCKET: "BEGIN PRIVATE KEY firebase-adminsdk"
    });
    const secCheck = validateFirebaseConfig(leakedAdminKey);
    expect(secCheck.valid).toBe(false);
    expect(secCheck.error).toMatch(/Security error/i);

    const validCfg = readFirebaseEnvConfig({
      VITE_FIREBASE_API_KEY: "AIzaSyPublicWebKey123",
      VITE_FIREBASE_AUTH_DOMAIN: "kabbadi-pro.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "kabbadi-pro",
      VITE_FIREBASE_STORAGE_BUCKET: "kabbadi-pro.firebasestorage.app",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "1234567890",
      VITE_FIREBASE_APP_ID: "1:1234567890:web:abcdef123456"
    });
    expect(validateFirebaseConfig(validCfg)).toEqual({ valid: true, error: null });
  });

  it("formats Firebase popup cancel, network failure, and expired token errors gracefully", () => {
    const cancel = formatFirebaseAuthError({ code: "auth/popup-closed-by-user", message: "closed" });
    expect(cancel.cancelled).toBe(true);
    expect(cancel.message).toMatch(/cancelled/i);

    const net = formatFirebaseAuthError({ code: "auth/network-request-failed", message: "net" });
    expect(net.cancelled).toBe(false);
    expect(net.message).toMatch(/Network failure/i);

    const exp = formatFirebaseAuthError({ code: "auth/user-token-expired", message: "exp" });
    expect(exp.expired).toBe(true);
  });

  it("provides reusable AuthProvider and useAuth hook for sign-in, sign-out, and loading states", async () => {
    const mockService = new MockFirebaseAuthService();

    function HookProbe() {
      const auth = useAuth();
      return (
        <div>
          <span data-testid="probe-status">{auth.status}</span>
          <span data-testid="probe-user">{auth.user?.name ?? "guest"}</span>
          <button type="button" onClick={() => void auth.signInWithGoogle()}>
            Login
          </button>
          <button type="button" onClick={() => void auth.signOut()}>
            Logout
          </button>
        </div>
      );
    }

    render(
      <AuthProvider authService={mockService}>
        <HookProbe />
      </AuthProvider>
    );

    expect(screen.getByTestId("probe-status")).toHaveTextContent("unauthenticated");
    expect(screen.getByTestId("probe-user")).toHaveTextContent("guest");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Login" }));
    });
    expect(screen.getByTestId("probe-status")).toHaveTextContent("authenticated");
    expect(screen.getByTestId("probe-user")).toHaveTextContent("Coach Karthik");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    });
    expect(screen.getByTestId("probe-status")).toHaveTextContent("unauthenticated");
    expect(screen.getByTestId("probe-user")).toHaveTextContent("guest");
  });

  it("blocks tournament creation when logged out, unlocks creation after Google Sign-In, and preserves local IndexedDB across sign-out", async () => {
    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "firebase_auth_gate_db"
    });
    const mockAuth = new MockFirebaseAuthService();

    window.location.hash = "#/tournament";
    render(<App storageAdapter={adapter} authService={mockAuth} />);

    // 1. Logged-out user cannot access tournament creation form
    expect(await screen.findByTestId("auth-create-tournament-prompt")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Create Tournament" })).not.toBeInTheDocument();

    // 2. Sign in with Google via Tournament Gate button -> unlocks Create Tournament
    await act(async () => {
      fireEvent.click(screen.getByTestId("tournament-google-login-btn"));
    });

    expect(await screen.findByRole("heading", { name: "Create Tournament" })).toBeInTheDocument();
    expect(screen.getByTestId("auth-user-name")).toHaveTextContent("Coach Karthik");

    // 3. Create tournament & persist locally in IndexedDB
    fireEvent.change(screen.getByLabelText("Tournament Name *"), {
      target: { value: "Firebase Phase 1 Cup" }
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Tournament/i }));
    expect(await screen.findByRole("heading", { name: "Firebase Phase 1 Cup" })).toBeInTheDocument();

    // 4. Logout does NOT delete or overwrite IndexedDB tournament data & keeps existing tournament readable
    await act(async () => {
      fireEvent.click(screen.getAllByTestId("sidebar-logout-btn")[0]!);
    });

    await waitFor(() => {
      expect(screen.queryByTestId("auth-user-name")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("heading", { name: "Firebase Phase 1 Cup" })).toBeInTheDocument();

    const stored = await adapter.loadWorkspace();
    expect(stored.info.tournamentName).toBe("Firebase Phase 1 Cup");

    // 5. Clicking "New Tournament" while logged out prompts Google Login instead of clearing local data
    fireEvent.click(screen.getByTestId("create-new-tournament-btn"));
    expect(await screen.findByTestId("google-auth-modal")).toBeInTheDocument();
    expect(stored.info.tournamentName).toBe("Firebase Phase 1 Cup");
  });

  it("preserves existing local tournament access when Firebase config is missing and handles popup cancellation gracefully", async () => {
    const idbFactory = new IDBFactory();
    const adapter = new IndexedDbStorageAdapter({
      idbFactory,
      dbName: "firebase_missing_cfg_db"
    });
    const ws = createEmptyTournamentWorkspace();
    ws.info.tournamentName = "Offline Local Invitational";
    await adapter.saveWorkspace(ws);

    const mockAuth = new MockFirebaseAuthService({
      status: "cloud_unavailable",
      cloudConfigured: false,
      user: null
    });

    window.location.hash = "#/tournament";
    render(<App storageAdapter={adapter} authService={mockAuth} />);

    // Existing local tournament remains readable offline / unconfigured
    expect(await screen.findByRole("heading", { name: "Offline Local Invitational" })).toBeInTheDocument();
    expect(screen.getByTestId("tournament-local-badge")).toHaveTextContent("Local IndexedDB Storage");

    // Attempting login when config missing shows helpful configuration notice inside modal
    fireEvent.click(screen.getAllByTestId("sidebar-login-btn")[0]!);
    expect(await screen.findByTestId("google-auth-modal")).toBeInTheDocument();
    expect(screen.getByTestId("firebase-config-missing-notice")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Verify popup cancel feedback works cleanly when configured
    await act(async () => {
      mockAuth.pushExternalState({ cloudConfigured: true, status: "unauthenticated" });
    });
    mockAuth.signInOutcome = {
      ok: false,
      cancelled: true,
      error: "Google sign-in was cancelled."
    };
    await act(async () => {
      fireEvent.click(screen.getAllByTestId("sidebar-login-btn")[0]!);
    });
    expect(screen.getByRole("status")).toHaveTextContent(/Google sign-in was cancelled/i);
  });
});
