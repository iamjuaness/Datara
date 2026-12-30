import type { Profile, Step } from "../datasets/api";
import { DATE_FORMATS, describe, roundFill, splitStep } from "../datasets/steps";
import { columnRef, findMeasure, homeOf, type ModelDoc, type ModelMeasure, type Table } from "../model/doc";
import { newId, type DatePart, type Field, type Filter, type Page, type Visual, type VisualKind, type Well } from "../report/doc";
import type { Recipes } from "../report/engine";
import { autoTitle, newVisual, questionOf } from "../report/fields";
import { AUTO } from "../report/format";
import { isDateType, isNumberType, type Answer, type Question, type QueryResult } from "../report/query";
import { withMeasures } from "../report/quickReport";
import type { AiPlan, PlanChart, PlanStep } from "./api";

/** An item of the plan after the check. `value` is `null` if the item does not work with the data. */
export type Checked<T> = { text: string; reason: string; value: T | null; error: string | null; source: Item };
export type CheckedStep = Checked<Step> & { rows: number | null };
export type CheckedTable = { id: string; name: string; items: CheckedStep[] };
/** A slicer of a date is a range. The others are lists. */
export type PageFilter = { field: Field; date: boolean };
export type CheckedPage = { name: string; filters: PageFilter[]; charts: Checked<Visual>[] };
/** The tables with the steps that make them, and the measures. */
export type State = { tables: Table[]; recipes: Recipes; model: ModelDoc };
/** `after` is the project with the plan. */
export type CheckedPlan = { summary: string; tables: CheckedTable[]; measures: Checked<ModelMeasure>[]; pages: CheckedPage[]; after: State };
/** One item of the plan of the model. */
type Item = PlanStep | AiPlan["measures"][number] | PlanChart;

/** The project that receives the plan. `recipes` has the steps that each table has now. */
export type Project = State & { profiles: Record<string, Profile | null> };

/** The engine. It runs the plan on the data, but it saves nothing. */
export type Engine = {
  rows: (dataset: string, steps: Step[], versionId: string) => Promise<QueryResult>;
  answer: (question: Question, tables: Table[], model: ModelDoc, recipes: Recipes) => Promise<Answer>;
};

/** A chart shows this number of groups. The others are smaller. */
const MAX_BARS = 15;

const equal = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const message = (error: unknown) => (error instanceof Error ? error.message : (error as { message?: string }).message) ?? "The item does not work.";

/** The part of a name after the table: `sales.city`, `sales[city]` and `[city]` are `city`. */
function bare(name: string): string {
  const inside = /\[([^\]]+)\]\s*$/.exec(name);
  return (inside ? inside[1] : name).trim();
}

function findTable(tables: Table[], name: string): Table | undefined {
  // A project with one table has only one correct answer.
  return tables.find((t) => equal(t.name, name)) ?? (tables.length === 1 ? tables[0] : undefined);
}

/** A column by its name, first in `home` and then in the other tables. */
export function findColumn(tables: Table[], home: Table | undefined, name: string): { field: Field; type: string } | null {
  const list = home ? [home, ...tables.filter((t) => t !== home)] : tables;
  for (const wanted of [name, bare(name), name.slice(name.indexOf(".") + 1)]) {
    for (const table of list) {
      const column = table.columns.find((c) => c.name === wanted) ?? table.columns.find((c) => equal(c.name, wanted));
      if (column) return { field: { dataset: table.id, column: column.name }, type: column.data_type };
    }
  }
  return null;
}

const CONDITION = /^\s*(>=|<=|!=|<>|==|=|>|<)?\s*(.*?)\s*$/;
const KEEP = { "=": "equals", "==": "equals", "!=": "not_equals", "<>": "not_equals", ">": "greater", ">=": "greater_or_equal", "<": "less", "<=": "less_or_equal" } as const;
const REMOVE = { "=": "not_equals", "==": "not_equals", "!=": "equals", "<>": "equals", ">": "less_or_equal", ">=": "less", "<": "greater_or_equal", "<=": "greater" } as const;

