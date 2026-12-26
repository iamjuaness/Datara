import { before, type Prior } from "./compare";
import type { Field, Filter, Visual } from "./doc";
import { compareCells, isDateType, isNumberType, type Answer, type Cell } from "./query";

type Rows = Cell[][];

/** `true` if the groups have their own order: dates, numbers and parts of a date. */
export function isOrdered(field: Field | undefined, type: string | undefined): boolean {
  return field?.part !== undefined || (type !== undefined && (isDateType(type) || isNumberType(type)));
}

/** Keeps the groups with the largest first value. `at` is the position of the group. */
function keepTop(rows: Rows, at: number, value: number, count: number): Rows {
  const totals = new Map<Cell, number>();
  for (const row of rows) totals.set(row[at], (totals.get(row[at]) ?? 0) + (Number(row[value]) || 0));
  const kept = new Set([...totals].sort((a, b) => b[1] - a[1]).slice(0, count).map(([group]) => group));
  return rows.filter((row) => kept.has(row[at]));
}

type YearCalc = "yearChange" | "yearGrowth";
const isYearCalc = (calc: Field["calc"]): calc is YearCalc => calc === "yearChange" || calc === "yearGrowth";

/** The change of a value. Without a value before, there is no change. */
function changeOf(now: Cell | undefined, then: Cell | undefined, share: boolean): number | null {
  if (typeof now !== "number" || typeof then !== "number" || (share && then === 0)) return null;
  return share ? (now - then) / Math.abs(then) : now - then;
}

/** Changes the values of a column to a share, a running total, a change or a rank. */
export function calculate(rows: Rows, value: number, calc: Exclude<NonNullable<Field["calc"]>, YearCalc>, series: number | null): Rows {
  const bySeries = new Map<Cell, Rows>();
  for (const row of rows) {
    const key = series === null ? null : row[series];
    bySeries.set(key, [...(bySeries.get(key) ?? []), row]);
  }
  const number = (row: Cell[] | undefined) => (typeof row?.[value] === "number" ? (row[value] as number) : null);
  const total = rows.reduce((sum, row) => sum + (number(row) ?? 0), 0);
  const result = new Map<Cell[], Cell>();
  for (const list of bySeries.values()) {
    let running = 0;
    const sorted = list.map((r) => number(r) ?? -Infinity).sort((a, b) => b - a);
    list.forEach((row, i) => {
      const [now, last] = [number(row), number(list[i - 1])];
      running += now ?? 0;
      const answer = {
        percent: () => (now === null || total === 0 ? null : now / total),
        running: () => running,
        change: () => changeOf(now, last, false),
        growth: () => changeOf(now, last, true),
        rank: () => (now === null ? null : sorted.indexOf(now) + 1),
      }[calc]();
      result.set(row, answer);
    });
  }
  return rows.map((row) => row.map((cell, i) => (i === value ? (result.get(row) ?? null) : cell)));
}

/**
 * Puts the rows of a visual in order, keeps the largest groups and does the quick calculations.
 * The groups are the first `groups.length` cells of a row. `prior` has the values of the year before.
 */
export function shape(answer: Answer, visual: Visual, groups: Field[], values: Field[], prior?: Prior | null): Rows {
  const first = groups.length;
  let rows = answer.rows;
  for (const filter of visual.filters.filter((f): f is Filter => f.mode === "top")) {
    const at = groups.findIndex((g) => g.dataset === filter.field.dataset && g.column === filter.field.column);
    if (at >= 0 && values.length > 0) rows = keepTop(rows, at, first, filter.count);
  }
  if (first > 0) {
    const ordered = isOrdered(groups[0], answer.types[0]);
    const sort = visual.options.sort ?? (ordered || values.length === 0 ? "name" : "value");
    const direction = (visual.options.ascending ?? sort === "name") ? 1 : -1;
    // A chart with a legend sorts the axis on the total of its series.
    const totals = new Map<Cell, number>();
    if (sort === "value") for (const row of rows) totals.set(row[0], (totals.get(row[0]) ?? 0) + (Number(row[first]) || 0));
    rows = [...rows].sort((a, b) => {
      const main = sort === "value" ? (totals.get(a[0]) ?? 0) - (totals.get(b[0]) ?? 0) : compareCells(a[0], b[0]);
      if (main !== 0) return main * direction;
      for (let i = 0; i < first; i++) {
        const next = compareCells(a[i], b[i]);
        if (next !== 0) return next;
      }
      return 0;
    });
  }
  values.forEach((field, i) => {
    const { calc } = field;
    if (isYearCalc(calc)) {
      rows = rows.map((row) => row.with(first + i, changeOf(row[first + i], before(prior, row.slice(0, first))?.[i], calc === "yearGrowth")));
    } else if (calc) rows = calculate(rows, first + i, calc, first > 1 ? 1 : null);
  });
  return rows;
}
