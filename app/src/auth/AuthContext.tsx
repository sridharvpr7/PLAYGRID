import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from "react";
import {
  FirebaseAuthService,
  type AuthService,
  type AuthStateSnapshot
} from "../services/authService.ts";

export interface AuthContextValue extends AuthStateSnapshot {
  loading: boolean;
  busy: boolean;
  loginPromptOpen: boolean;
  loginPromptReason: string | null;
  signInWithGoogle: () => Promise<
    | { ok: true }
    | { ok: false; cancelled?: boolean; error: string }
  >;
  signOut: () => Promise<{ ok: true } | { ok: false; error: string }>;
  clearError: () => void;
  openLoginPrompt: (reason?: string) => void;
  closeLoginPrompt: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  authService?: AuthService;
  children: ReactNode;
}

export function AuthProvider({ authService, children }: AuthProviderProps) {
  const service = useMemo<AuthService>(
    () => authService ?? new FirebaseAuthService(),
    [authService]
  );

  const [snapshot, setSnapshot] = useState<AuthStateSnapshot>(() => service.getState());
  const [busy, setBusy] = useState(false);
  const [loginPromptOpen, setLoginPromptOpen] = useState(false);
  const [loginPromptReason, setLoginPromptReason] = useState<string | null>(null);

  useEffect(() => {
    setSnapshot(service.getState());
    const unsub = service.subscribe((next) => {
      setSnapshot(next);
      if (next.user) {
        setLoginPromptOpen(false);
        setLoginPromptReason(null);
      }
    });
    void service.initialize();
    return () => {
      unsub();
      service.dispose?.();
    };
  }, [service]);

  const signInWithGoogle = useCallback(async () => {
    setBusy(true);
    try {
      return await service.signInWithGoogle();
    } finally {
      setBusy(false);
    }
  }, [service]);

  const signOut = useCallback(async () => {
    setBusy(true);
    try {
      return await service.signOut();
    } finally {
      setBusy(false);
    }
  }, [service]);

  const clearError = useCallback(() => {
    service.clearError();
  }, [service]);

  const openLoginPrompt = useCallback((reason?: string) => {
    setLoginPromptReason(reason ?? null);
    setLoginPromptOpen(true);
  }, []);

  const closeLoginPrompt = useCallback(() => {
    setLoginPromptOpen(false);
    setLoginPromptReason(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...snapshot,
      loading: snapshot.status === "loading",
      busy,
      loginPromptOpen,
      loginPromptReason,
      signInWithGoogle,
      signOut,
      clearError,
      openLoginPrompt,
      closeLoginPrompt
    }),
    [
      snapshot,
      busy,
      loginPromptOpen,
      loginPromptReason,
      signInWithGoogle,
      signOut,
      clearError,
      openLoginPrompt,
      closeLoginPrompt
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return ctx;
}
