import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Home, ListTodo, Moon, Redo2, Save, Search, Share2, Sun, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { Button, cn, CommandDialog, Keys } from "../../components/ui";
import { useDocument } from "../../lib/document";
import { setTheme, useTheme } from "../../lib/theme";
import { useAssistantActions, useAssistantCells, type AssistantCell } from "../assistant/api";
import { AnalyzeView } from "../analyze/AnalyzeView";
import { DatabaseDialog } from "../connections/DatabaseDialog";
import { WebDialog, type WebFile } from "../connections/WebDialog";
import { DataView } from "../data/DataView";
import { datasetQuery, useApplyRecipe, useDatasets, type DatasetDetail, type Step } from "../datasets/api";
import { ImportDialog } from "../datasets/ImportDialog";
import { describeChange, flowQuery, useRefreshFlow } from "../flow/api";
import { FlowView } from "../flow/FlowView";
import { HandoffDialog } from "../handoff/HandoffDialog";
import { newWork } from "../ai/build";
import { GuideView } from "../guide/GuideView";
import { SettingsDialog } from "../home/SettingsDialog";
import { useJobEvents, useJobs, type Job } from "../jobs/api";
import { KaggleDialog } from "../kaggle/KaggleDialog";
import { EMPTY_LAB, labSchema, openResearch, withResearch, type LabDoc } from "../lab/doc";
import { useDrafts } from "../lab/drafts";
import { addEntries, newEntry, type NewEntry } from "../lab/journal";
import { LabView } from "../lab/LabView";
import { useJobJournal } from "../lab/useJobJournal";
import { detect } from "../model/detect";
import { EMPTY_MODEL, modelSchema, type ModelDoc } from "../model/doc";
import { engineFacts } from "../model/facts";
import { ModelView } from "../model/ModelView";
import { EMPTY_NOTEBOOKS, notebookDocSchema, type NotebookDoc } from "../notebook/doc";
import { NotebookView } from "../notebook/NotebookView";
import { useProject, useSaveProject, type Project } from "../projects/api";
import { AlertBell } from "../report/AlertBell";
import { newId, reportSchema, type ReportDoc } from "../report/doc";
import { initialReport } from "../report/migrate";
import { ReportView } from "../report/ReportView";
import { SqlView } from "../sql/SqlView";
import { commandsOf, type CommandActions } from "./commands";
import { useWorkspace, WorkspaceContext, type Notice, type Workspace as WorkspaceState } from "./context";
import { EnterDataDialog } from "./EnterDataDialog";
import { useFiles } from "./getData";
import { keysOf, useShortcuts } from "./shortcuts";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { VIEWS, type ViewId } from "./views";

/** The notebook is not here, because it stays in the page to continue its work. */
const COMPONENTS: Partial<Record<ViewId, ComponentType>> = {
  lab: LabView,
  guide: GuideView,
  data: DataView,
  model: ModelView,
  flow: FlowView,
  sql: SqlView,
  analyze: AnalyzeView,
  report: ReportView,
};

const REFRESHES = ["dataset.refresh", "project.refresh"];

/** Loads a project, then shows its views (spec 11.20). */
export function Workspace() {
  const { projectId = "" } = useParams();
  const project = useProject(projectId);
  const datasets = useDatasets(projectId);
  const details = useQueries({ queries: (datasets.data ?? []).map((d) => datasetQuery(d.id)) });
  const model = useDocument<ModelDoc>(projectId, "model", modelSchema, () => EMPTY_MODEL);
  const report = useDocument<ReportDoc>(projectId, "report", reportSchema, () => initialReport(projectId));
  const notebook = useDocument<NotebookDoc>(projectId, "notebook", notebookDocSchema, () => EMPTY_NOTEBOOKS);
  const lab = useDocument<LabDoc>(projectId, "lab", labSchema, () => EMPTY_LAB);
  const [finished, setFinished] = useState<Job | null>(null);
  useJobEvents(projectId, setFinished);

  const loaded = details.flatMap((d) => (d.data ? [d.data] : []));
  const error = project.error ?? datasets.error ?? details.find((d) => d.error)?.error ?? null;
  const { doc: modelDoc } = model;
  const { doc: reportDoc } = report;
  const { doc: notebookDoc } = notebook;
  const { doc: labDoc } = lab;
  const ready = project.data && datasets.data && loaded.length === datasets.data.length && modelDoc && reportDoc && notebookDoc && labDoc;
  // Keep the last tables while a new table loads, so the view and its state stay.
  const [current, setCurrent] = useState<DatasetDetail[] | null>(null);
  if (ready && (current?.length !== loaded.length || loaded.some((d, i) => d !== current[i]))) setCurrent(loaded);

  if (!project.data || !current || !modelDoc || !reportDoc || !notebookDoc || !labDoc) {
    const message = error?.message ?? model.error?.message ?? report.error?.message ?? notebook.error?.message ?? lab.error?.message;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        {message ? (
          <p role="alert" className="text-danger-text">
            {message}
          </p>
        ) : (
          <p className="text-text-muted">Opening the project…</p>
        )}
        <Link to="/" className="text-accent-text underline">
          Go to the start page
        </Link>
      </div>
    );
  }
  return (
    <Loaded
      key={projectId}
      project={project.data}
      datasets={current}
      model={{ ...model, doc: modelDoc }}
      report={{ ...report, doc: reportDoc }}
      notebook={{ ...notebook, doc: notebookDoc }}
      lab={{ ...lab, doc: labDoc }}
      finished={finished}
    />
  );
}

