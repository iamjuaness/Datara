import type { AiIdea } from "../ai/api";
import { findColumn } from "../ai/plan";
import type { Evidence } from "../ai/verify";
import { taskOf, type Roles } from "../analyze/roles";
import type { Table } from "../model/doc";
import { formatMetric, plain } from "../report/format";
import { isNumberType } from "../report/query";
import { findingText } from "../statistics/AnalysisResult";
import type { Analysis, StatTest } from "../statistics/api";

/** What gives the answer of an idea. */
export type Check = { kind: "test"; test: StatTest; columns: string[] } | { kind: "sql"; query: string } | { kind: "python"; code: string };
export type Idea = { id: string; hypothesis: string; reason: string; check: Check; byModel: boolean };
/** An idea that does not work with the table. */
export type BadIdea = { idea: AiIdea; problem: string };

/** The words of each method in the list of ideas. */
export const METHODS: Record<AiIdea["method"], string> = {
  compare: "Compare a number between groups",
  paired: "Compare two numbers of each row",
  correlation: "Correlation of two numbers",
  chi_square: "Relation of two categories",
  regression: "Linear regression",
  logistic: "Logistic regression",
  ab_test: "A/B test",
  sql: "SQL query",
  python: "Python code",
};

const MAX_GROUPS = 3;
const MAX_NUMBERS = 3;
const MAX_FEATURES = 10;

