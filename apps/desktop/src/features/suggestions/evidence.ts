import type { ColumnProfile, Profile, Step } from "../datasets/api";
import { describe, FILL_STRATEGIES } from "../datasets/steps";
import { isKey } from "../report/fields";
import { isNumberType } from "../report/query";

export type Fill = Extract<Step, { op: "fill_null" }>;
export type Groups = Pick<Fill, "by" | "bands">;

/** A column with more values than this makes groups that are too small. */
const MOST_GROUPS = 20;
/** shortcut: Datara measures the first columns only. Measure all of them when the engine can do it in one query. */
const MOST_CANDIDATES = 8;

const number = (n: number | null) => (n === null ? "unknown" : n.toLocaleString("en", { maximumFractionDigits: 2 }));
const rows = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "row" : "rows"}`;

/** The column that a step changes, if it has one. */
export const columnOf = (step: Step): string | null => ("column" in step && typeof step.column === "string" ? step.column : "columns" in step && step.columns.length === 1 ? step.columns[0] : null);

/**
 * The key of a suggestion. It has the numbers of its data, so a dismissed suggestion returns only if the
 * data changed.
 */
export function suggestionKey(datasetId: string, step: Step, profile: Profile | null): string {
  const name = columnOf(step);
  const c = profile?.columns.find((x) => x.name === name);
  const data = c ? [c.null_count, c.distinct_count, c.whitespace_count, c.outlier_count, c.min, c.max, c.numeric?.mean] : [profile?.duplicate_rows];
  return JSON.stringify([datasetId, step.op, name, profile?.row_count, ...data]);
}

const different = (n: number) => `${n.toLocaleString("en")} different ${n === 1 ? "value" : "values"}`;

/** The numbers of the data that support a step. */
export function evidence(step: Step, profile: Profile | null): string {
  const name = columnOf(step);
  const column: ColumnProfile | undefined = profile?.columns.find((c) => c.name === name);
  if (step.op === "dedupe") return profile ? `${rows(profile.duplicate_rows)} of ${rows(profile.row_count)} are copies.` : "";
  if (!profile || !column) return "";
  const blanks = `${column.name} has ${column.null_count.toLocaleString("en")} blank ${column.null_count === 1 ? "value" : "values"} in ${rows(profile.row_count)} (${number((100 * column.null_count) / Math.max(1, profile.row_count))}%).`;
  const top = column.top_values[0];
  switch (step.op) {
    case "drop_nulls":
      return blanks;
    case "drop":
      return `${blanks} It has ${different(column.distinct_count)}.`;
    case "trim":
      return `Values with a space at the start or the end: ${column.whitespace_count.toLocaleString("en")}.`;
    case "remove_outliers":
      return `Values far from the others: ${column.outlier_count.toLocaleString("en")}.${column.numeric ? ` The middle half goes from ${number(column.numeric.q1)} to ${number(column.numeric.q3)}.` : ""}`;
    case "fill_null": {
      const { numeric } = column;
      const spread = numeric ? ` Mean ${number(numeric.mean)}, median ${number(numeric.median)}, standard deviation ${number(numeric.std)}.` : "";
      const usual = !numeric && top ? ` The most frequent value is ${top.value}, in ${rows(top.count)}.` : "";
      return `${blanks}${spread}${usual}`;
    }
    default:
      return `${column.name} has ${different(column.distinct_count)}.`;
  }
}

/** How the step fills the blanks, in a sentence. */
export function method(step: Step): string {
  if (step.op !== "fill_null") return `${describe(step)}.`;
  const name = step.strategy === "value" ? `the value ${step.value ?? ""}` : FILL_STRATEGIES[step.strategy].toLowerCase();
  const what = step.round ? `${name}, rounded to a whole number,` : name;
  const grouped = (step.by?.length ?? 0) + (step.bands?.length ?? 0) > 0;
  const groups = [...(step.by ?? []), ...(step.bands ?? []).map((b) => `ranges of ${b.column}`)].join(" and ");
  if (!grouped) return `Each blank gets ${what}.`;
  return `Each blank gets ${what} of its group by ${groups}. A group without values ${step.fallback === "blank" ? "stays blank" : "uses the complete column"}.`;
}

/** The columns that can make groups for the blanks of `target`. Numbers go in ranges at their quartiles. */
export function candidates(profile: Profile, target: string): { name: string; groups: Groups }[] {
  return profile.columns
    .filter((c) => c.name !== target && !isKey(c.name))
    .flatMap((c): { name: string; groups: Groups }[] => {
      if (c.distinct_count >= 2 && c.distinct_count <= MOST_GROUPS) return [{ name: c.name, groups: { by: [c.name] } }];
      const { q1, median, q3 } = c.numeric ?? { q1: null, median: null, q3: null };
      const edges = [...new Set([q1, median, q3].filter((n) => n !== null))].map(String);
      return isNumberType(c.data_type) && edges.length > 0 ? [{ name: c.name, groups: { bands: [{ column: c.name, edges }] } }] : [];
    })
    .slice(0, MOST_CANDIDATES);
}

/** The steps that summarize `target` in each group. The result has the groups, then the numbers. */
export function shareSteps(target: string, numeric: boolean, { by = [], bands = [] }: Groups): Step[] {
  const ranges = bands.map((b, i): Step => ({ op: "bin", column: b.column, name: `${b.column} ranges ${i + 1}`, method: "edges", edges: b.edges }));
  const names = [...by, ...bands.map((b, i) => `${b.column} ranges ${i + 1}`)];
  const known: Step = { op: "filter", column: target, condition: "is_not_null", value: null };
  if (!numeric) return [known, ...ranges, { op: "aggregate", by: [...names, target], aggregations: [{ function: "count", column: null }] }];
  const spread = names.length === 0 ? [{ function: "std" as const, column: target }] : [];
  return [known, ...ranges, { op: "aggregate", by: names, aggregations: [{ function: "count", column: null }, { function: "mean", column: target }, ...spread] }];
}

type Cells = (string | null)[][];

/**
 * The share of the column that the groups explain, from 0 to 1. For numbers, it is the part of the variance
 * between the groups. For other values, it is the part of the errors of the most frequent value that the
 * most frequent value of each group removes. `total` has the result of `shareSteps` without groups.
 */
export function share(numeric: boolean, groups: Cells, total: Cells): number | null {
  if (numeric) {
    const [count, mean, std] = (total[0] ?? []).map(Number);
    const all = (count - 1) * std * std;
    if (!(all > 0)) return null;
    const between = groups.reduce((sum, r) => sum + Number(r.at(-2)) * (Number(r.at(-1)) - mean) ** 2, 0);
    return Math.min(1, between / all);
  }
  const counts = total.map((r) => Number(r.at(-1)));
  const all = counts.reduce((a, b) => a + b, 0);
  const best = Math.max(0, ...counts);
  const each = new Map<string, number>();
  for (const r of groups) {
    const key = JSON.stringify(r.slice(0, -2));
    each.set(key, Math.max(each.get(key) ?? 0, Number(r.at(-1))));
  }
  return all > best ? Math.max(0, ([...each.values()].reduce((a, b) => a + b, 0) - best) / (all - best)) : null;
}

/** Where the step reads its data. */
export type Source = { datasetId: string; versionId: string | null; steps: Step[]; name: string };
export type Proposer = "datara" | "ai";
export const PROPOSERS: Record<Proposer, string> = { datara: "Datara", ai: "AI" };

/** What the card tells and what the journal keeps. */
export type Suggestion = { by: Proposer; proposed: Step; reason: string; step: Step };

export const changed = ({ proposed, step }: Suggestion) => JSON.stringify(proposed) !== JSON.stringify(step);

/** The reason of the current step. The reason of the proposer is only for its own step. */
export function whyOf(suggestion: Suggestion, profile: Profile | null): string {
  return [changed(suggestion) ? method(suggestion.step) : suggestion.reason, evidence(suggestion.step, profile)].filter(Boolean).join(" ");
}

/** The lines of the journal: the proposal, and the change of the analyst. */
export function journalLines(suggestion: Suggestion, profile: Profile | null): string[] {
  return [
    `Proposal of ${PROPOSERS[suggestion.by]}: ${describe(suggestion.proposed)}`,
    `Basis: ${[suggestion.reason, evidence(suggestion.proposed, profile)].filter(Boolean).join(" ")}`,
    changed(suggestion) ? `Change by you: ${describe(suggestion.step)}` : "Change: none",
  ];
}
