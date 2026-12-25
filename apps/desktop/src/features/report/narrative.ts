import type { Format } from "../model/doc";
import type { DatePart, Field } from "./doc";
import { fieldLabel } from "./fields";
import { formatGroup, formatNumber } from "./format";
import { trend } from "./chartOption";
import type { Cell } from "./query";

/** The parts of a date that start again. The first and the last one are not the start and the end of a trend. */
const CYCLES: DatePart[] = ["monthName", "weekday", "hour"];
const PERCENT: Format = { style: "percent", decimals: null, symbol: "", short: false };

/**
 * Sentences about a value and its groups (spec 11.20). It uses rules, not AI. `rows` are [group, value]
 * pairs: in the order of time for an ordered group, or from the largest value.
 */
export function narrative(rows: Cell[][], group: Field | undefined, value: Field, format: Format, ordered: boolean): string[] {
  const name = fieldLabel(value);
  const text = (n: number) => formatNumber(n, format);
  const list = rows.flatMap((r) => (typeof r[r.length - 1] === "number" ? [{ name: r[0], value: r[r.length - 1] as number }] : []));
  if (list.length === 0) return ["There are no values for this selection."];
  if (!group) return [`${name} is ${text(list[0].value)}.`];

  const label = (cell: Cell) => formatGroup(cell, group.part);
  const total = list.reduce((sum, r) => sum + r.value, 0);
  const adds = value.fn === "sum" || value.fn === "count";
  const best = list.reduce((a, b) => (b.value > a.value ? b : a));
  const worst = list.reduce((a, b) => (b.value < a.value ? b : a));
  const mean = total / list.length;
  const result = [adds ? `${name} is ${text(total)} in total, for ${list.length} groups of ${fieldLabel(group)}.` : `${name} has a mean of ${text(mean)} across ${list.length} groups of ${fieldLabel(group)}.`];
  if (list.length === 1) return result;

  const share = adds && total > 0 ? ` (${formatNumber(best.value / total, PERCENT)} of the total)` : "";
  result.push(`${label(best.name)} has the highest value: ${text(best.value)}${share}. ${label(worst.name)} has the lowest: ${text(worst.value)}.`);
  if (ordered && group.part !== undefined && !CYCLES.includes(group.part)) {
    const [first, last, before] = [list[0], list[list.length - 1], list[list.length - 2]];
    const change = (from: number, to: number) => (from === 0 ? null : (to - from) / Math.abs(from));
    const all = change(first.value, last.value);
    if (all !== null) {
      result.push(`From ${label(first.name)} to ${label(last.name)}, it ${all >= 0 ? "increased" : "decreased"} by ${formatNumber(Math.abs(all), PERCENT)}.`);
    }
    const recent = change(before.value, last.value);
    if (recent !== null && list.length > 2) {
      result.push(`In the last period, it ${recent >= 0 ? "increased" : "decreased"} by ${formatNumber(Math.abs(recent), PERCENT)}.`);
    }
    const line = trend(list.map((r, i) => [i, r.value]));
    if (line && list.length >= 4 && mean !== 0) {
      const slope = line.slope / Math.abs(mean);
      result.push(Math.abs(slope) < 0.01 ? "The trend is flat." : `The trend is ${slope > 0 ? "up" : "down"}: about ${text(Math.abs(line.slope))} for each period.`);
    }
  } else if (!ordered && adds && total > 0 && list.length >= 5) {
    const sorted = [...list].sort((a, b) => b.value - a.value);
    let [sum, count] = [0, 0];
    while (sum < total * 0.8 && count < sorted.length) sum += sorted[count++].value;
    result.push(`${count} of ${list.length} groups make 80% of the total.`);
  }
  const deviation = Math.sqrt(list.reduce((s, r) => s + (r.value - mean) ** 2, 0) / list.length);
  const unusual = list.filter((r) => deviation > 0 && Math.abs(r.value - mean) > 2.5 * deviation);
  if (list.length >= 8 && unusual.length > 0 && unusual.length <= 3) {
    result.push(`${unusual.map((r) => label(r.name)).join(", ")} ${unusual.length === 1 ? "is" : "are"} far from the other groups.`);
  }
  return result;
}
