import { z } from "zod";
import { conditionSchema, functionSchema } from "../datasets/api";
import { formatSchema } from "../model/doc";

/** The parts of a date that a chart can group by. */
export const DATE_PARTS = {
  year: "Year",
  quarter: "Quarter",
  month: "Month",
  week: "Week",
  day: "Day",
  monthName: "Month of the year",
  weekday: "Day of the week",
  hour: "Hour",
} as const;
export type DatePart = keyof typeof DATE_PARTS;

/** Calculations on the result of a visual, like the quick measures of Power BI. */
export const CALCS = {
  percent: "Percent of total",
  running: "Running total",
  change: "Change from the previous",
  growth: "Percent change from the previous",
  yearChange: "Change from the year before",
  yearGrowth: "Percent change from the year before",
  rank: "Rank",
} as const;

export const fieldSchema = z.object({
  /** The table of the column, or the table that shows the measure. */
  dataset: z.string(),
  /** The name of the column or of the measure. An empty name with `count` counts the rows. */
  column: z.string(),
  measure: z.boolean().optional(),
  part: z.enum(Object.keys(DATE_PARTS) as [DatePart, ...DatePart[]]).optional(),
  fn: functionSchema.optional(),
  calc: z.enum(Object.keys(CALCS) as [keyof typeof CALCS, ...(keyof typeof CALCS)[]]).optional(),
  /** Another name for this visual. */
  label: z.string().optional(),
});
export type Field = z.infer<typeof fieldSchema>;

export const filterSchema = z.object({
  id: z.string(),
  field: fieldSchema,
  /** `list` keeps the values. `rule` compares. `top` keeps the largest groups of the visual. */
  mode: z.enum(["list", "rule", "top"]),
  values: z.array(z.string().nullable()).default([]),
  condition: conditionSchema.default("equals"),
  value: z.string().default(""),
  /** The second rule. The two rules must be true. */
  condition2: conditionSchema.optional(),
  value2: z.string().default(""),
  count: z.number().default(10),
});
export type Filter = z.infer<typeof filterSchema>;

export const VISUAL_KINDS = [
  "column",
  "bar",
  "line",
  "area",
  "combo",
  "pie",
  "donut",
  "treemap",
  "funnel",
  "scatter",
  "histogram",
  "boxplot",
  "heatmap",
  "map",
  "gauge",
  "card",
  "kpi",
  "table",
  "matrix",
  "slicer",
  "text",
  "insights",
] as const;
export type VisualKind = (typeof VISUAL_KINDS)[number];

export const WELLS = {
  axis: "Axis",
  legend: "Legend",
  values: "Values",
  line: "Line values",
  x: "X axis",
  y: "Y axis",
  size: "Size",
  details: "Details",
  goal: "Goal",
  trend: "Trend axis",
  rows: "Rows",
  columns: "Columns",
  field: "Field",
  location: "Country",
  lat: "Latitude",
  lon: "Longitude",
} as const;
export type Well = keyof typeof WELLS;

/** The format options of a visual. Each visual uses some of them. */
export const optionsSchema = z.object({
  stack: z.enum(["none", "stack", "percent"]).optional(),
  sort: z.enum(["value", "name"]).optional(),
  ascending: z.boolean().optional(),
  labels: z.boolean().optional(),
  legend: z.enum(["top", "right", "bottom", "none"]).optional(),
  smooth: z.boolean().optional(),
  trendline: z.boolean().optional(),
  /** A constant goal: a line in a chart, the target of a gauge or of a KPI. */
  goal: z.number().nullable().optional(),
  goalLabel: z.string().optional(),
  /** `true` if a smaller value is better. */
  lowerIsBetter: z.boolean().optional(),
  max: z.number().nullable().optional(),
  bins: z.number().optional(),
  format: formatSchema.optional(),
  color: z.string().optional(),
  background: z.boolean().optional(),
  fontSize: z.number().optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  totals: z.boolean().optional(),
  /** The totals of each group of a matrix, which the user can close. */
  subtotals: z.boolean().optional(),
  /** Bars behind the numbers of a table. */
  bars: z.boolean().optional(),
  slicer: z.enum(["list", "dropdown", "range"]).optional(),
  single: z.boolean().optional(),
  /** The period that a KPI or a chart compares with. */
  compare: z.enum(["previous", "year"]).optional(),
  /** A limit for the value. Datara warns when the value is on the wrong side. */
  alert: z.object({ when: z.enum(["above", "below"]), value: z.number() }).optional(),
});
export type Options = z.infer<typeof optionsSchema>;

/** One open level of a hierarchy. Without a value, the level shows the groups of all the marks. */
const levelSchema = z.object({ field: fieldSchema, value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional() });
export type Level = z.infer<typeof levelSchema>;

export const visualSchema = z.object({
  id: z.string(),
  kind: z.enum(VISUAL_KINDS),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  /** An empty title shows the automatic title. `null` hides it. */
  title: z.string().nullable().default(""),
  wells: z.partialRecord(z.enum(Object.keys(WELLS) as [Well, ...Well[]]), z.array(fieldSchema)).default({}),
  filters: z.array(filterSchema).default([]),
  options: optionsSchema.default({}),
  text: z.string().default(""),
  /** The selection of a slicer. */
  selection: filterSchema.nullable().default(null),
  /** The levels of the axis that the user opened, the first field first. */
  drill: z.array(levelSchema).optional(),
});
export type Visual = z.infer<typeof visualSchema>;

export const pageSchema = z.object({
  id: z.string(),
  name: z.string(),
  width: z.number().default(1280),
  height: z.number().default(720),
  filters: z.array(filterSchema).default([]),
  visuals: z.array(visualSchema).default([]),
});
export type Page = z.infer<typeof pageSchema>;

/** What the cover and the last pages of an exported report tell the reader. */
const aboutSchema = z.object({
  /** An empty title shows the name of the project. */
  title: z.string().default(""),
  author: z.string().default(""),
  conclusions: z.string().default(""),
  limits: z.string().default(""),
  cover: z.boolean().default(true),
  /** The pages with the method, the sources, the dictionary and the limits. */
  annex: z.boolean().default(true),
  /** The annex also has the journal of the project. */
  journal: z.boolean().default(false),
});
export type About = z.infer<typeof aboutSchema>;

/** The report of a project (spec 11.20): pages with visuals. */
export const reportSchema = z.object({
  version: z.literal(1),
  pages: z.array(pageSchema).min(1),
  filters: z.array(filterSchema).default([]),
  palette: z.string().default("datara"),
  about: aboutSchema.prefault({}),
});
export type ReportDoc = z.infer<typeof reportSchema>;

export function newId(): string {
  return crypto.randomUUID();
}

export function newPage(name: string): Page {
  return { id: newId(), name, width: 1280, height: 720, filters: [], visuals: [] };
}

export function emptyReport(): ReportDoc {
  return reportSchema.parse({ version: 1, pages: [newPage("Page 1")] });
}
