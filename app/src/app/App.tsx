import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  AlertCircle,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Download,
  Home,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Radio,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sun,
  Table2,
  Trophy,
  Upload,
  UserCheck,
  Users,
  WifiOff,
  X
} from "lucide-react";
import type {
  Fixture,
  KabaddiRulesConfig,
  MatchStatus,
  Team,
  TournamentWorkspace
} from "../domain/models.ts";
import { getTournamentRules } from "../domain/rulesConfig.ts";
import {
  parseBackupJson,
  type PlayerFieldErrors,
  type PlayerInput
} from "../domain/validation.ts";
import {
  applyTeamDisqualificationRebalance,
  changeFixtureStatusSafely,
  commitFixtureBatch,
  createCustomFixture,
  deleteFixtureSafely,
  rescheduleFixture,
  updateFixtureDetails,
  type CustomFixtureFieldErrors,
  type CustomFixtureInput,
  type FixtureWizardConfig
} from "../domain/fixturesEngine.ts";
import { reopenMatchInFixtures } from "../domain/scoringEngine.ts";
import {
  addPlayerToTeam,
  createTeam,
  deletePlayerFromTeam,
  deleteTeamSafely,
  disqualifyPlayerInTeam,
  reinstatePlayerInTeam,
  setTeamDisqualifiedState,
  updatePlayerInTeam,
  updateTeam
} from "../domain/rosterEngine.ts";
import type { StorageAdapter } from "../platform/types.ts";
import { IndexedDbStorageAdapter } from "../platform/web/indexedDbAdapter.ts";
import { exportBackupJsonString } from "../services/backupService.ts";
import {
  WorkspacePersistenceCoordinator,
  type PersistenceSnapshot
} from "../services/workspacePersistence.ts";
import { AuthProvider, useAuth } from "../auth/AuthContext.tsx";
import type { AuthService } from "../services/authService.ts";
import { ConfirmModal, GoogleAuthModal, StateBanner } from "../components/index.ts";
import { StartupSplash } from "../components/StartupSplash.tsx";
import { DashboardPage } from "../features/dashboard/DashboardPage.tsx";
import { TournamentPage } from "../features/tournament/TournamentPage.tsx";
import { KabaddiRulesEditor } from "../features/tournament/KabaddiRulesEditor.tsx";
import { TeamsPage } from "../features/teams/TeamsPage.tsx";
import { PlayersPage } from "../features/players/PlayersPage.tsx";
import { FixturesPage } from "../features/fixtures/FixturesPage.tsx";
import type { CommitFixturesOutcome } from "../features/fixtures/CreateFixturesModal.tsx";
import { LiveMatchPage } from "../features/live/LiveMatchPage.tsx";
import { PointsPage } from "../features/points/PointsPage.tsx";
import { AnalysisPage } from "../features/analysis/AnalysisPage.tsx";
import { chooseExportFolder, createMatchPdf, createTournamentPdf, makeExportFilename, writeExport } from "../services/exportService.ts";
import { APP_ROUTES, resolveRouteFromHash, type AppRouteId } from "./routes.ts";

const ROUTE_ICONS: Record<AppRouteId, typeof Home> = {
  dashboard: Home,
  tournament: Trophy,
  teams: Users,
  players: UserCheck,
  points: Table2,
  fixtures: CalendarDays,
  live: Radio,
  analysis: BarChart3,
  settings: Settings
};

function extractMatchIdFromHash(hash: string): string | null {
  const qIndex = hash.indexOf("?");
  if (qIndex < 0) return null;
  const params = new URLSearchParams(hash.slice(qIndex + 1));
  return params.get("id");
}

const MOBILE_PRIMARY_IDS: AppRouteId[] = ["dashboard", "teams", "fixtures", "points"];

type BannerState = {
  tone: "info" | "success" | "error";
  kind: "load" | "save" | "general";
  message: string;
} | null;

export interface AppProps {
  storageAdapter?: StorageAdapter;
  authService?: AuthService;
}

export function App({ storageAdapter, authService }: AppProps = {}) {
  return (
    <AuthProvider authService={authService}>
      <AppShellContent storageAdapter={storageAdapter} />
      <StartupSplash />
    </AuthProvider>
  );
}

