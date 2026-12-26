import { FUNCTIONS } from "../datasets/steps";
import { columnRef, findMeasure, type Format, type ModelDoc, type Table } from "../model/doc";
import { DATE_PARTS, newId, type Field, type Filter, type Options, type Visual, type VisualKind, type Well } from "./doc";
import { AUTO } from "./format";
import { isDateType, isNumberType, type Question } from "./query";

type WellSpec = { well: Well; max: number; /** `true` for a well of numbers. */ value?: boolean };

const AXIS_CHART: WellSpec[] = [
  { well: "axis", max: 1 },
  { well: "legend", max: 1 },
  { well: "values", max: 8, value: true },
];
const PART_CHART: WellSpec[] = [
  { well: "axis", max: 1 },
  { well: "values", max: 1, value: true },
];

/** The field wells of each visual. */
export const VISUAL_WELLS: Record<VisualKind, WellSpec[]> = {
  column: AXIS_CHART,
  bar: AXIS_CHART,
  line: AXIS_CHART,
  area: AXIS_CHART,
  combo: [
    { well: "axis", max: 1 },
    { well: "values", max: 4, value: true },
    { well: "line", max: 4, value: true },
  ],
  pie: PART_CHART,
  donut: PART_CHART,
  treemap: PART_CHART,
  funnel: PART_CHART,
  scatter: [
    { well: "x", max: 1, value: true },
    { well: "y", max: 1, value: true },
    { well: "details", max: 1 },
    { well: "legend", max: 1 },
    { well: "size", max: 1, value: true },
  ],
  histogram: [{ well: "field", max: 1 }],
  boxplot: [
    { well: "axis", max: 1 },
    { well: "field", max: 1 },
  ],
  heatmap: [
    { well: "axis", max: 1 },
    { well: "legend", max: 1 },
    { well: "values", max: 1, value: true },
  ],
  gauge: [
    { well: "values", max: 1, value: true },
    { well: "goal", max: 1, value: true },
  ],
  card: [{ well: "values", max: 6, value: true }],
  kpi: [
    { well: "values", max: 1, value: true },
    { well: "goal", max: 1, value: true },
    { well: "trend", max: 1 },
  ],
  table: [{ well: "values", max: 30, value: true }],
  matrix: [
    { well: "rows", max: 4 },
    { well: "columns", max: 1 },
    { well: "values", max: 4, value: true },
  ],
  slicer: [{ well: "field", max: 1 }],
  text: [],
  insights: [
    { well: "values", max: 1, value: true },
    { well: "axis", max: 1 },
  ],
};

/** The name of each visual. */
export const VISUAL_NAMES: Record<VisualKind, string> = {
  column: "Column chart",
  bar: "Bar chart",
  line: "Line chart",
  area: "Area chart",
  combo: "Column and line chart",
  pie: "Pie chart",
  donut: "Donut chart",
  treemap: "Treemap",
  funnel: "Funnel",
  scatter: "Scatter chart",
  histogram: "Histogram",
  boxplot: "Box plot",
  heatmap: "Heatmap",
  gauge: "Gauge",
  card: "Card",
  kpi: "KPI with a goal",
  table: "Table",
  matrix: "Matrix",
  slicer: "Slicer",
  text: "Text box",
  insights: "Smart narrative",
};

export function fieldType(field: Field, tables: Table[]): string {
  return tables.find((t) => t.id === field.dataset)?.columns.find((c) => c.name === field.column)?.data_type ?? "String";
}

/** The name of a field in a visual, for example `Sum of sales` or `date (Month)`. */
export function fieldLabel(field: Field): string {
  if (field.label) return field.label;
  if (field.measure) return field.column;
  if (field.fn === "count") return "Count of rows";
  if (field.fn === "distinct") return `Count of different ${field.column}`;
  if (field.fn && field.fn !== "measure") return `${FUNCTIONS[field.fn]} of ${field.column}`;
  return field.part ? `${field.column} (${DATE_PARTS[field.part]})` : field.column;
}

/** The number format of a value: the visual, then the measure, then an automatic format. */
export function fieldFormat(field: Field, model: ModelDoc, options: Options = {}): Format {
  if (field.calc === "percent" || field.calc === "growth") return { ...AUTO, style: "percent" };
  if (options.format && options.format.style !== "auto") return options.format;
  const own = field.measure ? findMeasure(model, field.column)?.format : undefined;
  const base = own ?? options.format ?? AUTO;
  return options.format ? { ...base, short: options.format.short, decimals: options.format.decimals ?? base.decimals } : base;
}

