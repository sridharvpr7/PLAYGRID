export type PlayerPosition = "raider" | "defender" | "allrounder";
export type PlayerGender = "male" | "female" | "other" | "";
export type FixtureFormat = "roundrobin" | "knockout";
export type FixtureStage =
  | "League"
  | "Quarter-final"
  | "Semi-final"
  | "Final"
  | "Friendly"
  | "Custom";
export type MatchStatus = "Upcoming" | "Live" | "Completed" | "Abandoned";
export type ThemeMode = "dark" | "light";
export type CardType = "green" | "yellow" | "red";

export interface TournamentInfo {
  tournamentName: string;
  organizer: string;
  venue: string;
  startDate: string;
  endDate: string;
  entryFee: number;
  prizeAmount: number;
  donor: string;
  committee: string[];
  umpires: string[];
  prizes: Array<{ name: string; amount: number }>;
}

export type DisqualifiedTeamPolicy =
  | "exclude_future_preserve_past"
  | "walkover_losses_remaining";

export type RulesPresetMode = "default" | "custom";
export type GreenCardBehavior = "warning_only" | "deduct_point_1" | "two_greens_yellow";

export interface KabaddiRulesConfig {
  presetMode: RulesPresetMode;
  playersOnCourt: number;
  registeredSquadSize: number;
  halfDurationMin: number;
  halfTimeBreakMin: number;
  raidDurationSec: number;
  touchPointValue: number;
  tacklePointValue: number;
  bonusPointValue: number;
  allOutBonusPoints: number;
  superTacklePoints: number;
  bonusMinDefenders: number;
  superTackleMaxDefenders: number;
  maxEmptyRaidsBeforeDoOrDie: number;
  superRaidMinPoints: number;
  enableBonus: boolean;
  enableDoOrDie: boolean;
  enableSuperTackle: boolean;
  enableAllOut: boolean;
  enableRevival: boolean;
  enableTechnicalPoints: boolean;
  enableCards: boolean;
  enableGoldenRaid: boolean;
  enableFiveRaidShootout: boolean;
  allowOperatorOverrides: boolean;
  greenCardBehavior: GreenCardBehavior;
  yellowCardSuspensionSec: number;
  redCardPermanentSuspension: boolean;
}

export interface TournamentSettings {
  maxPlayers: number;
  weightLimitKg: number;
  disqualifiedTeamPolicy?: DisqualifiedTeamPolicy;
  rules?: KabaddiRulesConfig;
}

export interface Player {
  id: string;
  name: string;
  jnum: string;
  age: number;
  dob: string;
  gender?: PlayerGender;
  heightCm: number;
  weightKg: number;
  contact: string;
  position: PlayerPosition;
  place: string;
  captain: boolean;
  vicecaptain: boolean;
  photoDataUrl?: string;
  disqualified?: boolean;
  disqualificationReason?: string;
  disqualifiedAt?: string;
  disqualifiedTournamentId?: string;
}

export interface Team {
  id: string;
  name: string;
  logoDataUrl?: string;
  group?: string;
  disqualified?: boolean;
  disqualificationReason?: string;
  disqualifiedAt?: string;
  disqualifiedTournamentId?: string;
  players: Player[];
}

export interface ScoreSideBreakdown {
  raid: number;
  defence: number;
  allout: number;
  extra: number;
}

export interface ScoreBreakdown {
  team1: ScoreSideBreakdown;
  team2: ScoreSideBreakdown;
}

export interface CardCounts {
  green: number;
  yellow: number;
  red: number;
}

export interface MatchPlayerStat {
  playerId: string;
  teamSide: 1 | 2;
  jnum: string;
  name: string;
  position: PlayerPosition;
  raidPoints: number;
  defencePoints: number;
  totalPoints: number;
  onCourt: boolean;
  out: boolean;
  suspendedUntilMs: number | null;
  disqualified?: boolean;
  cards: CardCounts;
}

export interface DoOrDieFailureRecord {
  playerId: string;
  jnum: string;
  name: string;
}

export type TimerRunStatus = "idle" | "running" | "paused" | "break" | "completed";
export type BreakNextAction = "half2" | "resume";

export interface MatchTimerState {
  halfDurationSec: number;
  breakDurationSec: number;
  half: 1 | 2;
  remainingSec: number;
  status: TimerRunStatus;
  lastStartedEpochMs: number | null;
  breakRemainingSec: number;
  breakLabel: string;
  breakNextAction: BreakNextAction | null;
  breakStartedEpochMs: number | null;
  raidDurationSec?: number;
  raidRemainingSec: number;
  raidRunning: boolean;
  raidStartedEpochMs: number | null;
}

export interface MatchEvent {
  seq: number;
  timestampMs: number;
  type:
    | "match_start"
    | "raid_point"
    | "defence_point"
    | "super_tackle"
    | "all_out"
    | "bonus_point"
    | "extra_point"
    | "empty_raid"
    | "dod_failed"
    | "substitution"
    | "card"
    | "revival"
    | "timeout"
    | "clear_team"
    | "match_complete"
    | "match_reopen"
    | "rules_update"
    | "operator_override";
  teamSide?: 1 | 2;
  playerId?: string;
  delta?: number;
  note?: string;
  overrideBy?: string;
  overrideReason?: string;
}

