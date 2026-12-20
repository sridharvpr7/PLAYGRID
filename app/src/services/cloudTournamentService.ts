import type { TournamentWorkspace } from "../domain/models.ts";
import type { AuthUser } from "./authService.ts";

export interface CloudTournamentSummary {
  id: string;
  ownerId: string;
  name: string;
  updatedAt: string;
  teamCount: number;
  fixtureCount: number;
}

/**
 * Provider-neutral cloud tournament repository contract designed for
 * Cloud Firestore (`users/{uid}/tournaments/{tournamentId}`).
 */
export interface CloudTournamentRepository {
  listOwnedTournaments(
    ownerId: string
  ): Promise<{ ok: true; tournaments: CloudTournamentSummary[] } | { ok: false; error: string }>;
  getOwnedTournament(
    tournamentId: string,
    ownerId: string
  ): Promise<
    | { ok: true; workspace: TournamentWorkspace | null }
    | { ok: false; error: string }
  >;
  createTournament(
    workspace: TournamentWorkspace,
    ownerId: string
  ): Promise<{ ok: true; workspace: TournamentWorkspace } | { ok: false; error: string }>;
  updateTournament(
    workspace: TournamentWorkspace,
    ownerId: string
  ): Promise<{ ok: true; workspace: TournamentWorkspace } | { ok: false; error: string }>;
  deleteTournament(
    tournamentId: string,
    ownerId: string
  ): Promise<{ ok: true } | { ok: false; error: string }>;
}

/**
 * Provider-neutral media storage contract designed for Firebase Storage
 * (`tournaments/{ownerId}/{tournamentId}/assets/...`).
 */
export interface CloudMediaStorageService {
  uploadAsset(params: {
    ownerId: string;
    tournamentId: string;
    path: string;
    blob: Blob;
  }): Promise<{ ok: true; downloadUrl: string; storagePath: string } | { ok: false; error: string }>;
  deleteAsset(storagePath: string): Promise<{ ok: true } | { ok: false; error: string }>;
}

export function generateOwnedTournamentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `tour_${crypto.randomUUID()}`;
  }
  return `tour_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function assignTournamentOwnership(
  workspace: TournamentWorkspace,
  owner: AuthUser,
  options?: { forceNewId?: boolean; cloudSyncedAt?: string | null }
): TournamentWorkspace {
  const shouldMintId =
    Boolean(options?.forceNewId) ||
    !workspace.id ||
    workspace.id === "default_tournament";

  return {
    ...workspace,
    id: shouldMintId ? generateOwnedTournamentId() : workspace.id,
    ownerId: owner.id,
    ownerEmail: owner.email,
    ownerName: owner.name,
    ownershipStatus: "cloud_owned",
    cloudSyncedAt:
      options && "cloudSyncedAt" in options
        ? options.cloudSyncedAt ?? null
        : workspace.cloudSyncedAt ?? null,
    updatedAt: new Date().toISOString()
  };
}

export function canUserModifyWorkspace(
  workspace: TournamentWorkspace,
  user: AuthUser | null,
  options?: { cloudAuthActive?: boolean }
): { allowed: true } | { allowed: false; reason: "auth_required" | "not_owner"; message: string } {
  const cloudAuthActive = Boolean(options?.cloudAuthActive);

  // If workspace is explicitly owned in cloud, require matching authenticated owner when cloud auth is active
  if (workspace.ownershipStatus === "cloud_owned" || Boolean(workspace.ownerId)) {
    if (!user && cloudAuthActive) {
      return {
        allowed: false,
        reason: "auth_required",
        message: "Sign in with Google to edit or sync your tournament."
      };
    }
    if (user && workspace.ownerId && workspace.ownerId !== user.id) {
      return {
        allowed: false,
        reason: "not_owner",
        message: "Access denied: you do not own this tournament."
      };
    }
  }

  // When cloud authentication is enabled, creating a brand-new tournament requires sign-in
  const hasSavedName = workspace.info.tournamentName.trim().length > 0;
  if (!hasSavedName && cloudAuthActive && !user) {
    return {
      allowed: false,
      reason: "auth_required",
      message: "Sign in with Google to create a tournament."
    };
  }

  return { allowed: true };
}

export interface LocalMigrationAssessment {
  hasUnclaimedLocalData: boolean;
  hasCrossUserConflict: boolean;
  localTournamentName: string;
  localTeamCount: number;
  localFixtureCount: number;
}

export function assessLocalMigration(
  localWorkspace: TournamentWorkspace,
  authUser: AuthUser | null
): LocalMigrationAssessment {
  const hasMeaningfulData =
    localWorkspace.info.tournamentName.trim().length > 0 ||
    localWorkspace.teams.length > 0 ||
    localWorkspace.fixtures.length > 0;

  const hasCrossUserConflict = Boolean(
    authUser &&
      localWorkspace.ownerId &&
      localWorkspace.ownerId !== authUser.id &&
      hasMeaningfulData
  );

  const hasUnclaimedLocalData = Boolean(
    authUser && !localWorkspace.ownerId && hasMeaningfulData
  );

  return {
    hasUnclaimedLocalData,
    hasCrossUserConflict,
    localTournamentName:
      localWorkspace.info.tournamentName.trim() || "Untitled Local Tournament",
    localTeamCount: localWorkspace.teams.length,
    localFixtureCount: localWorkspace.fixtures.length
  };
}
