export type AppRouteId =
  | "dashboard"
  | "tournament"
  | "teams"
  | "players"
  | "points"
  | "fixtures"
  | "live"
  | "analysis"
  | "settings";

export interface AppRouteMeta {
  id: AppRouteId;
  label: string;
  shortLabel: string;
  hash: string;
  migrationGroup: string;
}

export const APP_ROUTES: AppRouteMeta[] = [
  { id: "dashboard", label: "Dashboard", shortLabel: "Home", hash: "#/dashboard", migrationGroup: "Group 1" },
  { id: "tournament", label: "Tournament", shortLabel: "Event", hash: "#/tournament", migrationGroup: "Group 2" },
  { id: "teams", label: "Teams", shortLabel: "Teams", hash: "#/teams", migrationGroup: "Group 3" },
  { id: "players", label: "Players", shortLabel: "Players", hash: "#/players", migrationGroup: "Group 3" },
  { id: "points", label: "Points Table", shortLabel: "Points", hash: "#/points", migrationGroup: "Group 4" },
  { id: "fixtures", label: "Fixtures", shortLabel: "Matches", hash: "#/fixtures", migrationGroup: "Group 4" },
  { id: "live", label: "Live Match", shortLabel: "Live", hash: "#/live", migrationGroup: "Group 5" },
  { id: "analysis", label: "Analysis", shortLabel: "Stats", hash: "#/analysis", migrationGroup: "Group 6" },
  { id: "settings", label: "Settings", shortLabel: "Settings", hash: "#/settings", migrationGroup: "Group 7" }
];

export function resolveRouteFromHash(hash: string): AppRouteId {
  const cleaned = hash.split("?")[0]!.replace(/^#\/?/, "").toLowerCase();
  const found = APP_ROUTES.find((r) => r.id === cleaned);
  return found ? found.id : "dashboard";
}
