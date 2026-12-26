import type { Colors } from "../report/palette";
import type { StatTable, StatTest } from "./api";
import { forecastOption } from "./forecast";

const MAX_BOXES = 20;

/** The usual whiskers: at most 1.5 times the box. With the real maximum, one unusual row makes the boxes flat. */
export function box([low, q1, median, q3, high]: number[]): number[] {
  const reach = 1.5 * (q3 - q1);
  return [Math.max(low, q1 - reach), q1, median, q3, Math.min(high, q3 + reach)];
}

/** The chart of a result, or `null`. The numbers come from the table of the result. */
export function chartOf(test: StatTest, table: StatTable | null, colors: Colors): Record<string, unknown> | null {
  if (!table || table.rows.length === 0) return null;
  const axis = (name: string, more = {}) => ({
    name,
    nameLocation: "middle",
    nameGap: 28,
    nameTextStyle: { color: colors.muted },
    axisLabel: { color: colors.muted },
    splitLine: { lineStyle: { color: colors.grid } },
    ...more,
  });
  const base = { animation: false, textStyle: { color: colors.text }, color: colors.series, grid: { left: 72, right: 16, top: 28, bottom: 44 } };
  const cells = table.rows.map((row) => row.map(Number));
  switch (test.test) {
    case "forecast":
      return forecastOption(table, { text: colors.muted, accent: colors.series[0] });
    case "correlation":
      return {
        ...base,
        tooltip: { trigger: "item" },
        xAxis: axis(test.left, { type: "value", scale: true }),
        yAxis: axis(test.right, { type: "value", scale: true, nameGap: 52 }),
        series: [{ name: "Rows", type: "scatter", symbolSize: 8, itemStyle: { opacity: 0.55 }, data: cells }],
      };
    case "components":
      return {
        ...base,
        tooltip: { trigger: "item" },
        xAxis: axis(table.columns[0], { type: "value" }),
        yAxis: axis(table.columns[1], { type: "value", nameGap: 48 }),
        series: [{ name: "Rows", type: "scatter", symbolSize: 8, itemStyle: { opacity: 0.55 }, data: cells }],
      };
    case "survival": {
      const groups = [...new Set(table.rows.map(([group]) => group))];
      const line = (group: string, column: number) => table.rows.filter((row) => row[0] === group).map((row) => [Number(row[1]), Number(row[column])]);
      const style = { type: "line", step: "end", showSymbol: false };
      return {
        ...base,
        tooltip: { trigger: "axis" },
        legend: groups.length > 1 ? { top: 0, textStyle: { color: colors.muted } } : undefined,
        xAxis: axis(test.duration, { type: "value" }),
        yAxis: axis("Without the event", { type: "value", min: 0, max: 1, nameGap: 48 }),
        series: [
          ...groups.map((name, i) => ({ ...style, name, lineStyle: { width: 2, color: colors.series[i] }, itemStyle: { color: colors.series[i] }, data: line(name, 3) })),
          // The intervals of more curves cross and hide them.
          ...(groups.length === 1 ? ([["Lower 95%", 4], ["Upper 95%", 5]] as const).map(([name, column]) => ({ ...style, name, lineStyle: { width: 1, type: "dotted", color: colors.muted }, itemStyle: { color: colors.muted }, data: line(groups[0], column) })) : []),
        ],
      };
    }
    case "simulation": {
      const { target } = test;
      return {
        ...base,
        tooltip: { trigger: "item" },
        xAxis: axis(`Total of ${test.value}`, { type: "category", data: cells.map(([from]) => from.toLocaleString("en", { maximumSignificantDigits: 4 })) }),
        yAxis: axis("Simulations", { type: "value", nameGap: 48 }),
        series: [
          {
            name: "Simulations",
            type: "bar",
            barCategoryGap: 2,
            // The bars that get to the target have the color.
            data: cells.map(([from, , count]) => ({ value: count, itemStyle: { color: target === null || from >= target ? colors.series[0] : colors.quiet } })),
          },
        ],
      };
    }
    default: {
      const first = table.columns.indexOf("Minimum");
      if (first < 0 || table.rows.length > MAX_BOXES) return null;
      // The change of two values has a different scale, so it stays in the table.
      const rows = test.test === "paired" ? table.rows.slice(0, 2) : table.rows;
      return {
        ...base,
        tooltip: { trigger: "item" },
        xAxis: { ...axis(""), type: "category", data: rows.map(([name]) => name) },
        yAxis: axis("", { type: "value", scale: true }),
        series: [{ name: "Box: half of the rows. Line in the box: median", type: "boxplot", itemStyle: { color: "transparent", borderColor: colors.series[0], borderWidth: 2 }, data: rows.map((row) => box(row.slice(first, first + 5).map(Number))) }],
      };
    }
  }
}

/** The tests whose table is only the data of the chart. */
export const ONLY_CHART: StatTest["test"][] = ["forecast", "correlation", "components", "survival", "simulation"];
