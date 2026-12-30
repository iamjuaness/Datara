import { openCorrections } from "../guide/cleaning";
import { useProfiles, type TableProfile } from "../guide/useProfiles";
import { useAlerts, type Alert } from "../report/alerts";
import type { ReportDoc } from "../report/doc";
import { FINDINGS } from "../report/edit";
import { autoTitle } from "../report/fields";
import { useWorkspace } from "../workspace/context";
import { useResults } from "./results";

export type TableState = {
  id: string;
  name: string;
  rows: number;
  /** Datara did not read the table yet. */
  reading: boolean;
  /** The safe corrections that Datara recommends. */
  corrections: number;
  /** The steps that are not applied change the table. */
  draft: boolean;
  /** The messages of the quality rules that fail. */
  failed: string[];
};

/** The state of the analysis, from the data, the report, the tests and the models (stage 29). */
export type Progress = {
  question: string;
  tables: TableState[];
  links: number;
  visuals: number;
  goals: number;
  tests: number;
  models: number;
  /** The texts that tell what the data say. */
  findings: number;
  alerts: Pick<Alert, "title" | "value" | "text" | "page">[];
};

export type Status = { done: boolean; text: string };
export const some = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
/** `a`, `a and b`, or `a and 2 more`. */
const named = (tables: TableState[]) => (tables.length < 3 ? tables.map((t) => t.name).join(" and ") : `${tables[0].name} and ${tables.length - 1} more tables`);

export const conclusionsOf = (doc: ReportDoc) => doc.about.conclusions.split("\n").map((t) => t.trim()).filter(Boolean);
/** The texts on the page of findings. */
export const findingsOn = (doc: ReportDoc) => doc.pages.filter((p) => p.name === FINDINGS).flatMap((page) => page.visuals.filter((v) => v.kind === "text" && v.text.trim() !== "").map((visual) => ({ page, visual })));

/** The state of each step of the Guide. `check` is a read, so it is never complete. */
export function stepStatus(p: Progress): Record<"ask" | "data" | "clean" | "model" | "explore" | "report" | "check", Status> {
  const empty = p.tables.length === 0;
  const alone = p.tables.length === 1;
  const problems = sum(p.tables.map((t) => t.corrections));
  const reading = p.tables.some((t) => t.reading);
  return {
    ask: { done: p.question !== "", text: p.question || "No question yet" },
    data: { done: !empty, text: empty ? "No tables yet" : some(p.tables.length, "table") },
    clean: {
      done: !empty && !reading && problems === 0,
      text: empty ? "" : reading ? "Datara looks for problems…" : problems === 0 ? "No important problems" : `${some(problems, "correction")} recommended`,
    },
    model: { done: alone || p.links > 0, text: alone ? "Not necessary with one table" : empty ? "" : some(p.links, "relationship") },
    explore: { done: p.visuals > 0, text: empty ? "" : `${some(p.visuals, "visual")} in the report` },
    report: { done: p.goals > 0 || p.findings > 0, text: empty ? "" : p.goals > 0 ? `${some(p.goals, "visual")} with a goal` : p.findings > 0 ? some(p.findings, "finding") : "No goal yet" },
    check: { done: false, text: "" },
  };
}

export type Phase = {
  id: "sources" | "prepare" | "explore" | "model" | "conclude";
  label: string;
  /** `attention` has a problem. `optional` is not started, and the analysis can finish without it. */
  state: "done" | "attention" | "open" | "optional";
  text: string;
  /** The address in the project. */
  to: string;
};

/** The phases of the analysis with their state and their counts. */
export function phases(p: Progress): Phase[] {
  const empty = p.tables.length === 0;
  const steps = stepStatus(p);
  const failed = sum(p.tables.map((t) => t.failed.length));
  const drafts = p.tables.filter((t) => t.draft).length;
  const prepare = [failed > 0 && `${some(failed, "quality rule")} ${failed === 1 ? "fails" : "fail"}`, drafts > 0 && `${some(drafts, "table")} with steps to apply`, steps.clean.text].filter(Boolean);
  return [
    { id: "sources", label: "Sources", state: empty ? "open" : "done", text: empty ? "No tables yet" : `${some(p.tables.length, "table")} · ${some(sum(p.tables.map((t) => t.rows)), "row")}`, to: "data" },
    {
      id: "prepare",
      label: "Prepare",
      state: failed > 0 ? "attention" : steps.clean.done && steps.model.done && drafts === 0 ? "done" : "open",
      text: empty ? "It needs data" : failed + drafts === 0 && steps.clean.done && !steps.model.done ? "The tables have no relationship" : prepare[0] || "",
      to: failed + drafts === 0 ? `guide?step=${steps.clean.done ? "model" : "clean"}` : "data",
    },
    { id: "explore", label: "Explore", state: p.visuals + p.tests > 0 ? "done" : "open", text: empty ? "It needs data" : `${some(p.visuals, "visual")} · ${some(p.tests, "test")}`, to: p.visuals > 0 ? "report" : "guide?step=explore" },
    { id: "model", label: "Model", state: p.models > 0 ? "done" : "optional", text: p.models > 0 ? some(p.models, "model") : "Optional: predict a value", to: "analyze?tool=models" },
    { id: "conclude", label: "Conclude", state: p.alerts.length > 0 ? "attention" : p.findings > 0 ? "done" : "open", text: p.alerts.length > 0 ? `${some(p.alerts.length, "alert")} · ${some(p.findings, "finding")}` : some(p.findings, "finding"), to: "guide?step=report" },
  ];
}

