import type { QueryClient } from "@tanstack/react-query";
import { invokeCommand } from "../../lib/ipc";
import { dictionaryQuery, profileQuery, versionsQuery, type Step } from "../datasets/api";
import { completed, jobSchema } from "../jobs/api";
import { lineage } from "../datasets/lineage";
import { isNameMode } from "../datasets/steps";
import { corrections, stepsOf } from "../guide/cleaning";
import { recommendCharts } from "../guide/charts";
import type { ModelDoc, Table } from "../model/doc";
import type { Visual } from "../report/doc";
import { fetchAnswer, rowsQuery, type Recipes } from "../report/engine";
import { readFacts } from "../report/facts";
import { autoTitle, fieldFormat, questionOf } from "../report/fields";
import { formatNumber } from "../report/format";
import { narrative } from "../report/narrative";
import { compareCells } from "../report/query";
import { isOrdered, shape } from "../report/shape";
import { requestConclusions, requestPlan, type AiPlan, type Provider } from "./api";
import { checkPlan, errorsOf, type CheckedPlan, type Engine, type Project } from "./plan";
import { hasNumber, resultsText, unverified, withTitles, type ChartResult, type Evidence } from "./verify";

/** A request that the user can stop. */
export type Ask = { provider: Provider; model: string; goal: string };

export function engineOf(client: QueryClient): Engine {
  return {
    rows: (dataset, steps, versionId) => client.fetchQuery(rowsQuery(dataset, steps, 1, versionId)),
    answer: (question, tables, model, recipes) => fetchAnswer(client, question, { tables, model }, recipes),
  };
}

/**
 * The steps that make each table now: the applied steps, or the draft of the user.
 * shortcut: the preview of a chart with two tables does not see a draft of the second table. Use its
 * steps in `added` if users make a plan before they apply their steps.
 */
