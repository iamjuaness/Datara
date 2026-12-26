import type { Theme } from "../../lib/theme";
import type { Format } from "../model/doc";
import type { DatePart, Field, Visual } from "./doc";
import { fieldLabel } from "./fields";
import { formatGroup, formatNumber, formatTick } from "./format";
import { COLORS, MAX_POINT_SERIES, MAX_SERIES } from "./palette";
import type { Cell } from "./query";

export type ChartInput = {
  visual: Visual;
  /** The rows of the visual in the order of the chart: the groups, then the values. */
  rows: Cell[][];
  groups: Field[];
  values: Field[];
  /** The number format of each value. */
  formats: Format[];
  theme: Theme;
  /** The marks that the user selected, as the values of the groups. The other marks lose their color. */
  selected: Cell[] | null;
  /** The value of the year before for a period. A chart without it does not compare. */
  yearBefore?: (period: Cell) => number | null;
};

export type Chart = {
  option: Record<string, unknown>;
  /** The values of the groups of a mark, for the cross filter. */
  pick: (seriesIndex: number, dataIndex: number) => Cell[] | null;
  /** What the chart does not show. */
  note: string | null;
};

const OTHER = "Other";

// The first draw of a field gives a color to each value. The value keeps it when a filter removes others.
const slots = new Map<string, Map<string, number>>();

function slot(field: Field, value: Cell): number {
  const key = `${field.dataset}\0${field.column}\0${field.part ?? ""}`;
  const known = slots.get(key) ?? new Map<string, number>();
  slots.set(key, known);
  const name = String(value);
  if (!known.has(name)) known.set(name, known.size);
  return known.get(name) ?? 0;
}

/** The colors of a list of values. Two values of one list get two colors. */
function colorsFor(field: Field, list: Cell[], series: string[]): string[] {
  const used = new Set<number>();
  return list.map((value) => {
    let index = slot(field, value) % series.length;
    for (let i = 0; used.has(index) && i < series.length; i++) index = (index + 1) % series.length;
    used.add(index);
    return series[index];
  });
}

export const additive = (field: Field) => !field.measure && !field.calc && (field.fn === "sum" || field.fn === "count");
const num = (cell: Cell | undefined): number | null => (typeof cell === "number" ? cell : null);

const STEP: Partial<Record<DatePart, (date: Date) => void>> = {
  year: (d) => d.setUTCFullYear(d.getUTCFullYear() + 1),
  quarter: (d) => d.setUTCMonth(d.getUTCMonth() + 3),
  month: (d) => d.setUTCMonth(d.getUTCMonth() + 1),
  week: (d) => d.setUTCDate(d.getUTCDate() + 7),
  day: (d) => d.setUTCDate(d.getUTCDate() + 1),
};

/** Adds the periods without rows, so a line does not hide a gap. The list must be in order. */
export function fillPeriods(list: Cell[], part: DatePart | undefined): Cell[] {
  const step = part && STEP[part];
  const known = list.filter((v): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v));
  if (!step || known.length < 2 || known.length !== list.length || known[0] > known[known.length - 1]) return list;
  const suffix = known[0].slice(10);
  const all = new Set<Cell>();
  const end = known[known.length - 1];
  for (const d = new Date(`${known[0].slice(0, 10)}T00:00:00Z`); all.size < 2000; step(d)) {
    const text = d.toISOString().slice(0, 10) + suffix;
    if (text > end) break;
    all.add(text);
  }
  return known.every((v) => all.has(v)) ? [...all] : list;
}

/** The slope and the start of the least squares line. */
export function trend(points: [number, number][]): { slope: number; start: number } | null {
  const n = points.length;
  if (n < 2) return null;
  const [mx, my] = [0, 1].map((i) => points.reduce((sum, p) => sum + p[i], 0) / n);
  const spread = points.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  if (spread === 0) return null;
  const slope = points.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / spread;
  return { slope, start: my - slope * mx };
}

