import type { Fixture, TournamentWorkspace } from "../domain/models.ts";
import { computeTournamentAnalytics } from "../domain/analyticsEngine.ts";
import type { IndexedDbStorageAdapter } from "../platform/web/indexedDbAdapter.ts";
import pdfMake from "pdfmake/build/pdfmake";
import type { TDocumentDefinitions, Content } from "pdfmake/interfaces";

export type DirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
};
export type ExportDirectoryStorage = Pick<
  IndexedDbStorageAdapter,
  "getExportDirectoryHandle" | "setExportDirectoryHandle"
>;
type PickerWindow = Window & { showDirectoryPicker?: (options?: { mode?: "readwrite" }) => Promise<DirectoryHandle> };
const tamilFontUrl = `${import.meta.env.BASE_URL}fonts/NotoSansTamil.ttf`;

export function sanitizeFilePart(value: string): string {
  return value.normalize("NFKC").replace(/[^\p{L}\p{N}-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "Tournament";
}
export function exportTimestamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth()+1)}${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}
export function makeExportFilename(kind: "backup" | "tournament" | "match", name: string, date = new Date()) {
  const stamp = exportTimestamp(date), safe = sanitizeFilePart(name);
  if (kind === "backup") return `KabaddiPro_Backup_${safe}_${stamp}.json`;
  if (kind === "tournament") return `KabaddiPro_TournamentReport_${safe}_${stamp}.pdf`;
  return `KabaddiPro_MatchReport_${safe}_${stamp}.pdf`;
}

export async function chooseExportFolder(storage: ExportDirectoryStorage): Promise<"selected" | "unsupported" | "cancelled"> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) return "unsupported";
  try {
    const handle = await picker.call(window, { mode: "readwrite" });
    await storage.setExportDirectoryHandle(handle);
    return "selected";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    throw error;
  }
}

