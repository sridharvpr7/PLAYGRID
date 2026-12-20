import type {
  Fixture,
  KabaddiRulesConfig,
  TournamentSettings
} from "./models.ts";

export function createDefaultKabaddiRules(maxPlayersOverride?: number): KabaddiRulesConfig {
  const squadSize =
    maxPlayersOverride && Number.isInteger(maxPlayersOverride) && maxPlayersOverride >= 7 && maxPlayersOverride <= 30
      ? maxPlayersOverride
      : 12;
  return {
    presetMode: "default",
    playersOnCourt: 7,
    registeredSquadSize: squadSize,
    halfDurationMin: 20,
    halfTimeBreakMin: 5,
    raidDurationSec: 30,
    touchPointValue: 1,
    tacklePointValue: 1,
    bonusPointValue: 1,
    allOutBonusPoints: 2,
    superTacklePoints: 2,
    bonusMinDefenders: 6,
    superTackleMaxDefenders: 3,
    maxEmptyRaidsBeforeDoOrDie: 2,
    superRaidMinPoints: 3,
    enableBonus: true,
    enableDoOrDie: true,
    enableSuperTackle: true,
    enableAllOut: true,
    enableRevival: true,
    enableTechnicalPoints: true,
    enableCards: true,
    enableGoldenRaid: true,
    enableFiveRaidShootout: true,
    allowOperatorOverrides: false,
    greenCardBehavior: "warning_only",
    yellowCardSuspensionSec: 120,
    redCardPermanentSuspension: true
  };
}

export function normalizeKabaddiRules(
  rules?: Partial<KabaddiRulesConfig> | null,
  fallbackMaxPlayers = 12
): KabaddiRulesConfig {
  const base = createDefaultKabaddiRules(fallbackMaxPlayers);
  if (!rules) return base;
  return {
    ...base,
    ...rules,
    presetMode: rules.presetMode === "custom" ? "custom" : "default",
    greenCardBehavior:
      rules.greenCardBehavior === "deduct_point_1" ||
      rules.greenCardBehavior === "two_greens_yellow"
        ? rules.greenCardBehavior
        : "warning_only"
  };
}

export function getTournamentRules(settings?: Partial<TournamentSettings> | null): KabaddiRulesConfig {
  return normalizeKabaddiRules(settings?.rules, settings?.maxPlayers ?? 12);
}

export function getMatchRules(
  fixture: Pick<Fixture, "liveState"> | null | undefined,
  tournamentSettings?: Partial<TournamentSettings> | null
): KabaddiRulesConfig {
  if (fixture?.liveState?.rulesSnapshot) {
    return normalizeKabaddiRules(
      fixture.liveState.rulesSnapshot,
      tournamentSettings?.maxPlayers ?? 12
    );
  }
  return getTournamentRules(tournamentSettings);
}

export type RulesFieldErrors = Partial<Record<keyof KabaddiRulesConfig | "general", string>>;