/** Intervals with round ends for a histogram. */
export function intervals(min: number, max: number, count: number): { start: number; width: number; count: number } {
  const width = roundUp((max - min) / count) || 1;
  const start = Math.floor(min / width) * width;
  return { start, width, count: Math.floor((max - start) / width + 1e-9) + 1 };
}

/** A round number that is not smaller than the value, for the end of an axis. */
export function roundUp(value: number): number {
  if (value <= 0) return 0;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * power >= value * 0.9999) ?? 10;
  return step * power;
}

export function base(theme: Theme, visual: Visual, series: number) {
  const c = COLORS[theme];
  const place = visual.options.legend ?? "top";
  const legend = series > 1 && place !== "none";
  return {
    animationDuration: 250,
    textStyle: { fontFamily: '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif', color: c.muted },
    tooltip: {
      confine: true,
      backgroundColor: c.surface,
      borderColor: c.axis,
      textStyle: { color: c.text, fontSize: 12 },
    },
    legend: {
      show: legend,
      type: "scroll",
      textStyle: { color: c.muted, fontSize: 11 },
      pageTextStyle: { color: c.muted },
      icon: "roundRect",
      itemWidth: 10,
      itemHeight: 10,
      ...(place === "right" ? { orient: "vertical", right: 0, top: "middle" } : place === "bottom" ? { bottom: 0, left: 0 } : { top: 0, left: 0 }),
    },
    grid: {
      left: 4,
      right: legend && place === "right" ? 120 : 14,
      top: legend && place === "top" ? 30 : 12,
      bottom: legend && place === "bottom" ? 28 : 4,
      outerBoundsMode: "same",
      outerBoundsContain: "axisLabel",
    },
  };
}

function valueAxis(theme: Theme, format: Format) {
  const c = COLORS[theme];
  return {
    type: "value",
    axisLabel: { color: c.muted, fontSize: 11, formatter: (v: number) => formatTick(v, format) },
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: c.grid } },
  };
}

function groupAxis(theme: Theme, labels: string[], wide = false) {
  const c = COLORS[theme];
  return {
    type: "category",
    data: labels,
    axisLabel: { color: c.muted, fontSize: 11, hideOverlap: true, ...(wide ? { interval: 0 } : {}), width: wide ? 130 : 90, overflow: "truncate" },
    axisLine: { lineStyle: { color: c.axis } },
    axisTick: { show: false },
  };
}

function goalLine(theme: Theme, visual: Visual, format: Format, horizontal: boolean) {
  const { goal, goalLabel } = visual.options;
  if (goal === null || goal === undefined) return undefined;
  const c = COLORS[theme];
  return {
    silent: true,
    symbol: "none",
    animation: false,
    lineStyle: { color: c.muted, width: 1.5, type: [6, 4] },
    label: {
      position: horizontal ? "end" : "insideEndTop",
      color: c.text,
      fontSize: 11,
      backgroundColor: c.surface,
      padding: [1, 3],
      formatter: () => `${goalLabel || "Goal"} ${formatNumber(goal, format)}`,
    },
    data: [horizontal ? { xAxis: goal } : { yAxis: goal }],
  };
}