export interface MatchUndoSnapshot {
  liveScore: MatchLiveState["liveScore"];
  superTackles1: number;
  superTackles2: number;
  officialTimeouts: number;
  team1TimeoutsLeft: number;
  team2TimeoutsLeft: number;
  team1EmptyRaids: number;
  team2EmptyRaids: number;
  team1EmptyRaidsTotal: number;
  team2EmptyRaidsTotal: number;
  team1DoOrDie: boolean;
  team2DoOrDie: boolean;
  team1DoOrDieTriggerCount: number;
  team2DoOrDieTriggerCount: number;
  team1DoOrDieFailures: DoOrDieFailureRecord[];
  team2DoOrDieFailures: DoOrDieFailureRecord[];
  team1RaidAttempts: number;
  team2RaidAttempts: number;
  team1OutQueue: string[];
  team2OutQueue: string[];
  playerStats: Record<string, MatchPlayerStat>;
  eventsLength: number;
  raidingTeamSide?: 1 | 2;
  activeRaiderId?: string | null;
  activeDefenderId?: string | null;
  raidNumber?: number;
  bonusPoints1?: number;
  bonusPoints2?: number;
}

export interface MatchUndoEntry {
  actionType: MatchEvent["type"];
  label: string;
  timestampMs: number;
  snapshot: MatchUndoSnapshot;
}

export interface MatchLiveState {
  liveScore: {
    r1: number;
    d1: number;
    a1: number;
    e1: number;
    r2: number;
    d2: number;
    a2: number;
    e2: number;
  };
  superTackles1: number;
  superTackles2: number;
  officialTimeouts: number;
  team1TimeoutsLeft: number;
  team2TimeoutsLeft: number;
  team1EmptyRaids: number;
  team2EmptyRaids: number;
  team1EmptyRaidsTotal: number;
  team2EmptyRaidsTotal: number;
  team1DoOrDie: boolean;
  team2DoOrDie: boolean;
  team1DoOrDieTriggerCount: number;
  team2DoOrDieTriggerCount: number;
  team1DoOrDieFailures: DoOrDieFailureRecord[];
  team2DoOrDieFailures: DoOrDieFailureRecord[];
  team1RaidAttempts: number;
  team2RaidAttempts: number;
  team1OutQueue: string[];
  team2OutQueue: string[];
  playerStats: Record<string, MatchPlayerStat>;
  events: MatchEvent[];
  raidingTeamSide?: 1 | 2;
  activeRaiderId?: string | null;
  activeDefenderId?: string | null;
  raidNumber?: number;
  bonusPoints1?: number;
  bonusPoints2?: number;
  undoStack?: MatchUndoEntry[];
  rulesSnapshot?: KabaddiRulesConfig;
}

export interface Fixture {
  id: string;
  format: FixtureFormat;
  roundNumber: number;
  roundLabel: string;
  group?: string;
  bracketSlot?: number;
  nextFixtureId?: string | null;
  nextSlot?: 1 | 2 | null;
  isCustom?: boolean;
  stage?: FixtureStage;
  matchDate?: string;
  matchTime?: string;
  venue?: string;
  court?: string;
  matchNumber?: string;
  notes?: string;
  team1Id: string | null;
  team2Id: string | null;
  team1Name: string;
  team2Name: string;
  status: MatchStatus;
  score1: number | null;
  score2: number | null;
  winnerTeamName: string | null;
  breakdown: ScoreBreakdown | null;
  liveState: MatchLiveState | null;
  timer: MatchTimerState;
  completedAt: string | null;
}

export interface StandingRow {
  teamId: string;
  teamName: string;
  disqualified?: boolean;
  played: number;
  won: number;
  lost: number;
  draw: number;
  pointsFor: number;
  pointsAgainst: number;
  scoreDiff: number;
  pts: number;
}

export interface AggregatedPlayerStat {
  playerId: string;
  teamId: string;
  teamName: string;
  name: string;
  jnum: string;
  position: PlayerPosition;
  captain: boolean;
  raidPoints: number;
  defencePoints: number;
  totalPoints: number;
}

export type TournamentOwnershipStatus = "local_unclaimed" | "cloud_owned";

export interface TournamentWorkspace {
  schemaVersion: 2;
  id: string;
  ownerId?: string | null;
  ownerEmail?: string | null;
  ownerName?: string | null;
  ownershipStatus?: TournamentOwnershipStatus;
  cloudSyncedAt?: string | null;
  info: TournamentInfo;
  settings: TournamentSettings;
  theme: ThemeMode;
  teams: Team[];
  fixtures: Fixture[];
  updatedAt: string;
}

export interface CanonicalBackupV2 {
  app: "Kabaddi Pro";
  schemaVersion: 2;
  exportedAt: string;
  tournament: TournamentWorkspace;
}
