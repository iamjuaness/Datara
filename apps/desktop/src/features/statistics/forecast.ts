/** The table of a forecast analysis: Date, Kind ("history" or "forecast"), Value, Lower 95%, Upper 95%. */
type Table = { columns: string[]; rows: string[][] };

/**
 * The ECharts option of a forecast: the history line, the forecast line and the 95% interval.
 * The interval is a band between two stacked lines: the lower line, then the width above it.
 */
export function forecastOption(table: Table, colors: { text: string; accent: string }) {
  const value = (cell: string) => (cell === "" ? null : Number(cell));
  const dates = table.rows.map(([date]) => date);
  const series = (kind: string, index: number) =>
    table.rows.map((row) => (row[1] === kind ? value(row[index]) : null));
  const lower = series("forecast", 3);
  const upper = series("forecast", 4);
  const axis = { axisLabel: { color: colors.text } };
  return {
    animation: false,
    color: [colors.accent, colors.accent],
    textStyle: { color: colors.text },
    tooltip: { trigger: "axis" },
    xAxis: { ...axis, type: "category", data: dates },
    yAxis: { ...axis, type: "value", scale: true },
    series: [
      { name: "History", type: "line", showSymbol: false, data: series("history", 2) },
      { name: "Forecast", type: "line", showSymbol: false, lineStyle: { type: "dashed" }, data: series("forecast", 2) },
      { name: "Lower 95%", type: "line", stack: "band", symbol: "none", lineStyle: { opacity: 0 }, data: lower },
      {
        name: "95% interval",
        type: "line",
        stack: "band",
        symbol: "none",
        lineStyle: { opacity: 0 },
        areaStyle: { color: colors.accent, opacity: 0.15 },
        data: upper.map((u, i) => (u === null || lower[i] === null ? null : u - (lower[i] as number))),
      },
    ],
  };
}