/** Column, bar, line, area and combo charts. */
function axisChart(input: ChartInput): Chart {
  const { visual, rows, groups, values, formats, theme, selected } = input;
  const c = COLORS[theme];
  const { kind, options } = visual;
  const legend = groups.length > 1 ? groups[1] : null;
  const first = groups.length;
  const lineLike = kind === "line" || kind === "area";
  const horizontal = kind === "bar";
  const raw = groups.length === 0 ? [null] : [...new Set(rows.map((r) => r[0]))];
  const ascending = options.ascending ?? true;
  const categories = groups[0]?.part && options.sort !== "value" && ascending ? fillPeriods(raw, groups[0].part) : raw;
  const position = new Map(categories.map((v, i) => [v, i]));
  const labels = groups.length === 0 ? ["Total"] : categories.map((v) => formatGroup(v, groups[0].part));

  type Series = { name: string; data: (number | null)[]; color: string; key: Cell | undefined; format: Format; past?: boolean };
  let series: Series[];
  let note: string | null = null;
  if (legend) {
    const totals = new Map<Cell, number>();
    for (const row of rows) totals.set(row[1], (totals.get(row[1]) ?? 0) + Math.abs(num(row[2]) ?? 0));
    let shown = [...totals.keys()];
    const hidden = new Set<Cell>();
    if (shown.length > MAX_SERIES) {
      const fold = additive(values[0]);
      const ranked = [...totals].sort((a, b) => b[1] - a[1]).map(([key]) => key);
      const kept = new Set(ranked.slice(0, fold ? MAX_SERIES - 1 : MAX_SERIES));
      shown.filter((key) => !kept.has(key)).forEach((key) => hidden.add(key));
      shown = shown.filter((key) => kept.has(key));
      note = fold ? `${OTHER} has ${hidden.size} groups.` : `Shows the ${MAX_SERIES} largest groups of ${totals.size}.`;
    }
    const colors = colorsFor(legend, shown, c.series);
    series = shown.map((key, i) => ({
      name: formatGroup(key, legend.part),
      data: Array<number | null>(categories.length).fill(null),
      color: colors[i],
      key,
      format: formats[0],
    }));
    const other: Series = { name: OTHER, data: Array<number | null>(categories.length).fill(null), color: c.quiet, key: undefined, format: formats[0] };
    const index = new Map(shown.map((key, i) => [key, i]));
    for (const row of rows) {
      const at = position.get(row[0]) ?? 0;
      const target = index.has(row[1]) ? series[index.get(row[1]) ?? 0] : other;
      if (target === other && !additive(values[0])) continue;
      const value = num(row[2]);
      if (value !== null) target.data[at] = (target.data[at] ?? 0) + value;
    }
    if (hidden.size > 0 && additive(values[0])) series.push(other);
  } else {
    series = values.map((field, i) => {
      const data = Array<number | null>(categories.length).fill(null);
      for (const row of rows) data[position.get(groups.length ? row[0] : null) ?? 0] = num(row[first + i]);
      return {
        name: fieldLabel(field),
        data,
        color: values.length === 1 && options.color ? options.color : c.series[i % c.series.length],
        key: undefined,
        format: formats[i],
      };
    });
    const { yearBefore } = input;
    if (yearBefore) series.push({ name: "Year before", data: categories.map(yearBefore), color: c.muted, key: undefined, format: formats[0], past: true });
  }

  const stack = kind === "combo" ? "none" : (options.stack ?? (legend && kind !== "line" ? "stack" : "none"));
  const format = stack === "percent" ? { ...formats[0], style: "percent" as const, decimals: null } : formats[0];
  if (stack === "percent") {
    const sums = categories.map((_, i) => series.reduce((sum, s) => sum + Math.abs(s.data[i] ?? 0), 0));
    series = series.map((s) => ({ ...s, format, data: s.data.map((v, i) => (v === null || sums[i] === 0 ? null : v / sums[i])) }));
  }

  const columns = visual.wells.values?.length ?? 0;
  const largest = (list: Series[]) => Math.max(0, ...list.flatMap((s) => s.data.map((v) => Math.abs(v ?? 0))));
  // Two scales on one plot show a relation that is not in the data, so the line gets its own plot.
  const [bars, lines] = kind === "combo" ? [series.slice(0, columns), series.slice(columns)] : [series, []];
  const [top, low] = [largest(bars), largest(lines)];
  const split = bars.length > 0 && lines.length > 0 && (top > 8 * low || low > 8 * top);

  const matches = (key: Cell | undefined, at: number) =>
    !selected || ((selected[0] === undefined || selected[0] === categories[at]) && (selected[1] === undefined || selected[1] === key));
  const total = categories.map((_, i) => series.reduce((sum, s) => sum + (s.data[i] ?? 0), 0));
  const labelled = options.labels ?? false;
  const last = series.length - 1;
  const drawn = series.map((s, i) => {
    const isLine = lineLike || (kind === "combo" && i >= columns);
    const end = stack === "none" || i === last;
    // A thin bar with a large radius looks like a pill.
    const r = categories.length * series.length > 24 ? 2 : 4;
    const radius = horizontal ? [0, r, r, 0] : [r, r, 0, 0];
    return {
      name: s.name,
      type: isLine ? "line" : "bar",
      ...(split && i >= columns ? { xAxisIndex: 1, yAxisIndex: 1 } : {}),
      stack: stack === "none" ? undefined : "all",
      data: s.data.map((value, at) => (matches(s.key, at) ? value : { value, itemStyle: { color: c.quiet, opacity: 0.5 } })),
      itemStyle: { color: s.color, borderRadius: isLine || !end ? 0 : radius, borderColor: c.surface, borderWidth: isLine ? 2 : stack === "none" ? 0 : 1 },
      ...(isLine
        ? {
            lineStyle: { width: 2, color: s.color, ...(s.past ? { type: [6, 4] } : {}) },
            smooth: options.smooth ?? false,
            symbol: "circle",
            symbolSize: 8,
            showSymbol: categories.length <= 24,
            areaStyle: kind === "area" && !s.past ? { color: s.color, opacity: stack === "none" ? 0.12 : 0.35 } : undefined,
          }
        : { barMaxWidth: 36, barGap: "8%" }),
      label: {
        show: labelled && (stack === "none" || stack === "percent" || end),
        position: stack === "percent" ? "inside" : horizontal ? "right" : "top",
        color: stack === "percent" ? "#ffffff" : c.text,
        fontSize: 11,
        // The end of a stack shows the total of the stack.
        formatter: ({ dataIndex, value }: { dataIndex: number; value: number | null }) =>
          value === null ? "" : formatNumber(stack === "stack" ? total[dataIndex] : value, { ...s.format, short: true }),
      },
      labelLayout: { hideOverlap: true },
      tooltip: { valueFormatter: (v: unknown) => (typeof v === "number" ? formatNumber(v, s.format) : "–") },
      emphasis: { focus: series.length > 1 ? "series" : "none" },
      markLine: i === 0 ? goalLine(theme, visual, format, horizontal) : undefined,
    };
  });
  const trends = options.trendline
    ? series.filter((s) => !s.past).flatMap((s) => {
        const line = trend(s.data.flatMap((v, i): [number, number][] => (v === null ? [] : [[i, v]])));
        if (!line) return [];
        return [
          {
            name: `${s.name} (trend)`,
            type: "line",
            data: s.data.map((_, i) => line.start + line.slope * i),
            symbol: "none",
            silent: true,
            lineStyle: { width: 1.5, type: [6, 4], color: c.muted },
            itemStyle: { color: c.muted },
            tooltip: { valueFormatter: (v: unknown) => (typeof v === "number" ? formatNumber(v, s.format) : "–") },
          },
        ];
      })
    : [];

  const settings = base(theme, visual, series.length + trends.length);
  const highest = stack === "stack" ? Math.max(0, ...total) : Math.max(0, ...series.flatMap((s) => s.data.map((v) => v ?? 0)));
  const goal = options.goal ?? null;
  const numbers = { ...valueAxis(theme, format), ...(stack === "percent" ? { max: 1 } : goal !== null && goal > highest ? { max: roundUp(goal * 1.05) } : {}) };
  const names = groupAxis(theme, labels, horizontal);
  const option: Record<string, unknown> = {
    ...settings,
    // The label of the longest bar needs space at its end.
    ...(horizontal && labelled && !settings.legend.show ? { grid: { ...settings.grid, right: 44 } } : {}),
    tooltip: { ...settings.tooltip, trigger: "axis", axisPointer: { type: lineLike ? "line" : "shadow" } },
    xAxis: horizontal ? numbers : names,
    yAxis: horizontal ? { ...names, inverse: true } : numbers,
    series: [...drawn, ...trends],
  };
  if (split) {
    option.grid = [
      { ...settings.grid, bottom: "46%" },
      { ...settings.grid, top: "60%" },
    ];
    option.xAxis = [
      { ...names, gridIndex: 0, axisLabel: { show: false } },
      { ...names, gridIndex: 1 },
    ];
    option.yAxis = [
      { ...numbers, gridIndex: 0 },
      { ...valueAxis(theme, lines[0].format), gridIndex: 1, splitNumber: 3 },
    ];
    option.axisPointer = { link: [{ xAxisIndex: "all" }] };
  }
  return {
    option,
    note,
    pick: (s, d) => {
      const item = series[s];
      if (!item || groups.length === 0 || categories[d] === undefined) return null;
      if (legend && item.key === undefined) return null;
      return legend ? [categories[d], item.key as Cell] : [categories[d]];
    },
  };
}

