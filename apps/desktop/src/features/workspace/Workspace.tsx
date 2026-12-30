import { useQueries, useQueryClient } from "@tanstack/react-query";
import { ChartColumn, FlaskConical, Home, NotebookPen, ListChecks, Moon, Redo2, Save, Share2, Sun, SquareTerminal, Table2, Undo2, Waypoints, Workflow } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { Button, cn } from "../../components/ui";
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
import { useJobEvents, useJobs, type Job } from "../jobs/api";
import { KaggleDialog } from "../kaggle/KaggleDialog";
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
import { WorkspaceContext, type Notice, type Workspace as WorkspaceState } from "./context";
import { EnterDataDialog } from "./EnterDataDialog";
import { useFiles } from "./getData";

const VIEWS = [
  { id: "guide", label: "Guide", icon: ListChecks, Component: GuideView },
  { id: "report", label: "Report", icon: ChartColumn, Component: ReportView },
  { id: "data", label: "Data", icon: Table2, Component: DataView },
  { id: "model", label: "Model", icon: Waypoints, Component: ModelView },
  { id: "flow", label: "Flow", icon: Workflow, Component: FlowView },
  { id: "sql", label: "SQL", icon: SquareTerminal, Component: SqlView },
  { id: "notebook", label: "Notebook", icon: NotebookPen, Component: null },
  { id: "analyze", label: "Analyze", icon: FlaskConical, Component: AnalyzeView },
] as const;

const REFRESHES = ["dataset.refresh", "project.refresh"];

