import type { Profile } from "../datasets/api";
import type { ModelDoc, ModelMeasure, Table } from "../model/doc";
import type { Field, Visual, VisualKind, Well } from "../report/doc";
import { newVisual } from "../report/fields";
import { formatNumber } from "../report/format";
import { isDateType, isNumberType } from "../report/query";
import { datesOf, freeShare, groupsOf, periodOf, valueField, valueName, valuesOf, type ColumnFacts, type TableFacts, type Value } from "../report/quickReport";

/** A chart that Datara recommends, with the question that it answers and the reason. */
export type Recommendation = { id: string; question: string; reason: string; visual: Visual; measures: ModelMeasure[] };

/** The smallest correlation that is worth a chart. */
const CORRELATION = 0.3;

/**
 * The charts that explain a table, the most important first (spec 11.21). It uses rules on the facts of the
 * columns, not AI: the number of different values, the types, the dates and the correlations.
 */
export function recommendCharts(table: Table, facts: TableFacts, profile: Profile | null, model: ModelDoc, value: Value = valuesOf(table, facts)[0]): Recommendation[] {
  const dataset = table.id;
  const measures = freeShare(value, facts, table, model);
  const main: Field = measures.length > 0 ? { dataset, column: measures[0].name, measure: true } : valueField(value, dataset);
  const name = valueName(value);
  const adds = value.fn === "sum" || value.fn === "count";
  const what = value.fn === "count" ? "rows" : name;
  const date = datesOf(table, facts)[0] as string | undefined;
  const period = date === undefined ? null : periodOf(facts, dataset, date);
  // A number is a group only if it is a class, for example 1, 2 and 3. A price is not a class.
  const isText = (c: ColumnFacts) => !isNumberType(c.type);
  const groups = groupsOf(facts, value)
    .filter((c) => isText(c) || c.distinct <= 5)
    .sort((a, b) => Number(isText(b)) - Number(isText(a)));
  const field = (c: ColumnFacts): Field => ({ dataset: c.dataset, column: c.name });
  const result: Recommendation[] = [];
  const add = (id: string, kind: VisualKind, question: string, reason: string, wells: Partial<Record<Well, Field[]>>, options: Visual["options"] = {}) => {
    result.push({ id, question, reason, visual: { ...newVisual(kind, 0, 0), wells, options }, measures });
  };

  add("total", "card", value.fn === "count" ? "How many rows are there?" : adds ? `What is the sum of ${what}?` : `What is the usual ${what}?`, "Start with one number. The other charts explain it.", { values: [main] });
  if (date !== undefined && period) {
    const time: Field = { dataset, column: date, part: period };
    const range = facts.columns.find((c) => c.dataset === dataset && c.name === date);
    add("trend", "line", `How does ${what} change in time?`, `${date} has dates from ${String(range?.min).slice(0, 10)} to ${String(range?.max).slice(0, 10)}. A line shows the direction of the change.`, { axis: [time], values: [main] }, { trendline: true });
  }
  // A group with two values or with many values is a bad first comparison.
  const ranked = [...groups].sort((a, b) => Number(a.distinct < 3) - Number(b.distinct < 3));
  for (const group of ranked.slice(0, 2)) {
    add(`rank ${group.dataset} ${group.name}`, "bar", `Which ${group.name} has the ${adds ? "most" : "highest"} ${what}?`, `${group.name} has ${group.distinct} different values. Bars in order show the largest and the smallest one.`, { axis: [field(group)], values: [main] }, { labels: group.distinct <= 12 });
  }
  const part = groups.find((g) => g.distinct <= 5);
  if (adds && part) {
    add(`share ${part.name}`, "donut", `What part of the ${what} does each ${part.name} have?`, `${part.name} has only ${part.distinct} different values, so the parts are easy to compare.`, { axis: [field(part)], values: [main] }, { labels: true });
  }
  if (date !== undefined && period && part) {
    const time: Field = { dataset, column: date, part: period };
    add(`mix ${part.name}`, "area", `Does the change in time come from one ${part.name}?`, `The chart divides the line of ${what} by ${part.name}.`, { axis: [time], legend: [field(part)], values: [main] }, { stack: adds ? "stack" : "none" });
  }

  const numeric = value.column !== null && value.fn !== "share" ? facts.columns.find((c) => c.dataset === dataset && c.name === value.column) : numbersOf(table, facts, value)[0];
  if (numeric) {
    const stats = profile?.columns.find((c) => c.name === numeric.name)?.numeric;
    const skew = stats?.mean != null && stats.median != null && stats.std ? (stats.mean - stats.median) / stats.std : 0;
    const usual = stats?.mean != null && stats.median != null ? ` The mean is ${formatNumber(stats.mean)} and the median is ${formatNumber(stats.median)}.` : "";
    const far = Math.abs(skew) > 0.2 ? " They are different, so some values pull the mean. Look at the median too." : "";
    add("spread", "histogram", `How are the values of ${numeric.name} distributed?`, `A total hides the distribution.${usual}${far}`, { field: [field(numeric)] });
    const group = ranked.find((g) => g.dataset === dataset && g.distinct <= 12);
    if (group) {
      add("boxes", "boxplot", `Is ${numeric.name} different for each ${group.name}?`, "A box shows the median and the usual range of each group. Two boxes that do not touch are a clear difference.", { axis: [field(group)], field: [field(numeric)] });
    }
  }

  const pairs = (profile?.correlations ?? [])
    .flatMap(({ left, right, value: r }) => (r !== null && Math.abs(r) >= CORRELATION && Math.abs(r) < 0.999 ? [{ left, right, r }] : []))
    .filter((p) => [p.left, p.right].every((column) => numbersOf(table, facts, null).some((c) => c.name === column)))
    .sort((a, b) => Number([b.left, b.right].includes(value.column ?? "")) - Number([a.left, a.right].includes(value.column ?? "")) || Math.abs(b.r) - Math.abs(a.r));
  for (const { left, right, r } of pairs.slice(0, 2)) {
    const [x, y] = right === value.column ? [left, right] : [right, left];
    add(`relation ${x} ${y}`, "scatter", `Do ${x} and ${y} change together?`, `Their correlation is ${r.toFixed(2)}: when one increases, the other ${r > 0 ? "increases" : "decreases"}. This does not show the cause.`, { x: [{ dataset, column: x }], y: [{ dataset, column: y }] }, { trendline: true });
  }

  const [first, second] = groups.filter((g) => g.distinct <= 15);
  if (first && second) {
    add("cross", "heatmap", `Which combination of ${first.name} and ${second.name} has the ${adds ? "most" : "highest"} ${what}?`, "The dark cells are the high values. They can hide in a chart of one column.", { axis: [field(first)], legend: [field(second)], values: [main] });
  }
  if (date !== undefined && period !== "day") {
    add("season", "column", `Which months of the year have more ${what}?`, "The dates have more than three months. The same month of each year goes in one bar.", { axis: [{ dataset, column: date, part: "monthName" }], values: [main] });
  }
  return result;
}

/** The number columns that are not keys, answers or the value. */
function numbersOf(table: Table, facts: TableFacts, value: Value | null): ColumnFacts[] {
  const names = valuesOf(table, facts).flatMap((v) => (v.column !== null && v.fn !== "share" && v.column !== value?.column ? [v.column] : []));
  return names.flatMap((name) => facts.columns.filter((c) => c.dataset === table.id && c.name === name && isNumberType(c.type) && !isDateType(c.type)));
}