/** Pie, donut, treemap and funnel: the parts of one total. */
function partChart(input: ChartInput): Chart {
  const { visual, rows, groups, values, formats, theme, selected } = input;
  const c = COLORS[theme];
  const { kind, options } = visual;
  const label = (row: Cell[]) => formatGroup(row[0], groups[0].part);
  // Without a group, each value is a part, for example the stages of a funnel.
  const parts = groups.length > 0 ? rows.map((row) => ({ key: row[0], name: label(row), value: num(row[1]) ?? 0 })) : values.map((field, i) => ({ key: undefined, name: fieldLabel(field), value: num(rows[0]?.[i]) ?? 0 }));
  let list: { key: Cell | undefined; name: string; value: number }[] = parts.filter((p) => p.value > 0);
  const max = kind === "treemap" || kind === "funnel" ? 40 : MAX_SERIES;
  let note: string | null = null;
  if (list.length > max) {
    const rest = list.slice(max - 1);
    list = list.slice(0, max - 1);
    if (additive(values[0])) {
      list.push({ key: undefined, name: OTHER, value: rest.reduce((sum, p) => sum + p.value, 0) });
      note = `${OTHER} has ${rest.length} groups.`;
    } else note = `Shows the ${max - 1} largest groups.`;
  }
  const colors = groups.length && kind !== "funnel" && kind !== "treemap" ? colorsFor(groups[0], list.map((p) => p.key ?? OTHER), c.series) : list.map(() => options.color ?? c.series[0]);
  // The stages of a funnel are parts of the first stage and not of their sum.
  const stages = groups.length === 0 && list.length > 1;
  const total = stages ? Math.max(...list.map((p) => p.value)) : list.reduce((sum, p) => sum + p.value, 0);
  const text = (value: number) => `${formatNumber(value, formats[0])} (${formatNumber(total ? value / total : 0, { ...formats[0], style: "percent", decimals: null })})`;
  const active = (key: Cell | undefined) => !selected || selected[0] === key;
  const data = list.map((p, i) => ({
    name: p.name,
    value: p.value,
    itemStyle: { color: !active(p.key) || p.name === OTHER ? c.quiet : colors[i], opacity: active(p.key) ? 1 : 0.5 },
  }));
  const settings = base(theme, visual, kind === "pie" || kind === "donut" ? data.length : 1);
  // One part keeps its name in the legend.
  const legend = options.legend !== "none";
  // Each stage of a funnel has its name beside it.
  settings.legend.show = legend && !stages;
  const side = options.legend ?? "right";
  const common = {
    data,
    itemStyle: { borderColor: c.surface, borderWidth: 2 },
    tooltip: { valueFormatter: (v: unknown) => (typeof v === "number" ? text(v) : "–") },
  };
  const shown = options.labels ?? true;
  const series =
    kind === "treemap"
      ? {
          ...common,
          type: "treemap",
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          left: 0,
          top: 0,
          width: "100%",
          height: "100%",
          itemStyle: { borderColor: c.surface, gapWidth: 2, borderWidth: 0 },
          label: { show: shown, color: "#ffffff", fontSize: 12, formatter: ({ name, value }: { name: string; value: number }) => `${name}\n${formatNumber(value, { ...formats[0], short: true })}` },
        }
      : kind === "funnel"
        ? {
            ...common,
            type: "funnel",
            sort: options.sort === "name" ? "none" : "descending",
            left: 10,
            width: "55%",
            top: 10,
            bottom: 10,
            gap: 2,
            // A very small stage stays visible.
            minSize: "2%",
            labelLine: { length: 12, lineStyle: { color: c.axis } },
            label: { show: shown, position: "right", color: c.text, formatter: ({ name, value }: { name: string; value: number }) => `${name}: ${formatNumber(value, { ...formats[0], short: true })}${stages ? ` (${formatNumber(value / total, { ...formats[0], style: "percent", decimals: null })})` : ""}` },
          }
        : {
            ...common,
            type: "pie",
            radius: kind === "donut" ? ["48%", "76%"] : "76%",
            center: legend && side === "right" ? ["38%", "50%"] : ["50%", "50%"],
            label: {
              show: shown,
              position: "outside",
              color: c.muted,
              fontSize: 11,
              formatter: ({ percent }: { percent: number }) => (percent >= 4 ? `${percent.toFixed(0)}%` : ""),
            },
            labelLine: { show: shown, length: 6, length2: 4 },
          };
  return {
    option: {
      ...settings,
      legend: { ...settings.legend, ...(side === "right" ? { orient: "vertical", right: 0, top: "middle", left: undefined, bottom: undefined } : {}) },
      tooltip: { ...settings.tooltip, trigger: "item" },
      series: [series],
    },
    note,
    // ECharts puts a root node before the nodes of a treemap.
    pick: (_, d) => {
      const part = list[kind === "treemap" ? d - 1 : d];
      return part && part.key !== undefined ? [part.key] : null;
    },
  };
}

