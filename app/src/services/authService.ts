import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type Auth,
  type User
} from "firebase/auth";
import {
  createGoogleAuthProvider,
  getFirebaseClientStatus
} from "./firebaseClient.ts";

export interface AuthUser {
  id: string;
  email: string | null;
  name: string;
  avatarUrl?: string | null;
}

export type AuthStatus =
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "cloud_unavailable"
  | "session_expired"
  | "offline";

export interface AuthStateSnapshot {
  status: AuthStatus;
  user: AuthUser | null;
  cloudConfigured: boolean;
  isOnline: boolean;
  error: string | null;
}

export type AuthListener = (snapshot: AuthStateSnapshot) => void;

export interface AuthService {
  isCloudConfigured(): boolean;
  getState(): AuthStateSnapshot;
  subscribe(listener: AuthListener): () => void;
  initialize(): Promise<AuthStateSnapshot>;
  signInWithGoogle(): Promise<
    | { ok: true }
    | { ok: false; cancelled?: boolean; error: string }
  >;
  signOut(): Promise<{ ok: true } | { ok: false; error: string }>;
  clearError(): void;
  dispose?(): void;
}

export function mapFirebaseUser(user: User | null | undefined): AuthUser | null {
  if (!user || !user.uid) return null;
  return {
    id: user.uid,
    email: user.email ?? null,
    name: user.displayName?.trim() || user.email || "Signed-in User",
    avatarUrl: user.photoURL ?? null
  };
}

export function formatFirebaseAuthError(err: unknown): {
  cancelled: boolean;
  expired: boolean;
  message: string;
} {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : "";
  const rawMessage = err instanceof Error ? err.message : "Authentication error occurred.";

  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return {
      cancelled: true,
      expired: false,
      message: "Google sign-in was cancelled. Click Sign in with Google whenever you are ready."
    };
  }
  if (code === "auth/network-request-failed") {
    return {
      cancelled: false,
      expired: false,
      message: "Network failure while connecting to Google Authentication. Check your internet connection."
    };
  }
  if (code === "auth/unauthorized-domain") {
    return {
      cancelled: false,
      expired: false,
      message:
        "This domain is not authorized in Firebase Authentication. Add it under Firebase Console -> Authentication -> Settings -> Authorized domains."
    };
  }
  if (code === "auth/operation-not-allowed") {
    return {
      cancelled: false,
      expired: false,
      message:
        "Google Sign-In provider is disabled in Firebase Console. Enable Google under Authentication -> Sign-in method."
    };
  }
  if (code === "auth/user-token-expired" || code === "auth/requires-recent-login") {
    return {
      cancelled: false,
      expired: true,
      message: "Your Firebase session expired. Please sign in with Google again."
    };
  }

  return {
    cancelled: false,
    expired: false,
    message: rawMessage
  };
}

function getBrowserOnlineState(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") {
    return true;
  }
  return navigator.onLine;
}

export class FirebaseAuthService implements AuthService {
  private readonly authProvider: () => { configured: boolean; auth: Auth | null; error: string | null };
  private state: AuthStateSnapshot;
  private listeners = new Set<AuthListener>();
  private unsubAuth: (() => void) | null = null;
  private networkCleanup: (() => void) | null = null;
  private hadSession = false;

  constructor(options?: { auth?: Auth | null; configError?: string | null }) {
    if (options && "auth" in options) {
      const configured = Boolean(options.auth);
      this.authProvider = () => ({
        configured,
        auth: options.auth ?? null,
        error: options.configError ?? null
      });
    } else {
      this.authProvider = () => {
        const st = getFirebaseClientStatus();
        return { configured: st.configured, auth: st.auth, error: st.error };
      };
    }

    const initCheck = this.authProvider();
    const isOnline = getBrowserOnlineState();
    this.state = {
      status: initCheck.configured ? "loading" : "cloud_unavailable",
      user: null,
      cloudConfigured: initCheck.configured,
      isOnline,
      error: initCheck.error
    };
  }

  isCloudConfigured(): boolean {
    return this.state.cloudConfigured;
  }

  getState(): AuthStateSnapshot {
    return this.state;
  }