export function validateKabaddiRules(
  input: KabaddiRulesConfig,
  maxExistingSquadSize = 0
): { ok: boolean; value?: KabaddiRulesConfig; errors: RulesFieldErrors } {
  const errors: RulesFieldErrors = {};

  if (!Number.isInteger(input.playersOnCourt) || input.playersOnCourt < 5 || input.playersOnCourt > 12) {
    errors.playersOnCourt = "Players on court must be an integer between 5 and 12.";
  }

  if (
    !Number.isInteger(input.registeredSquadSize) ||
    input.registeredSquadSize < 7 ||
    input.registeredSquadSize > 30
  ) {
    errors.registeredSquadSize = "Registered squad size must be between 7 and 30.";
  } else if (input.registeredSquadSize < input.playersOnCourt) {
    errors.registeredSquadSize = "Registered squad size cannot be smaller than players on court.";
  } else if (input.registeredSquadSize < maxExistingSquadSize) {
    errors.registeredSquadSize = `Cannot set squad size below existing largest team (${maxExistingSquadSize}).`;
  }

  if (!Number.isFinite(input.halfDurationMin) || input.halfDurationMin < 1 || input.halfDurationMin > 60) {
    errors.halfDurationMin = "Half duration must be between 1 and 60 minutes.";
  }

  if (!Number.isFinite(input.halfTimeBreakMin) || input.halfTimeBreakMin < 1 || input.halfTimeBreakMin > 30) {
    errors.halfTimeBreakMin = "Half-time break must be between 1 and 30 minutes.";
  }

  if (!Number.isFinite(input.raidDurationSec) || input.raidDurationSec < 5 || input.raidDurationSec > 120) {
    errors.raidDurationSec = "Raid duration must be between 5 and 120 seconds.";
  }

  if (!Number.isInteger(input.touchPointValue) || input.touchPointValue < 1 || input.touchPointValue > 5) {
    errors.touchPointValue = "Touch point value must be between 1 and 5.";
  }

  if (!Number.isInteger(input.tacklePointValue) || input.tacklePointValue < 1 || input.tacklePointValue > 5) {
    errors.tacklePointValue = "Tackle point value must be between 1 and 5.";
  }

  if (!Number.isInteger(input.bonusPointValue) || input.bonusPointValue < 1 || input.bonusPointValue > 5) {
    errors.bonusPointValue = "Bonus point value must be between 1 and 5.";
  }

  if (!Number.isInteger(input.allOutBonusPoints) || input.allOutBonusPoints < 1 || input.allOutBonusPoints > 5) {
    errors.allOutBonusPoints = "All-Out bonus points must be between 1 and 5.";
  }

  if (!Number.isInteger(input.superTacklePoints) || input.superTacklePoints < 1 || input.superTacklePoints > 5) {
    errors.superTacklePoints = "Super Tackle points must be between 1 and 5.";
  } else if (input.enableSuperTackle && input.superTacklePoints < input.tacklePointValue) {
    errors.superTacklePoints = "Super Tackle points cannot be less than standard Tackle points.";
  }

  if (
    !Number.isInteger(input.bonusMinDefenders) ||
    input.bonusMinDefenders < 1 ||
    input.bonusMinDefenders > input.playersOnCourt
  ) {
    errors.bonusMinDefenders = `Bonus minimum defenders must be between 1 and ${input.playersOnCourt}.`;
  }

  if (
    !Number.isInteger(input.superTackleMaxDefenders) ||
    input.superTackleMaxDefenders < 1 ||
    input.superTackleMaxDefenders >= input.playersOnCourt
  ) {
    errors.superTackleMaxDefenders = `Super Tackle max defenders must be between 1 and ${Math.max(1, input.playersOnCourt - 1)}.`;
  }

  if (
    !Number.isInteger(input.maxEmptyRaidsBeforeDoOrDie) ||
    input.maxEmptyRaidsBeforeDoOrDie < 1 ||
    input.maxEmptyRaidsBeforeDoOrDie > 5
  ) {
    errors.maxEmptyRaidsBeforeDoOrDie = "Empty raids before Do-or-Die must be between 1 and 5.";
  }

  if (
    !Number.isInteger(input.superRaidMinPoints) ||
    input.superRaidMinPoints < 2 ||
    input.superRaidMinPoints > 10
  ) {
    errors.superRaidMinPoints = "Super Raid minimum points threshold must be between 2 and 10.";
  }

  if (
    !Number.isInteger(input.yellowCardSuspensionSec) ||
    input.yellowCardSuspensionSec < 30 ||
    input.yellowCardSuspensionSec > 600
  ) {
    errors.yellowCardSuspensionSec = "Yellow card suspension duration must be between 30 and 600 seconds.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  const defaults = createDefaultKabaddiRules();
  const matchesDefaults =
    input.playersOnCourt === defaults.playersOnCourt &&
    input.registeredSquadSize === defaults.registeredSquadSize &&
    input.halfDurationMin === defaults.halfDurationMin &&
    input.halfTimeBreakMin === defaults.halfTimeBreakMin &&
    input.raidDurationSec === defaults.raidDurationSec &&
    input.touchPointValue === defaults.touchPointValue &&
    input.tacklePointValue === defaults.tacklePointValue &&
    input.bonusPointValue === defaults.bonusPointValue &&
    input.allOutBonusPoints === defaults.allOutBonusPoints &&
    input.superTacklePoints === defaults.superTacklePoints &&
    input.bonusMinDefenders === defaults.bonusMinDefenders &&
    input.superTackleMaxDefenders === defaults.superTackleMaxDefenders &&
    input.maxEmptyRaidsBeforeDoOrDie === defaults.maxEmptyRaidsBeforeDoOrDie &&
    input.superRaidMinPoints === defaults.superRaidMinPoints &&
    input.enableBonus === defaults.enableBonus &&
    input.enableDoOrDie === defaults.enableDoOrDie &&
    input.enableSuperTackle === defaults.enableSuperTackle &&
    input.enableAllOut === defaults.enableAllOut &&
    input.enableRevival === defaults.enableRevival &&
    input.enableTechnicalPoints === defaults.enableTechnicalPoints &&
    input.enableCards === defaults.enableCards &&
    input.enableGoldenRaid === defaults.enableGoldenRaid &&
    input.enableFiveRaidShootout === defaults.enableFiveRaidShootout &&
    input.allowOperatorOverrides === defaults.allowOperatorOverrides &&
    input.greenCardBehavior === defaults.greenCardBehavior &&
    input.yellowCardSuspensionSec === defaults.yellowCardSuspensionSec &&
    input.redCardPermanentSuspension === defaults.redCardPermanentSuspension;

  return {
    ok: true,
    errors: {},
    value: {
      ...input,
      presetMode: matchesDefaults && input.presetMode === "default" ? "default" : matchesDefaults ? input.presetMode : "custom"
    }
  };
}

export function isSuperRaidPoints(pointsAwarded: number, rules: KabaddiRulesConfig): boolean {
  return pointsAwarded >= rules.superRaidMinPoints;
}