export async function currentRecipes(client: QueryClient, tables: Table[], drafts: Record<string, Step[]>): Promise<Recipes> {
  const entries = await Promise.all(
    tables.map(async (t) => {
      const line = lineage(await client.fetchQuery(versionsQuery(t.id)));
      if (!line) throw new Error(`The table ${t.name} has no version.`);
      return [t.id, { versionId: line.base.id, steps: drafts[t.id] ?? line.steps }] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/** A step of the rules in the words of the plan. */
function inPlanWords(step: Step): string {
  switch (step.op) {
    case "parse_date":
      return `parse_date, column "${step.column}", value "${step.format}"`;
    case "parse_number":
      return `parse_number, column "${step.column}", value "${step.decimal_comma ? "," : "."}"`;
    case "dedupe":
      return "remove_duplicates";
    case "drop":
      return `remove_column, column "${step.columns[0]}"`;
    case "split":
      return `split_column, column "${step.column}", value "${isNameMode(step.mode) ? "names" : step.separator}"${step.names?.length ? `. The new columns are ${step.names.join(", ")}` : ""}`;
    case "split_rows":
      return `split_rows, column "${step.column}", value "${step.separator}"`;
    case "blank_values":
      return `blank_values, column "${step.column}", value "${step.values.join("|")}"`;
    default:
      return "column" in step ? `${step.op}, column "${step.column}"` : step.op;
  }
}

/** What the rules of Datara know: the relationships, the corrections and the charts that they recommend. */
export async function notesOf(client: QueryClient, { tables, model, profiles }: Project): Promise<string> {
  const name = (id: string) => tables.find((t) => t.id === id)?.name ?? id;
  const lines = model.relationships.map((r) => `Relationship: many rows of ${name(r.from)} have one row of ${name(r.to)}, with ${r.fromColumn} = ${r.toColumn}. A chart can use the columns of the two tables.`);
  lines.push(...model.measures.map((m) => `Measure that exists: ${m.name} = ${m.formula}`));
  const personal = await personalColumns(client, tables);
  for (const table of tables) {
    const profile = profiles[table.id] ?? null;
    // A correction can have values of the column in its text.
    const list = profile ? corrections(profile).filter((c) => !c.issue.column || !personal.has(`${table.id} ${c.issue.column}`)) : [];
    lines.push(...stepsOf(list, (i) => (list[i].recommended ? 0 : null)).map((s) => `Recommended correction of ${table.name}: ${inPlanWords(s)}`));
    // A split is a decision of the goal, so the model only knows that it is possible.
    lines.push(...list.filter((c) => c.issue.kind === "split").map((c) => `Possible step of ${table.name}, only if the goal needs it: ${inPlanWords(c.steps[0])}`));
    const facts = await readFacts(client, table, tables, model);
    for (const { visual, question } of recommendCharts(table, facts, profile, model)) {
      const [group, value] = [visual.wells.axis?.[0] ?? visual.wells.x?.[0], visual.wells.values?.[0] ?? visual.wells.y?.[0] ?? visual.wells.field?.[0]];
      lines.push(`Possible chart of ${table.name}: ${visual.kind}, group "${group?.column ?? ""}", value "${value?.measure ? "" : (value?.column ?? "")}". ${question}`);
    }
  }
  return lines.join("\n");
}

export type Made = { plan: AiPlan; checked: CheckedPlan };

/** Asks for a plan and checks it with the data. With an `earlier` plan, the model corrects its errors. */
export async function makePlan(client: QueryClient, ask: Ask, project: Project, earlier: Made | null, onPhase: (text: string) => void): Promise<Made> {
  onPhase("Datara reads the tables…");
  const notes = [await notesOf(client, project)];
  if (earlier) {
    notes.push(`Your earlier plan:\n${JSON.stringify(earlier.plan)}`);
    notes.push(`Errors of the earlier plan. Write the complete plan again without them:\n${errorsOf(earlier.checked).join("\n") || "The plan has no charts."}`);
  }
  onPhase("The model writes the plan. A model on this computer can need some minutes…");
  const plan = await requestPlan({ ...ask, datasetIds: project.tables.map((t) => t.id), notes: notes.join("\n\n") });
  onPhase("Datara runs the plan on the data…");
  return { plan, checked: await checkPlan(plan, project, engineOf(client)) };
}

/** The charts that have groups with values. The other charts show the rows, and rows do not go to a model. */
const SUMMARIES = ["card", "kpi", "line", "area", "column", "bar", "donut", "heatmap", "table", "matrix"];

/**
 * Makes the profile of the current version of a table, if it has none. A plan makes new versions, and only
 * the profile finds personal data in the values.
 */
export async function completeProfile(client: QueryClient, datasetId: string) {
  if (await client.fetchQuery({ ...profileQuery(datasetId, null), staleTime: 0 })) return;
  const job = await invokeCommand("dataset_profile_run", jobSchema, { datasetId, versionId: null });
  await completed(job, "Datara could not look for personal data, so it sent nothing to the model.");
}

/** The columns whose values never go to a model, as `<table> <column>`. */
export async function personalColumns(client: QueryClient, tables: Table[]): Promise<Set<string>> {
  const found = await Promise.all(
    tables.map(async (t) => {
      await completeProfile(client, t.id);
      const { personal } = await client.fetchQuery({ ...dictionaryQuery(t.id), staleTime: 0 });
      return personal.map((p) => `${t.id} ${p.column}`);
    }),
  );
  return new Set(found.flat());
}

/**
 * The results of the charts with the facts that the rules calculate from them. It leaves out a chart
 * whose groups are personal data.
 */
export async function resultsOf(client: QueryClient, visuals: Visual[], tables: Table[], model: ModelDoc): Promise<ChartResult[]> {
  const results: ChartResult[] = [];
  const personal = await personalColumns(client, tables);
  for (const visual of visuals.filter((v) => SUMMARIES.includes(v.kind))) {
    const question = questionOf(visual, visual.filters);
    if (!question || question.groups.some((g) => personal.has(`${g.dataset} ${g.column}`))) continue;
    const answer = await fetchAnswer(client, question, { tables, model });
    const { axis, values, legend } = visual.wells;
    const facts: string[] = [];
    let { rows } = answer;
    if (axis?.[0] && values?.[0] && !legend?.length) {
      const ordered = isOrdered(axis[0], answer.types[0]);
      if (ordered) rows = [...rows].sort((a, b) => compareCells(a[0], b[0]));
      facts.push(...narrative(shape(answer, { ...visual, kind: "insights" }, question.groups, question.values), axis[0], values[0], fieldFormat(values[0], model), ordered));
      const { goal } = visual.options;
      if (goal != null) facts.push(`The goal of each group is ${formatNumber(goal, fieldFormat(values[0], model))}. ${rows.filter((r) => Number(r[1]) >= goal).length} of ${rows.length} groups reach it.`);
    }
    if (visual.kind === "kpi" && rows[0]) {
      const [value, goal] = [Number(rows[0][0]), Number(visual.options.goal ?? rows[0][1])];
      if (goal > 0) facts.push(`The goal is ${goal}. The result is ${((value / goal) * 100).toFixed(1)}% of the goal.`);
    }
    const columns = [...question.groups, ...question.values].map((f) => (f.fn ? `${f.fn} of ${f.column || "rows"}` : f.column));
    results.push({ chart: results.length + 1, title: visual.title || autoTitle(visual), columns, rows, facts, visual });
  }
  return results;
}

export type Conclusion<E extends Evidence = Evidence> = { title: string; text: string; source: E | null; problem: string | null };

export type AiResult = { pages: string[]; conclusions: Conclusion<ChartResult>[]; nextSteps: string[]; problem: string | null };

/** Some work that takes time. The user can stop it. */
export type Work = {
  /** What Datara or the model does now. */
  phase: string | null;
  error: string | null;
  /** The current work. A stopped work is not the current work, so it cannot change the state. */
  run: AbortController | null;
};

/** The work of the AI view. The workspace keeps it, because a plan can take minutes and the user can open other views. */
export type AiWork = Work & {
  /** The project that the plan read. */
  project: Project | null;
  plan: Made | null;
  result: AiResult | null;
};

/** Does some work that changes the state, and ignores its changes after the user stopped it. */
export async function doWork<T extends Work>(set: (update: (work: T) => T) => void, first: string, job: (change: (part: Partial<T>) => void, signal: AbortSignal) => Promise<Partial<T>>) {
  const run = new AbortController();
  const change = (part: Partial<T>) => set((w) => (w.run === run ? { ...w, ...part } : w));
  set((w) => ({ ...w, run, error: null, phase: first }));
  try {
    const part = await job(change, run.signal);
    change({ ...part, phase: null });
  } catch (e) {
    change({ error: (e as { message?: string }).message ?? "The work failed.", phase: null } as Partial<T>);
  }
}

export function stopWork<T extends Work>(set: (update: (work: T) => T) => void, work: T) {
  work.run?.abort();
  set((w) => ({ ...w, run: null, phase: null }));
}

export const newWork = (): AiWork => ({ phase: null, error: null, project: null, plan: null, result: null, run: null });

/** Asks what the results say, and looks for each number of the text in the results. `intro` tells what the results are. */
export async function conclusionsOf<E extends Evidence>(ask: Ask & { projectId: string }, results: E[], intro = ""): Promise<{ conclusions: Conclusion<E>[]; nextSteps: string[] }> {
  const { findings, next_steps } = await requestConclusions({ ...ask, results: intro + resultsText(results) });
  return {
    conclusions: findings.map((finding) => {
      const [title, text] = [finding.title, finding.text].map((t) => withTitles(t, results));
      const source = results.find((r) => r.chart === finding.chart);
      const missing = unverified(`${title}\n${text}`, results, source);
      const problem = missing.length > 0 ? `Not found: ${missing.join(", ")}` : hasNumber(withTitles(finding.text, results, () => "")) ? null : "It has no number to check.";
      return { title, text, source: source ?? null, problem };
    }),
    nextSteps: next_steps.map((s) => withTitles(s, results)).filter((s) => unverified(s, results).length === 0),
  };
}

