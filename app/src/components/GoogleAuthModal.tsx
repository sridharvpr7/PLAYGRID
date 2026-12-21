import { LogIn, ShieldCheck, WifiOff, X } from "lucide-react";

export interface GoogleAuthModalProps {
  open: boolean;
  reasonMessage?: string | null;
  cloudConfigured: boolean;
  isOnline: boolean;
  errorMessage?: string | null;
  busy?: boolean;
  onSignInWithGoogle: () => void;
  onCancel: () => void;
}

export function GoogleAuthModal({
  open,
  reasonMessage,
  cloudConfigured,
  isOnline,
  errorMessage,
  busy = false,
  onSignInWithGoogle,
  onCancel
}: GoogleAuthModalProps) {
  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="google-auth-modal-title"
      data-testid="google-auth-modal"
    >
      <div className="modal-panel">
        <div className="auth-brand">
          <img src={`${import.meta.env.BASE_URL}assets/logo.webp`} alt="PlayGrid Logo" />
          <div><strong>PlayGrid</strong><span>Every Game. One Platform.</span></div>
        </div>
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <ShieldCheck size={20} color="var(--accent-info)" />
            <h2 id="google-auth-modal-title" style={{ fontSize: 18, fontWeight: 800 }}>
              Google Login Required
            </h2>
          </div>
          <button
            type="button"
            className="btn"
            aria-label="Close login prompt"
            onClick={onCancel}
          >
            <X size={16} />
          </button>
        </div>

        <p style={{ color: "var(--text-secondary)", fontSize: 14, lineHeight: 1.55 }}>
          {reasonMessage ||
            "Sign in with Google via Firebase Authentication to verify your account before creating a new tournament."}
        </p>

        {!isOnline ? (
          <div className="state-banner error" role="alert">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <WifiOff size={16} />
              You are currently offline. Existing IndexedDB data remains safe; reconnect to sign in with Google.
            </span>
          </div>
        ) : null}

        {!cloudConfigured ? (
          <div className="warning-callout" role="status" data-testid="firebase-config-missing-notice">
            <div className="warning-callout-head">Firebase Configuration Missing</div>
            <p style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
              Add <code>VITE_FIREBASE_API_KEY</code>, <code>VITE_FIREBASE_AUTH_DOMAIN</code>,{" "}
              <code>VITE_FIREBASE_PROJECT_ID</code>, and <code>VITE_FIREBASE_APP_ID</code> in{" "}
              <code>app/.env.local</code> to enable Google Sign-In.
            </p>
          </div>
        ) : null}

        {errorMessage ? (
          <div className="state-banner error" role="alert" data-testid="google-auth-modal-error">
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            data-testid="modal-google-signin-btn"
            disabled={busy || !isOnline}
            onClick={onSignInWithGoogle}
          >
            <LogIn size={16} />
            {busy ? "Signing in with Google..." : "Sign in with Google"}
          </button>
        </div>
      </div>
    </div>
  );
}
