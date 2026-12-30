import { rowsQuery } from "../workspace/paste";
import type { Step } from "../datasets/api";

/** The table of a forecast: Date, Kind, Value, the two limits, Series and Model. An old one has no Series and no Model. */
type Table = { columns: string[]; rows: string[][] };

export const AUTOMATIC_MODELS = "Automatic (a fast set)";

/** The models, from the simplest one. The text tells when a model is good, and its limit. */
export const FORECAST_MODELS = {
  naive: { label: "Last value", text: "Repeats the last value. Good for prices. It is the minimum that each model must improve." },
  seasonal_naive: { label: "Last season", text: "Repeats the last season. Good for a strong season. It has no trend." },
  drift: { label: "Mean change", text: "Continues the line from the first value to the last one. It has no season." },
  simple: { label: "Simple smoothing", text: "Good for a level that changes slowly. It has no trend and no season." },
  croston: { label: "Croston (SBA)", text: "Only for series with many zeros, for example spare parts. It gives a mean for each period." },
  theta: { label: "Theta", text: "Good in many short series with a trend. It changes slowly after a sudden change." },
  fourier: { label: "Trend and waves", text: "Good for daily data with some seasons, like Prophet. It follows a sudden change slowly." },
  holt: { label: "Holt smoothing", text: "Good for a trend without a season. The trend becomes flat with time." },
  holt_winters: { label: "Holt-Winters", text: "Good for a trend and a season with an equal size. It needs two complete seasons." },
  holt_winters_mul: { label: "Holt-Winters, season in %", text: "Good for a season that grows with the level. All the values must be more than 0." },
  ets: { label: "ETS", text: "Tries some forms of smoothing and keeps the best one. It is slower." },
  arima: { label: "ARIMA", text: "Good if each period depends on the ones before it. It is the slowest one." },
  boosting: { label: "Trees with past values", text: "Good for a long history with changes that are not lines. It needs 40 or more periods." },
  blend: { label: "Mean of the best models", text: "Often has a small error, because the errors of the models are different. It is difficult to explain." },
} as const;

export type ForecastModel = keyof typeof FORECAST_MODELS;

export const modelLabel = (id: string) => FORECAST_MODELS[id as ForecastModel]?.label ?? id;

/** The series of a forecast with a group column. */
export const seriesOf = (table: Table) => [...new Set(table.rows.map((row) => row[5] ?? ""))];

/**
 * The ECharts option of a forecast: the history, what the model predicted in the tests, the forecast and its interval.
 * The interval is a band between two stacked lines: the lower line, then the width above it.
 */
export function forecastOption(table: Table, colors: { text: string; accent: string; test?: string }, name = seriesOf(table)[0]) {
  const value = (cell: string) => (cell === "" ? null : Number(cell));
  const rows = table.rows.filter((row) => (row[5] ?? "") === name);
  const dates = [...new Set(rows.map(([date]) => date))];
  const places = new Map(dates.map((date, i) => [date, i]));
  const series = (kind: string, index: number) => {
    const line: (number | null)[] = dates.map(() => null);
    for (const row of rows) if (row[1] === kind) line[places.get(row[0]) as number] = value(row[index]);
    return line;
  };
  const lower = series("forecast", 3);
  const upper = series("forecast", 4);
  const axis = { axisLabel: { color: colors.text } };
  const level = table.columns[3]?.replace("Lower ", "") ?? "95%";
  const tested = rows.some((row) => row[1] === "backtest");
  return {
    animation: false,
    color: [colors.accent, colors.accent],
    textStyle: { color: colors.text },
    tooltip: { trigger: "axis" },
    legend: tested ? { top: 0, data: ["History", "Tests in the past", "Forecast"], textStyle: { color: colors.text } } : undefined,
    xAxis: { ...axis, type: "category", data: dates },
    yAxis: { ...axis, type: "value", scale: true },
    series: [
      { name: "History", type: "line", showSymbol: false, data: series("history", 2) },
      { name: "Forecast", type: "line", showSymbol: false, lineStyle: { type: "dashed" }, data: series("forecast", 2) },
      // The usual stack does not add a negative number to a positive one.
      { name: `Lower ${level}`, type: "line", stack: "band", stackStrategy: "all", symbol: "none", lineStyle: { opacity: 0 }, data: lower },
      {
        name: `${level} interval`,
        type: "line",
        stack: "band",
        stackStrategy: "all",
        symbol: "none",
        lineStyle: { opacity: 0 },
        areaStyle: { color: colors.accent, opacity: 0.15 },
        data: upper.map((u, i) => (u === null || lower[i] === null ? null : u - (lower[i] as number))),
      },
      ...(tested
        ? [{ name: "Tests in the past", type: "line", showSymbol: false, itemStyle: { color: colors.test }, lineStyle: { type: "dotted", width: 2, color: colors.test }, data: series("backtest", 2) }]
        : []),
    ],
  };
}

// The marks between two cells and two rows. No text of a user has these characters.
const CELL = "\u001f";
const ROW = "\u001e";
/** A SQL step has a maximum of 20,000 characters. */
const MAX_TEXT = 15_000;

/**
 * The steps that make a table of the project from a forecast. One text has many rows, because a query with
 * one part for each row is too long. Then the steps divide the text and give each column its type.
 */
export function forecastSteps(table: Table): Step[] {
  const grouped = seriesOf(table).some(Boolean);
  // A forecast before stage 32 has no name of the model.
  const cells = [0, ...(grouped ? [5] : []), 1, 2, 3, 4, 6].filter((i) => i < table.columns.length);
  const names = cells.map((i) => table.columns[i]);
  const lines = table.rows.filter((row) => row[1] !== "backtest").map((row) => cells.map((i) => row[i] ?? "").join(CELL));
  const parts: string[] = [];
  for (const line of lines) {
    const last = parts.length - 1;
    if (last >= 0 && parts[last].length + line.length < MAX_TEXT) parts[last] += ROW + line;
    else parts.push(line);
  }
  const time = /\d:\d/.test(table.rows[0]?.[0] ?? "");
  return [
    ...parts.map((part, i): Step => ({ op: "sql", query: `${i > 0 ? "SELECT * FROM data UNION ALL " : ""}${rowsQuery([["row"], [part]])}` })),
    { op: "split_rows", column: "row", separator: ROW },
    { op: "split", column: "row", separator: CELL, parts: names.length, names, remove: true },
    { op: "parse_date", column: "Date", format: time ? "%Y-%m-%d %H:%M" : "%Y-%m-%d" },
    ...[2, 3, 4].map((i): Step => ({ op: "cast", column: table.columns[i], to: "Float64" })),
  ];
}
