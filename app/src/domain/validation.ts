import { z } from "zod";
import type {
  CanonicalBackupV2,
  Fixture,
  FixtureStage,
  MatchLiveState,
  MatchPlayerStat,
  MatchTimerState,
  Player,
  PlayerGender,
  PlayerPosition,
  Team,
  ThemeMode,
  TournamentInfo,
  TournamentSettings,
  TournamentWorkspace
} from "./models.ts";
import {
  createDefaultKabaddiRules,
  normalizeKabaddiRules,
  validateKabaddiRules
} from "./rulesConfig.ts";

export const RESERVED_TEAM_NAMES = new Set(["bye"]);

export function makeDeterministicId(prefix: string, seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}_${(hash >>> 0).toString(36)}`;
}

export function createDefaultTimerState(): MatchTimerState {
  return {
    halfDurationSec: 0,
    breakDurationSec: 300,
    half: 1,
    remainingSec: 0,
    status: "idle",
    lastStartedEpochMs: null,
    breakRemainingSec: 0,
    breakLabel: "",
    breakNextAction: null,
    breakStartedEpochMs: null,
    raidDurationSec: 30,
    raidRemainingSec: 30,
    raidRunning: false,
    raidStartedEpochMs: null
  };
}

export function createEmptyTournamentWorkspace(): TournamentWorkspace {
  return {
    schemaVersion: 2,
    id: "default_tournament",
    info: {
      tournamentName: "",
      organizer: "",
      venue: "",
      startDate: "",
      endDate: "",
      entryFee: 0,
      prizeAmount: 0,
      donor: "",
      committee: [],
      umpires: [],
      prizes: []
    },
    settings: {
      maxPlayers: 12,
      weightLimitKg: 0,
      disqualifiedTeamPolicy: "exclude_future_preserve_past",
      rules: createDefaultKabaddiRules(12)
    },
    theme: "dark",
    teams: [],
    fixtures: [],
    updatedAt: new Date().toISOString()
  };
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function validateTeamName(
  name: string,
  existingTeams: Team[],
  editTeamId?: string
): ValidationResult<string> {
  const trimmed = name.trim();
  if (!trimmed) {
    return { ok: false, error: "Team name is required." };
  }
  if (trimmed.length > 60) {
    return { ok: false, error: "Team name must be 60 characters or fewer." };
  }
  if (RESERVED_TEAM_NAMES.has(trimmed.toLowerCase())) {
    return { ok: false, error: `"${trimmed}" is reserved for tournament fixtures.` };
  }
  if (
    existingTeams.some(
      (t) => t.id !== editTeamId && t.name.trim().toLowerCase() === trimmed.toLowerCase()
    )
  ) {
    return { ok: false, error: "Team already exists." };
  }
  return { ok: true, value: trimmed };
}

const SAFE_LOGO_DATA_URL_RX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const MAX_TEAM_LOGO_CHARS = 700_000;
const SAFE_PLAYER_PHOTO_DATA_URL_RX = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
export const MAX_PLAYER_PHOTO_BYTES = 300 * 1024;

function estimateBase64ByteSize(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return Number.POSITIVE_INFINITY;
  const b64 = dataUrl.slice(commaIdx + 1);
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

export function validateTeamLogoDataUrl(logoDataUrl?: string): ValidationResult<string | undefined> {
  if (!logoDataUrl || logoDataUrl.trim() === "") {
    return { ok: true, value: undefined };
  }
  const trimmed = logoDataUrl.trim();
  if (trimmed.length > MAX_TEAM_LOGO_CHARS) {
    return { ok: false, error: "Team logo file is too large (max ~500 KB)." };
  }
  if (!SAFE_LOGO_DATA_URL_RX.test(trimmed)) {
    return { ok: false, error: "Logo must be a valid PNG, JPG, WebP, or GIF image." };
  }
  return { ok: true, value: trimmed };
}

export function validatePlayerPhotoDataUrl(
  photoDataUrl?: unknown
): ValidationResult<string | undefined> {
  if (photoDataUrl === undefined || photoDataUrl === null) {
    return { ok: true, value: undefined };
  }
  if (typeof photoDataUrl !== "string") {
    return { ok: false, error: "Invalid player photo format." };
  }
  const trimmed = photoDataUrl.trim();
  if (!trimmed) {
    return { ok: true, value: undefined };
  }
  if (!SAFE_PLAYER_PHOTO_DATA_URL_RX.test(trimmed)) {
    return {
      ok: false,
      error: "Player photo must be a JPG, JPEG, PNG, or WebP image (SVG and unsafe formats are rejected)."
    };
  }
  if (estimateBase64ByteSize(trimmed) > MAX_PLAYER_PHOTO_BYTES) {
    return { ok: false, error: "Player photo is too large (max 300 KB after compression)." };
  }
  return { ok: true, value: trimmed };
}

export interface PlayerInput {
  name: string;
  jnum: string;
  age: number;
  dob: string;
  gender?: PlayerGender;
  heightCm: number;
  weightKg: number;
  contact: string;
  position: PlayerPosition | "";
  place: string;
  captain: boolean;
  vicecaptain: boolean;
  photoDataUrl?: string;
}

export interface PlayerFieldErrors {
  name?: string;
  jnum?: string;
  age?: string;
  heightCm?: string;
  weightKg?: string;
  contact?: string;
  position?: string;
  role?: string;
  squad?: string;
  photo?: string;
}

export function validatePlayerForm(
  input: PlayerInput,
  existingPlayers: Player[],
  options: {
    editPlayerId?: string;
    maxPlayers: number;
    weightLimitKg: number;
  }
): {
  ok: boolean;
  value?: Omit<Player, "id">;
  errors: PlayerFieldErrors;
} {
  const errors: PlayerFieldErrors = {};
  const isEdit = Boolean(options.editPlayerId);

  if (!isEdit && existingPlayers.length >= options.maxPlayers) {
    errors.squad = `Maximum ${options.maxPlayers} players allowed per team.`;
  }

  const name = input.name.trim();
  if (!name) {
    errors.name = "Player name is required.";
  }

  const jnum = input.jnum.trim();
  if (!jnum) {
    errors.jnum = "Jersey number is required.";
  } else if (
    existingPlayers.some((p) => p.jnum.trim() === jnum && p.id !== options.editPlayerId)
  ) {
    errors.jnum = "Jersey number already exists in this team.";
  }

  if (!Number.isFinite(input.age) || input.age < 5 || input.age > 80) {
    errors.age = "Age must be between 5 and 80.";
  }
  if (!Number.isFinite(input.heightCm) || input.heightCm < 80 || input.heightCm > 250) {
    errors.heightCm = "Height must be between 80 cm and 250 cm.";
  }
  if (!Number.isFinite(input.weightKg) || input.weightKg <= 0 || input.weightKg > 250) {
    errors.weightKg = "Enter a valid player weight in kg.";
  } else if (options.weightLimitKg > 0 && input.weightKg > options.weightLimitKg) {
    errors.weightKg = `Weight limit exceeded (${input.weightKg} kg > ${options.weightLimitKg} kg).`;
  }

  const contact = input.contact.trim();
  if (!/^\d{10}$/.test(contact)) {
    errors.contact = "Enter a valid 10-digit mobile number.";
  }

  if (
    input.position !== "raider" &&
    input.position !== "defender" &&
    input.position !== "allrounder"
  ) {
    errors.position = "Select a valid player position.";
  }

  const editingExisting = options.editPlayerId
    ? existingPlayers.find((p) => p.id === options.editPlayerId)
    : undefined;

  if (input.captain && input.vicecaptain) {
    errors.role = "A player cannot be both Captain and Vice Captain.";
  } else if (editingExisting?.disqualified && (input.captain || input.vicecaptain)) {
    errors.role = "Disqualified players cannot be assigned Captain or Vice Captain.";
  } else if (
    input.captain &&
    existingPlayers.some((p) => p.captain && p.id !== options.editPlayerId)
  ) {
    errors.role = "This team already has a Captain.";
  } else if (
    input.vicecaptain &&
    existingPlayers.some((p) => p.vicecaptain && p.id !== options.editPlayerId)
  ) {
    errors.role = "This team already has a Vice Captain.";
  }

  const photoRes = validatePlayerPhotoDataUrl(input.photoDataUrl);
  if (!photoRes.ok) {
    errors.photo = photoRes.error;
  }

  if (Object.keys(errors).length > 0 || input.position === "") {
    return { ok: false, errors };
  }

  const gender: PlayerGender =
    input.gender === "male" || input.gender === "female" || input.gender === "other"
      ? input.gender
      : "";

  return {
    ok: true,
    errors,
    value: {
      name,
      jnum,
      age: Math.round(input.age),
      dob: input.dob.trim(),
      gender,
      heightCm: input.heightCm,
      weightKg: input.weightKg,
      contact,
      position: input.position,
      place: input.place.trim(),
      captain: input.captain,
      vicecaptain: input.vicecaptain,
      ...(photoRes.value ? { photoDataUrl: photoRes.value } : {})
    }
  };
}

export function validatePlayerInput(
  input: PlayerInput,
  existingPlayers: Player[],
  options: {
    editPlayerId?: string;
    maxPlayers: number;
    weightLimitKg: number;
  }
): ValidationResult<Omit<Player, "id">> {
  const res = validatePlayerForm(input, existingPlayers, options);
  if (!res.ok || !res.value) {
    const firstError =
      res.errors.squad ??
      res.errors.name ??
      res.errors.jnum ??
      res.errors.age ??
      res.errors.heightCm ??
      res.errors.weightKg ??
      res.errors.contact ??
      res.errors.position ??
      res.errors.role ??
      res.errors.photo ??
      "Invalid player details.";
    return { ok: false, error: firstError };
  }
  return { ok: true, value: res.value };
}

export interface TournamentFieldErrors {
  tournamentName?: string;
  entryFee?: string;
  prizeAmount?: string;
  dateRange?: string;
  prizes?: string;
  maxPlayers?: string;
  weightLimitKg?: string;
  rules?: string;
}

export function validateTournamentForm(
  info: TournamentInfo,
  settings: TournamentSettings,
  existingTeams: Team[]
): {
  ok: boolean;
  value?: { info: TournamentInfo; settings: TournamentSettings };
  errors: TournamentFieldErrors;
} {
  const errors: TournamentFieldErrors = {};

  const tournamentName = info.tournamentName.trim();
  if (!tournamentName) {
    errors.tournamentName = "Tournament name is required.";
  } else if (tournamentName.length > 100) {
    errors.tournamentName = "Tournament name must be 100 characters or fewer.";
  }

  if (!Number.isFinite(info.entryFee) || info.entryFee < 0) {
    errors.entryFee = "Entry fee cannot be negative.";
  }
  if (!Number.isFinite(info.prizeAmount) || info.prizeAmount < 0) {
    errors.prizeAmount = "Prize pool cannot be negative.";
  }
  if (info.startDate && info.endDate && info.endDate < info.startDate) {
    errors.dateRange = "End date cannot be earlier than start date.";
  }

  for (const prize of info.prizes) {
    if (!prize.name.trim()) {
      errors.prizes = "Each prize row must have a prize name.";
      break;
    }
    if (!Number.isFinite(prize.amount) || prize.amount < 0) {
      errors.prizes = "Prize amounts cannot be negative.";
      break;
    }
  }

  const maxSquadInTeams = existingTeams.reduce(
    (max, t) => Math.max(max, t.players.length),
    0
  );
  if (!Number.isInteger(settings.maxPlayers) || settings.maxPlayers < 7 || settings.maxPlayers > 30) {
    errors.maxPlayers = "Max players per team must be an integer between 7 and 30.";
  } else if (settings.maxPlayers < maxSquadInTeams) {
    errors.maxPlayers = `Cannot set max players below existing largest squad (${maxSquadInTeams}).`;
  }

  if (
    !Number.isFinite(settings.weightLimitKg) ||
    settings.weightLimitKg < 0 ||
    settings.weightLimitKg > 250
  ) {
    errors.weightLimitKg = "Weight limit must be 0 (no limit) or between 1 and 250 kg.";
  }

  let validatedRules = normalizeKabaddiRules(settings.rules, settings.maxPlayers);
  if (settings.rules) {
    const ruleValidation = validateKabaddiRules(settings.rules, maxSquadInTeams);
    if (!ruleValidation.ok || !ruleValidation.value) {
      const firstRuleErr = Object.values(ruleValidation.errors).find(Boolean);
      errors.rules = firstRuleErr ?? "Invalid Kabaddi rules configuration.";
    } else {
      validatedRules = ruleValidation.value;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors,
    value: {
      info: {
        ...info,
        tournamentName,
        organizer: info.organizer.trim(),
        venue: info.venue.trim(),
        donor: info.donor.trim(),
        committee: info.committee.map((m) => m.trim()).filter(Boolean),
        umpires: info.umpires.map((u) => u.trim()).filter(Boolean),
        prizes: info.prizes.map((p) => ({
          name: p.name.trim(),
          amount: Number(p.amount) || 0
        }))
      },
      settings: {
        maxPlayers: settings.rules ? validatedRules.registeredSquadSize : settings.maxPlayers,
        weightLimitKg: Number(settings.weightLimitKg) || 0,
        disqualifiedTeamPolicy:
          settings.disqualifiedTeamPolicy === "walkover_losses_remaining"
            ? "walkover_losses_remaining"
            : "exclude_future_preserve_past",
        rules: validatedRules
      }
    }
  };
}

export function validateTournamentInfo(info: TournamentInfo): ValidationResult<TournamentInfo> {
  if (info.entryFee < 0 || !Number.isFinite(info.entryFee)) {
    return { ok: false, error: "Entry fee cannot be negative." };
  }
  if (info.prizeAmount < 0 || !Number.isFinite(info.prizeAmount)) {
    return { ok: false, error: "Prize amount cannot be negative." };
  }
  if (info.startDate && info.endDate && info.endDate < info.startDate) {
    return { ok: false, error: "End date cannot be earlier than start date." };
  }
  return {
    ok: true,
    value: {
      ...info,
      tournamentName: info.tournamentName.trim(),
      organizer: info.organizer.trim(),
      venue: info.venue.trim(),
      donor: info.donor.trim(),
      committee: info.committee.map((m) => m.trim()).filter(Boolean),
      umpires: info.umpires.map((u) => u.trim()).filter(Boolean),
      prizes: info.prizes
        .map((p) => ({ name: p.name.trim(), amount: Number(p.amount) || 0 }))
        .filter((p) => p.name.length > 0 && p.amount >= 0)
    }
  };
}

const playerStatSchema = z.object({
  playerId: z.string().min(1),
  teamSide: z.union([z.literal(1), z.literal(2)]),
  jnum: z.string(),
  name: z.string(),
  position: z.enum(["raider", "defender", "allrounder"]),
  raidPoints: z.number().int().min(0),
  defencePoints: z.number().int().min(0),
  totalPoints: z.number().int().min(0),
  onCourt: z.boolean(),
  out: z.boolean(),
  suspendedUntilMs: z.number().nullable(),
  disqualified: z.boolean().optional(),
  cards: z.object({
    green: z.number().int().min(0),
    yellow: z.number().int().min(0),
    red: z.number().int().min(0)
  })
});

const kabaddiRulesSchema = z.object({
  presetMode: z.enum(["default", "custom"]).default("default"),
  playersOnCourt: z.number().int().min(5).max(12),
  registeredSquadSize: z.number().int().min(7).max(30),
  halfDurationMin: z.number().min(1).max(60),
  halfTimeBreakMin: z.number().min(1).max(30),
  raidDurationSec: z.number().min(5).max(120),
  touchPointValue: z.number().int().min(1).max(5),
  tacklePointValue: z.number().int().min(1).max(5),
  bonusPointValue: z.number().int().min(1).max(5),
  allOutBonusPoints: z.number().int().min(1).max(5),
  superTacklePoints: z.number().int().min(1).max(5),
  bonusMinDefenders: z.number().int().min(1).max(12),
  superTackleMaxDefenders: z.number().int().min(1).max(11),
  maxEmptyRaidsBeforeDoOrDie: z.number().int().min(1).max(5),
  superRaidMinPoints: z.number().int().min(2).max(10),
  enableBonus: z.boolean(),
  enableDoOrDie: z.boolean(),
  enableSuperTackle: z.boolean(),
  enableAllOut: z.boolean(),
  enableRevival: z.boolean(),
  enableTechnicalPoints: z.boolean(),
  enableCards: z.boolean(),
  enableGoldenRaid: z.boolean(),
  enableFiveRaidShootout: z.boolean(),
  allowOperatorOverrides: z.boolean(),
  greenCardBehavior: z.enum(["warning_only", "deduct_point_1", "two_greens_yellow"]),
  yellowCardSuspensionSec: z.number().int().min(30).max(600),
  redCardPermanentSuspension: z.boolean()
});

const backupV2Schema = z.object({
  app: z.literal("Kabaddi Pro"),
  schemaVersion: z.literal(2),
  exportedAt: z.string(),
  tournament: z.object({
    schemaVersion: z.literal(2),
    id: z.string().min(1),
    ownerId: z.string().nullable().optional(),
    ownerEmail: z.string().nullable().optional(),
    ownerName: z.string().nullable().optional(),
    ownershipStatus: z.enum(["local_unclaimed", "cloud_owned"]).optional(),
    cloudSyncedAt: z.string().nullable().optional(),
    info: z.object({
      tournamentName: z.string(),
      organizer: z.string(),
      venue: z.string(),
      startDate: z.string(),
      endDate: z.string(),
      entryFee: z.number().min(0),
      prizeAmount: z.number().min(0),
      donor: z.string(),
      committee: z.array(z.string()),
      umpires: z.array(z.string()),
      prizes: z.array(z.object({ name: z.string(), amount: z.number().min(0) }))
    }),
    settings: z.object({
      maxPlayers: z.number().int().min(7).max(30),
      weightLimitKg: z.number().min(0),
      disqualifiedTeamPolicy: z
        .enum(["exclude_future_preserve_past", "walkover_losses_remaining"])
        .optional(),
      rules: kabaddiRulesSchema.optional()
    }),
    theme: z.enum(["dark", "light"]),
    teams: z.array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        logoDataUrl: z.string().optional(),
        group: z.string().optional(),
        disqualified: z.boolean().optional(),
        disqualificationReason: z.string().optional(),
        disqualifiedAt: z.string().optional(),
        disqualifiedTournamentId: z.string().optional(),
        players: z.array(
          z.object({
            id: z.string().min(1),
            name: z.string().min(1),
            jnum: z.string().min(1),
            age: z.number(),
            dob: z.string(),
            gender: z.enum(["male", "female", "other", ""]).optional(),
            heightCm: z.number(),
            weightKg: z.number(),
            contact: z.string(),
            position: z.enum(["raider", "defender", "allrounder"]),
            place: z.string(),
            captain: z.boolean(),
            vicecaptain: z.boolean(),
            photoDataUrl: z.unknown().optional(),
            disqualified: z.boolean().optional(),
            disqualificationReason: z.string().optional(),
            disqualifiedAt: z.string().optional(),
            disqualifiedTournamentId: z.string().optional()
          })
        )
      })
    ),
    fixtures: z.array(
      z.object({
        id: z.string().min(1),
        format: z.enum(["roundrobin", "knockout"]),
        roundNumber: z.number().int().min(1),
        roundLabel: z.string(),
        group: z.string().optional(),
        bracketSlot: z.number().int().optional(),
        nextFixtureId: z.string().nullable().optional(),
        nextSlot: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
        isCustom: z.boolean().optional(),
        stage: z
          .enum(["League", "Quarter-final", "Semi-final", "Final", "Friendly", "Custom"])
          .optional(),
        matchDate: z.string().optional(),
        matchTime: z.string().optional(),
        venue: z.string().optional(),
        court: z.string().optional(),
        matchNumber: z.string().optional(),
        notes: z.string().optional(),
        team1Id: z.string().nullable(),
        team2Id: z.string().nullable(),
        team1Name: z.string(),
        team2Name: z.string(),
        status: z.enum(["Upcoming", "Live", "Completed", "Abandoned"]),
        score1: z.number().nullable(),
        score2: z.number().nullable(),
        winnerTeamName: z.string().nullable(),
        breakdown: z
          .object({
            team1: z.object({ raid: z.number(), defence: z.number(), allout: z.number(), extra: z.number() }),
            team2: z.object({ raid: z.number(), defence: z.number(), allout: z.number(), extra: z.number() })
          })
          .nullable(),
        liveState: z
          .object({
            liveScore: z.object({
              r1: z.number(),
              d1: z.number(),
              a1: z.number(),
              e1: z.number(),
              r2: z.number(),
              d2: z.number(),
              a2: z.number(),
              e2: z.number()
            }),
            superTackles1: z.number(),
            superTackles2: z.number(),
            officialTimeouts: z.number(),
            team1TimeoutsLeft: z.number(),
            team2TimeoutsLeft: z.number(),
            team1EmptyRaids: z.number(),
            team2EmptyRaids: z.number(),
            team1EmptyRaidsTotal: z.number(),
            team2EmptyRaidsTotal: z.number(),
            team1DoOrDie: z.boolean(),
            team2DoOrDie: z.boolean(),
            team1DoOrDieTriggerCount: z.number(),
            team2DoOrDieTriggerCount: z.number(),
            team1DoOrDieFailures: z.array(
              z.object({ playerId: z.string(), jnum: z.string(), name: z.string() })
            ),
            team2DoOrDieFailures: z.array(
              z.object({ playerId: z.string(), jnum: z.string(), name: z.string() })
            ),
            team1RaidAttempts: z.number(),
            team2RaidAttempts: z.number(),
            team1OutQueue: z.array(z.string()),
            team2OutQueue: z.array(z.string()),
            playerStats: z.record(z.string(), playerStatSchema),
            events: z.array(z.any()),
            raidingTeamSide: z.union([z.literal(1), z.literal(2)]).optional(),
            activeRaiderId: z.string().nullable().optional(),
            activeDefenderId: z.string().nullable().optional(),
            raidNumber: z.number().int().min(0).optional(),
            bonusPoints1: z.number().int().min(0).optional(),
            bonusPoints2: z.number().int().min(0).optional(),
            undoStack: z.array(z.any()).optional(),
            rulesSnapshot: kabaddiRulesSchema.optional()
          })
          .nullable(),
        timer: z.any(),
        completedAt: z.string().nullable()
      })
    ),
    updatedAt: z.string()
  })
});

const legacyPlayerSchema = z.object({
  name: z.string().default("Unknown"),
  jnum: z.union([z.string(), z.number()]).default("0"),
  age: z.union([z.string(), z.number()]).optional(),
  dob: z.string().optional(),
  height: z.union([z.string(), z.number()]).optional(),
  weight: z.union([z.string(), z.number()]).optional(),
  contact: z.union([z.string(), z.number()]).optional(),
  position: z.string().optional(),
  place: z.string().optional(),
  captain: z.boolean().optional(),
  vicecaptain: z.boolean().optional(),
  photoDataUrl: z.unknown().optional(),
  raidPoints: z.number().optional(),
  defencePoints: z.number().optional(),
  totalPoints: z.number().optional(),
  onCourt: z.boolean().optional(),
  out: z.boolean().optional(),
  suspended: z.boolean().optional(),
  cards: z
    .object({
      green: z.number().optional(),
      yellow: z.number().optional(),
      red: z.number().optional()
    })
    .optional()
});

const legacyBackupSchema = z.object({
  teams: z.array(
    z.object({
      name: z.string().min(1),
      players: z.array(legacyPlayerSchema).default([])
    })
  ),
  fixtures: z.array(z.record(z.string(), z.unknown())).default([]),
  settings: z
    .object({
      tournamentName: z.string().nullable().optional(),
      weightLimit: z.string().nullable().optional(),
      maxPlayers: z.union([z.string(), z.number()]).nullable().optional()
    })
    .optional(),
  tournamentInfo: z.record(z.string(), z.unknown()).nullable().optional(),
  tournamentDetails: z.record(z.string(), z.unknown()).nullable().optional(),
  theme: z.string().nullable().optional()
});

function normalizePosition(pos: unknown): PlayerPosition {
  if (pos === "raider" || pos === "defender" || pos === "allrounder") return pos;
  return "allrounder";
}

function parseWeightKg(raw: string | null | undefined): number {
  if (!raw) return 0;
  const parsed = Number(String(raw).replace(/[^0-9.]/g, ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function mapLegacyPlayersSnapshot(
  rawPlayers: unknown,
  teamSide: 1 | 2,
  canonicalTeamPlayers: Player[]
): Record<string, MatchPlayerStat> {
  const stats: Record<string, MatchPlayerStat> = {};
  if (!Array.isArray(rawPlayers)) return stats;

  rawPlayers.forEach((entry, idx) => {
    const p = entry as Record<string, unknown>;
    const jnum = String(p.jnum ?? idx + 1);
    const name = String(p.name ?? "Player");
    const matched = canonicalTeamPlayers.find(
      (cp) => cp.jnum === jnum && cp.name === name
    );
    const playerId = matched?.id ?? makeDeterministicId(`p${teamSide}`, `${jnum}:${name}:${idx}`);
    const raidPoints = Math.max(0, Number(p.raidPoints) || 0);
    const defencePoints = Math.max(0, Number(p.defencePoints) || 0);
    const totalPoints = Math.max(0, Number(p.totalPoints) || raidPoints + defencePoints);
    const cardsObj = (p.cards ?? {}) as Record<string, unknown>;

    stats[playerId] = {
      playerId,
      teamSide,
      jnum,
      name,
      position: normalizePosition(p.position),
      raidPoints,
      defencePoints,
      totalPoints,
      onCourt: Boolean(p.onCourt ?? idx < 7),
      out: Boolean(p.out),
      suspendedUntilMs: null,
      cards: {
        green: Math.max(0, Number(cardsObj.green) || 0),
        yellow: Math.max(0, Number(cardsObj.yellow) || 0),
        red: Math.max(0, Number(cardsObj.red) || 0)
      }
    };
  });
  return stats;
}

export function migrateLegacyBackupToWorkspace(
  legacyRaw: unknown
): ValidationResult<TournamentWorkspace> {
  const parsed = legacyBackupSchema.safeParse(legacyRaw);
  if (!parsed.success) {
    return { ok: false, error: "Invalid legacy backup structure." };
  }

  const data = parsed.data;
  const teams: Team[] = data.teams.map((rawTeam, tIdx) => {
    const teamId = makeDeterministicId("team", `${rawTeam.name}:${tIdx}`);
    const players: Player[] = rawTeam.players.map((lp, pIdx) => {
      const photoRes = validatePlayerPhotoDataUrl(lp.photoDataUrl);
      return {
        id: makeDeterministicId("player", `${teamId}:${lp.jnum}:${lp.name}:${pIdx}`),
        name: String(lp.name).trim() || `Player ${pIdx + 1}`,
        jnum: String(lp.jnum).trim() || String(pIdx + 1),
        age: Number(lp.age) || 0,
        dob: lp.dob ?? "",
        heightCm: Number(lp.height) || 0,
        weightKg: Number(lp.weight) || 0,
        contact: String(lp.contact ?? ""),
        position: normalizePosition(lp.position),
        place: lp.place ?? "",
        captain: Boolean(lp.captain),
        vicecaptain: Boolean(lp.vicecaptain),
        ...(photoRes.ok && photoRes.value ? { photoDataUrl: photoRes.value } : {})
      };
    });
    return { id: teamId, name: rawTeam.name.trim(), players };
  });

  const teamByName = new Map(teams.map((t) => [t.name, t]));

  const fixtures: Fixture[] = data.fixtures.map((rf, fIdx) => {
    // Deliberately drop legacy plain-text `secretPassword` for security.
    const team1Name = String(rf.team1 ?? "Unknown 1");
    const team2Name = String(rf.team2 ?? "Unknown 2");
    const t1 = teamByName.get(team1Name) ?? null;
    const t2 = teamByName.get(team2Name) ?? null;
    const isKnockout = Boolean(rf.knockout) || String(rf.round ?? "").toLowerCase().includes("knockout");
    const roundLabel = String(rf.round ?? fIdx + 1);
    const roundMatch = roundLabel.match(/\d+/);
    const roundNumber = roundMatch ? Math.max(1, Number(roundMatch[0])) : fIdx + 1;

    const status =
      rf.status === "Live" || rf.status === "Completed" || rf.status === "Abandoned"
        ? rf.status
        : "Upcoming";

    const score1 =
      rf.score1 === "" || rf.score1 === null || rf.score1 === undefined
        ? null
        : Number(rf.score1);
    const score2 =
      rf.score2 === "" || rf.score2 === null || rf.score2 === undefined
        ? null
        : Number(rf.score2);

    const winnerTeamName =
      status === "Completed" && score1 !== null && score2 !== null
        ? score1 > score2
          ? team1Name
          : score2 > score1
            ? team2Name
            : null
        : null;

    const rawBd = rf.breakdown as Record<string, Record<string, unknown>> | undefined;
    const breakdown =
      rawBd && rawBd.team1 && rawBd.team2
        ? {
            team1: {
              raid: Number(rawBd.team1.raid) || 0,
              defence: Number(rawBd.team1.defence) || 0,
              allout: Number(rawBd.team1.allout) || 0,
              extra: Number(rawBd.team1.extra) || 0
            },
            team2: {
              raid: Number(rawBd.team2.raid) || 0,
              defence: Number(rawBd.team2.defence) || 0,
              allout: Number(rawBd.team2.allout) || 0,
              extra: Number(rawBd.team2.extra) || 0
            }
          }
        : null;

    const p1Stats = mapLegacyPlayersSnapshot(rf.team1Players, 1, t1?.players ?? []);
    const p2Stats = mapLegacyPlayersSnapshot(rf.team2Players, 2, t2?.players ?? []);
    const mergedPlayerStats = { ...p1Stats, ...p2Stats };
    const rawLive = (rf.liveScore ?? {}) as Record<string, unknown>;

    const liveState: MatchLiveState | null =
      status !== "Upcoming" || Object.keys(mergedPlayerStats).length > 0
        ? {
            liveScore: {
              r1: Number(rawLive.r1) || breakdown?.team1.raid || 0,
              d1: Number(rawLive.d1) || breakdown?.team1.defence || 0,
              a1: Number(rawLive.a1) || breakdown?.team1.allout || 0,
              e1: Number(rawLive.e1) || breakdown?.team1.extra || 0,
              r2: Number(rawLive.r2) || breakdown?.team2.raid || 0,
              d2: Number(rawLive.d2) || breakdown?.team2.defence || 0,
              a2: Number(rawLive.a2) || breakdown?.team2.allout || 0,
              e2: Number(rawLive.e2) || breakdown?.team2.extra || 0
            },
            superTackles1: Number(rf.super1) || 0,
            superTackles2: Number(rf.super2) || 0,
            officialTimeouts: Number(rf.officialTimeouts) || 0,
            team1TimeoutsLeft: Number(rf.team1Timeout ?? 1),
            team2TimeoutsLeft: Number(rf.team2Timeout ?? 1),
            team1EmptyRaids: Number(rf.team1EmptyRaids) || 0,
            team2EmptyRaids: Number(rf.team2EmptyRaids) || 0,
            team1EmptyRaidsTotal: Number(rf.team1EmptyRaidsTotal) || 0,
            team2EmptyRaidsTotal: Number(rf.team2EmptyRaidsTotal) || 0,
            team1DoOrDie: Boolean(rf.team1DoOrDie),
            team2DoOrDie: Boolean(rf.team2DoOrDie),
            team1DoOrDieTriggerCount: Number(rf.team1DoOrDieTriggerCount) || 0,
            team2DoOrDieTriggerCount: Number(rf.team2DoOrDieTriggerCount) || 0,
            team1DoOrDieFailures: [],
            team2DoOrDieFailures: [],
            team1RaidAttempts: Number(rf.team1RaidAttempts) || 0,
            team2RaidAttempts: Number(rf.team2RaidAttempts) || 0,
            team1OutQueue: [],
            team2OutQueue: [],
            playerStats: mergedPlayerStats,
            events: []
          }
        : null;

    const timer = createDefaultTimerState();
    if (Number(rf.halfDuration) > 0) timer.halfDurationSec = Number(rf.halfDuration);
    if (Number(rf.breakDuration) > 0) timer.breakDurationSec = Number(rf.breakDuration);
    if (rf.half === 2) timer.half = 2;
    if (typeof rf.timer === "number" && rf.timer >= 0) timer.remainingSec = rf.timer;
    if (status === "Completed") timer.status = "completed";

    return {
      id: makeDeterministicId("fix", `${fIdx}:${team1Name}:${team2Name}`),
      format: isKnockout ? "knockout" : "roundrobin",
      roundNumber,
      roundLabel,
      team1Id: t1?.id ?? null,
      team2Id: t2?.id ?? null,
      team1Name,
      team2Name,
      status,
      score1: Number.isFinite(score1) ? score1 : null,
      score2: Number.isFinite(score2) ? score2 : null,
      winnerTeamName,
      breakdown,
      liveState,
      timer,
      completedAt: status === "Completed" ? new Date().toISOString() : null
    };
  });

  const tDetails = (data.tournamentDetails ?? {}) as Record<string, unknown>;
  const tInfo = (data.tournamentInfo ?? {}) as Record<string, unknown>;
  const settings = data.settings ?? {};

  const tournamentName = String(
    tDetails.tournamentName ?? tInfo.tournamentName ?? settings.tournamentName ?? ""
  ).trim();

  const info: TournamentInfo = {
    tournamentName,
    organizer: String(tDetails.organizer ?? tInfo.organizer ?? "").trim(),
    venue: String(tDetails.venue ?? tInfo.venue ?? "").trim(),
    startDate: String(tInfo.startDate ?? tDetails.date ?? "").trim(),
    endDate: String(tInfo.endDate ?? "").trim(),
    entryFee: Math.max(0, Number(tInfo.entryFee) || 0),
    prizeAmount: Math.max(0, Number(tInfo.prizeAmount) || 0),
    donor: String(tInfo.donor ?? "").trim(),
    committee: Array.isArray(tDetails.committee) ? tDetails.committee.map(String) : [],
    umpires: Array.isArray(tDetails.umpaiers) ? tDetails.umpaiers.map(String) : [],
    prizes: Array.isArray(tDetails.prizes)
      ? tDetails.prizes.map((p) => {
          const item = p as Record<string, unknown>;
          return { name: String(item.name ?? ""), amount: Math.max(0, Number(item.amount) || 0) };
        })
      : []
  };

  const legacyMaxPlayers = Math.min(30, Math.max(7, Number(settings.maxPlayers) || 12));
  const parsedSettings: TournamentSettings = {
    maxPlayers: legacyMaxPlayers,
    weightLimitKg: parseWeightKg(settings.weightLimit),
    disqualifiedTeamPolicy: "exclude_future_preserve_past",
    rules: createDefaultKabaddiRules(legacyMaxPlayers)
  };

  const theme: ThemeMode = data.theme === "light" ? "light" : "dark";

  return {
    ok: true,
    value: {
      schemaVersion: 2,
      id: "default_tournament",
      info,
      settings: parsedSettings,
      theme,
      teams,
      fixtures,
      updatedAt: new Date().toISOString()
    }
  };
}

export function parseBackupJson(rawText: string): ValidationResult<{
  sourceSchema: "v2" | "legacy-v1";
  workspace: TournamentWorkspace;
}> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "File is not valid JSON." };
  }

  if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
    return { ok: false, error: "Backup root must be a JSON object." };
  }

  const candidateV2 = backupV2Schema.safeParse(parsedJson);
  if (candidateV2.success) {
    const rawBackup = candidateV2.data as CanonicalBackupV2;
    // Sanitize optional player photos & add schema-safe defaults for disqualification/policy fields
    const sanitizedWorkspace: TournamentWorkspace = {
      ...rawBackup.tournament,
      settings: {
        ...rawBackup.tournament.settings,
        disqualifiedTeamPolicy:
          rawBackup.tournament.settings.disqualifiedTeamPolicy ?? "exclude_future_preserve_past",
        rules: normalizeKabaddiRules(
          rawBackup.tournament.settings.rules,
          rawBackup.tournament.settings.maxPlayers
        )
      },
      teams: rawBackup.tournament.teams.map((team) => ({
        ...team,
        disqualified: Boolean(team.disqualified),
        players: team.players.map((player) => {
          const { photoDataUrl, ...rest } = player;
          const photoRes = validatePlayerPhotoDataUrl(photoDataUrl);
          const normalized = {
            ...rest,
            disqualified: Boolean(rest.disqualified)
          };
          return photoRes.ok && photoRes.value
            ? { ...normalized, photoDataUrl: photoRes.value }
            : normalized;
        })
      }))
    };
    const uniquenessErr = validateWorkspaceUniqueness(sanitizedWorkspace);
    if (uniquenessErr) {
      return { ok: false, error: uniquenessErr };
    }
    return {
      ok: true,
      value: {
        sourceSchema: "v2",
        workspace: sanitizedWorkspace
      }
    };
  }

  const migrated = migrateLegacyBackupToWorkspace(parsedJson);
  if (migrated.ok && migrated.value) {
    const uniquenessErr = validateWorkspaceUniqueness(migrated.value);
    if (uniquenessErr) {
      return { ok: false, error: uniquenessErr };
    }
    return {
      ok: true,
      value: {
        sourceSchema: "legacy-v1",
        workspace: migrated.value
      }
    };
  }

  return { ok: false, error: "Unrecognized or invalid PlayGrid Kabaddi backup schema." };
}

export function validateWorkspaceUniqueness(ws: TournamentWorkspace): string | null {
  const teamIds = new Set<string>();
  const teamNames = new Set<string>();
  const playerIds = new Set<string>();

  for (const team of ws.teams) {
    if (teamIds.has(team.id)) {
      return `Duplicate team ID detected: ${team.id}`;
    }
    teamIds.add(team.id);

    const lowerName = team.name.trim().toLowerCase();
    if (RESERVED_TEAM_NAMES.has(lowerName)) {
      return `Reserved team name "${team.name}" is not allowed.`;
    }
    if (teamNames.has(lowerName)) {
      return `Duplicate team name detected: ${team.name}`;
    }
    teamNames.add(lowerName);

    const logoCheck = validateTeamLogoDataUrl(team.logoDataUrl);
    if (!logoCheck.ok) {
      return logoCheck.error ?? `Invalid logo for team "${team.name}".`;
    }

    const jerseyNums = new Set<string>();
    for (const player of team.players) {
      if (playerIds.has(player.id)) {
        return `Duplicate player ID detected: ${player.id}`;
      }
      playerIds.add(player.id);

      const j = player.jnum.trim();
      if (jerseyNums.has(j)) {
        return `Duplicate jersey number #${j} in team "${team.name}".`;
      }
      jerseyNums.add(j);
    }
  }

  const fixtureIds = new Set<string>();
  for (const fixture of ws.fixtures) {
    if (fixtureIds.has(fixture.id)) {
      return `Duplicate fixture ID detected: ${fixture.id}`;
    }
    fixtureIds.add(fixture.id);
  }

  return null;
}

export const FIXTURE_STAGES: FixtureStage[] = [
  "League",
  "Quarter-final",
  "Semi-final",
  "Final",
  "Friendly",
  "Custom"
];

export function isValidIsoDateString(raw: string): boolean {
  const value = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [yStr, mStr, dStr] = value.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

export function isValidTime24String(raw: string): boolean {
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(raw.trim());
}