function AppShellContent({ storageAdapter }: { storageAdapter?: StorageAdapter }) {
  const auth = useAuth();
  const [route, setRoute] = useState<AppRouteId>(() =>
    resolveRouteFromHash(typeof window !== "undefined" ? window.location.hash : "")
  );
  const [selectedLiveFixtureId, setSelectedLiveFixtureId] = useState<string | null>(() =>
    typeof window !== "undefined" ? extractMatchIdFromHash(window.location.hash) : null
  );
  const adapter = useMemo(
    () => storageAdapter ?? new IndexedDbStorageAdapter(),
    [storageAdapter]
  );
  const coordinator = useMemo(
    () => new WorkspacePersistenceCoordinator(adapter),
    [adapter]
  );
  const [persistence, setPersistence] = useState<PersistenceSnapshot>(() =>
    coordinator.getSnapshot()
  );
  const workspace = persistence.workspace;

  const [loading, setLoading] = useState<boolean>(true);
  const [banner, setBanner] = useState<BannerState>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    setPersistence(coordinator.getSnapshot());
    const unsubscribe = coordinator.subscribe((nextState) => {
      setPersistence(nextState);
    });
    return unsubscribe;
  }, [coordinator]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", workspace.theme);
  }, [workspace.theme]);

  const loadFromStorage = useCallback(async () => {
    setLoading(true);
    try {
      const ws = await coordinator.load();
      document.documentElement.setAttribute("data-theme", ws.theme);
      setBanner(null);
    } catch (err: unknown) {
      setBanner({
        tone: "error",
        kind: "load",
        message: err instanceof Error ? err.message : "Failed to load IndexedDB storage."
      });
    } finally {
      setLoading(false);
    }
  }, [coordinator]);

  useEffect(() => {
    void loadFromStorage();
  }, [loadFromStorage]);

  useEffect(() => {
    const onHashChange = () => {
      setRoute(resolveRouteFromHash(window.location.hash));
      const matchParam = extractMatchIdFromHash(window.location.hash);
      if (matchParam) setSelectedLiveFixtureId(matchParam);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = (nextRoute: AppRouteId) => {
    setRoute(nextRoute);
    setMobileDrawerOpen(false);
    if (typeof window !== "undefined") {
      window.location.hash = nextRoute === "dashboard" ? "" : `#/${nextRoute}`;
    }
  };

  const openLiveMatch = (fixtureId: string) => {
    setSelectedLiveFixtureId(fixtureId);
    setRoute("live");
    setMobileDrawerOpen(false);
    if (typeof window !== "undefined") {
      window.location.hash = `#/live?id=${encodeURIComponent(fixtureId)}`;
    }
  };

  const openPlayerProfile = (playerId: string) => {
    setRoute("players");
    setMobileDrawerOpen(false);
    if (typeof window !== "undefined") window.location.hash = `#/players?id=${encodeURIComponent(playerId)}`;
  };

  const openTeamProgress = (teamId: string) => {
    setRoute("analysis");
    setMobileDrawerOpen(false);
    if (typeof window !== "undefined") {
      window.location.hash = `#/analysis?team=${encodeURIComponent(teamId)}`;
    }
  };

  const reportSaveFailure = (contextLabel: string, error: string) => {
    setBanner({
      tone: "error",
      kind: "save",
      message: `${contextLabel}, but IndexedDB auto-save failed: ${error}. Unsaved changes are preserved in memory — click Retry Save or Export JSON.`
    });
  };

  const handleRetrySave = async () => {
    const outcome = await coordinator.retrySave();
    if (outcome.saved) {
      setBanner({
        tone: "success",
        kind: "general",
        message: "All pending changes saved to IndexedDB."
      });
      return;
    }
    reportSaveFailure("Retry save failed", outcome.error);
  };

  const toggleTheme = async () => {
    const outcome = await coordinator.mutateAndPersist((current) => {
      const nextTheme = current.theme === "dark" ? "light" : "dark";
      return {
        ok: true,
        next: { ...current, theme: nextTheme },
        result: nextTheme
      };
    });
    if (outcome.ok && !outcome.saved) {
      reportSaveFailure("Theme updated in memory", outcome.error);
    }
  };

  const reportExportOutcome = (filename: string, destination: "folder" | "download") => setBanner({
    tone: "success", kind: "general",
    message: destination === "folder" ? `Saved ${filename} to your selected export folder.` : `Downloaded ${filename}. Browser downloads normally go to the browser's configured download location.`
  });

  const handleChooseExportFolder = async () => {
    try {
      const result = await chooseExportFolder(adapter as IndexedDbStorageAdapter);
      if (result === "selected") setBanner({ tone: "success", kind: "general", message: "Export folder selected. The browser may ask for write permission when you export." });
      else if (result === "unsupported") setBanner({ tone: "info", kind: "general", message: "Folder selection is not supported in this browser. Exports will use browser downloads, normally in its configured download location." });
    } catch (error) {
      setBanner({ tone: "error", kind: "general", message: error instanceof Error ? error.message : "Could not select the export folder." });
    }
  };

  const handleExportJson = async () => {
    const latest = coordinator.getSnapshot().workspace;
    const json = exportBackupJsonString(latest);
    const filename = makeExportFilename("backup", latest.info.tournamentName);
    try { reportExportOutcome(filename, await writeExport(adapter as IndexedDbStorageAdapter, filename, new Blob([json], { type: "application/json" }))); }
    catch (error) { setBanner({ tone: "error", kind: "general", message: error instanceof Error ? `Export failed: ${error.message}. Your tournament data was not changed.` : "Export failed. Your tournament data was not changed." }); }
  };

  const handleExportTournamentPdf = async () => {
    try { const filename = makeExportFilename("tournament", coordinator.getSnapshot().workspace.info.tournamentName); reportExportOutcome(filename, await writeExport(adapter as IndexedDbStorageAdapter, filename, await createTournamentPdf(coordinator.getSnapshot().workspace))); }
    catch (error) { setBanner({ tone: "error", kind: "general", message: error instanceof Error ? `PDF export failed: ${error.message}. Your tournament data was not changed.` : "PDF export failed. Your tournament data was not changed." }); }
  };
  const handleExportMatchPdf = async (fixtureId: string) => {
    try { const latest = coordinator.getSnapshot().workspace; const fixture = latest.fixtures.find((item) => item.id === fixtureId); if (!fixture) throw new Error("This match is no longer in the workspace."); const filename = makeExportFilename("match", `${fixture.team1Name}_vs_${fixture.team2Name}`); reportExportOutcome(filename, await writeExport(adapter as IndexedDbStorageAdapter, filename, await createMatchPdf(latest, fixture))); }
    catch (error) { setBanner({ tone: "error", kind: "general", message: error instanceof Error ? `PDF export failed: ${error.message}. Your tournament data was not changed.` : "PDF export failed. Your tournament data was not changed." }); }
  };

  const handleImportJson = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    ev.target.value = "";

    const parsed = parseBackupJson(text);
    if (!parsed.ok || !parsed.value) {
      setBanner({
        tone: "error",
        kind: "general",
        message: parsed.error ?? "Invalid JSON backup file."
      });
      return;
    }

    const res = await coordinator.replaceWithBackup(
      "pre_import_backup",
      parsed.value.workspace
    );
    if (!res.ok) {
      setBanner({
        tone: "error",
        kind: "save",
        message: res.error
      });
      return;
    }

    setBanner({
      tone: "success",
      kind: "general",
      message: `Restored ${parsed.value.sourceSchema} backup (${res.workspace.teams.length} teams, ${res.workspace.fixtures.length} fixtures).`
    });
    setMobileDrawerOpen(false);
  };

  const handleConfirmedReset = async () => {
    setConfirmResetOpen(false);
    const res = await coordinator.resetWorkspace();
    if (!res.ok) {
      setBanner({
        tone: "error",
        kind: "save",
        message: res.error
      });
      return;
    }
    setBanner({
      tone: "info",
      kind: "general",
      message: "Tournament workspace reset. A pre-reset snapshot was saved automatically."
    });
  };

  const handleSaveTournament = async (
    info: TournamentWorkspace["info"],
    settings: TournamentWorkspace["settings"]
  ) => {
    const isNewTournament = !coordinator.getSnapshot().workspace.info.tournamentName.trim();
    if (isNewTournament && !auth.user) {
      auth.openLoginPrompt("Sign in with Google before creating a new tournament.");
      throw new Error("Google sign-in is required before creating a tournament.");
    }

    const outcome = await coordinator.mutateAndPersist((current) => {
      const baseRules = getTournamentRules(current.settings);
      return {
        ok: true,
        next: {
          ...current,
          info,
          settings: {
            ...settings,
            rules: {
              ...(settings.rules ?? baseRules),
              registeredSquadSize: settings.maxPlayers
            }
          }
        },
        result: info.tournamentName
      };
    });
    if (!outcome.ok) return;
    if (!outcome.saved) {
      reportSaveFailure(`Updated tournament "${outcome.result}" in memory`, outcome.error);
      return;
    }
    setBanner({
      tone: "success",
      kind: "general",
      message: `Saved tournament "${outcome.result}" to IndexedDB.`
    });
  };

  const handleRequestNewTournament = () => {
    if (!auth.user) {
      auth.openLoginPrompt("Sign in with Google before starting a new tournament.");
      return;
    }
    setConfirmResetOpen(true);
  };

  const handleSignInFromUi = async (reason?: string) => {
    if (auth.user) return;
    const res = await auth.signInWithGoogle();
    if (!res.ok) {
      if (reason && !auth.loginPromptOpen) {
        auth.openLoginPrompt(reason);
      }
      setBanner({
        tone: res.cancelled ? "info" : "error",
        kind: "general",
        message: res.error
      });
    } else {
      setBanner({
        tone: "success",
        kind: "general",
        message: "Signed in with Google."
      });
    }
  };

  const handleSignOutFromUi = async () => {
    const res = await auth.signOut();
    setMobileDrawerOpen(false);
    setBanner({
      tone: res.ok ? "info" : "error",
      kind: "general",
      message: res.ok
        ? "Signed out. Existing local IndexedDB data remains preserved."
        : res.error
    });
  };

  const handleSaveRules = async (rules: KabaddiRulesConfig) => {
    const outcome = await coordinator.mutateAndPersist((current) => ({
      ok: true,
      next: {
        ...current,
        settings: {
          ...current.settings,
          maxPlayers: rules.registeredSquadSize,
          rules
        }
      },
      result: rules.presetMode
    }));
    if (!outcome.ok) return;
    if (!outcome.saved) {
      reportSaveFailure("Updated Kabaddi rules in memory", outcome.error);
      return;
    }
    setBanner({
      tone: "success",
      kind: "general",
      message: `Saved ${outcome.result === "default" ? "Default" : "Custom"} Kabaddi rules to IndexedDB.`
    });
  };

  const handleCreateTeam = async (
    name: string,
    logoDataUrl?: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = createTeam(current.teams, name, logoDataUrl);
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, teams: res.teams },
        result: res.created.name
      };
    });
    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(`Added team "${outcome.result}" in memory`, outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "success",
      kind: "general",
      message: `Added team "${outcome.result}".`
    });
    return { ok: true };
  };

  const handleUpdateTeam = async (
    teamId: string,
    name: string,
    logoDataUrl?: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = updateTeam(current.teams, current.fixtures, teamId, name, logoDataUrl);
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, teams: res.teams, fixtures: res.fixtures },
        result: res.updated.name
      };
    });
    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(`Updated team "${outcome.result}" in memory`, outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "success",
      kind: "general",
      message: `Updated team "${outcome.result}".`
    });
    return { ok: true };
  };

  const handleDeleteTeam = async (
    teamId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = deleteTeamSafely(current.teams, current.fixtures, teamId);
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, teams: res.teams },
        result: "deleted"
      };
    });
    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure("Removed team in memory", outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "info",
      kind: "general",
      message: "Team deleted from workspace."
    });
    return { ok: true };
  };

  const handleDisqualifyPlayer = async (
    teamId: string,
    playerId: string,
    reason: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = disqualifyPlayerInTeam(
        current.teams,
        teamId,
        playerId,
        reason,
        new Date().toISOString(),
        current.id
      );
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, teams: res.teams },
        result: res.player.name
      };
    });
    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(`Disqualified player "${outcome.result}" in memory`, outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "info",
      kind: "general",
      message: `Disqualified "${outcome.result}". Future lineups and substitutions are locked while historical stats remain intact.`
    });
    return { ok: true };
  };

  const handleReinstatePlayer = async (
    teamId: string,
    playerId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = reinstatePlayerInTeam(current.teams, teamId, playerId);
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, teams: res.teams },
        result: res.player.name
      };
    });
    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(`Reinstated player "${outcome.result}" in memory`, outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "success",
      kind: "general",
      message: `Reinstated "${outcome.result}" for upcoming matches.`
    });
    return { ok: true };
  };

  const handleDisqualifyTeamAndRebalance = async (
    teamId: string,
    reason: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<
      { teamName: string; added: number; cancelled: number },
      string
    >((current) => {
      const res = applyTeamDisqualificationRebalance(
        current.teams,
        current.fixtures,
        teamId,
        reason,
        {
          tournamentId: current.id,
          nowIso: new Date().toISOString(),
          policy: current.settings.disqualifiedTeamPolicy
        }
      );
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, teams: res.teams, fixtures: res.fixtures },
        result: {
          teamName: res.preview.targetTeam.name,
          added: res.preview.addedFixtures.length,
          cancelled: res.preview.cancelledFixtures.length
        }
      };
    });

    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(
        `Applied disqualification & fixture rebalance for "${outcome.result.teamName}" in memory`,
        outcome.error
      );
      return { ok: true };
    }
    setBanner({
      tone: "info",
      kind: "general",
      message: `Disqualified "${outcome.result.teamName}" and rebalanced fixtures (${outcome.result.cancelled} upcoming affected, ${outcome.result.added} new balanced matchup(s)).`
    });
    return { ok: true };
  };

  const handleReinstateTeam = async (
    teamId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = setTeamDisqualifiedState(current.teams, teamId, {
        disqualified: false,
        tournamentId: current.id
      });
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, teams: res.teams },
        result: res.team.name
      };
    });
    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(`Reinstated team "${outcome.result}" in memory`, outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "success",
      kind: "general",
      message: `Reinstated "${outcome.result}". Historical match records remain untouched.`
    });
    return { ok: true };
  };

  const handleSavePlayer = async (
    teamId: string,
    input: PlayerInput,
    editPlayerId?: string
  ): Promise<{ ok: true } | { ok: false; errors: PlayerFieldErrors }> => {
    const outcome = await coordinator.mutateAndPersist<
      { playerName: string; mode: "add" | "edit" },
      PlayerFieldErrors
    >((current) => {
      if (editPlayerId) {
        const res = updatePlayerInTeam(
          current.teams,
          current.fixtures,
          teamId,
          editPlayerId,
          input,
          current.settings
        );
        if (!res.ok) return { ok: false, errorResult: res.errors };
        return {
          ok: true,
          next: { ...current, teams: res.teams, fixtures: res.fixtures },
          result: { playerName: res.player.name, mode: "edit" }
        };
      }

      const res = addPlayerToTeam(current.teams, teamId, input, current.settings);
      if (!res.ok) return { ok: false, errorResult: res.errors };
      return {
        ok: true,
        next: { ...current, teams: res.teams },
        result: { playerName: res.player.name, mode: "add" }
      };
    });

    if (!outcome.ok) return { ok: false, errors: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(
        `${outcome.result.mode === "edit" ? "Updated" : "Added"} player "${outcome.result.playerName}" in memory`,
        outcome.error
      );
      return { ok: true };
    }
    setBanner({
      tone: "success",
      kind: "general",
      message:
        outcome.result.mode === "edit"
          ? `Updated player "${outcome.result.playerName}".`
          : `Saved player "${outcome.result.playerName}".`
    });
    return { ok: true };
  };

  const handleDeletePlayer = async (
    teamId: string,
    playerId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = deletePlayerFromTeam(current.teams, current.fixtures, teamId, playerId);
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, teams: res.teams },
        result: "deleted"
      };
    });
    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure("Removed player in memory", outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "info",
      kind: "general",
      message: "Player removed from roster."
    });
    return { ok: true };
  };

  const handleCommitFixtureBatch = async (
    config: FixtureWizardConfig,
    expectedProposedIds: string[]
  ): Promise<CommitFixturesOutcome> => {
    const outcome = await coordinator.commitAtomic<
      { addedCount: number; replacedCount: number },
      string
    >((current) => {
      const res = commitFixtureBatch(
        current.teams,
        current.fixtures,
        config,
        expectedProposedIds
      );
      if (!res.ok) {
        return { ok: false, errorResult: res.error };
      }
      return {
        ok: true,
        next: { ...current, fixtures: res.fixtures },
        result: { addedCount: res.addedCount, replacedCount: res.replacedCount }
      };
    });

    if (!outcome.ok) {
      return { ok: false, error: outcome.errorResult };
    }
    if (!outcome.saved) {
      reportSaveFailure("Fixture generation cancelled before saving", outcome.error);
      return { ok: true, saved: false, error: outcome.error };
    }

    const { addedCount, replacedCount } = outcome.result;
    setBanner({
      tone: "success",
      kind: "general",
      message:
        replacedCount > 0
          ? `Replaced ${replacedCount} existing fixture(s) and saved ${addedCount} new fixture(s) to IndexedDB.`
          : `Generated and saved ${addedCount} fixture(s) to IndexedDB.`
    });
    return { ok: true, saved: true, addedCount, replacedCount };
  };

  const handleSaveCustomFixture = async (
    input: CustomFixtureInput,
    editFixtureId?: string
  ): Promise<{ ok: true } | { ok: false; errors: CustomFixtureFieldErrors }> => {
    const outcome = await coordinator.mutateAndPersist<
      { label: string; mode: "create" | "edit" },
      CustomFixtureFieldErrors
    >((current) => {
      if (editFixtureId) {
        const res = updateFixtureDetails(
          current.teams,
          current.fixtures,
          editFixtureId,
          input
        );
        if (!res.ok) return { ok: false, errorResult: res.errors };
        return {
          ok: true,
          next: { ...current, fixtures: res.fixtures },
          result: {
            label: `${res.updated.team1Name} vs ${res.updated.team2Name}`,
            mode: "edit"
          }
        };
      }

      const res = createCustomFixture(current.teams, current.fixtures, input);
      if (!res.ok) return { ok: false, errorResult: res.errors };
      return {
        ok: true,
        next: { ...current, fixtures: res.fixtures },
        result: {
          label: `${res.created.team1Name} vs ${res.created.team2Name}`,
          mode: "create"
        }
      };
    });

    if (!outcome.ok) return { ok: false, errors: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(
        `${outcome.result.mode === "edit" ? "Updated" : "Created"} fixture "${outcome.result.label}" in memory`,
        outcome.error
      );
      return { ok: true };
    }
    setBanner({
      tone: "success",
      kind: "general",
      message:
        outcome.result.mode === "edit"
          ? `Updated fixture "${outcome.result.label}".`
          : `Created custom fixture "${outcome.result.label}".`
    });
    return { ok: true };
  };

  const handleRescheduleFixture = async (
    fixtureId: string,
    patch: { matchDate: string; matchTime: string; venue?: string; court?: string }
  ): Promise<{ ok: true } | { ok: false; errors: CustomFixtureFieldErrors }> => {
    const outcome = await coordinator.mutateAndPersist<string, CustomFixtureFieldErrors>(
      (current) => {
        const res = rescheduleFixture(current.fixtures, fixtureId, patch);
        if (!res.ok) return { ok: false, errorResult: res.errors };
        return {
          ok: true,
          next: { ...current, fixtures: res.fixtures },
          result: `${res.updated.team1Name} vs ${res.updated.team2Name}`
        };
      }
    );

    if (!outcome.ok) return { ok: false, errors: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure(`Rescheduled "${outcome.result}" in memory`, outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "success",
      kind: "general",
      message: `Rescheduled "${outcome.result}".`
    });
    return { ok: true };
  };

  const handleDeleteFixture = async (
    fixtureId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = deleteFixtureSafely(current.fixtures, fixtureId);
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, fixtures: res.fixtures },
        result: "deleted"
      };
    });

    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure("Removed fixture in memory", outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "info",
      kind: "general",
      message: "Fixture deleted cleanly."
    });
    return { ok: true };
  };

  const handleChangeFixtureStatus = async (
    fixtureId: string,
    nextStatus: MatchStatus
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const outcome = await coordinator.mutateAndPersist<string, string>((current) => {
      const res = changeFixtureStatusSafely(
        current.fixtures,
        fixtureId,
        nextStatus,
        Date.now()
      );
      if (!res.ok) return { ok: false, errorResult: res.error };
      return {
        ok: true,
        next: { ...current, fixtures: res.fixtures },
        result: res.message
      };
    });

    if (!outcome.ok) return { ok: false, error: outcome.errorResult };
    if (!outcome.saved) {
      reportSaveFailure("Updated fixture status in memory", outcome.error);
      return { ok: true };
    }
    setBanner({
      tone: "info",
      kind: "general",
      message: outcome.result
    });
    return { ok: true };
  };

  const handleMutateWorkspaceFixtures = useCallback(
    async (
      mutator: (fixtures: Fixture[], teams: Team[]) => Fixture[],
      successLabel?: string
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      const outcome = await coordinator.mutateAndPersist<boolean, string>((current) => {
        try {
          const nextFixtures = mutator(current.fixtures, current.teams);
          return {
            ok: true,
            next: { ...current, fixtures: nextFixtures },
            result: true
          };
        } catch (err: unknown) {
          return {
            ok: false,
            errorResult: err instanceof Error ? err.message : "Action failed validation."
          };
        }
      });

      if (!outcome.ok) return { ok: false, error: outcome.errorResult };
      if (!outcome.saved) {
        reportSaveFailure("Live match state updated in memory", outcome.error);
        return { ok: true };
      }
      if (successLabel) {
        setBanner({ tone: "success", kind: "general", message: successLabel });
      }
      return { ok: true };
    },
    [coordinator]
  );

  const handleReopenCompletedMatch = useCallback(
    async (fixtureId: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      const res = await handleMutateWorkspaceFixtures(
        (fixtures) => reopenMatchInFixtures(fixtures, fixtureId, Date.now()),
        "Match reopened and saved."
      );
      return res;
    },
    [handleMutateWorkspaceFixtures]
  );

  const activeRouteMeta = APP_ROUTES.find((r) => r.id === route) ?? APP_ROUTES[0]!;
  const logoUrl = `${import.meta.env.BASE_URL}assets/logo.webp`;

  const renderSaveStatusBadge = () => {
    if (persistence.saveStatus === "saving") {
      return (
        <span
          className="badge warning"
          data-testid="save-status-badge"
          role="status"
          aria-live="polite"
        >
          <Loader2 size={13} className="spin" />
          Saving...
        </span>
      );
    }
    if (persistence.saveStatus === "saved") {
      return (
        <span
          className="badge success"
          data-testid="save-status-badge"
          role="status"
          aria-live="polite"
          title={persistence.lastSavedAt ? `Last saved at ${persistence.lastSavedAt}` : undefined}
        >
          <CheckCircle2 size={13} />
          Saved
        </span>
      );
    }
    if (persistence.saveStatus === "error") {
      return (
        <span
          style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}
        >
          <span
            className="badge danger"
            data-testid="save-status-badge"
            role="status"
            aria-live="assertive"
            title={persistence.lastError ?? undefined}
          >
            <AlertCircle size={13} />
            Save Failed
          </span>
          <button
            type="button"
            className="btn danger"
            style={{ padding: "4px 10px", minHeight: 28, fontSize: 12 }}
            onClick={() => void handleRetrySave()}
          >
            Retry Save
          </button>
        </span>
      );
    }
    return (
      <span
        className="badge"
        data-testid="save-status-badge"
        title="All edits persist automatically to IndexedDB"
      >
        <CheckCircle2 size={13} />
        Auto-Save On
      </span>
    );
  };

  const renderAccountCard = () => (
    <div className="sidebar-account-card" data-testid="sidebar-account-card">
      {auth.loading ? (
        <div className="sidebar-account-status">
          <Loader2 size={14} className="spin" />
          <span>Checking Google session...</span>
        </div>
      ) : auth.user ? (
        <>
          <div className="sidebar-account-user">
            {auth.user.avatarUrl ? (
              <img
                src={auth.user.avatarUrl}
                alt={auth.user.name}
                className="sidebar-account-avatar"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span className="sidebar-account-avatar sidebar-account-initials">
                {auth.user.name.slice(0, 2).toUpperCase()}
              </span>
            )}
            <div className="sidebar-account-meta">
              <strong data-testid="auth-user-name">{auth.user.name}</strong>
              <span data-testid="auth-user-email">{auth.user.email ?? "Google Account"}</span>
            </div>
          </div>
          <button
            type="button"
            className="btn"
            data-testid="sidebar-logout-btn"
            disabled={auth.busy}
            onClick={() => void handleSignOutFromUi()}
          >
            <LogOut size={15} />
            <span>Sign out</span>
          </button>
        </>
      ) : (
        <>
          <div className="sidebar-account-status">
            <ShieldCheck size={14} color="var(--accent-info)" />
            <span>
              {!auth.isOnline
                ? "Offline · Local IndexedDB active"
                : !auth.cloudConfigured
                  ? "Firebase Auth not configured"
                  : "Guest · Local read/score mode"}
            </span>
          </div>
          <button
            type="button"
            className="btn primary"
            data-testid="sidebar-login-btn"
            disabled={auth.busy || !auth.isOnline}
            onClick={() =>
              auth.cloudConfigured
                ? void handleSignInFromUi("Sign in with Google via Firebase Authentication.")
                : auth.openLoginPrompt("Firebase configuration is required to sign in with Google.")
            }
          >
            <LogIn size={15} />
            <span>{auth.busy ? "Signing in..." : "Sign in with Google"}</span>
          </button>
        </>
      )}
    </div>
  );

  const renderSidebarActions = () => (
    <div className="sidebar-footer">
      {renderAccountCard()}
      <button type="button" className="btn primary" onClick={() => void handleChooseExportFolder()}>
        <Download size={15} />
        <span>Choose Export Folder</span>
      </button>
      <button
        type="button"
        className="btn primary"
        onClick={() => fileInputRef.current?.click()}
      >
        <Upload size={15} />
        <span>Import JSON (v1/v2)</span>
      </button>
      <button type="button" className="btn" onClick={handleExportJson}>
        <Download size={15} />
        <span>Export JSON (v2)</span>
      </button>
      <button type="button" className="btn" onClick={() => void toggleTheme()}>
        {workspace.theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        <span>{workspace.theme === "dark" ? "Light Mode" : "Dark Mode"}</span>
      </button>
      <button
        type="button"
        className="btn danger"
        onClick={() => {
          setMobileDrawerOpen(false);
          setConfirmResetOpen(true);
        }}
      >
        <RotateCcw size={15} />
        <span>Reset Workspace</span>
      </button>
    </div>
  );

  return (
    <div className="app-shell">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        aria-label="Import JSON backup file"
        hidden
        onChange={handleImportJson}
      />

      <aside className="sidebar" aria-label="Primary Navigation">
        <div className="brand">
          <img src={logoUrl} alt="PlayGrid Logo" className="brand-logo" />
          <div>
            <div className="brand-title">PlayGrid</div>
            <div className="brand-subtitle">Every Game. One Platform.</div>
          </div>
        </div>

        <nav className="nav-list">
          {APP_ROUTES.map((item) => {
            const Icon = ROUTE_ICONS[item.id];
            const isActive = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                className={`nav-item ${isActive ? "active" : ""}`}
                onClick={() => navigate(item.id)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sports-nav" aria-label="Sport modules">
          <div className="sports-nav-label">SPORTS</div>
          <button type="button" className="nav-item active" aria-current="page" aria-label="Kabaddi, available sport module">
            <Trophy size={17} />
            <span>Kabaddi</span>
            <span className="sport-status">Live</span>
          </button>
          <div className="sports-coming" aria-label="More sports planned: Cricket, Football, Volleyball, Basketball, Badminton">
            Cricket · Football · Volleyball · Basketball · Badminton
          </div>
        </div>

        {renderSidebarActions()}
      </aside>

      {mobileDrawerOpen ? (
        <div
          className="drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation Menu"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div className="brand">
                <img src={logoUrl} alt="PlayGrid Logo" className="brand-logo" />
                <div>
                  <div className="brand-title">PlayGrid</div>
                  <div className="brand-subtitle">Every Game. One Platform.</div>
                </div>
              </div>
              <button
                type="button"
                className="btn"
                aria-label="Close navigation menu"
                onClick={() => setMobileDrawerOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <nav className="nav-list">
              {APP_ROUTES.map((item) => {
                const Icon = ROUTE_ICONS[item.id];
                const isActive = route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    className={`nav-item ${isActive ? "active" : ""}`}
                    onClick={() => navigate(item.id)}
                  >
                    <Icon size={17} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="sports-nav" aria-label="Sport modules">
              <div className="sports-nav-label">SPORTS</div>
              <button type="button" className="nav-item active" aria-current="page" aria-label="Kabaddi, available sport module">
                <Trophy size={17} /><span>Kabaddi</span><span className="sport-status">Live</span>
              </button>
              <div className="sports-coming">Cricket · Football · Volleyball · Basketball · Badminton</div>
            </div>

            {renderSidebarActions()}
          </div>
        </div>
      ) : null}

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-header-btn"
              aria-label="Open navigation menu"
              onClick={() => setMobileDrawerOpen(true)}
            >
              <Menu size={20} />
            </button>
            <div>
              <h1 className="topbar-title">{activeRouteMeta.label}</h1>
              {workspace.info.tournamentName ? (
                <div className="topbar-sub">{workspace.info.tournamentName}</div>
              ) : null}
            </div>
          </div>
          <div className="topbar-meta">
            {auth.user ? (
              <span className="badge success" data-testid="topbar-auth-badge" title={auth.user.email ?? undefined}>
                <ShieldCheck size={13} />
                {auth.user.name}
              </span>
            ) : (
              <button
                type="button"
                className="badge topbar-login-pill"
                data-testid="topbar-login-btn"
                onClick={() =>
                  auth.cloudConfigured && auth.isOnline
                    ? void handleSignInFromUi()
                    : auth.openLoginPrompt()
                }
              >
                <LogIn size={12} />
                {auth.loading ? "Auth..." : "Google Sign-In"}
              </button>
            )}
            {renderSaveStatusBadge()}
            <span className="badge success">
              <WifiOff size={13} />
              Offline · {adapter.driverName}
            </span>
          </div>
        </header>

        <main className="content">
          {banner ? (
            <StateBanner
              tone={banner.tone}
              message={banner.message}
              action={
                banner.tone === "error" ? (
                  banner.kind === "save" ? (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => void handleRetrySave()}
                      >
                        Retry Save
                      </button>
                      <button type="button" className="btn" onClick={handleExportJson}>
                        Export JSON
                      </button>
                    </div>
                  ) : banner.kind === "load" ? (
                    <button type="button" className="btn" onClick={() => void loadFromStorage()}>
                      Retry
                    </button>
                  ) : null
                ) : null
              }
              onDismiss={() => setBanner(null)}
            />
          ) : null}

          {loading ? (
            <section className="card" aria-busy="true" aria-label="Loading tournament data">
              <img src={logoUrl} alt="PlayGrid Logo" className="loading-brand-mark" />
              <strong className="loading-brand-title">PlayGrid</strong>
              <span className="loading-brand-tagline">Every Game. One Platform.</span>
              <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
                Loading offline tournament workspace from IndexedDB...
              </p>
            </section>
          ) : route === "dashboard" ? (
            <DashboardPage
              workspace={workspace}
              onNavigate={navigate}
              onTriggerImport={() => fileInputRef.current?.click()}
              onOpenLiveMatch={openLiveMatch}
              onOpenPlayer={openPlayerProfile}
              onOpenTeamProgress={openTeamProgress}
            />
          ) : route === "tournament" ? (
            <TournamentPage
              workspace={workspace}
              onSaveTournament={handleSaveTournament}
              onSaveRules={handleSaveRules}
              onNavigate={navigate}
              authUser={auth.user}
              authStatus={auth.status}
              cloudConfigured={auth.cloudConfigured}
              isOnline={auth.isOnline}
              authError={auth.error}
              authBusy={auth.busy}
              onSignInWithGoogle={() =>
                auth.cloudConfigured && auth.isOnline
                  ? void handleSignInFromUi("Sign in with Google before creating a new tournament.")
                  : auth.openLoginPrompt("Sign in with Google before creating a new tournament.")
              }
              onRequestNewTournament={handleRequestNewTournament}
            />
          ) : route === "teams" ? (
            <TeamsPage
              workspace={workspace}
              onCreateTeam={handleCreateTeam}
              onUpdateTeam={handleUpdateTeam}
              onDeleteTeam={handleDeleteTeam}
              onSavePlayer={handleSavePlayer}
              onDeletePlayer={handleDeletePlayer}
              onDisqualifyPlayer={handleDisqualifyPlayer}
              onReinstatePlayer={handleReinstatePlayer}
              onDisqualifyTeamAndRebalance={handleDisqualifyTeamAndRebalance}
              onReinstateTeam={handleReinstateTeam}
              onOpenTeamProgress={openTeamProgress}
              onNavigate={navigate}
            />
          ) : route === "players" ? (
            <PlayersPage
              workspace={workspace}
              onSavePlayer={handleSavePlayer}
              onDeletePlayer={handleDeletePlayer}
              onDisqualifyPlayer={handleDisqualifyPlayer}
              onReinstatePlayer={handleReinstatePlayer}
              onNavigate={navigate}
            />
          ) : route === "fixtures" ? (
            <FixturesPage
              workspace={workspace}
              onCommitFixtureBatch={handleCommitFixtureBatch}
              onSaveEditFixture={handleSaveCustomFixture}
              onRescheduleFixture={handleRescheduleFixture}
              onDeleteFixture={handleDeleteFixture}
              onChangeFixtureStatus={handleChangeFixtureStatus}
              onOpenLiveMatch={openLiveMatch}
              onNavigate={navigate}
            />
          ) : route === "live" ? (
            <LiveMatchPage
              workspace={workspace}
              selectedFixtureId={selectedLiveFixtureId}
              onSelectFixtureId={(id) => openLiveMatch(id)}
              onMutateWorkspaceFixtures={handleMutateWorkspaceFixtures}
              onReopenCompletedMatch={handleReopenCompletedMatch}
              onNavigate={navigate}
            />
          ) : route === "points" ? (
            <PointsPage
              workspace={workspace}
              onNavigate={navigate}
              onOpenTeamProgress={openTeamProgress}
            />
          ) : route === "analysis" ? (
            <AnalysisPage
              workspace={workspace}
              onExportTournament={() => void handleExportTournamentPdf()}
              onExportMatch={(id) => void handleExportMatchPdf(id)}
              onOpenPlayer={openPlayerProfile}
            />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <section className="card" data-testid="placeholder-route-card">
                <div className="section-header">
                  <h2 className="section-heading">Tournament Settings &amp; Rules</h2>
                  <span className="badge success">Offline AutoSave Active</span>
                </div>
                <p style={{ color: "var(--text-secondary)", fontSize: 14, lineHeight: 1.6 }}>
                  Configure tournament-specific Kabaddi rules, scoring presets, display theme, and offline JSON backups stored in IndexedDB.
                </p>
                <div className="info-list" style={{ marginTop: 14 }}>
                  <div className="info-item">
                    <div className="info-item-label">Storage Driver</div>
                    <div className="info-item-val">Offline · {adapter.driverName}</div>
                  </div>
                  <div className="info-item">
                    <div className="info-item-label">Display Theme</div>
                    <div className="info-item-val" style={{ textTransform: "capitalize" }}>{workspace.theme}</div>
                  </div>
                  <div className="info-item">
                    <div className="info-item-label">Squad Rules</div>
                    <div className="info-item-val">
                      Max {workspace.settings.maxPlayers} players ·{" "}
                      {workspace.settings.weightLimitKg > 0 ? `${workspace.settings.weightLimitKg} kg` : "No weight limit"}
                    </div>
                  </div>
                </div>
                <div style={{ marginTop: 14, display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {auth.user ? (
                    <button
                      type="button"
                      className="btn"
                      data-testid="settings-logout-btn"
                      disabled={auth.busy}
                      onClick={() => void handleSignOutFromUi()}
                    >
                      <LogOut size={15} />
                      Sign out ({auth.user.email ?? auth.user.name})
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn primary"
                      data-testid="settings-login-btn"
                      disabled={auth.busy || !auth.isOnline}
                      onClick={() =>
                        auth.cloudConfigured && auth.isOnline
                          ? void handleSignInFromUi()
                          : auth.openLoginPrompt()
                      }
                    >
                      <LogIn size={15} />
                      Sign in with Google
                    </button>
                  )}
                  <button type="button" className="btn primary" onClick={() => void toggleTheme()}>
                    Switch to {workspace.theme === "dark" ? "Light" : "Dark"} Mode
                  </button>
                  <button type="button" className="btn" onClick={() => void handleChooseExportFolder()}>
                    Choose Export Folder
                  </button>
                  <button type="button" className="btn" onClick={handleExportJson}>
                    Export JSON (v2)
                  </button>
                  <button type="button" className="btn" onClick={() => navigate("dashboard")}>
                    Back to Dashboard
                  </button>
                </div>
              </section>

              <KabaddiRulesEditor workspace={workspace} onSaveRules={handleSaveRules} />
            </div>
          )}
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Mobile Bottom Navigation">
        {MOBILE_PRIMARY_IDS.map((id) => {
          const item = APP_ROUTES.find((r) => r.id === id)!;
          const Icon = ROUTE_ICONS[id];
          const isActive = route === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={isActive ? "page" : undefined}
              className={`mobile-nav-btn ${isActive ? "active" : ""}`}
              onClick={() => navigate(id)}
            >
              <Icon size={18} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`mobile-nav-btn ${mobileDrawerOpen ? "active" : ""}`}
          onClick={() => setMobileDrawerOpen(true)}
          aria-label="More navigation options"
        >
          <Menu size={18} />
          <span>More</span>
        </button>
      </nav>

      <ConfirmModal
        open={confirmResetOpen}
        title="Reset Tournament Workspace?"
        message="This will clear the active tournament teams, players, and fixtures in IndexedDB. A pre-reset backup snapshot will be saved automatically first."
        confirmLabel="Yes, Reset Safely"
        danger
        onConfirm={() => void handleConfirmedReset()}
        onCancel={() => setConfirmResetOpen(false)}
      />

      <GoogleAuthModal
        open={auth.loginPromptOpen}
        reasonMessage={auth.loginPromptReason}
        cloudConfigured={auth.cloudConfigured}
        isOnline={auth.isOnline}
        errorMessage={auth.error}
        busy={auth.busy}
        onSignInWithGoogle={() => void handleSignInFromUi(auth.loginPromptReason ?? undefined)}
        onCancel={() => {
          auth.clearError();
          auth.closeLoginPrompt();
        }}
      />
    </div>
  );
}
