import type { MatchStatus } from "../domain/models.ts";

export interface StatusBadgeProps {
  status: MatchStatus;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const variant =
    status === "Completed"
      ? "success"
      : status === "Live"
        ? "live"
        : status === "Abandoned"
          ? "danger"
          : "upcoming";
  return <span className={`badge ${variant}`}>{status}</span>;
}