/** Loads a project, then shows its guide, report, data, model, flow, SQL, notebook and analysis views (spec 11.20). */
export function Workspace() {
  const { projectId = "" } = useParams();
  const project = useProject(projectId);
  const datasets = useDatasets(projectId);
  const details = useQueries({ queries: (datasets.data ?? []).map((d) => datasetQuery(d.id)) });
  const model = useDocument<ModelDoc>(projectId, "model", modelSchema, () => EMPTY_MODEL);
  const report = useDocument<ReportDoc>(projectId, "report", reportSchema, () => initialReport(projectId));
  const notebook = useDocument<NotebookDoc>(projectId, "notebook", notebookDocSchema, () => EMPTY_NOTEBOOKS);
  const [finished, setFinished] = useState<Job | null>(null);
  useJobEvents(projectId, setFinished);

  const loaded = details.flatMap((d) => (d.data ? [d.data] : []));
  const error = project.error ?? datasets.error ?? details.find((d) => d.error)?.error ?? null;
  const { doc: modelDoc } = model;
  const { doc: reportDoc } = report;
  const { doc: notebookDoc } = notebook;
  const ready = project.data && datasets.data && loaded.length === datasets.data.length && modelDoc && reportDoc && notebookDoc;
  // Keep the last tables while a new table loads, so the view and its state stay.
  const [current, setCurrent] = useState<DatasetDetail[] | null>(null);
  if (ready && (current?.length !== loaded.length || loaded.some((d, i) => d !== current[i]))) setCurrent(loaded);

  if (!project.data || !current || !modelDoc || !reportDoc || !notebookDoc) {
    const message = error?.message ?? model.error?.message ?? report.error?.message ?? notebook.error?.message;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        {message ? (
          <p role="alert" className="text-danger-text">
            {message}
          </p>
        ) : (
          <p className="text-text-muted">Opening the project…</p>
        )}
        <Link to="/" className="text-accent underline">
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
  finished,
}: {
  project: Project;
  datasets: DatasetDetail[];
  model: WorkspaceState["model"];
  report: WorkspaceState["report"];
  notebook: WorkspaceState["notebook"];
  /** The last job that ended while the project is open. */
  finished: Job | null;
}) {
  // A project without charts opens the guide. The view stays when the user adds the first chart.
  const [home] = useState(report.doc.pages.some((p) => p.visuals.length > 0) ? "report" : "guide");
  const { view: viewId = home } = useParams();
  const view = VIEWS.find((v) => v.id === viewId) ?? VIEWS[0];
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
  const [drafts, setDrafts] = useState<Record<string, Step[]>>({});
  const [applying, setApplying] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [aiWork, setAiWork] = useState(newWork);
  const [research, setResearch] = useState<WorkspaceState["research"]>({});
  /** The code that waits for each job. */
  const waiting = useRef(new Map<string, (done: boolean) => void>());
  const apply = useApplyRecipe(project.id);
  const refresh = useRefreshFlow(project.id);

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
    for (const [datasetId, jobId] of Object.entries(applying)) {
      const job = jobs?.find((j) => j.id === jobId);
      if (!job || job.status === "pending" || job.status === "running") continue;
      // The backend sends the state of a job as an event, so this is not a value of the render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setApplying((all) => without(all, datasetId));
      if (job.status === "completed") setDrafts((all) => without(all, datasetId));
      else setNotice({ kind: "error", text: job.message ?? "The steps were not applied." });
      waiting.current.get(jobId)?.(job.status === "completed");
      waiting.current.delete(jobId);
    }
  }, [jobs, applying]);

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
          text: `Datara made ${found.length === 1 ? "a relationship" : `${found.length} relationships`} for the new table. See the Model view.`,
        });
      })
      // The user can still make the relationship in the Model view.
      .catch(() => undefined);
  }, [tables, doc, change, client]);

  const setDraft = useCallback(
    (id: string, steps: Step[] | null) => setDrafts((all) => (steps ? { ...all, [id]: steps } : without(all, id))),
    [],
  );
  const workspace: WorkspaceState = {
    project,
    datasets,
    tables,
    model,
    report,
    notebook,
    tableId,
    selectTable: setSelected,
    drafts,
    setDraft,
    applyDraft: async (datasetId, baseVersionId, steps = drafts[datasetId] ?? []) => {
      try {
        const job = await apply.mutateAsync({ datasetId, baseVersionId, steps });
        setApplying((all) => ({ ...all, [datasetId]: job.id }));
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
  // Undo changes the document of the view.
  const history = view.id === "report" ? report : view.id === "model" ? model : inNotebook ? notebook : null;

  return (
    <WorkspaceContext value={workspace}>
      <div className="flex h-full flex-col">
        <TitleBar project={project} notify={setNotice} history={history} saved={report.saved && model.saved && notebook.saved} error={report.error ?? model.error ?? notebook.error} />
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Views" className="flex w-14 shrink-0 flex-col items-stretch border-r border-border bg-surface pt-1">
            {VIEWS.map(({ id, label, icon: Icon }) => (
              <NavLink
                key={id}
                to={`/projects/${project.id}/${id}`}
                aria-current={id === view.id ? "page" : undefined}
                className={cn(
                  "flex h-13 flex-col items-center justify-center gap-1 border-l-3 text-[10px]",
                  id === view.id
                    ? "border-accent bg-accent-soft font-semibold text-text"
                    : "border-transparent text-text-muted hover:bg-surface-raised hover:text-text",
                )}
              >
                <Icon size={18} aria-hidden />
                {label}
              </NavLink>
            ))}
          </nav>
          <main className="flex min-w-0 flex-1 flex-col">
            {(inNotebook || notebookUsed || cells.length > 0) && (
              <NotebookView visible={inNotebook} added={cells} onAdded={() => setCells([])} />
            )}
            {view.Component && (
              <ErrorBoundary key={view.id}>
                <view.Component />
              </ErrorBoundary>
            )}
          </main>
        </div>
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

function TitleBar({
  project,
  notify,
  history,
  saved,
  error,
}: {
  project: Project;
  notify: (notice: Notice) => void;
  history: Pick<WorkspaceState["report"], "undo" | "redo" | "canUndo" | "canRedo"> | null;
  saved: boolean;
  error: Error | null;
}) {
  const theme = useTheme();
  const save = useSaveProject();
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!history) return;
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]");
      if (!event.ctrlKey || typing) return;
      const key = event.key.toLowerCase();
      if (key === "y" || (key === "z" && event.shiftKey)) history.redo();
      else if (key === "z") history.undo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history]);

  const icon = "rounded p-1.5 text-text-muted hover:bg-surface-raised hover:text-text disabled:opacity-40";
  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b border-border bg-surface px-2">
      <Link to="/" aria-label="Start page" title="Start page" className={icon}>
        <Home size={16} aria-hidden />
      </Link>
      <button
        type="button"
        aria-label="Save the project as a file"
        title="Save the project as a file, for a copy or for another person"
        className={icon}
        disabled={!saved || save.isPending}
        onClick={() =>
          save.mutate(project, {
            onSuccess: (path) => path && notify({ kind: "info", text: `The project is in ${path}.` }),
            onError: (error) => notify({ kind: "error", text: error.message }),
          })
        }
      >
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
      <h1 className="mx-auto truncate px-4 text-[13px] font-semibold">{project.name}</h1>
      <span role="status" className={cn("text-xs", error ? "text-danger-text" : "text-text-muted")}>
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
    </header>
  );
}