function scatterChart(input: ChartInput): Chart {
  const { visual, rows, groups, values, formats, theme, selected } = input;
  const c = COLORS[theme];
  // Without details, the groups are the X and Y columns of each row.
  const raw = values.length === 0;
  const legendAt = raw ? 2 : visual.wells.details?.length ? 1 : 0;
  const legend = visual.wells.legend?.length ? groups[legendAt] : undefined;
  const details = !raw && visual.wells.details?.length ? groups[0] : undefined;
  const [xAt, yAt] = raw ? [0, 1] : [groups.length, groups.length + 1];
  const sizeAt = !raw && values.length > 2 ? groups.length + 2 : null;
  const [xField, yField] = raw ? groups : values;
  const [xFormat, yFormat] = raw ? [visual.options.format, visual.options.format] : formats;
  const keys = legend ? [...new Set(rows.map((r) => r[legendAt]))] : [undefined];
  const counts = new Map(keys.map((k) => [k, rows.filter((r) => !legend || r[legendAt] === k).length]));
  const shown = keys.length > MAX_POINT_SERIES ? [...keys].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0)).slice(0, MAX_POINT_SERIES) : keys;
  const colors = legend ? shown.map((_, i) => c.series[i]) : [visual.options.color ?? c.series[0]];
  const largest = sizeAt === null ? 0 : Math.max(...rows.map((r) => num(r[sizeAt]) ?? 0));
  const lists: Cell[][][] = [];
  const make = (key: Cell | undefined, list: Cell[][], color: string) => {
    const points = list.filter((r) => num(r[xAt]) !== null && num(r[yAt]) !== null);
    lists.push(points);
    return {
      type: "scatter",
      name: key === undefined ? fieldLabel(yField) : formatGroup(key, legend?.part),
      data: points.map((r) => ({
        name: details ? formatGroup(r[0], details.part) : "",
        value: [r[xAt], r[yAt]],
        symbolSize: sizeAt === null ? (rows.length > 500 ? 6 : 9) : 8 + 32 * Math.sqrt(Math.max(0, num(r[sizeAt]) ?? 0) / (largest || 1)),
        ...(selected && !(details ? selected[0] === r[0] : selected[0] === r[legendAt]) ? { itemStyle: { color: c.quiet } } : {}),
      })),
      itemStyle: { color, opacity: rows.length > 500 ? 0.55 : 0.8, borderColor: c.surface, borderWidth: rows.length > 500 ? 0 : 1 },
      large: false,
    };
  };
  const series: object[] = shown.map((key, i) => make(key, legend ? rows.filter((r) => r[legendAt] === key) : rows, colors[i]));
  const rest = legend ? rows.filter((r) => !shown.includes(r[legendAt])) : [];
  if (rest.length > 0) series.push(make(OTHER, rest, c.quiet));
  const line = visual.options.trendline ? trend(rows.flatMap((r): [number, number][] => (num(r[xAt]) === null || num(r[yAt]) === null ? [] : [[Number(r[xAt]), Number(r[yAt])]]))) : null;
  if (line) {
    const xs = rows.map((r) => num(r[xAt])).filter((v) => v !== null);
    const ends = [Math.min(...xs), Math.max(...xs)];
    series.push({
      type: "line",
      name: "Trend",
      symbol: "none",
      silent: true,
      data: ends.map((x) => [x, line.start + line.slope * x]),
      lineStyle: { width: 1.5, type: [6, 4], color: c.muted },
      itemStyle: { color: c.muted },
    });
  }
  const settings = base(theme, visual, legend ? series.length : 1);
  const name = { nameLocation: "middle", nameTextStyle: { color: c.muted, fontSize: 11 } };
  return {
    option: {
      ...settings,
      grid: { ...settings.grid, outerBoundsContain: "all", left: 8, bottom: 8 },
      tooltip: { ...settings.tooltip, trigger: "item", valueFormatter: (v: unknown) => (typeof v === "number" ? formatNumber(v, yFormat) : String(v)) },
      xAxis: { ...valueAxis(theme, xFormat ?? formats[0]), scale: true, name: fieldLabel(xField), nameGap: 24, ...name },
      yAxis: { ...valueAxis(theme, yFormat ?? formats[0]), scale: true, name: fieldLabel(yField), nameGap: 44, ...name },
      dimensions: [fieldLabel(xField), fieldLabel(yField)],
      series: series.map((s) => ({ dimensions: [fieldLabel(xField), fieldLabel(yField)], ...s })),
    },
    note: rest.length > 0 ? `${OTHER} has ${keys.length - shown.length} groups.` : null,
    pick: (s, d) => {
      const row = lists[s]?.[d];
      if (!row || raw || groups.length === 0) return null;
      return details ? [row[0]] : [row[legendAt]];
    },
  };
}