export type NextAction = { id: string; title: string; reason: string; /** The text of the button. */ label: string; to: string; table?: string };

/** What to do now, the most important first. Each action has its reason, and the address of the place to do it. */
export function nextActions(p: Progress, limit = 3): NextAction[] {
  if (p.tables.length === 0) return [];
  const failed = p.tables.filter((t) => t.failed.length > 0);
  const drafts = p.tables.filter((t) => t.draft);
  const dirty = p.tables.filter((t) => t.corrections > 0);
  const count = sum(dirty.map((t) => t.corrections));
  const list: (NextAction | false)[] = [
    failed.length > 0 && { id: "rules", title: `Look at the quality rules of ${named(failed)}`, reason: failed[0].failed[0], label: "Open the table", to: "data", table: failed[0].id },
    drafts.length > 0 && { id: "drafts", title: `Apply the steps of ${named(drafts)}`, reason: "The charts and the tests still use the table without these steps.", label: "See the steps", to: "data", table: drafts[0].id },
    p.question === "" && { id: "question", title: "Write the question", reason: "A clear question decides which data and which charts you need.", label: "Write it", to: "lab?edit=question" },
    dirty.length > 0 && { id: "clean", title: `Clean ${named(dirty)}`, reason: `Datara found ${some(count, "safe correction")}. ${count === 1 ? "It changes" : "They change"} the results of the charts.`, label: "See the corrections", to: "guide?step=clean" },
    p.tables.length > 1 && p.links === 0 && { id: "links", title: "Connect the tables", reason: "Without a relationship, a chart cannot use the columns of two tables.", label: "Find the relationships", to: "guide?step=model" },
    p.alerts.length > 0 && { id: "alerts", title: `Look at the alert of ${p.alerts[0].title}`, reason: `The value is ${p.alerts[0].value}. ${p.alerts[0].text}.`, label: "Open the page", to: `report?page=${p.alerts[0].page.id}` },
    p.visuals === 0 && { id: "explore", title: "Explore the data", reason: "The report has no charts yet. Datara recommends charts for your columns.", label: "See the charts", to: "guide?step=explore" },
    p.tests === 0 && { id: "test", title: "Test an idea", reason: "A chart shows a difference. A test tells if it can be chance.", label: "Open the research", to: "analyze?tool=research" },
    p.findings === 0 && p.visuals + p.tests > 0 && { id: "conclude", title: "Write what you found", reason: "A reader looks for the conclusions first, and the report has none.", label: "Write the findings", to: "guide?step=report" },
    p.findings > 0 && { id: "check", title: "Check the process", reason: "See the source, the steps and the calculations before you share the report.", label: "Check it", to: "guide?step=check" },
  ];
  return list.filter((a) => a !== false).slice(0, limit);
}

/** Reads the state of the project. The Lab and the Guide use the same state. */
export function useProgress(): { progress: Progress; profiles: Record<string, TableProfile>; results: ReturnType<typeof useResults> } {
  const { project, datasets, drafts, model, report, lab } = useWorkspace();
  const profiles = useProfiles(project.id, datasets);
  const results = useResults(project.id, datasets.map((d) => d.id));
  const { alerts } = useAlerts();
  const visuals = report.doc.pages.flatMap((p) => p.visuals).filter((v) => v.kind !== "text");
  return {
    profiles,
    results,
    progress: {
      question: model.doc.question.trim(),
      tables: datasets.map((d) => {
        const { profile, error } = profiles[d.id];
        return {
          id: d.id,
          name: d.name,
          rows: d.row_count ?? 0,
          reading: !profile && !error,
          corrections: profile ? openCorrections(d.id, profile, lab.doc.dismissed).filter((c) => c.recommended).length : 0,
          draft: d.id in drafts,
          failed: results.failed[d.id],
        };
      }),
      links: model.doc.relationships.length,
      visuals: visuals.length,
      goals: visuals.filter((v) => v.wells.goal?.length || v.options.goal != null).length,
      tests: results.tests.length,
      models: results.models.length,
      findings: findingsOn(report.doc).length + conclusionsOf(report.doc).length,
      alerts: alerts.filter((a) => a.active),
    },
  };
}

/** Where the evidence of a finding is: the chart, the test or the model with the same title. */
export function evidenceOf(title: string, report: ReportDoc, tests: { title: string }[], models: { name: string }[]): { label: string; to: string } | null {
  for (const page of report.pages.filter((p) => p.name !== FINDINGS)) {
    if (page.visuals.some((v) => v.kind !== "text" && (v.title || autoTitle(v)) === title)) return { label: `Chart on ${page.name}`, to: `report?page=${page.id}` };
  }
  if (tests.some((t) => t.title === title)) return { label: "Test", to: "analyze?tool=statistics" };
  if (models.some((m) => m.name === title)) return { label: "Model", to: "analyze?tool=models" };
  return null;
}
