import { useMemo, useState } from "react";
import {
  Calendar,
  CalendarClock,
  CalendarPlus,
  Edit3,
  GitBranch,
  MapPin,
  Plus,
  Radio,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2
} from "lucide-react";
import type {
  Fixture,
  MatchStatus,
  TournamentWorkspace
} from "../../domain/models.ts";
import { FIXTURE_STAGES } from "../../domain/validation.ts";
import {
  canDeleteFixture,
  filterFixtures,
  type CustomFixtureFieldErrors,
  type CustomFixtureInput,
  type FixtureCreationMode,
  type FixtureWizardConfig
} from "../../domain/fixturesEngine.ts";
import { ConfirmModal, StateBanner, StatusBadge } from "../../components/index.ts";
import type { AppRouteId } from "../../app/routes.ts";
import { CustomFixtureModal, type FixtureModalMode } from "./CustomFixtureModal.tsx";
import {
  CreateFixturesModal,
  type CommitFixturesOutcome
} from "./CreateFixturesModal.tsx";
import { KnockoutBracketView } from "./KnockoutBracketView.tsx";

export interface FixturesPageProps {
  workspace: TournamentWorkspace;
  onCommitFixtureBatch: (
    config: FixtureWizardConfig,
    expectedProposedIds: string[]
  ) => Promise<CommitFixturesOutcome>;
  onSaveEditFixture: (
    input: CustomFixtureInput,
    editFixtureId?: string
  ) => Promise<{ ok: true } | { ok: false; errors: CustomFixtureFieldErrors }>;
  onRescheduleFixture: (
    fixtureId: string,
    patch: { matchDate: string; matchTime: string; venue?: string; court?: string }
  ) => Promise<{ ok: true } | { ok: false; errors: CustomFixtureFieldErrors }>;
  onDeleteFixture: (
    fixtureId: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onChangeFixtureStatus: (
    fixtureId: string,
    nextStatus: MatchStatus
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onOpenLiveMatch?: (fixtureId: string) => void;
  onNavigate: (route: AppRouteId) => void;
}

const VALID_STATUS_OPTIONS: MatchStatus[] = ["Upcoming", "Live", "Abandoned"];

export function FixturesPage({
  workspace,
  onCommitFixtureBatch,
  onSaveEditFixture,
  onRescheduleFixture,
  onDeleteFixture,
  onChangeFixtureStatus,
  onOpenLiveMatch,
  onNavigate
}: FixturesPageProps) {
  const [activeTab, setActiveTab] = useState<"schedule" | "bracket">("schedule");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [stageFilter, setStageFilter] = useState("all");
  const [roundFilter, setRoundFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");

  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardInitialMode, setWizardInitialMode] =
    useState<FixtureCreationMode>("roundrobin");

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<FixtureModalMode>("edit");
  const [editingFixture, setEditingFixture] = useState<Fixture | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Fixture | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const roundLabels = useMemo(() => {
    const set = new Set<string>();
    for (const f of workspace.fixtures) {
      if (f.roundLabel.trim()) set.add(f.roundLabel);
    }
    return Array.from(set);
  }, [workspace.fixtures]);

  const filteredFixtures = useMemo(
    () =>
      filterFixtures(workspace.fixtures, {
        search,
        status: statusFilter,
        round: roundFilter,
        date: dateFilter,
        stage: stageFilter
      }),
    [workspace.fixtures, search, statusFilter, roundFilter, dateFilter, stageFilter]
  );

  const rrCount = workspace.fixtures.filter((f) => f.format === "roundrobin").length;
  const koCount = workspace.fixtures.filter((f) => f.format === "knockout").length;
  const customCount = workspace.fixtures.filter((f) => f.isCustom).length;

  const handleConfirmedDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    const res = await onDeleteFixture(target.id);
    if (!res.ok) {
      setPageError(res.error);
    }
  };

  const handleStatusChange = async (fixtureId: string, nextStatus: MatchStatus) => {
    setPageError(null);
    const res = await onChangeFixtureStatus(fixtureId, nextStatus);
    if (!res.ok) {
      setPageError(res.error);
    }
  };

  const openWizard = (mode: FixtureCreationMode = "roundrobin") => {
    setPageError(null);
    setWizardInitialMode(mode);
    setWizardOpen(true);
  };

  const openEditModal = (fixture: Fixture, mode: "edit" | "reschedule") => {
    setPageError(null);
    setModalMode(mode);
    setEditingFixture(fixture);
    setModalOpen(true);
  };

  const canAddMatches = workspace.teams.length >= 2;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {pageError ? (
        <StateBanner tone="error" message={pageError} onDismiss={() => setPageError(null)} />
      ) : null}

      {!canAddMatches ? (
        <StateBanner
          tone="info"
          message="Add at least 2 teams before generating automatic fixtures or creating custom matches."
          action={
            <button type="button" className="btn primary" onClick={() => onNavigate("teams")}>
              Go to Teams
            </button>
          }
        />
      ) : null}

      <section className="card">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <div>
            <h2 className="section-heading">
              <Calendar size={20} color="var(--accent-primary)" />
              Fixtures &amp; Schedule Manager
            </h2>
            <p style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4 }}>
              Generate Round Robin or Knockout brackets automatically, create custom scheduled ties, and inspect knockout progression.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <span className="badge">{workspace.fixtures.length} Total</span>
            <span className="badge upcoming">{rrCount} League/RR</span>
            <span className="badge warning">{koCount} Knockout</span>
            {customCount > 0 ? <span className="badge success">{customCount} Custom</span> : null}
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn primary"
              data-testid="create-fixtures-btn"
              disabled={!canAddMatches}
              onClick={() => openWizard("roundrobin")}
            >
              <Plus size={16} />
              Create Fixtures
            </button>
          </div>

          <div className="tab-bar" role="tablist" aria-label="Fixtures View Switcher">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "schedule"}
              className={`tab-btn ${activeTab === "schedule" ? "active" : ""}`}
              onClick={() => setActiveTab("schedule")}
            >
              <CalendarPlus size={15} />
              Matches ({workspace.fixtures.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "bracket"}
              className={`tab-btn ${activeTab === "bracket" ? "active" : ""}`}
              onClick={() => setActiveTab("bracket")}
            >
              <GitBranch size={15} />
              Knockout Bracket ({koCount})
            </button>
          </div>
        </div>
      </section>

      {activeTab === "bracket" ? (
        <KnockoutBracketView
          fixtures={workspace.fixtures}
          onReopenMatch={(id) => void handleStatusChange(id, "Upcoming")}
          onGenerateKnockout={() => openWizard("knockout")}
        />
      ) : (
        <>
          <section className="card" aria-label="Filter Fixtures">
            <div className="filter-panel">
              <div className="field">
                <label htmlFor="fixtures-search">Search Fixtures</label>
                <div className="filter-search-wrap">
                  <Search size={15} className="filter-search-icon" />
                  <input
                    id="fixtures-search"
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by team, match #, venue, court, round, or notes..."
                  />
                </div>
              </div>

              <div className="filter-controls-row">
                <div className="field">
                  <label htmlFor="fixtures-status-filter">Status</label>
                  <select
                    id="fixtures-status-filter"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <option value="all">All Statuses</option>
                    <option value="Upcoming">Upcoming</option>
                    <option value="Live">Live</option>
                    <option value="Completed">Completed</option>
                    <option value="Abandoned">Abandoned</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="fixtures-stage-filter">Stage</label>
                  <select
                    id="fixtures-stage-filter"
                    value={stageFilter}
                    onChange={(e) => setStageFilter(e.target.value)}
                  >
                    <option value="all">All Stages</option>
                    {FIXTURE_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="fixtures-round-filter">Round</label>
                  <select
                    id="fixtures-round-filter"
                    value={roundFilter}
                    onChange={(e) => setRoundFilter(e.target.value)}
                  >
                    <option value="all">All Rounds</option>
                    {roundLabels.map((lbl) => (
                      <option key={lbl} value={lbl}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="fixtures-date-filter">Filter by Date</label>
                  <input
                    id="fixtures-date-filter"
                    type="date"
                    value={dateFilter}
                    onChange={(e) => setDateFilter(e.target.value)}
                  />
                </div>

                {search || statusFilter !== "all" || stageFilter !== "all" || roundFilter !== "all" || dateFilter ? (
                  <button
                    type="button"
                    className="btn clear-filters-btn"
                    onClick={() => {
                      setSearch("");
                      setStatusFilter("all");
                      setStageFilter("all");
                      setRoundFilter("all");
                      setDateFilter("");
                    }}
                  >
                    Clear Filters
                  </button>
                ) : null}
              </div>
            </div>
          </section>

          {workspace.fixtures.length === 0 ? (
            <section className="card">
              <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
                No fixtures created yet. Click <strong>Create Fixtures</strong> above to configure Round Robin, Knockout, or Custom matches and preview them before saving.
              </p>
            </section>
          ) : filteredFixtures.length === 0 ? (
            <section className="card">
              <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
                No fixtures match your current search or filters.
              </p>
            </section>
          ) : (
            <section className="fixture-cards-grid" aria-label="Fixtures List">
              {filteredFixtures.map((fixture) => {
                const delGuard = canDeleteFixture(fixture, workspace.fixtures);
                const statusSelectOptions = Array.from(
                  new Set<MatchStatus>([fixture.status, ...VALID_STATUS_OPTIONS])
                );

                return (
                  <article
                    key={fixture.id}
                    className="fixture-card"
                    data-testid={`fixture-card-${fixture.id}`}
                  >
                    <div className="fixture-card-meta">
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                        {fixture.matchNumber ? (
                          <span className="badge">{fixture.matchNumber}</span>
                        ) : null}
                        <span className="badge upcoming">{fixture.roundLabel}</span>
                        {fixture.stage ? <span className="badge">{fixture.stage}</span> : null}
                        {fixture.isCustom ? <span className="badge success">Custom</span> : null}
                      </div>
                      <StatusBadge status={fixture.status} />
                    </div>

                    <div className="fixture-matchup">
                      <div className="fixture-team-name">{fixture.team1Name}</div>
                      <div className="fixture-score-pill">
                        {fixture.score1 !== null && fixture.score2 !== null
                          ? `${fixture.score1} - ${fixture.score2}`
                          : "VS"}
                      </div>
                      <div className="fixture-team-name" style={{ textAlign: "right" }}>
                        {fixture.team2Name}
                      </div>
                    </div>

                    {fixture.winnerTeamName ? (
                      <div style={{ fontSize: 12, color: "var(--accent-success)", fontWeight: 600 }}>
                        Winner: {fixture.winnerTeamName}
                      </div>
                    ) : null}

                    {fixture.matchDate || fixture.matchTime || fixture.venue || fixture.court ? (
                      <div className="fixture-schedule-line">
                        {fixture.matchDate || fixture.matchTime ? (
                          <span>
                            <Calendar size={12} style={{ marginRight: 4, verticalAlign: "middle" }} />
                            {[fixture.matchDate, fixture.matchTime].filter(Boolean).join(" · ")}
                          </span>
                        ) : null}
                        {fixture.venue || fixture.court ? (
                          <span>
                            <MapPin size={12} style={{ marginRight: 4, verticalAlign: "middle" }} />
                            {[fixture.venue, fixture.court].filter(Boolean).join(" · ")}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {fixture.notes ? (
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        Note: {fixture.notes}
                      </div>
                    ) : null}

                    <div className="fixture-card-actions">
                      {onOpenLiveMatch &&
                      fixture.status !== "Abandoned" &&
                      fixture.team1Name !== "TBD" &&
                      fixture.team2Name !== "TBD" ? (
                        <button
                          type="button"
                          className="btn primary"
                          aria-label={`Open live console for ${fixture.team1Name} vs ${fixture.team2Name}`}
                          onClick={() => onOpenLiveMatch(fixture.id)}
                        >
                          <Radio size={14} />
                          {fixture.status === "Live"
                            ? "Live Console"
                            : fixture.status === "Completed"
                              ? "Match Summary"
                              : "Start Live Match"}
                        </button>
                      ) : null}

                      <button
                        type="button"
                        className="btn"
                        aria-label={`Edit fixture ${fixture.team1Name} vs ${fixture.team2Name}`}
                        onClick={() => openEditModal(fixture, "edit")}
                      >
                        <Edit3 size={14} />
                        Edit
                      </button>

                      <button
                        type="button"
                        className="btn"
                        aria-label={`Reschedule fixture ${fixture.team1Name} vs ${fixture.team2Name}`}
                        onClick={() => openEditModal(fixture, "reschedule")}
                      >
                        <CalendarClock size={14} />
                        Reschedule
                      </button>

                      {fixture.status === "Completed" ? (
                        <button
                          type="button"
                          className="btn"
                          aria-label={`Reopen fixture ${fixture.team1Name} vs ${fixture.team2Name}`}
                          onClick={() => void handleStatusChange(fixture.id, "Upcoming")}
                        >
                          <RotateCcw size={14} />
                          Reopen
                        </button>
                      ) : (
                        <select
                          aria-label={`Status for ${fixture.team1Name} vs ${fixture.team2Name}`}
                          className="fixture-status-select"
                          value={fixture.status}
                          onChange={(e) =>
                            void handleStatusChange(fixture.id, e.target.value as MatchStatus)
                          }
                        >
                          {statusSelectOptions.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        type="button"
                        className="btn danger"
                        disabled={!delGuard.allowed}
                        title={delGuard.allowed ? "Delete fixture" : delGuard.reason}
                        aria-label={`Delete fixture ${fixture.team1Name} vs ${fixture.team2Name}`}
                        onClick={() => setDeleteTarget(fixture)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    {!delGuard.allowed ? (
                      <div className="team-lock-note">
                        <ShieldAlert size={13} />
                        <span>{delGuard.reason}</span>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </section>
          )}
        </>
      )}

      <CreateFixturesModal
        open={wizardOpen}
        initialMode={wizardInitialMode}
        teams={workspace.teams}
        existingFixtures={workspace.fixtures}
        defaultVenue={workspace.info.venue}
        onConfirmGenerate={onCommitFixtureBatch}
        onClose={() => setWizardOpen(false)}
      />

      <CustomFixtureModal
        open={modalOpen}
        mode={modalMode}
        teams={workspace.teams}
        defaultVenue={workspace.info.venue}
        editingFixture={editingFixture}
        onSaveCreateOrEdit={onSaveEditFixture}
        onReschedule={onRescheduleFixture}
        onClose={() => setModalOpen(false)}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Fixture?"
        message={
          deleteTarget
            ? `Delete "${deleteTarget.team1Name} vs ${deleteTarget.team2Name}" (${deleteTarget.roundLabel})?`
            : ""
        }
        confirmLabel="Delete Fixture"
        danger
        onConfirm={() => void handleConfirmedDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
