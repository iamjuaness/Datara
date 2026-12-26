import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, ClipboardCheck, ChartColumn, Database, Globe, HelpCircle, Lightbulb, Sparkles, Target, Upload, WandSparkles, Waypoints, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button, Card, cn } from "../../components/ui";
import type { Table } from "../model/doc";
import { FINDINGS } from "../report/edit";
import { useFacts } from "../report/facts";
import { withMeasures, withPages } from "../report/quickReport";
import { QuickReportDialog } from "../report/QuickReportDialog";
import { AiBuilder } from "../ai/AiBuilder";
import { useWorkspace, type Workspace } from "../workspace/context";
import { StatusBar } from "../workspace/StatusBar";
import { recommendCharts } from "./charts";
import { CheckStep } from "./CheckStep";
import { corrections } from "./cleaning";
import { CleanStep } from "./CleanStep";
import { ConnectStep } from "./ConnectStep";
import { ExploreStep } from "./ExploreStep";
import { findingsOf, withFindings } from "./findings";
import { useProfiles, type TableProfile } from "./useProfiles";

type StepId = "ask" | "data" | "clean" | "model" | "explore" | "report" | "check";

/** The steps of an analysis: the common part of the methods of data analysts and data engineers (spec 11.21). */
const STEPS: { id: StepId; label: string; title: string; text: string; icon: LucideIcon }[] = [
  { id: "ask", label: "Ask", title: "What do you want to know?", text: "A clear question decides which data and which charts you need.", icon: HelpCircle },
  { id: "data", label: "Get data", title: "Get the data", text: "Open CSV, Excel, JSON, Parquet or SQLite files, a database or a web address. A file with titles, notes or many tables is not a problem.", icon: Upload },
  { id: "clean", label: "Clean", title: "Clean the data", text: "Datara found these possible problems. The source file never changes, and you can undo each correction.", icon: Sparkles },
  { id: "model", label: "Connect", title: "Connect the tables", text: "A relationship lets one chart use the columns of two tables.", icon: Waypoints },
  { id: "explore", label: "Explore", title: "Explore the data", text: "Datara recommends these charts from the types, the number of values and the correlations of your data.", icon: Lightbulb },
  { id: "report", label: "Report", title: "Make the report", text: "Compare the results with a goal and write what you found.", icon: Target },
  { id: "check", label: "Check", title: "Check the process", text: "See the source, each step and each calculation, so that other people can trust the numbers.", icon: ClipboardCheck },
];

/** The result of each step: a text, and `true` if the step is complete. */
function statusOf({ datasets, model, report }: Workspace, profiles: Record<string, TableProfile>): Record<StepId, { done: boolean; text: string }> {
  const visuals = report.doc.pages.flatMap((p) => p.visuals);
  const read = datasets.flatMap((d) => profiles[d.id]?.profile ?? []);
  const problems = read.flatMap(corrections).filter((c) => c.recommended).length;
  const goals = visuals.filter((v) => v.wells.goal?.length || v.options.goal != null).length;
  const links = model.doc.relationships.length;
  const some = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const empty = datasets.length === 0;
  return {
    ask: { done: model.doc.question.trim() !== "", text: model.doc.question.trim() || "No question yet" },
    data: { done: !empty, text: empty ? "No tables yet" : some(datasets.length, "table") },
    clean: {
      done: !empty && read.length === datasets.length && problems === 0,
      text: empty ? "" : read.length < datasets.length ? "Datara looks for problems…" : problems === 0 ? "No important problems" : `${some(problems, "correction")} recommended`,
    },
    model: { done: datasets.length === 1 || links > 0, text: datasets.length === 1 ? "Not necessary with one table" : empty ? "" : some(links, "relationship") },
    explore: { done: visuals.length > 0, text: empty ? "" : `${some(visuals.length, "visual")} in the report` },
    report: { done: goals > 0, text: empty ? "" : goals > 0 ? `${some(goals, "visual")} with a goal` : "No goal yet" },
    check: { done: false, text: "" },
  };
}