/** The step of a correction, or a text with the error. */
export function toStep(item: PlanStep, table: Table, profile: Profile | null): Step | string {
  const { action, value } = item;
  if (action === "remove_duplicates") return { op: "dedupe", columns: [] };
  if (action === "add_column") {
    const name = bare(item.column);
    if (!name || !value.trim()) return "A new column needs a name and a formula.";
    return { op: "add_column", name, formula: value.trim().replace(/^=/, "") };
  }
  const found = findColumn([table], table, item.column);
  if (!found) return `The table ${table.name} has no column ${item.column}.`;
  const { column } = found.field;
  const own = profile?.columns.find((c) => c.name === column);
  switch (action) {
    case "trim":
    case "unify":
    case "remove_totals":
    case "remove_outliers":
      return { op: action, column };
    case "parse_date": {
      const hint = own?.hint;
      const format = value.trim();
      if (isDateType(found.type)) return `${column} already has dates.`;
      if (format in DATE_FORMATS) return { op: "parse_date", column, format };
      return hint?.type === "date" && !hint.other ? { op: "parse_date", column, format: hint.format } : `Datara does not know the date format ${format}.`;
    }
    case "parse_number":
      return isNumberType(found.type) ? `${column} already has numbers.` : { op: "parse_number", column, decimal_comma: value.trim() === ",", unit: own?.hint?.type === "number" ? own.hint.unit : null };
    case "split_column": {
      const names = /^names?$/i.test(value.trim());
      if (!names && value === "") return "The separator is empty.";
      // The profile knows the number of parts and their names.
      if (own?.split?.type === "columns" && (names || own.split.separator.trim() === value.trim())) return splitStep(column, own.split, table.columns.map((c) => c.name));
      return names ? { op: "split", column, separator: "", parts: 2, mode: "two_surnames" } : { op: "split", column, separator: value, parts: 2 };
    }
    case "split_rows":
      return value === "" ? "The separator is empty." : { op: "split_rows", column, separator: value.trim() || " " };
    case "blank_values": {
      const values = value.split("|").map((v) => v.trim()).filter(Boolean);
      return values.length > 0 ? { op: "blank_values", column, values } : "The list of values is empty.";
    }
    case "remove_column":
      return { op: "drop", columns: [column] };
    case "rename_column":
      return value.trim() ? { op: "rename", from: column, to: value.trim() } : "The new name is empty.";
    case "fill_blanks": {
      const text = value.trim();
      const known = (["median", "mean", "mode", "forward", "backward"] as const).find((s) => equal(s, text));
      return text === "" ? "The new value is empty." : known ? { op: "fill_null", column, strategy: known, ...roundFill(known, found.type) } : { op: "fill_null", column, strategy: "value", value: text };
    }
    case "remove_blank_rows":
      return { op: "drop_nulls", columns: [column] };
    case "keep_rows":
    case "remove_rows": {
      const [, sign = "=", raw = ""] = CONDITION.exec(value) ?? [];
      const text = raw.replace(/^(["'])(.*)\1$/, "$2");
      if (text === "") return "The condition is empty.";
      return { op: "filter", column, condition: (action === "keep_rows" ? KEEP : REMOVE)[sign as keyof typeof KEEP], value: text };
    }
  }
}

const PARTS: Record<PlanChart["period"], DatePart | undefined> = {
  none: undefined,
  year: "year",
  quarter: "quarter",
  month: "month",
  week: "week",
  day: "day",
  month_of_year: "monthName",
  weekday: "weekday",
};

const FUNCTIONS: Record<string, PlanChart["summary"]> = { SUM: "sum", AVERAGE: "mean", AVG: "mean", MEDIAN: "median", MIN: "min", MAX: "max", COUNT: "count", COUNTROWS: "count", DISTINCTCOUNT: "distinct" };

/** Small models write `SUM([Sales])` in the place of the column. It is the column with its summary. */
function withoutFormula(item: PlanChart): PlanChart {
  const [, name, column] = /^=?\s*([A-Za-z]+)\(([^()]*)\)$/.exec(item.value.trim()) ?? [];
  const summary = FUNCTIONS[(name ?? "").toUpperCase()] as PlanChart["summary"] | undefined;
  return summary ? { ...item, summary, value: summary === "count" ? "" : column } : item;
}

/** The visual of a chart, or a text with the error. */
export function toVisual(chart: PlanChart, tables: Table[], model: ModelDoc): Visual | string {
  const item = withoutFormula(chart);
  const home = findTable(tables, item.table);
  const group = (name: string): Field | string => {
    const found = findColumn(tables, home, name);
    if (!found) return `There is no column ${name}.`;
    return isDateType(found.type) ? { ...found.field, part: PARTS[item.period] ?? "month" } : found.field;
  };
  const number = (name: string): Field | string => {
    const found = findColumn(tables, home, name);
    if (!found) return `There is no column ${name}.`;
    return isNumberType(found.type) ? found.field : `${found.field.column} is not a number.`;
  };
  const measure = findMeasure(model, bare(item.value));
  const value = (): Field | string => {
    if (measure) return { dataset: measure.dataset, column: measure.name, measure: true };
    if (item.value.trim() === "" || (item.summary === "count" && !findColumn(tables, home, item.value))) {
      if (!home) return `There is no table ${item.table}.`;
      return item.summary === "count" || item.value.trim() === "" ? { dataset: home.id, column: "", fn: "count" } : `There is no column ${item.value}.`;
    }
    if (item.summary === "measure") return `There is no measure ${item.value}.`;
    const found = findColumn(tables, home, item.value);
    if (!found) return `There is no column ${item.value}.`;
    if (item.summary === "count") return { dataset: found.field.dataset, column: "", fn: "count" };
    if (item.summary !== "distinct" && !isNumberType(found.type)) return `${found.field.column} is not a number, so it has no ${item.summary}.`;
    return { ...found.field, fn: item.summary };
  };

  const wells: Partial<Record<Well, Field[]>> = {};
  const errors: string[] = [];
  const put = (well: Well, field: Field | string) => {
    if (typeof field === "string") errors.push(field);
    else wells[well] = [...(wells[well] ?? []), field];
  };
  const optional = (well: Well, name: string) => name.trim() !== "" && put(well, group(name));
  const options: Visual["options"] = {};
  const kind: VisualKind = item.kind;
  const target = findMeasure(model, bare(item.goal));
  // A measure with only a number is the same as the number.
  const goalText = target && Number.isFinite(Number(target.formula)) ? target.formula : item.goal;
  const goal = goalText.trim() === "" ? NaN : Number(goalText.replace(/,/g, ""));
  if (Number.isFinite(goal) && ["kpi", "line", "area", "column", "bar"].includes(kind)) options.goal = goal;
  switch (item.kind) {
    case "card":
      put("values", value());
      break;
    case "kpi": {
      put("values", value());
      const trend = item.group.trim() === "" ? null : group(item.group);
      // A trend needs a date. A KPI without a trend is correct too.
      if (trend && typeof trend !== "string" && trend.part) wells.trend = [trend];
      if (target && options.goal == null) wells.goal = [{ dataset: target.dataset, column: target.name, measure: true }];
      break;
    }
    case "scatter":
      put("x", number(item.group));
      put("y", number(item.value));
      options.trendline = true;
      break;
    case "histogram":
      put("field", number(item.value.trim() || item.group));
      break;
    case "boxplot":
      optional("axis", item.group);
      put("field", number(item.value));
      break;
    case "table":
      optional("values", item.group);
      optional("values", item.second_group);
      put("values", value());
      break;
    case "matrix":
      put("rows", group(item.group));
      optional("columns", item.second_group);
      put("values", value());
      break;
    case "heatmap":
      put("axis", group(item.group));
      put("legend", group(item.second_group));
      put("values", value());
      break;
    default:
      put("axis", group(item.group));
      if (item.kind !== "donut") optional("legend", item.second_group);
      put("values", value());
  }
  if (errors.length > 0) return [...new Set(errors)].join(" ");
  return { ...newVisual(kind, 0, 0), wells, options, title: item.title.trim() || null };
}

/** The question that checks a visual. A histogram has its own query, so this asks for the range. */
function checkQuestion(visual: Visual): Question | null {
  const field = visual.wells.field?.[0];
  if (visual.kind === "histogram" && field) return { groups: [], values: [{ ...field, fn: "min" }], filters: [] };
  return questionOf(visual, visual.filters);
}

/**
 * Checks each item of a plan with the engine (spec 11.21): the steps one after the other, then the
 * measures and the charts on the result. An item with an error stays in the list with its error.
 */
export async function checkPlan(plan: AiPlan, project: Project, engine: Engine): Promise<CheckedPlan> {
  const recipes: Recipes = { ...project.recipes };
  let tables = project.tables;
  const checked: CheckedTable[] = project.tables.map((t) => ({ id: t.id, name: t.name, items: [] }));
  for (const item of plan.cleaning) {
    const table = findTable(tables, item.table);
    const target = checked.find((c) => c.id === table?.id);
    if (!table || !target) {
      checked[0]?.items.push({ ...failed(item, `There is no table ${item.table}.`), rows: null });
      continue;
    }
    const step = item.step ?? toStep(item, table, project.profiles[table.id] ?? null);
    if (typeof step === "string") {
      target.items.push({ ...failed(item, step), rows: null });
      continue;
    }
    const recipe = recipes[table.id];
    const steps = [...recipe.steps, step];
    try {
      if (recipe.steps.some((s) => JSON.stringify(s) === JSON.stringify(step))) throw new Error("The table already has this step.");
      const result = await engine.rows(table.id, steps, recipe.versionId);
      if (result.total_rows === 0) throw new Error("The step removes all rows.");
      recipes[table.id] = { ...recipe, steps, added: [...(recipe.added ?? []), step] };
      tables = tables.map((t) => (t.id === table.id ? { ...t, columns: result.columns } : t));
      target.items.push({ text: describe(step), reason: item.reason, value: step, error: null, source: item, rows: result.total_rows });
    } catch (error) {
      target.items.push({ text: describe(step), reason: item.reason, value: null, error: message(error), source: item, rows: null });
    }
  }

  let { model } = project;
  const measures: Checked<ModelMeasure>[] = [];
  for (const item of plan.measures) {
    const name = bare(item.name);
    const formula = item.formula.trim().replace(/^=/, "");
    const measure: ModelMeasure = {
      name: freeMeasure(name, formula, model, tables),
      formula,
      dataset: homeOf(formula, tables, findTable(tables, item.table)?.id ?? tables[0].id),
      ...(item.percent ? { format: { ...AUTO, style: "percent" as const } } : {}),
    };
    const text = `${measure.name} = ${formula}`;
    try {
      const next = withMeasures(model, [measure]);
      await engine.answer({ groups: [], values: [{ dataset: measure.dataset, column: measure.name, measure: true }], filters: [] }, tables, next, recipes);
      model = next;
      measures.push({ text, reason: item.reason, value: measure, error: null, source: item });
    } catch (error) {
      measures.push({ text, reason: item.reason, value: null, error: message(error), source: item });
    }
  }

  const pages: CheckedPage[] = [];
  const seen = new Set<string>();
  for (const page of plan.pages) {
    const charts: Checked<Visual>[] = [];
    for (const item of page.charts) {
      const { reason } = item;
      // A measure can have another name than in the plan.
      const renamed = plan.measures.findIndex((m) => equal(bare(m.name), bare(item.value)));
      const visual = toVisual({ ...item, value: measures[renamed]?.value?.name ?? item.value }, tables, model);
      const fail = (error: string) => charts.push({ text: item.title, reason, value: null, error, source: item });
      if (typeof visual === "string") {
        fail(visual);
        continue;
      }
      const total = goalOfAllPeriods(visual);
      if (total) {
        const measure = { ...total, name: freeMeasure(`${visual.title ?? "KPI"} (goal)`, total.formula, model, tables) };
        model = withMeasures(model, [measure]);
        measures.push({ text: `${measure.name} = ${measure.formula}`, reason: "The goal of each period, for all periods of the data.", value: measure, error: null, source: item });
        visual.wells.goal = [{ dataset: measure.dataset, column: measure.name, measure: true }];
        delete visual.options.goal;
      }
      const key = JSON.stringify([visual.kind, visual.wells]);
      const question = checkQuestion(visual);
      if (seen.has(key) || !question) {
        fail(question ? "The dashboard already has this chart." : "The chart has no data.");
        continue;
      }
      try {
        const { rows } = await engine.answer(question, tables, model, recipes);
        if (rows.length === 0 || rows.every((r) => r[r.length - 1] === null)) throw new Error("The chart has no data.");
        seen.add(key);
        charts.push({ text: item.title, reason, value: withTop(visual, rows.length), error: null, source: item });
      } catch (error) {
        fail(message(error));
      }
    }
    const filters = page.filters.flatMap((name): PageFilter[] => {
      const found = findColumn(tables, undefined, name);
      return found ? [{ field: found.field, date: isDateType(found.type) }] : [];
    });
    pages.push({ name: page.name.trim() || `Page ${pages.length + 1}`, filters: filters.slice(0, 3), charts });
  }
  return { summary: plan.summary, tables: checked, measures, pages, after: { tables, recipes, model } };
}

/** A correction that the app cannot make. */
function failed(item: PlanStep, error: string): Checked<Step> {
  return { text: `${item.action.replace(/_/g, " ")}: ${item.column}`, reason: item.reason, value: null, error, source: item };
}

/** The plan without one item. The other items need a new check, because they can use it. */
export function without(plan: AiPlan, item: Item): AiPlan {
  return {
    ...plan,
    cleaning: plan.cleaning.filter((i) => i !== item),
    measures: plan.measures.filter((i) => i !== item),
    pages: plan.pages.map((p) => ({ ...p, charts: p.charts.filter((i) => i !== item) })),
  };
}

/** The formula for the goal of a total. A goal of 100 for each month is 1,200 for a year. */
function goalOfAllPeriods({ kind, wells, options }: Visual): Omit<ModelMeasure, "name"> | null {
  const [trend, value] = [wells.trend?.[0], wells.values?.[0]];
  if (kind !== "kpi" || options.goal == null || !trend?.part || !["sum", "count"].includes(value?.fn ?? "")) return null;
  if (!["year", "quarter", "month", "week", "day"].includes(trend.part)) return null;
  const date = columnRef(trend.column);
  return { dataset: trend.dataset, formula: `${options.goal} * (DATEDIFF(MIN(${date}), MAX(${date}), ${trend.part.toUpperCase()}) + 1)` };
}

/** A name that no column and no other measure has. */
function freeMeasure(name: string, formula: string, model: ModelDoc, tables: Table[]): string {
  const used = (text: string) => tables.some((t) => t.columns.some((c) => equal(c.name, text))) || model.measures.some((m) => equal(m.name, text) && m.formula !== formula);
  let result = name || "Measure";
  for (let n = 2; used(result); n++) result = `${name || "Measure"} ${n}`;
  return result;
}

/** Keeps the largest groups of a chart with too many bars, and says it in the title. */
function withTop(visual: Visual, groups: number): Visual {
  const axis = visual.wells.axis?.[0];
  if (!axis || axis.part || visual.wells.legend?.length || !["bar", "column", "donut"].includes(visual.kind) || groups <= MAX_BARS) return visual;
  const { dataset, column } = axis;
  const top: Filter = { id: newId(), field: { dataset, column }, mode: "top", values: [], condition: "equals", value: "", value2: "", count: MAX_BARS };
  return { ...visual, filters: [top], title: `${visual.title || autoTitle(visual)} (top ${MAX_BARS})` };
}

/** The errors of a checked plan, for a second attempt of the model. */
export function errorsOf(plan: CheckedPlan): string[] {
  const items = [...plan.tables.flatMap((t) => t.items), ...plan.measures, ...plan.pages.flatMap((p) => p.charts)];
  return items.flatMap((i) => (i.error ? [`${i.text}: ${i.error}`] : []));
}

export const chartsOf = (plan: CheckedPlan): Visual[] => plan.pages.flatMap((p) => p.charts.flatMap((c) => c.value ?? []));

const [WIDTH, MARGIN, GAP] = [1280, 20, 20];

/** Puts the charts of a page in rows: the title and the filters, the numbers, then the charts (spec 11.21). */
export function arrange(name: string, filters: PageFilter[], charts: Visual[]): Page {
  const inner = WIDTH - 2 * MARGIN;
  let right = WIDTH - MARGIN;
  const slicers = [...filters].reverse().map(({ field, date }): Visual => {
    const w = date ? 290 : 190;
    right -= w + 10;
    return { ...newVisual("slicer", right + 10, 10), w, h: 70, wells: { field: [field] }, options: date ? {} : { slicer: "dropdown" } };
  });
  const row = (list: Visual[], y: number, h: number): Visual[] => {
    // Whole tens fit the grid of the page.
    const w = Math.floor((inner - GAP * (list.length - 1)) / list.length / 10) * 10;
    return list.map((v, i) => ({ ...v, x: MARGIN + i * (w + GAP), y, w, h }));
  };
  const title: Visual = { ...newVisual("text", MARGIN, 10), w: right - MARGIN, h: 60, text: name, options: { fontSize: 26, background: false } };
  const numbers = charts.filter((v) => v.kind === "card" || v.kind === "kpi");
  const others = charts.filter((v) => !numbers.includes(v));
  const visuals = [title, ...slicers];
  let y = 90;
  for (let i = 0; i < numbers.length; i += 4) {
    const part = numbers.slice(i, i + 4);
    const height = part.some((v) => v.kind === "kpi") ? 150 : 110;
    visuals.push(...row(part, y, height));
    y += height + GAP;
  }
  // Rows of two charts are easy to read. An odd first chart gets the full width.
  const rows: Visual[][] = others.length % 2 === 1 ? [others.slice(0, 1)] : [];
  for (let i = others.length % 2; i < others.length; i += 2) rows.push(others.slice(i, i + 2));
  const free = 720 - MARGIN - y - GAP * (rows.length - 1);
  const height = Math.max(240, Math.floor(free / Math.max(1, rows.length) / 10) * 10);
  for (const part of rows) {
    visuals.push(...row(part, y, height));
    y += height + GAP;
  }
  return { id: newId(), name, width: WIDTH, height: Math.max(720, y), filters: [], visuals };
}