/** `true` for the name of a key, for example `order_id`, `Zip` or `PassengerId`. A sum of keys has no meaning. */
export function isKey(name: string): boolean {
  return /(^|[\s_-])(id|code|key|zip|codigo|código)$/i.test(name) || /[a-z](Id|ID|Code|Key)$/.test(name);
}

/** `true` for a column that a model of Datara made. A new model must not learn from the answers of an old one. */
export function isPrediction(name: string): boolean {
  return /^(prediction|prediction_confidence|unusual|unusual_score)$/.test(name);
}

/** A column or a measure in the form that a well needs: with a summary, with a date part, or as it is. */
export function fieldFor(spec: WellSpec, kind: VisualKind, field: Field, tables: Table[]): Field {
  const base: Field = { dataset: field.dataset, column: field.column };
  if (field.measure) return { ...base, measure: true, label: field.label };
  const type = fieldType(field, tables);
  if (spec.value) {
    if (field.fn) return { ...base, fn: field.fn, label: field.label, calc: field.calc };
    // A table shows texts and dates as they are.
    if (kind === "table" && (!isNumberType(type) || isKey(field.column))) return base;
    if (kind === "scatter" && spec.well !== "size") return base;
    return { ...base, fn: isNumberType(type) && !isKey(field.column) ? "sum" : "distinct" };
  }
  const grouped = isDateType(type) && kind !== "slicer" && kind !== "histogram" && spec.well !== "field";
  return grouped ? { ...base, part: field.part ?? "month" } : base;
}

/** `true` if the well can hold the field. A measure is a number, so it is not a group. */
export function accepts(spec: WellSpec, field: Field): boolean {
  return spec.value === true || !field.measure;
}

/** Puts a field in a well. A full well with one place replaces its field. */
export function addField(visual: Visual, well: Well, field: Field, tables: Table[], index?: number): Visual {
  const spec = VISUAL_WELLS[visual.kind].find((w) => w.well === well);
  if (!spec || !accepts(spec, field)) return visual;
  const next = fieldFor(spec, visual.kind, field, tables);
  const current = visual.wells[well] ?? [];
  const list = current.filter((f) => JSON.stringify(f) !== JSON.stringify(next));
  if (spec.max === 1) return { ...visual, wells: { ...visual.wells, [well]: [next] } };
  if (list.length >= spec.max) return visual;
  list.splice(index ?? list.length, 0, next);
  return { ...visual, wells: { ...visual.wells, [well]: list } };
}

/** The best well for a field that the user selects in the Data pane. */
export function defaultWell(visual: Visual, field: Field, tables: Table[]): Well | null {
  const specs = VISUAL_WELLS[visual.kind];
  const number = field.measure || (isNumberType(fieldType(field, tables)) && !isKey(field.column));
  const fits = (s: WellSpec) => accepts(s, field) && (visual.wells[s.well]?.length ?? 0) < s.max;
  const best = specs.find((s) => fits(s) && (s.value === true) === number) ?? specs.find(fits) ?? specs.find((s) => accepts(s, field));
  return best?.well ?? null;
}

/** The visual that shows a field best when the page has no selected visual. */
export function defaultKind(field: Field, tables: Table[]): VisualKind {
  if (field.measure) return "card";
  const type = fieldType(field, tables);
  return isNumberType(type) && !isKey(field.column) ? "card" : isDateType(type) ? "line" : "table";
}

const SIZES: Partial<Record<VisualKind, [number, number]>> = {
  card: [220, 110],
  kpi: [280, 170],
  gauge: [280, 200],
  slicer: [200, 220],
  text: [420, 70],
  insights: [420, 160],
  table: [480, 280],
  matrix: [520, 300],
};

const sizeOf = (kind: VisualKind) => SIZES[kind] ?? [440, 280];

export function newVisual(kind: VisualKind, x: number, y: number): Visual {
  const [w, h] = sizeOf(kind);
  return { id: newId(), kind, x, y, w, h, title: "", wells: {}, filters: [], options: {}, text: "", selection: null };
}