/** The five numbers of a box. The lines stop at 1.5 times the height of the box, so one far value does not flatten it. */
export function whiskers([min, q1, median, q3, max]: number[]): number[] {
  const reach = 1.5 * (q3 - q1);
  return [Math.max(min, q1 - reach), q1, median, q3, Math.min(max, q3 + reach)];
}

function boxChart({ visual, rows, groups, formats, theme, selected }: ChartInput): Chart {
  const c = COLORS[theme];
  const at = groups.length;
  const settings = base(theme, visual, 1);
  const color = visual.options.color ?? c.series[0];
  const labels = groups.length ? rows.map((r) => formatGroup(r[0], groups[0].part)) : [fieldLabel(visual.wells.field?.[0] ?? groups[0])];
  return {
    option: {
      ...settings,
      tooltip: { ...settings.tooltip, trigger: "item", valueFormatter: (v: unknown) => (typeof v === "number" ? formatNumber(v, formats[0]) : String(v)) },
      xAxis: groupAxis(theme, labels),
      yAxis: { ...valueAxis(theme, formats[0]), scale: true },
      series: [
        {
          type: "boxplot",
          boxWidth: [8, 48],
          dimensions: ["group", "Low end", "First quartile", "Median", "Third quartile", "High end"],
          data: rows.map((r) => ({
            value: whiskers(r.slice(at, at + 5).map(Number)),
            itemStyle: { color: `${color}33`, borderColor: selected && selected[0] !== r[0] ? c.quiet : color, borderWidth: 1.5 },
          })),
        },
      ],
    },
    note: rows.length > 60 ? "Use Top N in the filters to show fewer groups." : "The lines end at 1.5 × the height of the box. Values farther away do not show.",
    pick: (_, d) => (groups.length && rows[d] ? [rows[d][0]] : null),
  };
}

