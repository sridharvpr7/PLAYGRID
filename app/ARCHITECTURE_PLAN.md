# PlayGrid — Architecture & Implementation Plan

> Canonical architectural reference for the `app/` codebase (React + TypeScript + Vite Web Edition, and future Windows / Android Tauri 2 + Rust + SQLite targets).

---

## 1. Deployment Targets & Platform Boundary

PlayGrid shares one pure TypeScript domain engine (`app/src/domain/`) across three offline-first targets without any backend server, cloud database, or network dependency. Kabaddi is the first sport module:

1. **Web Edition (Active — Phase 2):**
   - React + TypeScript + Vite hosted statically on GitHub Pages (`https://sridharvpr7.github.io/kabbadi-pro/`).
   - Legacy application remains untouched at the repository root during migration.
   - New React application is staged under the isolated `/kabbadi-pro/app/` preview path (`app/` directory).
   - Persistence via browser IndexedDB (`IndexedDbStorageAdapter`) with automatic atomic backup snapshots.
2. **Windows Edition (Planned — Phase 3+):** Tauri 2 + Rust + SQLite storage adapter.
3. **Android Edition (Planned — Phase 3+):** Tauri 2 + Rust + SQLite storage adapter.

Cross-platform rules:
- `app/src/domain/` contains zero React, DOM, `window`, IndexedDB, localStorage, File System Access API, or Tauri imports.
- All platform I/O (storage persistence, folder selection, file export/import) lives behind interfaces in `app/src/platform/` and services in `app/src/services/`.
- No cloud synchronization, Firebase, Supabase, Render, or Node backend.

---

## 2. Permanent Requirement A — Automatic Saving

**Rule:** Every successful user data mutation must immediately and transactionally persist to IndexedDB. No manual Save button may be required to preserve committed edits.

### Scope Across All Modules
Automatic persistence applies consistently to:
- **Group 2:** Tournament info, officials/prizes, max players, weight limits, and theme preferences.
- **Group 3 (Implemented):** Team create/edit/delete and Player add/edit/delete/role updates.
- **Group 4 (Planned):** Fixture generation, scheduling, round progression, and deletion guards.
- **Group 5 (Planned):** Live match scoring events, raids/tackles, substitutions, player cards/suspensions, and match timer state.
- **Group 6 (Planned):** Analytics-related records, export folder metadata, and app settings.

### Reliability & Concurrency Architecture (`WorkspacePersistenceCoordinator`)
1. **Latest-State Authoritative Queue:**
   - All mutations pass through a serialized promise queue (`WorkspacePersistenceCoordinator.enqueue(...)`) backed by a mutable latest-state reference (`latestWorkspace`).
   - Rapid consecutive updates (for example, quickly adding/editing multiple players or scoring consecutive raid points) always mutate from `latestWorkspace`, never from a stale React render closure.
2. **Immediate Transactional Persistence:**
   - Each valid mutation computes the next immutable `TournamentWorkspace` via `app/src/domain/` functions and enqueues a transactional `IndexedDbStorageAdapter.saveWorkspace(next)` write immediately.
   - Multiple overlapping writes execute sequentially in order (`writeChain`) so an earlier slower write can never overwrite a newer mutation.
3. **Honest Status Indicators:**
   - Persistence status exposes `"idle" | "saving" | "saved" | "error"` plus pending write count and `lastSavedAt` timestamp.
   - UI shows `"Saving..."` while any IndexedDB write is in flight.
   - `"Saved"` is shown **only after** IndexedDB confirms the latest write has completed with zero pending writes remaining.
4. **Failure Preservation & Recovery:**
   - If an IndexedDB write fails (e.g., `QuotaExceededError` or storage blocked), `latestWorkspace` preserves the unsaved in-memory state instead of silently discarding the user's change.
   - UI switches the indicator to `"Save Failed"`, displays an actionable error banner with **Retry Save** (re-persists `latestWorkspace` through the serialized queue) and **Export JSON** fallback so data can always be rescued offline.
5. **Atomic Import & Reset Coordination:**
   - JSON import (`replaceWorkspaceWithBackup`) and workspace reset (`resetWorkspace`) run through the same serialized queue after saving a pre-change backup snapshot.

---

## 3. Permanent Requirement B — One Common Export Folder (Scheduled for Group 6)

> **Status:** Architectural specification finalized here; implementation belongs strictly to **Phase 2 — Group 6 (PDF & Common Export Folder System)**.

### User Workflow & Shared Destination
- Both **JSON backups/exports** and **PDF reports** (Tournament Overview PDF, Standings/Fixtures PDF, Official Match Report PDF) must save into the **same user-selected export folder**.
- UI provides a clear **Choose Export Folder** control (plus current folder name badge and Change Folder action) backed by a reusable `ExportFolderManager` / `ExportService` in `app/src/services/`.

### Platform & Browser Design
1. **Folder Handle Selection & Persistence (Web Edition):**
   - Use the browser File System Access API (`window.showDirectoryPicker({ mode: "readwrite" })`) when available (Edge / Chrome desktop).
   - Store the selected `FileSystemDirectoryHandle` in a dedicated IndexedDB store (structured-clonable handle, NOT raw filesystem paths) so the selection persists across sessions without storing secret keys.
   - Before every JSON or PDF export, verify readwrite permission via `handle.queryPermission({ mode: "readwrite" })`, calling `requestPermission({ mode: "readwrite" })` only when needed inside a user gesture.
2. **Fallback Behavior (Unsupported Browsers or Denied Permission):**
   - If File System Access API is unavailable (e.g., Firefox, Safari, mobile browsers) or permission is denied/revoked:
     - **Never claim the file was written to the chosen folder.**
     - Automatically fall back to standard browser file download (`<a download>` + Blob URL) and display an honest notification explaining that the file downloaded to the browser's default Downloads folder instead of the custom export folder.
3. **File Naming Convention:**
   - Sanitize tournament/match names and include export type, context name, and local timestamp:
     - JSON Tournament Backup: `PlayGrid_Backup_<TournamentName>_<YYYYMMDD_HHmmss>.json`
     - Tournament PDF Report: `PlayGrid_TournamentReport_<TournamentName>_<YYYYMMDD_HHmmss>.pdf`
     - Match PDF Report: `PlayGrid_MatchReport_<TeamA>_vs_<TeamB>_<YYYYMMDD_HHmmss>.pdf`
4. **Future Native Targets (Tauri Windows / Android):**
   - Replace browser handle persistence cleanly with a Tauri folder picker (`dialog.open({ directory: true })`) + Rust filesystem write adapter behind the exact same `ExportTargetAdapter` interface.

---

## 4. Incremental Migration Phases

- **Group 1 (Done):** Navigation shell, Dashboard KPIs/standings/recent matches, light/dark theme, IndexedDB offline adapter, v1/v2 JSON backup.
- **Group 2 (Done):** Tournament Creation & Management (info, officials, prizes, squad/weight settings, inline validation).
- **Group 3 (Done + Auto-Save Hardened):** Team & Player Management (squad readiness, logos, role uniqueness, weight limits, search/filters, safe delete, serialized auto-save + status indicator + retry recovery).
- **Group 4 (Next):** Fixtures & Points Table.
- **Group 5:** Live Match Console & Timer Engine.
- **Group 6:** PDF Report System (Unicode font support) + One Common Export Folder (`Choose Export Folder` + `ExportService`).
- **Group 7:** Settings, Backup Snapshot Manager & Pre-Tauri Regression QA.
