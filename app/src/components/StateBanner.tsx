import type { ReactNode } from "react";

export interface StateBannerProps {
  tone: "info" | "success" | "error";
  message: string;
  action?: ReactNode;
  onDismiss?: () => void;
}

export function StateBanner({ tone, message, action, onDismiss }: StateBannerProps) {
  return (
    <div className={`state-banner ${tone}`} role={tone === "error" ? "alert" : "status"}>
      <span style={{ fontSize: 13, fontWeight: 600 }}>{message}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {action}
        {onDismiss ? (
          <button type="button" className="btn" onClick={onDismiss} aria-label="Dismiss message">
            Dismiss
          </button>
        ) : null}
      </div>
    </div>
  );
}