function heatChart({ visual, rows, groups, values, formats, theme }: ChartInput): Chart {
  const c = COLORS[theme];
  const order = (at: number) => [...new Set(rows.map((r) => r[at]))];
  const xs = fillPeriods(order(0), groups[0].part);
  const ys = order(1).sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b))));
  const cells = rows.map((r) => [xs.indexOf(r[0]), ys.indexOf(r[1]), num(r[2])]).filter((r) => r[2] !== null);
  const numbers = cells.map((r) => Number(r[2]));
  const settings = base(theme, visual, 1);
  // The numbers show only if a cell has space for them.
  const small = (visual.w - 130) / xs.length >= 40 && (visual.h - 70) / ys.length >= 16;
  return {
    option: {
      ...settings,
      grid: { ...settings.grid, right: 70 },
      tooltip: { ...settings.tooltip, trigger: "item", valueFormatter: (v: unknown) => (typeof v === "number" ? formatNumber(v, formats[0]) : "–") },
      xAxis: groupAxis(theme, xs.map((v) => formatGroup(v, groups[0].part))),
      yAxis: { ...groupAxis(theme, ys.map((v) => formatGroup(v, groups[1].part)), true), inverse: true },
      visualMap: numbers.length > 0 && {
        min: Math.min(...numbers),
        max: Math.max(...numbers),
        right: 0,
        top: "middle",
        itemWidth: 10,
        itemHeight: 90,
        textStyle: { color: c.muted, fontSize: 10 },
        formatter: (v: number) => formatTick(v, formats[0]),
        inRange: { color: c.ramp },
      },
      series: [
        {
          type: "heatmap",
          name: fieldLabel(values[0]),
          data: cells,
          itemStyle: { borderColor: c.surface, borderWidth: 2 },
          label: {
            show: visual.options.labels ?? small,
            fontSize: 10,
            formatter: ({ value }: { value: number[] }) => formatNumber(value[2], { ...formats[0], short: true }),
          },
        },
      ],
    },
    note: null,
    pick: (_, d) => {
      const cell = cells[d];
      return cell ? [xs[Number(cell[0])], ys[Number(cell[1])]] : null;
    },
  };
}