/** Changes the kind of a visual and keeps the fields that the new kind can show. */
export function convert(visual: Visual, kind: VisualKind, tables: Table[]): Visual {
  let next: Visual = { ...visual, kind, wells: {}, selection: null };
  // A visual that the user did not resize gets the size of its new kind.
  const [w, h] = sizeOf(visual.kind);
  if (visual.w === w && visual.h === h) [next.w, next.h] = sizeOf(kind);
  const fields = VISUAL_WELLS[visual.kind].flatMap((s) => (visual.wells[s.well] ?? []).map((field) => ({ field, value: s.value === true })));
  for (const { field, value } of fields) {
    const same = VISUAL_WELLS[kind].filter((s) => (s.value === true) === value || kind === "table");
    const spec = [...same, ...VISUAL_WELLS[kind]].find((s) => accepts(s, field) && (next.wells[s.well]?.length ?? 0) < s.max);
    // A summary stays in a well of values only. A group does not become a number.
    if (spec && (value || !spec.value || kind === "table")) next = addField(next, spec.well, field, tables);
  }
  return next;
}

const well = (visual: Visual, name: Well): Field[] => visual.wells[name] ?? [];

/** `true` for a field of a table that makes rows and not a summary. */
export function isGroup(field: Field): boolean {
  return !field.measure && field.fn === undefined;
}

/** The main question of a visual. `null` if the visual needs more fields. */
export function questionOf(visual: Visual, filters: Filter[]): Question | null {
  const axis = well(visual, "axis");
  const values = well(visual, "values");
  const legend = well(visual, "legend");
  const field = well(visual, "field");
  const ask = (groups: Field[], numbers: Field[]): Question | null =>
    groups.length + numbers.length > 0 ? { groups, values: numbers, filters, largestFirst: true } : null;
  switch (visual.kind) {
    case "column":
    case "bar":
    case "line":
    case "area":
      return values.length === 0 ? null : legend.length > 0 ? ask([...axis, ...legend], values.slice(0, 1)) : ask(axis, values);
    case "combo":
      return values.length + well(visual, "line").length === 0 ? null : ask(axis, [...values, ...well(visual, "line")]);
    case "pie":
    case "donut":
    case "treemap":
    case "funnel":
    case "insights":
      return values.length === 0 ? null : ask(axis, values);
    case "heatmap":
      return values.length === 0 || axis.length === 0 || legend.length === 0 ? null : ask([...axis, ...legend], values);
    case "scatter": {
      const [x, y] = [well(visual, "x")[0], well(visual, "y")[0]];
      if (!x || !y) return null;
      const details = well(visual, "details");
      if (details.length === 0 && isGroup(x) && isGroup(y)) return { groups: [x, y, ...legend], values: [], filters, sample: 3000 };
      const total = (f: Field): Field => (isGroup(f) ? { ...f, fn: "sum" } : f);
      return ask([...details, ...legend], [total(x), total(y), ...well(visual, "size")]);
    }
    case "boxplot":
      return field.length === 0 ? null : ask(axis, (["min", "q1", "median", "q3", "max"] as const).map((fn) => ({ ...field[0], fn })));
    case "gauge":
      return values.length === 0 ? null : ask([], [...values, ...well(visual, "goal")]);
    case "card":
      return values.length === 0 ? null : ask([], values);
    case "kpi":
      return values.length === 0 ? null : ask([], [...values, ...well(visual, "goal")]);
    case "table":
      return ask(values.filter(isGroup), values.filter((f) => !isGroup(f)));
    case "matrix":
      return values.length === 0 ? null : ask([...well(visual, "rows"), ...well(visual, "columns")], values);
    default:
      return null;
  }
}

/** The title that a visual shows without a title of the user. */
export function autoTitle(visual: Visual): string {
  const names = (list: Field[]) => list.map(fieldLabel).join(", ");
  const by = [...well(visual, "axis"), ...well(visual, "legend"), ...well(visual, "rows"), ...well(visual, "columns"), ...well(visual, "details")];
  switch (visual.kind) {
    case "text":
      return "";
    case "slicer":
    case "histogram":
      return names(well(visual, "field"));
    case "table":
      return "";
    case "scatter":
      return [well(visual, "y")[0], well(visual, "x")[0]].filter(Boolean).map((f) => fieldLabel(f as Field)).join(" and ");
    case "boxplot":
      return names(well(visual, "field")) + (by.length ? ` by ${names(by)}` : "");
    case "card":
    case "gauge":
    case "kpi":
      return names(well(visual, "values"));
    default: {
      const values = [...well(visual, "values"), ...well(visual, "line")];
      return values.length === 0 ? "" : names(values) + (by.length ? ` by ${names(by)}` : "");
    }
  }
}

/** The formula of a new measure that starts from a column. */
export function startFormula(field: Field | null): string {
  return field && !field.measure ? `SUM(${columnRef(field.column)})` : "";
}
