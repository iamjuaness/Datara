import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWorkspace } from "../workspace/context";
import type { DatePart, Field, Filter, Visual } from "./doc";
import { fetchAnswer } from "./engine";
import type { Answer, Cell, Question } from "./query";

/** `previous` is the period before. `year` is the same period of the year before. */
export type Shift = "previous" | "year";

/** The values of the periods before. `until` is the last day that they include when the last period is not complete. */
export type Prior = { rows: Map<string, Cell[]>; at: number; part: DatePart; shift: Shift; until: string | null };

const DAY = 86_400_000;
/** The parts of a date with their size, so a larger part gives a larger number. */
const SIZE: Partial<Record<DatePart, number>> = { day: 1, week: 7, month: 31, quarter: 92, year: 366 };
const ISO = /^\d{4}-\d{2}-\d{2}/;

const dateOf = (text: string) => new Date(`${text.slice(0, 10)}T00:00:00Z`);
const textOf = (date: Date) => date.toISOString().slice(0, 10);
const lastDay = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();

/** Moves a date back. The last day of a month stays the last day, so a complete month stays complete. */
export function moveBack(text: string, part: DatePart, shift: Shift): string {
  const date = dateOf(text);
  const days = part === "week" ? (shift === "year" ? 364 : 7) : part === "day" && shift === "previous" ? 1 : 0;
  if (days > 0) return textOf(new Date(date.getTime() - days * DAY)) + text.slice(10);
  const months = shift === "year" || part === "year" ? 12 : part === "quarter" ? 3 : 1;
  const day = date.getUTCDate();
  const isLast = part !== "day" && day === lastDay(date);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  date.setUTCDate(isLast ? lastDay(date) : Math.min(day, lastDay(date)));
  return textOf(date) + text.slice(10);
}

/** The group of the period before. A year is a number, and the other periods are the date of their first day. */
function cellBefore(cell: Cell, part: DatePart, shift: Shift): Cell {
  if (typeof cell === "number") return cell - 1;
  return typeof cell === "string" && ISO.test(cell) ? moveBack(cell, part, shift) : null;
}

/** The position of the group that is a period. -1 without one. */
export const periodAt = (groups: Field[]) => groups.findIndex((g) => g.part !== undefined && g.part in SIZE);

/** Moves a filter on the date with the comparison. `null` removes a filter that the period before does not meet. */
export function moveFilter(filter: Filter, date: Field & { part: DatePart }, shift: Shift): Filter | null {
  const { dataset, column, part } = filter.field;
  if (dataset !== date.dataset || column !== date.column || filter.mode === "top") return filter;
  if (part === "hour") return filter;
  if (part === "weekday") return shift === "previous" && date.part === "day" ? null : filter;
  if (part === "monthName") return shift === "year" ? filter : null;
  const [own, step] = [part ? (SIZE[part] ?? 0) : 0, SIZE[date.part] ?? 0];
  // The month before can be in another year, so a filter on the year does not fit it.
  if (shift === "previous" && own > step) return null;
  const by = part && (shift === "year" || own === step) ? part : date.part;
  // A text that is not a date stays. Then the period before has no rows, and that is better than a wrong value.
  const move = (value: string) => (part === "year" && /^\d{4}$/.test(value) ? String(Number(value) - 1) : ISO.test(value) ? moveBack(value, by, shift) : value);
  return { ...filter, values: filter.values.map((v) => (v === null ? null : move(v))), value: move(filter.value), value2: move(filter.value2) };
}

/** The last day of the period of a date. */
function endOf(text: string, part: DatePart): Date {
  const date = dateOf(text);
  const [year, month] = [date.getUTCFullYear(), date.getUTCMonth()];
  if (part === "year") return new Date(Date.UTC(year, 11, 31));
  if (part === "quarter") return new Date(Date.UTC(year, Math.floor(month / 3) * 3 + 3, 0));
  if (part === "month") return new Date(Date.UTC(year, month + 1, 0));
  if (part === "week") return new Date(date.getTime() + ((7 - date.getUTCDay()) % 7) * DAY);
  return date;
}