/** The option of a histogram. `counts` has the number of rows of each interval. */
export function histogramOption(visual: Visual, counts: number[], start: number, width: number, theme: Theme): Record<string, unknown> {
  const c = COLORS[theme];
  const settings = base(theme, visual, 1);
  const format = visual.options.format;
  const text = (i: number) => formatNumber(start + i * width, format);
  return {
    ...settings,
    tooltip: { ...settings.tooltip, trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: unknown) => `${Number(v).toLocaleString("en")} rows` },
    xAxis: groupAxis(theme, counts.map((_, i) => `${text(i)} – ${text(i + 1)}`)),
    yAxis: valueAxis(theme, { style: "number", decimals: null, symbol: "", short: true }),
    series: [
      {
        type: "bar",
        name: "Rows",
        data: counts,
        barCategoryGap: 2,
        itemStyle: { color: visual.options.color ?? c.series[0], borderRadius: [4, 4, 0, 0] },
        label: { show: visual.options.labels ?? false, position: "top", color: c.text, fontSize: 11 },
      },
    ],
  };
}

/** Makes the chart of a visual with [`shape`]d rows. */
export function makeChart(input: ChartInput): Chart {
  switch (input.visual.kind) {
    case "pie":
    case "donut":
    case "treemap":
    case "funnel":
      return partChart(input);
    case "scatter":
      return scatterChart(input);
    case "boxplot":
      return boxChart(input);
    case "heatmap":
      return heatChart(input);
    default:
      return axisChart(input);
  }
}