const simple = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (text: string) => simple(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** `Monthly charges`, `monthly_charge` and `MonthlyCharges` have the same key. */
const keyOf = (parts: string[]) => parts.join("").replace(/s$/, "");

/** The columns that a question names, in the order of the question. */
export function mentioned(question: string, columns: string[]): string[] {
  const text = words(question);
  const places = columns.map((name) => {
    const key = keyOf(words(name));
    const at = text.findIndex((_, start) => [1, 2, 3, 4, 5].some((size) => start + size <= text.length && keyOf(text.slice(start, start + size)) === key));
    return { name, at };
  });
  return places.filter((p) => p.at >= 0).sort((a, b) => a.at - b.at).map((p) => p.name);
}

/** Hypotheses from the role of each column, without a model. A column that the question names goes first. */
export function ideasOf(roles: Roles, question: string): AiIdea[] {
  const asked = mentioned(question, roles.all);
  const first = (names: string[], not?: string) => [...asked.filter((c) => names.includes(c)), ...names.filter((c) => !asked.includes(c))].filter((c) => c !== not);
  const usual = roles.target?.column;
  const target = usual && asked.includes(usual) ? usual : (asked.find((c) => roles.numbers.includes(c)) ?? asked.find((c) => roles.pairs.includes(c)) ?? usual);
  const idea = (method: AiIdea["method"], columns: string[], hypothesis: string, reason: string): AiIdea => ({ hypothesis, reason, method, columns, code: "" });
  const related = (a: string, b: string) => idea("chi_square", [a, b], `${a} and ${b} are related.`, `A relation tells in which groups of ${b} each value of ${a} is more frequent.`);
  if (!target) {
    const [one, ...others] = first(roles.groups);
    return others.slice(0, MAX_GROUPS).map((other) => related(one, other));
  }
  const isNumber = taskOf(roles, target) === "regression";
  const groups = first(roles.groups, target).slice(0, MAX_GROUPS);
  // A number with a few values is already a group.
  const numbers = first(roles.numbers.filter((n) => !roles.groups.includes(n)), target).slice(0, MAX_NUMBERS);
  const features = first(roles.features, target).slice(0, MAX_FEATURES);
  return [
    ...groups.map((group) => (isNumber ? idea("compare", [target, group], `${target} is different between the groups of ${group}.`, `A difference tells which groups of ${group} to look at first.`) : related(target, group))),
    ...numbers.map((other) =>
      isNumber
        ? idea("correlation", [target, other], `${target} and ${other} change together.`, `A relation tells if ${other} helps to understand ${target}.`)
        : idea("compare", [other, target], `${other} is different between the groups of ${target}.`, `A difference tells if ${other} helps to understand ${target}.`),
    ),
    ...(features.length > 1
      ? [
          isNumber
            ? idea("regression", [target, ...features], `The other columns explain a part of ${target}.`, `It tells how much ${target} changes with each column when the others do not change.`)
            : idea("logistic", [target, ...features], `The other columns help to tell the value of ${target}.`, `It tells how the chance of ${target} changes with each column.`),
        ]
      : []),
  ];
}

type Method = Exclude<AiIdea["method"], "sql" | "python">;

/** The method that fits the types of the columns. A small model often finds the columns, but not the method. */
function fitting(wanted: Method, [a, b]: string[], isNumber: (name: string) => boolean, isGroup: (name: string) => boolean, isPair: (name: string) => boolean): Method {
  if (wanted === "regression" && !isNumber(a) && isPair(a)) return "logistic";
  if (wanted === "logistic" && isNumber(a) && !isPair(a)) return "regression";
  const possible: Method[] = [];
  if ((isNumber(a) && isGroup(b)) || (isNumber(b) && isGroup(a))) possible.push("compare");
  if (isNumber(a) && isNumber(b)) possible.push("correlation");
  if (isGroup(a) && isGroup(b)) possible.push("chi_square");
  const free = ["compare", "correlation", "chi_square"].includes(wanted) && !possible.includes(wanted);
  return free ? possible[0] : wanted;
}

/** Equal for two ideas with the same answer. The order of the columns does not change a relation. */
export function sameCheck(check: Check): string {
  if (check.kind !== "test") return JSON.stringify(check);
  const { test, columns } = check;
  const target = test.test === "correlation" || test.test === "chi_square" ? [] : columns.slice(0, 1);
  return JSON.stringify([test.test, target, [...columns.slice(target.length)].sort()]);
}

/** What checks an idea, or a text with the error. */
export function toCheck({ method: wanted, columns, code }: AiIdea, table: Table, roles: Roles): Check | string {
  if (wanted === "sql" || wanted === "python") {
    if (!code.trim()) return "The idea has no code.";
    return wanted === "sql" ? { kind: "sql", query: code.trim().replace(/;$/, "") } : { kind: "python", code: code.trim() };
  }
  const found = columns.map((name) => findColumn([table], table, name));
  const missing = columns.filter((_, i) => !found[i]);
  if (missing.length > 0) return `The table ${table.name} has no column ${missing.join(", ")}.`;
  const types = new Map(found.flatMap((f) => (f ? [[f.field.column, f.type] as const] : [])));
  const names = [...types.keys()];
  const many = wanted === "regression" || wanted === "logistic";
  if (many && (names.length < 2 || names.length > MAX_FEATURES + 1)) return `The method needs one column to explain and 1 to ${MAX_FEATURES} columns that explain it.`;
  if (!many && names.length !== 2) return "The method needs two different columns.";
  const isNumber = (name: string) => isNumberType(types.get(name) ?? "");
  // Without the facts of the columns there are no groups. Then the test tells the error.
  const unknown = roles.groups.length === 0;
  const isGroup = (name: string) => unknown || !isNumber(name) || roles.groups.includes(name);
  const isPair = (name: string) => unknown || roles.pairs.includes(name);
  const method = fitting(wanted, names, isNumber, isGroup, isPair);
  // The number goes before the group.
  if (method === "compare" && !(isNumber(names[0]) && isGroup(names[1]))) names.reverse();
  const [a, b] = names;
  const text = { regression: [a], paired: names, compare: [], correlation: [], chi_square: [], logistic: [], ab_test: [] }[method].find((name) => !isNumber(name));
  if (text) return `${text} is not a number column.`;
  if (method === "ab_test" && !isGroup(a)) return `${a} has too many different numbers for a group.`;
  if (method === "logistic" && !isPair(a)) return `${a} does not have two values.`;
  const test = (): StatTest => {
    switch (method) {
      case "compare":
        return { test: method, column: a, group: b, method: "auto" };
      case "paired":
        return { test: method, before: a, after: b, method: "auto" };
      case "correlation":
        return { test: method, left: a, right: b, method: "auto" };
      case "chi_square":
        return { test: method, left: a, right: b };
      case "regression":
        return { test: method, target: a, features: names.slice(1) };
      case "logistic":
        return { test: method, target: a, features: names.slice(1), positive: null };
      case "ab_test":
        return { test: method, variant: a, outcome: b, control: null };
    }
  };
  return { kind: "test", test: test(), columns: names };
}

/** The words of the method of an idea. */
export const methodOf = ({ check }: Idea) => METHODS[check.kind === "test" ? (check.test.test as AiIdea["method"]) : check.kind];

export type Verdict = { found: boolean | null; label: string; text: string };

/** What a test says about a hypothesis. `corrected` is the p-value after the correction for all the tests of the table. */
export function verdictOf({ result }: Analysis, corrected: number | undefined): Verdict {
  const p = result.metrics.find((m) => m.name === "p-value")?.value ?? null;
  if (p === null) return { found: null, label: "No answer", text: "The data are not sufficient for this test." };
  const last = corrected ?? p;
  if (last >= 0.05) {
    return p < 0.05
      ? { found: false, label: "Can be chance", text: `After the correction for all the tests of this table, the p-value is ${formatMetric(last)}.` }
      : { found: false, label: "No relation found", text: "This does not prove that the hypothesis is false. More rows can find a small relation." };
  }
  return result.study?.effect?.size.startsWith("very small")
    ? { found: true, label: "Very small relation", text: "The relation is almost certainly not chance, but it is too small for most decisions." }
    : { found: true, label: "Relation found", text: "" };
}

export type Answered = { idea: Idea; analysis: Analysis; verdict: Verdict };

/** The results of the tests for a model: the groups and the values, never the rows. A result with a personal column stays out. */
export function evidenceOf(answered: Answered[], personal: Set<string>, datasetId: string): Evidence[] {
  return answered
    .filter(({ idea }) => idea.check.kind === "test" && !idea.check.columns.some((c) => personal.has(`${datasetId} ${c}`)))
    .map(({ idea, analysis, verdict }, i) => {
      const [conclusion, ...rest] = findingText(analysis).split("\n");
      return {
        chart: i + 1,
        title: idea.hypothesis,
        columns: analysis.result.table?.columns ?? [],
        rows: (analysis.result.table?.rows ?? []).map((row) => row.map((cell) => (cell.trim() === "" || Number.isNaN(Number(cell)) ? plain(cell) : Number(cell)))),
        // The screen shows the first fact as the source of a text, so it has the direction of the relation.
        facts: [`${verdict.label}. ${conclusion}`, ...(verdict.text ? [verdict.text] : []), ...rest],
      };
    });
}

/** The note of the report with all the hypotheses. The ones without a relation are results too. */
export function researchText(answered: Answered[], table: string, tests: number): string {
  return [
    ...answered.map(({ idea, analysis: { result }, verdict }) => `• ${idea.hypothesis} ${verdict.label}. ${plain(result.conclusion)}${result.study ? ` Method: ${result.study.method}.` : ""}`),
    `Datara made ${tests} ${tests === 1 ? "test" : "tests"} on ${table}${tests === 1 ? "" : " and corrected the p-values for all of them"}. A relation is not a cause.`,
  ].join("\n");
}