/** Guides the user from a question to a verified report (spec 11.21). Each step also has its own view. */
export function GuideView() {
  const workspace = useWorkspace();
  const { project, datasets, aiWork } = workspace;
  const profiles = useProfiles(project.id, datasets);
  const status = statusOf(workspace, profiles);
  const [chosen, setChosen] = useState<StepId | null>(null);
  /** The AI view stays in the page after its first use, and opens again if it has work. */
  const [ai, setAi] = useState<"never" | "open" | "hidden">(aiWork.phase || aiWork.plan ? "open" : "never");
  const [hadData, setHadData] = useState(datasets.length > 0);
  // The question is optional, so a project with data opens at its next step.
  const [first] = useState<StepId>(datasets.length === 0 ? "ask" : !status.explore.done ? "clean" : !status.report.done ? "report" : "check");
  if (!hadData && datasets.length > 0) {
    setHadData(true);
    setChosen("clean");
  }
  const step = STEPS.find((s) => s.id === (chosen ?? first)) ?? STEPS[0];
  const next = STEPS[STEPS.indexOf(step) + 1] as (typeof STEPS)[number] | undefined;
  const locked = datasets.length === 0 && step.id !== "ask" && step.id !== "data";
  const show = (id: StepId) => {
    setChosen(id);
    setAi((current) => (current === "open" ? "hidden" : current));
  };

  return (
    <>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Steps of the analysis" className="flex w-64 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-surface p-2">
          {STEPS.map((s, i) => (
            <button
              key={s.id}
              type="button"
              aria-current={s === step && ai !== "open" ? "step" : undefined}
              onClick={() => show(s.id)}
              className={cn("flex items-start gap-3 rounded-md px-2 py-2 text-left", s === step && ai !== "open" ? "bg-accent-soft" : "hover:bg-surface-raised")}
            >
              <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold", status[s.id].done ? "bg-accent text-white" : "border border-border text-text-muted")}>
                {status[s.id].done ? <Check size={14} aria-label="Complete" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block font-medium">{s.label}</span>
                <span className="line-clamp-2 text-xs text-text-muted">{status[s.id].text}</span>
              </span>
            </button>
          ))}
          <Button variant={ai === "open" ? "primary" : "secondary"} className="mt-3" aria-pressed={ai === "open"} onClick={() => setAi("open")}>
            <WandSparkles size={16} aria-hidden />
            Let the AI do it
          </Button>
          <p className="px-2 text-xs text-text-muted">Optional. The AI proposes the steps and the charts. Datara calculates and checks them.</p>
        </nav>
        {ai !== "never" && (
          <div className={cn("min-w-0 flex-1 overflow-y-auto p-6", ai === "hidden" && "hidden")}>
            <AiBuilder profiles={profiles} onCheck={() => show("check")} />
          </div>
        )}
        <div className={cn("min-w-0 flex-1 overflow-y-auto p-6", ai === "open" && "hidden")}>
          <div className="mx-auto flex max-w-5xl flex-col gap-4">
            <header className="flex items-start gap-3">
              <step.icon size={22} aria-hidden className="mt-0.5 shrink-0 text-accent" />
              <div>
                <h2 className="text-lg font-semibold">{step.title}</h2>
                <p className="text-text-muted">{step.text}</p>
              </div>
            </header>
            {locked ? <DataStep /> : <Body id={step.id} profiles={profiles} onStep={show} />}
            {next && !locked && (
              <Button variant={status[step.id].done ? "primary" : "secondary"} className="self-end" onClick={() => setChosen(next.id)}>
                Next: {next.label}
                <ArrowRight size={16} aria-hidden />
              </Button>
            )}
          </div>
        </div>
      </div>
      <StatusBar projectId={project.id} />
    </>
  );
}

function Body({ id, profiles, onStep }: { id: StepId; profiles: Record<string, TableProfile>; onStep: (id: StepId) => void }) {
  switch (id) {
    case "ask":
      return <AskStep />;
    case "data":
      return <DataStep />;
    case "clean":
      return <CleanStep profiles={profiles} />;
    case "model":
      return <ConnectStep />;
    case "explore":
      return <ExploreStep profiles={profiles} onClean={() => onStep("clean")} />;
    case "report":
      return <ReportStep />;
    case "check":
      return <CheckStep />;
  }
}

function AskStep() {
  const { model, tables, tableId } = useWorkspace();
  const table = tables.find((t) => t.id === tableId);
  return (
    <Card>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">Your question</span>
        <textarea
          rows={3}
          className="rounded-md border border-border bg-bg px-3 py-2"
          placeholder="For example: which products lose money, and since when?"
          value={model.doc.question}
          onChange={(e) => model.change((d) => ({ ...d, question: e.target.value }), "question")}
        />
      </label>
      {table ? <Questions table={table} /> : <p className="mt-3 text-text-muted">Without data yet, write the decision that you must take. With data, Datara suggests questions.</p>}
    </Card>
  );
}

/** The questions that the data can answer. */
function Questions({ table }: { table: Table }) {
  const { model } = useWorkspace();
  const facts = useFacts(table).data;
  if (!facts) return null;
  return (
    <div className="mt-4">
      <p className="font-medium">The table {table.name} can answer these questions</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {recommendCharts(table, facts, null, model.doc)
          .slice(1)
          .map((r) => (
            <li key={r.id}>
              <Button size="sm" variant="secondary" onClick={() => model.change((d) => ({ ...d, question: r.question }))}>
                {r.question}
              </Button>
            </li>
          ))}
      </ul>
    </div>
  );
}

function DataStep() {
  const { datasets, getData, getDatabase, getWeb, enterData, selectTable, project } = useWorkspace();
  const navigate = useNavigate();
  return (
    <Card>
      {datasets.length > 0 && (
        <ul className="mb-4 flex flex-col divide-y divide-border">
          {datasets.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2">
              <span className="font-medium">{d.name}</span>
              <span className="text-text-muted">
                {(d.row_count ?? 0).toLocaleString("en")} rows · {d.columns.length} columns · {d.source.original_name}
              </span>
              <Button
                size="sm"
                variant="secondary"
                className="ml-auto"
                aria-label={`See the rows of ${d.name}`}
                onClick={() => {
                  selectTable(d.id);
                  void navigate(`/projects/${project.id}/data`);
                }}
              >
                See the rows
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Button onClick={getData} variant={datasets.length > 0 ? "secondary" : "primary"}>
          <Upload size={16} aria-hidden />
          Get data
        </Button>
        <Button variant="secondary" onClick={getDatabase}>
          <Database size={16} aria-hidden />
          Connect to a database
        </Button>
        <Button variant="secondary" onClick={getWeb}>
          <Globe size={16} aria-hidden />
          Read a web address
        </Button>
        <Button variant="secondary" onClick={enterData}>
          Type or paste a table
        </Button>
      </div>
    </Card>
  );
}

function ReportStep() {
  const { project, tables, model, report, notify } = useWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const { pages } = report.doc;
  const charts = pages.filter((p) => p.name !== FINDINGS).flatMap((p) => p.visuals).length;

  async function write() {
    setWriting(true);
    try {
      const found = await findingsOf(client, report.doc, tables, model.doc);
      report.change((doc) => withFindings(doc, found));
      notify({ kind: "info", text: found.length === 0 ? "The report has no chart with groups to explain." : `Datara wrote ${found.length} findings on the page ${FINDINGS}.` });
    } catch (error) {
      notify({ kind: "error", text: (error as Error).message });
    } finally {
      setWriting(false);
    }
  }

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="A dashboard with a goal" description="Datara suggests the value, the dates, the groups and a goal. You change them, and it makes the pages Overview, Goals and Details.">
          <Button onClick={() => setOpen(true)}>
            <Target size={16} aria-hidden />
            Make a dashboard with a goal
          </Button>
        </Card>
        <Card title="The findings" description="Datara reads the results of your charts and writes what they say: the total, the largest and the smallest group, and the trend.">
          <Button variant="secondary" disabled={charts === 0 || writing} onClick={() => void write()}>
            <Lightbulb size={16} aria-hidden />
            {writing ? "Datara reads the charts…" : "Write the findings"}
          </Button>
        </Card>
      </div>
      <Card title="Pages of the report" description="You can change each visual in the Report view.">
        <ul className="mb-4 flex flex-col gap-1">
          {pages.map((p) => (
            <li key={p.id}>
              <span className="font-medium">{p.name}</span> <span className="text-text-muted">· {p.visuals.length} visuals</span>
            </li>
          ))}
        </ul>
        <Button variant="secondary" onClick={() => void navigate(`/projects/${project.id}/report`)}>
          <ChartColumn size={16} aria-hidden />
          Open the report
        </Button>
      </Card>
      {open && (
        <QuickReportDialog
          onClose={() => setOpen(false)}
          onCreate={(added, measures) => {
            model.change((d) => withMeasures(d, measures));
            report.change((d) => withPages(d, added));
            setOpen(false);
            notify({ kind: "info", text: `Datara made the pages ${added.map((p) => p.name).join(", ")}.` });
          }}
        />
      )}
    </>
  );
}
