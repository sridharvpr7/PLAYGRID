import type { CanonicalBackupV2, TournamentWorkspace } from "../domain/models.ts";
import { parseBackupJson } from "../domain/validation.ts";
import type { StorageAdapter } from "../platform/types.ts";

export function buildCanonicalBackupV2(workspace: TournamentWorkspace): CanonicalBackupV2 {
  return {
    app: "Kabaddi Pro",
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    tournament: workspace
  };
}

export function exportBackupJsonString(workspace: TournamentWorkspace): string {
  return JSON.stringify(buildCanonicalBackupV2(workspace), null, 2);
}

/**
 * Exports a Group 1 legacy-compatible v1 JSON payload for round-trip portability
 * with the preserved legacy application.
 */
export function exportLegacyV1CompatibleJsonString(workspace: TournamentWorkspace): string {
  const teams = workspace.teams.map((t) => ({
    name: t.name,
    players: t.players.map((p) => ({
      name: p.name,
      jnum: p.jnum,
      age: String(p.age || ""),
      dob: p.dob,
      height: String(p.heightCm || ""),
      weight: p.weightKg,
      contact: p.contact,
      position: p.position,
      place: p.place,
      captain: p.captain,
      vicecaptain: p.vicecaptain,
      ...(p.photoDataUrl ? { photoDataUrl: p.photoDataUrl } : {}),
      raidPoints: 0,
      defencePoints: 0,
      totalPoints: 0,
      onCourt: false,
      out: false,
      suspended: false,
      cards: { green: 0, yellow: 0, red: 0 }
    }))
  }));

  const fixtures = workspace.fixtures.map((f) => ({
    round: f.format === "knockout" ? f.roundLabel : f.roundNumber,
    team1: f.team1Name,
    team2: f.team2Name,
    score1: f.score1 ?? "",
    score2: f.score2 ?? "",
    status: f.status,
    knockout: f.format === "knockout" ? true : undefined,
    breakdown: f.breakdown ?? undefined
  }));

  return JSON.stringify(
    {
      app: "Kabaddi Pro",
      version: 1,
      exportedAt: new Date().toISOString(),
      teams,
      fixtures,
      settings: {
        tournamentName: workspace.info.tournamentName,
        weightLimit:
          workspace.settings.weightLimitKg > 0 ? `${workspace.settings.weightLimitKg} Kg` : "",
        maxPlayers: String(workspace.settings.maxPlayers)
      },
      tournamentInfo: {
        tournamentName: workspace.info.tournamentName,
        organizer: workspace.info.organizer,
        venue: workspace.info.venue,
        startDate: workspace.info.startDate,
        endDate: workspace.info.endDate,
        entryFee: String(workspace.info.entryFee || ""),
        prizeAmount: String(workspace.info.prizeAmount || ""),
        donor: workspace.info.donor
      },
      tournamentDetails: {
        tournamentName: workspace.info.tournamentName,
        organizer: workspace.info.organizer,
        venue: workspace.info.venue,
        date: workspace.info.startDate,
        committee: workspace.info.committee,
        umpaiers: workspace.info.umpires,
        prizes: workspace.info.prizes
      },
      theme: workspace.theme
    },
    null,
    2
  );
}

export async function importValidatedBackupIntoStorage(
  rawJsonText: string,
  adapter: StorageAdapter
): Promise<{
  ok: boolean;
  sourceSchema?: "v2" | "legacy-v1";
  workspace?: TournamentWorkspace;
  error?: string;
}> {
  const parsed = parseBackupJson(rawJsonText);
  if (!parsed.ok || !parsed.value) {
    return { ok: false, error: parsed.error ?? "Invalid backup file." };
  }

  try {
    const result = await adapter.replaceWorkspaceWithBackup(
      "pre_import_backup",
      parsed.value.workspace
    );
    return {
      ok: true,
      sourceSchema: parsed.value.sourceSchema,
      workspace: result.workspace
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Import failed and was rolled back."
    };
  }
}
