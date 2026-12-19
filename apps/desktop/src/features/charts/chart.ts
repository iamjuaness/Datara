import type { PageRequest, Step } from "../datasets/api";
import type { AggregateFunction } from "../datasets/steps";

// Keep in sync with spec 11.13.
export const CHART_KINDS = { bar: "Bar", line: "Line", scatter: "Scatter", pie: "Pie" } as const;
export type ChartKind = keyof typeof CHART_KINDS;

/** What a chart shows. `y: null` with `count` counts the rows. A scatter chart ignores `aggregation`. */
export type ChartSpec = {
  kind: ChartKind;
  x: string;
  y: string | null;
  aggregation: AggregateFunction;
};

/** The largest number of categories, points and sample rows of each kind (spec 11.13). */
export const CHART_LIMITS: Record<ChartKind, number> = { bar: 50, pie: 50, line: 1000, scatter: 5000 };

/** The name of the measure column after the aggregate step. */
export function measureName(spec: ChartSpec): string {
  return spec.aggregation === "count" || spec.y === null ? "count" : `${spec.y}_${spec.aggregation}`;
}

/** The page request that reads the data of a chart: the recipe, then an aggregate or a select step. */
export function chartRequest(spec: ChartSpec, recipe: Step[], versionId: string | null): PageRequest {
  const base = { offset: 0, limit: CHART_LIMITS[spec.kind], search: null, versionId };
  if (spec.kind === "scatter") {
    // shortcut: the sample is the first rows, not a random sample. Use a random sample if users see bias.
    const steps: Step[] = [...recipe, { op: "select", columns: [spec.x, spec.y ?? spec.x] }];
    return { ...base, sortColumn: null, sortDescending: false, steps };
  }
  const count = spec.aggregation === "count" || spec.y === null;
  const aggregate: Step = {
    op: "aggregate",
    by: [spec.x],
    aggregations: [count ? { function: "count" } : { function: spec.aggregation, column: spec.y }],
  };
  const line = spec.kind === "line";
  return {
    ...base,
    sortColumn: line ? spec.x : measureName(spec),
    sortDescending: !line,
    steps: [...recipe, aggregate],
  };
}

/** The ECharts option of a chart. `rows` are [x, measure] pairs as the preview gives them. */
export function chartOption(spec: ChartSpec, rows: (string | null)[][], colors: { text: string; accent: string }) {
  const label = (value: string | null) => value ?? "(null)";
  const number = (value: string | null) => (value === null ? null : Number(value));
  const axis = { axisLabel: { color: colors.text }, nameTextStyle: { color: colors.text } };
  const common = { animation: false, color: [colors.accent], tooltip: {}, textStyle: { color: colors.text } };
  if (spec.kind === "pie") {
    return {
      ...common,
      color: undefined,
      series: [{ type: "pie", data: rows.map(([x, y]) => ({ name: label(x), value: number(y) })) }],
    };
  }
  if (spec.kind === "scatter") {
    return {
      ...common,
      xAxis: { ...axis, type: "value", name: spec.x, scale: true },
      yAxis: { ...axis, type: "value", name: spec.y ?? spec.x, scale: true },
      series: [{ type: "scatter", symbolSize: 4, data: rows.map(([x, y]) => [number(x), number(y)]) }],
    };
  }
  return {
    ...common,
    xAxis: { ...axis, type: "category", name: spec.x, data: rows.map(([x]) => label(x)) },
    yAxis: { ...axis, type: "value", name: measureName(spec) },
    series: [{ type: spec.kind, data: rows.map(([, y]) => number(y)) }],
  };
}

/** The theme colors that a canvas needs as values. */
export function themeColors() {
  const style = getComputedStyle(document.documentElement);
  return {
    text: style.getPropertyValue("--color-text-muted").trim() || "#9aa3b2",
    accent: style.getPropertyValue("--color-accent").trim() || "#2f6fd0",
  };
}