  subscribe(listener: AuthListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(next: AuthStateSnapshot): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  clearError(): void {
    if (!this.state.error) return;
    this.setState({ ...this.state, error: null });
  }

  private bindNetworkListeners(): void {
    if (this.networkCleanup || typeof window === "undefined") return;
    const onOnline = () => {
      this.setState({
        ...this.state,
        isOnline: true,
        status: this.state.user
          ? "authenticated"
          : this.state.cloudConfigured
            ? "unauthenticated"
            : "cloud_unavailable"
      });
    };
    const onOffline = () => {
      this.setState({
        ...this.state,
        isOnline: false,
        status: this.state.user ? "authenticated" : "offline"
      });
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    this.networkCleanup = () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }

  async initialize(): Promise<AuthStateSnapshot> {
    this.bindNetworkListeners();
    const isOnline = getBrowserOnlineState();
    const { configured, auth, error: configError } = this.authProvider();

    if (!configured || !auth) {
      const next: AuthStateSnapshot = {
        status: "cloud_unavailable",
        user: null,
        cloudConfigured: false,
        isOnline,
        error: configError
      };
      this.setState(next);
      return next;
    }

    try {
      await getRedirectResult(auth);
    } catch (redirectErr: unknown) {
      const parsed = formatFirebaseAuthError(redirectErr);
      this.setState({
        ...this.state,
        error: parsed.message
      });
    }

    return await new Promise<AuthStateSnapshot>((resolve) => {
      let resolved = false;
      this.unsubAuth?.();
      this.unsubAuth = onAuthStateChanged(
        auth,
        (fbUser) => {
          const mapped = mapFirebaseUser(fbUser);
          if (mapped) {
            this.hadSession = true;
          }
          const onlineNow = getBrowserOnlineState();
          const next: AuthStateSnapshot = {
            status: mapped
              ? "authenticated"
              : !onlineNow
                ? "offline"
                : this.hadSession
                  ? "session_expired"
                  : "unauthenticated",
            user: mapped,
            cloudConfigured: true,
            isOnline: onlineNow,
            error:
              !mapped && this.hadSession
                ? "Session ended. Sign in with Google again to create new tournaments."
                : mapped
                  ? null
                  : this.state.error
          };
          this.setState(next);
          if (!resolved) {
            resolved = true;
            resolve(next);
          }
        },
        (listenerErr) => {
          const parsed = formatFirebaseAuthError(listenerErr);
          const next: AuthStateSnapshot = {
            status: getBrowserOnlineState() ? "unauthenticated" : "offline",
            user: null,
            cloudConfigured: true,
            isOnline: getBrowserOnlineState(),
            error: parsed.message
          };
          this.setState(next);
          if (!resolved) {
            resolved = true;
            resolve(next);
          }
        }
      );
    });
  }

  async signInWithGoogle(): Promise<
    { ok: true } | { ok: false; cancelled?: boolean; error: string }
  > {
    if (!getBrowserOnlineState()) {
      const msg = "You are offline. Local IndexedDB data is safe; reconnect to sign in with Google.";
      this.setState({ ...this.state, isOnline: false, status: "offline", error: msg });
      return { ok: false, error: msg };
    }

    const { configured, auth, error: configError } = this.authProvider();
    if (!configured || !auth) {
      const msg =
        configError ??
        "Firebase configuration is missing. Add VITE_FIREBASE_* values in app/.env.local to enable Google Sign-In.";
      this.setState({ ...this.state, cloudConfigured: false, status: "cloud_unavailable", error: msg });
      return { ok: false, error: msg };
    }

    const provider = createGoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
      this.setState({ ...this.state, error: null });
      return { ok: true };
    } catch (err: unknown) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code ?? "")
          : "";

      if (code === "auth/popup-blocked") {
        try {
          await signInWithRedirect(auth, provider);
          return { ok: true };
        } catch (redirErr: unknown) {
          const parsedRedir = formatFirebaseAuthError(redirErr);
          this.setState({ ...this.state, error: parsedRedir.message });
          return { ok: false, cancelled: parsedRedir.cancelled, error: parsedRedir.message };
        }
      }

      const parsed = formatFirebaseAuthError(err);
      this.setState({
        ...this.state,
        status: parsed.expired ? "session_expired" : this.state.status,
        error: parsed.message
      });
      return { ok: false, cancelled: parsed.cancelled, error: parsed.message };
    }
  }

  async signOut(): Promise<{ ok: true } | { ok: false; error: string }> {
    this.hadSession = false;
    const { auth } = this.authProvider();
    if (!auth) {
      this.setState({
        ...this.state,
        user: null,
        status: this.state.cloudConfigured ? "unauthenticated" : "cloud_unavailable",
        error: null
      });
      return { ok: true };
    }

    try {
      await firebaseSignOut(auth);
      this.setState({
        ...this.state,
        user: null,
        status: getBrowserOnlineState() ? "unauthenticated" : "offline",
        error: null
      });
      return { ok: true };
    } catch (err: unknown) {
      const parsed = formatFirebaseAuthError(err);
      this.setState({
        ...this.state,
        user: null,
        status: getBrowserOnlineState() ? "unauthenticated" : "offline",
        error: `Signed out locally (${parsed.message})`
      });
      return { ok: false, error: parsed.message };
    }
  }

  dispose(): void {
    this.unsubAuth?.();
    this.unsubAuth = null;
    this.networkCleanup?.();
    this.networkCleanup = null;
  }
}