export async function writeExport(storage: ExportDirectoryStorage, filename: string, blob: Blob): Promise<"folder" | "download"> {
  const handle = await storage.getExportDirectoryHandle() as DirectoryHandle | null;
  if (handle) {
    try {
      let permission = await handle.queryPermission({ mode: "readwrite" });
      if (permission !== "granted") permission = await handle.requestPermission({ mode: "readwrite" });
      if (permission === "granted") {
        const file = await handle.getFileHandle(filename, { create: true });
        const writable = await file.createWritable();
        try { await writable.write(blob); await writable.close(); }
        catch (error) { await writable.abort().catch(() => undefined); throw error; }
        return "folder";
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw new Error("Export permission was cancelled. Choose the folder again or use browser downloads.");
      if (error instanceof Error && /permission/i.test(error.message)) return downloadBlob(filename, blob);
      throw error;
    }
  }
  return downloadBlob(filename, blob);
}
function downloadBlob(filename: string, blob: Blob): "download" {
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "download";
}

async function ensurePdfFont() {
  const response = await fetch(tamilFontUrl);
  if (!response.ok) throw new Error("Could not load the bundled Noto Sans Tamil font for the PDF.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  pdfMake.addVirtualFileSystem({ "NotoSansTamil.ttf": btoa(binary) });
  pdfMake.addFonts({ NotoSansTamil: { normal: "NotoSansTamil.ttf", bold: "NotoSansTamil.ttf", italics: "NotoSansTamil.ttf", bolditalics: "NotoSansTamil.ttf" } });
}
function section(title: string, lines: string[]): Content[] {
  return [{ text: title, style: "section" }, ...lines.map((text) => ({ text, margin: [0, 1, 0, 2] } as Content))];
}
async function pdfBlob(content: Content[], title: string): Promise<Blob> {
  await ensurePdfFont();
  const definition: TDocumentDefinitions = {
    info: { title, author: "KABBADI PRO" }, pageMargins: [38, 42, 38, 42],
    content: [{ text: title, style: "title" }, { text: `Generated ${new Date().toLocaleString()}`, style: "muted", margin: [0,0,0,14] }, ...content],
    defaultStyle: { font: "NotoSansTamil", fontSize: 9, color: "#172033" },
    styles: { title: { fontSize: 19, bold: true, color: "#14532d", margin: [0,0,0,4] }, section: { fontSize: 12, bold: true, color: "#14532d", margin: [0,12,0,5] }, muted: { fontSize: 8, color: "#667085" } }
  };
  try { return await pdfMake.createPdf(definition).getBlob(); }
  catch (error) { throw error; }
}
export async function createTournamentPdf(workspace: TournamentWorkspace): Promise<Blob> {
  const analytics = computeTournamentAnalytics(workspace);
  const content: Content[] = [
    ...section("Tournament information", [workspace.info.tournamentName, `Organizer: ${workspace.info.organizer || "—"}`, `Venue: ${workspace.info.venue || "—"}`, `Dates: ${workspace.info.startDate || "—"} to ${workspace.info.endDate || "—"}`, `Progress: ${analytics.completedMatches}/${analytics.totalFixtures} matches (${analytics.tournamentProgress}%)`]),
    ...section("Participating teams and rosters", workspace.teams.flatMap((team) => [`${team.name} (${team.players.length} players)`, ...team.players.map((player) => `  ${player.jnum} · ${player.name} · ${player.position}`)])),
    ...section("Standings", analytics.teamPerformance.map((row, index) => `${index+1}. ${row.teamName} — P ${row.played}, W ${row.won}, L ${row.lost}, D ${row.draw}, PF ${row.pointsFor}, PA ${row.pointsAgainst}, Pts ${row.pts}`)),
    ...section("Completed match results", analytics.completed.map((match) => `${match.team1Name} ${match.score1} – ${match.score2} ${match.team2Name} · ${match.matchDate || match.completedAt?.slice(0,10) || "Date unavailable"}`)),
    ...section("Top raiders", analytics.topRaiders.filter((p) => p.raidPoints > 0).map((p) => `${p.name} (${p.teamName}) — ${p.raidPoints} raid points`)),
    ...section("Top defenders", analytics.topDefenders.filter((p) => p.defencePoints > 0).map((p) => `${p.name} (${p.teamName}) — ${p.defencePoints} defence points`)),
    ...section("Tournament statistics", [`Teams: ${analytics.totalTeams}`, `Players: ${analytics.totalPlayers}`, `Fixtures: ${analytics.totalFixtures}`, `Completed matches: ${analytics.completedMatches}`, `Points scored: ${analytics.totalPoints}`])
  ];
  return pdfBlob(content, workspace.info.tournamentName || "Tournament Report");
}
export async function createMatchPdf(workspace: TournamentWorkspace, fixture: Fixture): Promise<Blob> {
  const live = fixture.liveState;
  const playerStats = Object.values(live?.playerStats ?? {});
  const result = fixture.status === "Completed" && fixture.score1 !== null && fixture.score2 !== null
    ? fixture.score1 === fixture.score2 ? "Draw" : `${fixture.score1 > fixture.score2 ? fixture.team1Name : fixture.team2Name} won`
    : `${fixture.status} · final result unavailable`;
  const eventLines = (live?.events ?? []).map((event) => `${new Date(event.timestampMs).toLocaleTimeString()} · ${event.type.replaceAll("_", " ")}${event.teamSide ? ` · ${event.teamSide === 1 ? fixture.team1Name : fixture.team2Name}` : ""}${event.playerId ? ` · ${live?.playerStats[event.playerId]?.name ?? event.playerId}` : ""}${event.delta !== undefined ? ` · ${event.delta > 0 ? "+" : ""}${event.delta}` : ""}${event.note ? ` · ${event.note}` : ""}`);
  const duration = live?.events.length ? Math.max(0, Math.round((live.events.at(-1)!.timestampMs - live.events[0]!.timestampMs)/60000)) : null;
  const content: Content[] = [
    ...section("Match details", [`Tournament: ${workspace.info.tournamentName || "—"}`, `Match: ${fixture.matchNumber || fixture.id}`, `Round: ${fixture.roundLabel}`, `Date/time: ${fixture.matchDate || "—"} ${fixture.matchTime || ""}`, `Venue/court: ${fixture.venue || "—"} ${fixture.court || ""}`, `Status: ${fixture.status}`, `Duration: ${duration === null ? "Unavailable" : `${duration} min (event timestamps)`}`]),
    ...section("Final result", [`${fixture.team1Name} ${fixture.score1 ?? "—"} – ${fixture.score2 ?? "—"} ${fixture.team2Name}`, result]),
    ...section("Team player lists", ([1,2] as const).flatMap((side) => { const team = workspace.teams.find((item) => item.id === (side === 1 ? fixture.team1Id : fixture.team2Id)); return [`${side === 1 ? fixture.team1Name : fixture.team2Name}:`, ...(team?.players.map((player) => `${player.jnum} · ${player.name} · ${player.position}`) ?? ["Roster unavailable"])]; })),
    ...section("Recorded player statistics", playerStats.map((stat) => `${stat.name} (${stat.jnum}) · raid ${stat.raidPoints}, defence ${stat.defencePoints}, total ${stat.totalPoints} · cards G${stat.cards.green}/Y${stat.cards.yellow}/R${stat.cards.red}`)),
    ...section("Match statistics", live ? [`Raid attempts: ${live.team1RaidAttempts + live.team2RaidAttempts}`, `Empty raids: ${live.team1EmptyRaidsTotal + live.team2EmptyRaidsTotal}`, `Super tackles: ${live.superTackles1 + live.superTackles2}`, `Timeouts recorded: ${live.officialTimeouts}`] : ["Live match statistics were not recorded."]),
    ...section("Raid and event timeline", eventLines.length ? eventLines : ["No event timeline was recorded."])
  ];
  return pdfBlob(content, `${fixture.team1Name} vs ${fixture.team2Name}`);
}
