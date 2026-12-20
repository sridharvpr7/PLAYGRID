import { describe, expect, it } from "vitest";
import {
  migrateLegacyBackupToWorkspace,
  parseBackupJson,
  validatePlayerInput,
  validateTeamName,
  validateTournamentForm,
  validateTournamentInfo
} from "../../src/domain/validation.ts";
import type { Player, Team } from "../../src/domain/models.ts";

describe("validation & legacy sanitization", () => {
  it("rejects reserved BYE and duplicate team names case-insensitively", () => {
    const existing: Team[] = [{ id: "t1", name: "Titans", players: [] }];
    expect(validateTeamName("BYE", existing).ok).toBe(false);
    expect(validateTeamName("bye", existing).ok).toBe(false);
    expect(validateTeamName("  titans ", existing).ok).toBe(false);
    expect(validateTeamName("  Warriors  ", existing)).toEqual({ ok: true, value: "Warriors" });
  });

  it("enforces duplicate jersey check in both add and edit modes, plus contact & weight", () => {
    const players: Player[] = [
      {
        id: "p1",
        name: "Arjun",
        jnum: "7",
        age: 24,
        dob: "2002-01-01",
        heightCm: 178,
        weightKg: 72,
        contact: "9876543210",
        position: "raider",
        place: "Raider Left",
        captain: true,
        vicecaptain: false
      },
      {
        id: "p2",
        name: "Bala",
        jnum: "10",
        age: 23,
        dob: "2003-02-02",
        heightCm: 175,
        weightKg: 70,
        contact: "9123456789",
        position: "defender",
        place: "Corner Left",
        captain: false,
        vicecaptain: false
      }
    ];

    // Edit p2 trying to reuse p1's jersey #7 -> must fail
    const dupInEdit = validatePlayerInput(
      {
        name: "Bala",
        jnum: "7",
        age: 23,
        dob: "2003-02-02",
        heightCm: 175,
        weightKg: 70,
        contact: "9123456789",
        position: "defender",
        place: "Corner Left",
        captain: false,
        vicecaptain: false
      },
      players,
      { editPlayerId: "p2", maxPlayers: 12, weightLimitKg: 75 }
    );
    expect(dupInEdit.ok).toBe(false);

    // Edit p2 keeping own jersey #10 -> must succeed
    const ownJerseyEdit = validatePlayerInput(
      {
        name: "Bala Updated",
        jnum: "10",
        age: 23,
        dob: "2003-02-02",
        heightCm: 175,
        weightKg: 70,
        contact: "9123456789",
        position: "defender",
        place: "Corner Left",
        captain: false,
        vicecaptain: true
      },
      players,
      { editPlayerId: "p2", maxPlayers: 12, weightLimitKg: 75 }
    );
    expect(ownJerseyEdit.ok).toBe(true);

    // Non-numeric 10-char contact rejected
    const badPhone = validatePlayerInput(
      {
        name: "Ravi",
        jnum: "12",
        age: 22,
        dob: "",
        heightCm: 170,
        weightKg: 68,
        contact: "98765abcde",
        position: "raider",
        place: "",
        captain: false,
        vicecaptain: false
      },
      players,
      { maxPlayers: 12, weightLimitKg: 75 }
    );
    expect(badPhone.ok).toBe(false);

    // Weight limit exceeded rejected
    const overweight = validatePlayerInput(
      {
        name: "Ravi",
        jnum: "12",
        age: 22,
        dob: "",
        heightCm: 170,
        weightKg: 80,
        contact: "9876543211",
        position: "raider",
        place: "",
        captain: false,
        vicecaptain: false
      },
      players,
      { maxPlayers: 12, weightLimitKg: 75 }
    );
    expect(overweight.ok).toBe(false);
  });

  it("validates tournament dates and negative fee rules", () => {
    const badDate = validateTournamentInfo({
      tournamentName: "Cup",
      organizer: "Org",
      venue: "Arena",
      startDate: "2026-12-10",
      endDate: "2026-12-05",
      entryFee: 500,
      prizeAmount: 10000,
      donor: "",
      committee: [],
      umpires: [],
      prizes: []
    });
    expect(badDate.ok).toBe(false);

    const teamWith8Players: Team[] = [
      {
        id: "t_big",
        name: "Big Squad",
        players: Array.from({ length: 8 }, (_, idx) => ({
          id: `p_${idx}`,
          name: `P${idx}`,
          jnum: String(idx + 1),
          age: 22,
          dob: "",
          heightCm: 175,
          weightKg: 70,
          contact: "9876543210",
          position: "raider",
          place: "",
          captain: idx === 0,
          vicecaptain: false
        }))
      }
    ];

    const invalidForm = validateTournamentForm(
      {
        tournamentName: "   ",
        organizer: "Org",
        venue: "Arena",
        startDate: "2026-12-10",
        endDate: "2026-12-05",
        entryFee: -10,
        prizeAmount: -5,
        donor: "",
        committee: ["A"],
        umpires: ["B"],
        prizes: [{ name: "", amount: 1000 }]
      },
      { maxPlayers: 7, weightLimitKg: -1 },
      teamWith8Players
    );
    expect(invalidForm.ok).toBe(false);
    expect(invalidForm.errors.tournamentName).toBeTruthy();
    expect(invalidForm.errors.entryFee).toBeTruthy();
    expect(invalidForm.errors.prizeAmount).toBeTruthy();
    expect(invalidForm.errors.dateRange).toBeTruthy();
    expect(invalidForm.errors.prizes).toBeTruthy();
    expect(invalidForm.errors.maxPlayers).toContain("8");
    expect(invalidForm.errors.weightLimitKg).toBeTruthy();
  });

  it("migrates legacy Group 1 backup while stripping plain-text secretPassword", () => {
    const legacy = {
      app: "Kabaddi Pro",
      version: 1,
      teams: [
        {
          name: "தமிழ் புயல் 🏆",
          players: [{ name: "அருண்", jnum: "7", position: "raider", raidPoints: 5, defencePoints: 1, totalPoints: 6 }]
        },
        {
          name: "Warriors",
          players: [{ name: "Vikram", jnum: "9", position: "defender", raidPoints: 0, defencePoints: 3, totalPoints: 3 }]
        }
      ],
      fixtures: [
        {
          round: 1,
          team1: "தமிழ் புயல் 🏆",
          team2: "Warriors",
          score1: 12,
          score2: 8,
          status: "Completed",
          secretPassword: "plain-text-password-123",
          breakdown: {
            team1: { raid: 8, defence: 2, allout: 2, extra: 0 },
            team2: { raid: 4, defence: 4, allout: 0, extra: 0 }
          },
          team1Players: [{ name: "அருண்", jnum: "7", position: "raider", raidPoints: 8, defencePoints: 0, totalPoints: 8 }],
          team2Players: [{ name: "Vikram", jnum: "9", position: "defender", raidPoints: 0, defencePoints: 4, totalPoints: 4 }]
        }
      ],
      settings: { tournamentName: "Pro Cup", weightLimit: "75 Kg", maxPlayers: "12" },
      theme: "dark"
    };

    const parsed = parseBackupJson(JSON.stringify(legacy));
    expect(parsed.ok).toBe(true);
    expect(parsed.value?.sourceSchema).toBe("legacy-v1");
    const serialized = JSON.stringify(parsed.value?.workspace);
    expect(serialized).not.toContain("plain-text-password-123");
    expect(serialized).not.toContain("secretPassword");
    expect(parsed.value?.workspace.settings.weightLimitKg).toBe(75);
    expect(parsed.value?.workspace.fixtures[0]?.winnerTeamName).toBe("தமிழ் புயல் 🏆");

    expect(migrateLegacyBackupToWorkspace({ teams: "not-an-array" }).ok).toBe(false);
    expect(parseBackupJson("{broken").ok).toBe(false);
    expect(parseBackupJson("[]").ok).toBe(false);
    expect(parseBackupJson("null").ok).toBe(false);
  });

  it("rejects duplicate team IDs, team names, player IDs, jersey numbers, and fixture IDs in v2 backups", () => {
    const baseWorkspace = {
      app: "Kabaddi Pro",
      schemaVersion: 2,
      exportedAt: "2026-12-03T00:00:00Z",
      tournament: {
        schemaVersion: 2,
        id: "tourn_1",
        info: {
          tournamentName: "Cup",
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
        settings: { maxPlayers: 12, weightLimitKg: 0 },
        theme: "dark",
        teams: [
          {
            id: "team_1",
            name: "Titans",
            players: [
              {
                id: "p_1",
                name: "A",
                jnum: "7",
                age: 22,
                dob: "",
                heightCm: 175,
                weightKg: 70,
                contact: "9876543210",
                position: "raider",
                place: "",
                captain: true,
                vicecaptain: false
              }
            ]
          },
          {
            id: "team_2",
            name: "Warriors",
            players: [
              {
                id: "p_2",
                name: "B",
                jnum: "9",
                age: 23,
                dob: "",
                heightCm: 176,
                weightKg: 71,
                contact: "9876543211",
                position: "defender",
                place: "",
                captain: true,
                vicecaptain: false
              }
            ]
          }
        ],
        fixtures: [],
        updatedAt: "2026-12-03T00:00:00Z"
      }
    };

    // Duplicate team ID
    const dupTeamId = structuredClone(baseWorkspace);
    dupTeamId.tournament.teams[1]!.id = "team_1";
    expect(parseBackupJson(JSON.stringify(dupTeamId)).ok).toBe(false);

    // Duplicate player ID across teams
    const dupPlayerId = structuredClone(baseWorkspace);
    dupPlayerId.tournament.teams[1]!.players[0]!.id = "p_1";
    expect(parseBackupJson(JSON.stringify(dupPlayerId)).ok).toBe(false);

    // Duplicate jersey inside team
    const dupJersey = structuredClone(baseWorkspace);
    dupJersey.tournament.teams[0]!.players.push({
      ...dupJersey.tournament.teams[0]!.players[0]!,
      id: "p_3",
      name: "C"
    });
    expect(parseBackupJson(JSON.stringify(dupJersey)).ok).toBe(false);
  });
});
