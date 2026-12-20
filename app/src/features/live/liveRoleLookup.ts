import type { Fixture, TournamentWorkspace } from "../../domain/models.ts";

export interface PlayerRoleInfo {
  captain: boolean;
  vicecaptain: boolean;
  photoDataUrl?: string;
}

/**
 * Looks up captain/vice-captain flags and optional player photos from workspace team rosters
 * without duplicating image data inside MatchLiveState.
 */
export function buildPlayerRoleMap(
  workspace: TournamentWorkspace,
  fixture: Fixture
): Map<string, PlayerRoleInfo> {
  const map = new Map<string, PlayerRoleInfo>();
  for (const team of workspace.teams) {
    if (team.id !== fixture.team1Id && team.id !== fixture.team2Id) continue;
    for (const p of team.players) {
      map.set(p.id, {
        captain: p.captain,
        vicecaptain: p.vicecaptain,
        ...(p.photoDataUrl ? { photoDataUrl: p.photoDataUrl } : {})
      });
    }
  }
  return map;
}

export function getTeamLogoUrl(
  workspace: TournamentWorkspace,
  teamId: string | null
): string | undefined {
  if (!teamId) return undefined;
  return workspace.teams.find((t) => t.id === teamId)?.logoDataUrl;
}