function Loaded({
  project,
  datasets,
  model,
  report,
  notebook,
  lab,
  finished,
}: {
  project: Project;
  datasets: DatasetDetail[];
  model: WorkspaceState["model"];
  report: WorkspaceState["report"];
  notebook: WorkspaceState["notebook"];
  lab: WorkspaceState["lab"];
  /** The last job that ended while the project is open. */
  finished: Job | null;
}) {
  const { view: viewId } = useParams();
  const view = VIEWS.find((v) => v.id === viewId) ?? VIEWS[0];
  const Component = COMPONENTS[view.id];
  const inNotebook = view.id === "notebook";
  const [notebookUsed, setNotebookUsed] = useState(false);
  /** The cells that the assistant ran and that the notebook does not have yet. */
  const [cells, setCells] = useState<AssistantCell[]>([]);
  if ((inNotebook || cells.length > 0) && !notebookUsed) setNotebookUsed(true);
  const client = useQueryClient();
  const jobs = useJobs(project.id).data;
  const location = useLocation();
  const navigate = useNavigate();
  // The start page sends the files that the user opened there.
  const files = useFiles((location.state as { files?: string[] } | null)?.files);
  const [entering, setEntering] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [askingKaggle, setAskingKaggle] = useState(false);
  const [web, setWeb] = useState<WebFile | "ask" | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const { change: changeLab } = lab;
  const { drafts, setDraft, isStale, keep, savedSteps, applied, historyOf } = useDrafts(lab.doc, changeLab, (id) => datasets.find((d) => d.id === id)?.version_number);
  const [applying, setApplying] = useState<Record<string, Applying>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [aiWork, setAiWork] = useState(newWork);
  const [research, setResearch] = useState<WorkspaceState["research"]>(() => openResearch(lab.doc));
  const [dialog, setDialog] = useState<"search" | "shortcuts" | "settings" | null>(null);
  const log = useCallback((entry: NewEntry) => changeLab((doc) => ({ ...doc, journal: addEntries(doc.journal, [newEntry(entry)]) })), [changeLab]);
  /** The code that waits for each job. */
  const waiting = useRef(new Map<string, (done: boolean) => void>());
  const apply = useApplyRecipe(project.id);
  const refresh = useRefreshFlow(project.id);

  const remember = useJobJournal(project.id, datasets, lab.doc.journal, changeLab);
  // The results of the research stay with the project. The work of this moment does not.
  useEffect(() => changeLab((doc) => withResearch(doc, research)), [research, changeLab]);

  useAssistantActions((action) => {
    if (action.project_id === project.id) setNotice({ kind: "info", text: `The assistant worked in this project: ${action.text}.` });
  });
  useAssistantCells((cell) => {
    if (cell.project_id === project.id) setCells((all) => [...all, cell]);
  });

  // A reload of the window must not open the import again.
  useEffect(() => {
    if (location.state) void navigate(location.pathname, { replace: true, state: null });
  }, [location, navigate]);

  // The query cache gives the same object for the same data, so these keys find a real change.
  const tableKey = datasets.map((d) => `${d.id} ${d.name} ${d.schema_hash}`).join("\n");
  const tables = useMemo(
    () => datasets.map((d) => ({ id: d.id, name: d.name, columns: d.columns })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tableKey],
  );
  // The largest table has the facts. The small tables only describe them.
  const largest = datasets.reduce<DatasetDetail | null>((best, d) => ((d.row_count ?? 0) > (best?.row_count ?? -1) ? d : best), null);
  const tableId = datasets.some((d) => d.id === selected) ? selected : (largest?.id ?? null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.kind === "error" ? 20000 : 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  // An import or a refresh has no place of its own in the views for its result.
  useEffect(() => {
    if (!finished || !["dataset.import", ...REFRESHES].includes(finished.operation)) return;
    if (finished.status === "failed") {
      // The backend sends the state of a job as an event, so this is not a value of the render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNotice({ kind: "error", text: `${finished.label}: ${finished.message ?? "The job stopped."}` });
    } else if (REFRESHES.includes(finished.operation)) {
      const start = Date.parse(finished.started_at ?? finished.created_at);
      client
        .fetchQuery(flowQuery(project.id))
        .then(({ runs }) => {
          const changes = runs.filter((r) => Date.parse(r.started_at) >= start).flatMap((r) => r.changes.map(describeChange));
          if (changes.length > 0) setNotice({ kind: "info", text: `The source changed its columns. ${changes.join(". ")}. See the Flow view.` });
        })
        // The Flow view shows the same error.
        .catch(() => undefined);
    }
  }, [finished, client, project.id]);

  // A finished job drops the draft that it saved. A failed job keeps the draft, so the user can correct it.
  useEffect(() => {
    for (const [datasetId, { jobId, steps, started, saved, version }] of Object.entries(applying)) {
      const job = jobs?.find((j) => j.id === jobId);
      if (!job || job.status === "pending" || job.status === "running") continue;
      // The backend sends the state of a job as an event, so this is not a value of the render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setApplying((all) => without(all, datasetId));
      if (job.status === "completed") applied(datasetId, steps, started, saved, version);
      else setNotice({ kind: "error", text: job.message ?? "The steps were not applied." });
      waiting.current.get(jobId)?.(job.status === "completed");
      waiting.current.delete(jobId);
    }
  }, [jobs, applying, applied]);

  // A new table gets its relationships, like the automatic detection of Power BI.
  const known = useRef(tables.map((t) => t.id));
  const { doc, change } = model;
  useEffect(() => {
    const added = tables.map((t) => t.id).filter((id) => !known.current.includes(id));
    known.current = tables.map((t) => t.id);
    if (added.length === 0 || tables.length < 2) return;
    detect(tables, doc, engineFacts(client), added)
      .then((found) => {
        if (found.length === 0) return;
        change((d) => ({ ...d, relationships: [...d.relationships, ...found.map((r) => ({ id: newId(), ...r }))] }));
        setNotice({
          kind: "info",
          text: `Datara made ${found.length === 1 ? "a relationship" : `${found.length} relationships`} for the new table. See the Relationships view.`,
        });
      })
      // The user can still make the relationship in the Relationships view.
      .catch(() => undefined);
  }, [tables, doc, change, client]);

  const waitingDrafts = datasets.filter((d) => drafts[d.id]);
  const workspace: WorkspaceState = {
    project,
    datasets,
    tables,
    model,
    report,
    notebook,
    lab,
    log,
    tableId,
    selectTable: setSelected,
    drafts,
    setDraft,
    isStaleDraft: isStale,
    keepDraft: keep,
    applyDraft: async (datasetId, baseVersionId, steps = drafts[datasetId] ?? [], origin) => {
      if (isStale(datasetId)) {
        setNotice({ kind: "error", text: "The table changed after you made your steps. Open the Data view and decide about them." });
        return false;
      }
      try {
        const version = datasets.find((d) => d.id === datasetId)?.version_number ?? 0;
        const [started, saved] = [drafts[datasetId] ?? null, savedSteps(datasetId, baseVersionId)];
        const job = await apply.mutateAsync({ datasetId, baseVersionId, steps });
        if (origin) remember(job.id, origin);
        setApplying((all) => ({ ...all, [datasetId]: { jobId: job.id, steps, started, saved, version } }));
        return await new Promise<boolean>((resolve) => waiting.current.set(job.id, resolve));
      } catch (error) {
        setNotice({ kind: "error", text: (error as Error).message });
        return false;
      }
    },
    applying: Object.keys(applying),
    getData: () => void files.select(),
    getDatabase: () => setConnecting(true),
    getWeb: () => setWeb("ask"),
    getKaggle: () => setAskingKaggle(true),
    enterData: () => setEntering(true),
    refreshAll: () => {
      refresh.mutate(undefined, { onError: (error) => setNotice({ kind: "error", text: error.message }) });
      setNotice({ kind: "info", text: "Datara reads the files and the databases again." });
    },
    notify: setNotice,
    aiWork,
    setAiWork,
    research,
    setResearch,
  };
  // Undo changes the document of the view, or the steps of the table in the Data view.
  const history = { report, model, notebook, data: historyOf(tableId) }[view.id as string] ?? null;
  const documents = [report, model, notebook, lab];
  const saved = documents.every((d) => d.saved);
  const save = useSaveProject();
  const saveProject = () =>
    save.mutate(project, {
      onSuccess: (path) => path && setNotice({ kind: "info", text: `The project is in ${path}.` }),
      onError: (error) => setNotice({ kind: "error", text: error.message }),
    });
  const go = (to: string, table?: string) => {
    if (table) setSelected(table);
    void navigate(`/projects/${project.id}/${to}`);
  };
  useShortcuts((id) => {
    if (id === "search" || id === "shortcuts") setDialog(id);
    else if (id === "undo") history?.undo();
    else if (id === "redo") history?.redo();
    else go(id.slice("view:".length));
  });

  return (
    <WorkspaceContext value={workspace}>
      <div className="flex h-full flex-col">
        <TitleBar
          project={project}
          history={history}
          saved={saved}
          error={documents.find((d) => d.error)?.error ?? null}
          waiting={waitingDrafts}
          onWaiting={() => go("data", waitingDrafts[0].id)}
          onSearch={() => setDialog("search")}
          onSave={saveProject}
          saving={save.isPending}
        />
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Views" className="flex w-[5.25rem] shrink-0 flex-col overflow-y-auto border-r border-border bg-surface pb-1">
            {[...new Set(VIEWS.map((v) => v.group))].map((group) => (
              <div key={group} role="group" aria-label={group || "Project"} className={cn("flex flex-col", group && "mt-1 border-t border-border pt-1")}>
                {group && (
                  <span aria-hidden className="px-2 text-center text-[11px] leading-4 text-text-muted">
                    {group}
                  </span>
                )}
                {VIEWS.filter((v) => v.group === group).map(({ id, label, icon: Icon }) => (
                  <NavLink
                    key={id}
                    to={`/projects/${project.id}/${id}`}
                    aria-current={id === view.id ? "page" : undefined}
                    title={`${label} (${keysOf(`view:${id}`)})`}
                    className={cn(
                      "focus-inset flex h-[46px] flex-col items-center justify-center gap-0.5 border-l-3 pr-[3px] text-[11px]",
                      id === view.id
                        ? "border-accent-text bg-accent-soft font-semibold text-text"
                        : "border-transparent text-text-muted hover:bg-surface-raised hover:text-text",
                    )}
                  >
                    <Icon size={18} aria-hidden />
                    {label}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
          <main className="flex min-w-0 flex-1 flex-col">
            {(inNotebook || notebookUsed || cells.length > 0) && (
              <NotebookView visible={inNotebook} added={cells} onAdded={() => setCells([])} />
            )}
            {Component && (
              // These views read their address only when they open.
              <ErrorBoundary key={["lab", "guide", "analyze"].includes(view.id) ? view.id + location.search : view.id}>
                <Component />
              </ErrorBoundary>
            )}
          </main>
        </div>
        <ProjectSearch open={dialog === "search"} onClose={() => setDialog(null)} actions={{ go, history, save: saveProject, open: setDialog }} />
        {dialog === "shortcuts" && <ShortcutsDialog onClose={() => setDialog(null)} />}
        {dialog === "settings" && <SettingsDialog onClose={() => setDialog(null)} />}
        {notice && (
          <div
            role={notice.kind === "error" ? "alert" : "status"}
            className={cn(
              "fixed right-4 bottom-10 z-50 max-w-md rounded-md border bg-surface px-4 py-3 shadow-lg",
              notice.kind === "error" ? "border-danger text-danger-text" : "border-border",
            )}
          >
            {notice.text}
            <Button variant="ghost" size="sm" className="ml-3" onClick={() => setNotice(null)}>
              Close
            </Button>
          </div>
        )}
        {files.dragging && (
          <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-xl border-4 border-dashed border-accent bg-accent-soft/80 text-lg font-semibold">
            Drop the files to import them
          </div>
        )}
        <ImportDialog
          key={files.path}
          projectId={project.id}
          path={files.path}
          waiting={files.paths.slice(1)}
          onFiles={files.replace}
          onAll={files.clear}
          onClose={files.next}
        />
        {web === "ask" ? (
          <WebDialog projectId={project.id} open onClose={() => setWeb(null)} onFile={setWeb} />
        ) : (
          <ImportDialog key={web?.path} projectId={project.id} path={web?.path ?? null} address={web?.address} onClose={() => setWeb(null)} />
        )}
        {askingKaggle && (
          <KaggleDialog
            projectId={project.id}
            onClose={() => setAskingKaggle(false)}
            onFile={(path) => {
              setAskingKaggle(false);
              files.add(path);
            }}
          />
        )}
        <DatabaseDialog projectId={project.id} open={connecting} onClose={() => setConnecting(false)} />
        <EnterDataDialog open={entering} onClose={() => setEntering(false)} />
      </div>
    </WorkspaceContext>
  );
}

function without<T>(all: Record<string, T>, key: string): Record<string, T> {
  const rest = { ...all };
  delete rest[key];
  return rest;
}

/** The search of the views, the tables and the actions. */
function ProjectSearch({ open, onClose, actions }: { open: boolean; onClose: () => void; actions: Omit<CommandActions, "theme"> }) {
  const commands = commandsOf(useWorkspace(), { ...actions, theme: useTheme() });
  return <CommandDialog open={open} onClose={onClose} title="Search views, tables and actions" commands={commands} />;
}

/** The steps that a job applies now, with the draft and the saved steps of the table when it started. */
type Applying = { jobId: string; steps: Step[]; started: Step[] | null; saved: Step[] | null; version: number };

export type History = Pick<WorkspaceState["report"], "undo" | "redo" | "canUndo" | "canRedo">;

function TitleBar({
  project,
  history,
  saved,
  error,
  waiting,
  onWaiting,
  onSearch,
  onSave,
  saving,
}: {
  project: Project;
  history: History | null;
  saved: boolean;
  error: Error | null;
  /** The tables with steps that are not applied. */
  waiting: DatasetDetail[];
  onWaiting: () => void;
  onSearch: () => void;
  onSave: () => void;
  saving: boolean;
}) {
  const theme = useTheme();
  const [leaving, setLeaving] = useState(false);
  const icon = "flex min-h-7 min-w-7 items-center justify-center rounded text-text-muted hover:bg-surface-raised hover:text-text disabled:opacity-40";
  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b border-border bg-surface px-2">
      <Link to="/" aria-label="Start page" title="Start page" className={icon}>
        <Home size={16} aria-hidden />
      </Link>
      <button type="button" aria-label="Save the project as a file" title="Save the project as a file, for a copy or for another person" className={icon} disabled={!saved || saving} onClick={onSave}>
        <Save size={16} aria-hidden />
      </button>
      <button type="button" aria-label="Take the project to another tool" title="Take the project to another tool: Power BI, Tableau, Excel, Python, R and more" className={icon} onClick={() => setLeaving(true)}>
        <Share2 size={16} aria-hidden />
      </button>
      {leaving && <HandoffDialog onClose={() => setLeaving(false)} />}
      <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" className={icon} disabled={!history?.canUndo} onClick={history?.undo}>
        <Undo2 size={16} aria-hidden />
      </button>
      <button type="button" aria-label="Redo" title="Redo (Ctrl+Y)" className={icon} disabled={!history?.canRedo} onClick={history?.redo}>
        <Redo2 size={16} aria-hidden />
      </button>
      <h1 className="min-w-0 flex-1 truncate px-3 text-[13px] font-semibold">{project.name}</h1>
      <button
        type="button"
        onClick={onSearch}
        className="flex h-7 w-64 min-w-40 shrink items-center gap-2 rounded-md border border-control-border bg-bg px-2.5 text-xs text-text-muted hover:text-text"
      >
        <Search size={13} aria-hidden />
        <span className="flex-1 truncate text-left">Search views and actions</span>
        <Keys keys="Ctrl+K" />
      </button>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
        {waiting.length > 0 && (
          <button type="button" onClick={onWaiting} title={`Open ${waiting[0].name} to apply its steps`} className="flex min-h-6 min-w-0 items-center gap-1.5 rounded-md bg-accent-soft px-2 text-xs hover:underline">
            <ListTodo size={13} aria-hidden className="shrink-0 text-accent-text" />
            <span className="truncate">Steps not applied: {waiting.length === 1 ? waiting[0].name : `${waiting.length} tables`}</span>
          </button>
        )}
        <span role="status" className={cn("px-1 text-xs", error ? "truncate text-danger-text" : "text-text-muted")}>
          {error ? `Not saved: ${error.message}` : saved ? "Saved" : "Saving…"}
        </span>
        <AlertBell className={icon} />
        <button
          type="button"
          className={icon}
          aria-label={theme === "dark" ? "Use the light theme" : "Use the dark theme"}
          title={theme === "dark" ? "Use the light theme" : "Use the dark theme"}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
        </button>
      </div>
    </header>
  );
}