/** `true` if the last period ends near this day. Two days can be a weekend without rows. */
export const isComplete = (day: string, part: DatePart) => endOf(day, part).getTime() - dateOf(day).getTime() <= 2 * DAY;

/** Asks for the values of the periods before the periods of a question. */
export async function readPrior(ask: (question: Question) => Promise<Answer>, question: Question, shift: Shift): Promise<Prior | null> {
  const at = periodAt(question.groups);
  const date = question.groups[at];
  if (!date?.part || question.values.length === 0) return null;
  const field = { ...date, part: date.part };
  const first = question.groups.length;
  const current = await ask(question);
  const periods = current.rows.filter((r) => r[first] !== null && r[at] !== null).map((r) => r[at] as string | number);
  if (periods.length === 0) return null;
  const last = periods.reduce((a, b) => (b > a ? b : a));

  // The last day with a value, and not the last date: a table of dates can continue after the data.
  const only: Filter = { id: "last", field: date, mode: "list", values: [String(last)], condition: "equals", value: "", value2: "", count: 10 };
  const days = await ask({ groups: [{ ...date, part: "day" }], values: question.values.slice(0, 1), filters: [...question.filters, only] });
  const day = days.rows.flatMap((r) => (r[1] !== null && typeof r[0] === "string" ? [r[0].slice(0, 10)] : [])).sort().pop();
  const until = day && !isComplete(day, field.part) ? moveBack(day, field.part, shift) : null;

  const filters = question.filters.flatMap((f) => moveFilter(f, field, shift) ?? []);
  if (until) {
    const next = textOf(new Date(dateOf(until).getTime() + DAY));
    filters.push({ ...only, id: "until", field: { dataset: date.dataset, column: date.column }, mode: "rule", values: [], condition: "less", value: next });
  }
  const before = await ask({ ...question, filters });
  return { rows: new Map(before.rows.map((r) => [JSON.stringify(r.slice(0, first)), r.slice(first)])), at, part: field.part, shift, until };
}

/** The values of the period before some groups. */
export function before(prior: Prior | null | undefined, groups: Cell[]): Cell[] | undefined {
  return prior?.rows.get(JSON.stringify(groups.map((cell, i) => (i === prior.at ? cellBefore(cell, prior.part, prior.shift) : cell))));
}

/** The period that a period compares with. */
export const periodBefore = (prior: Prior, period: Cell) => cellBefore(period, prior.part, prior.shift);

/** The comparison that a visual needs for its question. */
export function shiftOf(visual: Visual, question: Question | null): Shift | null {
  if (!question || periodAt(question.groups) < 0) return null;
  if (visual.kind === "kpi") return visual.options.compare ?? "previous";
  return showsYear(visual, question) || question.values.some((v) => v.calc === "yearChange" || v.calc === "yearGrowth") ? "year" : null;
}

/** `true` for a chart that draws the year before next to its values. More series would not be clear. */
export function showsYear(visual: Visual, { groups, values }: Question): boolean {
  const { compare, stack } = visual.options;
  return ["column", "bar", "line", "area"].includes(visual.kind) && compare === "year" && (stack ?? "none") === "none" && groups.length === 1 && periodAt(groups) === 0 && values.length === 1 && !values[0].calc;
}

/** The values of the periods before, for a visual. */
export function usePrior(question: Question | null, shift: Shift | null): { prior: Prior | null; loading: boolean; error: string | null } {
  const { tables, model, recipes } = useWorkspace();
  const client = useQueryClient();
  const { measures, relationships } = model.doc;
  const query = useQuery({
    queryKey: ["datasets", "prior", question, shift, tables, measures, relationships, recipes],
    queryFn: () => (question && shift ? readPrior((q) => fetchAnswer(client, q, { tables, model: model.doc }, recipes), question, shift) : null),
    enabled: question !== null && shift !== null,
    staleTime: Infinity,
    retry: false,
  });
  return { prior: query.data ?? null, loading: query.isFetching, error: query.error?.message ?? null };
}
