import type { Format } from "../model/doc";
import type { DatePart } from "./doc";
import type { Cell } from "./query";

export const AUTO: Format = { style: "auto", decimals: null, symbol: "$", short: false };

/** The text of a number on a card, a label or a table. */
export function formatNumber(value: number, format: Format = AUTO): string {
  if (!Number.isFinite(value)) return "–";
  const percent = format.style === "percent";
  const size = Math.abs(value);
  const short = format.short && !percent && size >= 10_000;
  const digits = percent ? 1 : short ? 1 : Number.isInteger(value) ? 0 : size >= 1000 ? 0 : 2;
  const text = new Intl.NumberFormat("en", {
    style: percent ? "percent" : "decimal",
    notation: short ? "compact" : "standard",
    minimumFractionDigits: format.decimals ?? 0,
    maximumFractionDigits: format.decimals ?? digits,
  }).format(format.style === "currency" ? size : value);
  return format.style === "currency" ? `${value < 0 ? "-" : ""}${format.symbol}${text}` : text;
}

/** The text of a number of an analysis: four figures, without a power of 10. */
export function formatMetric(value: number, name = ""): string {
  if (name === "p-value" && value < 0.0001) return "< 0.0001";
  return new Intl.NumberFormat("en", Math.abs(value) >= 1000 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 4 }).format(value);
}

/** Removes the code marks that the worker puts around a name. */
export const plain = (text: string) => text.replace(/`/g, "");

/** The text of a tick of a value axis: short from 10 000. */
export function formatTick(value: number, format: Format = AUTO): string {
  return formatNumber(value, { ...format, short: true, decimals: null });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The text of a group: a category, a number or a part of a date. */
export function formatGroup(value: Cell, part?: DatePart): string {
  if (value === null || value === "") return "(Blank)";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") {
    if (part === "monthName") return MONTHS[value - 1] ?? String(value);
    if (part === "weekday") return DAYS[value - 1] ?? String(value);
    if (part === "hour") return `${String(value).padStart(2, "0")}:00`;
    // A year or a code has no thousands separator.
    return part === "year" || Number.isInteger(value) ? String(value) : formatNumber(value);
  }
  const [, year, month] = /^(\d{4})-(\d{2})/.exec(value) ?? [];
  if (part === "quarter" && year) return `Q${Math.ceil(Number(month) / 3)} ${year}`;
  if (part === "month" && year) return `${MONTHS[Number(month) - 1]} ${year}`;
  if ((part === "day" || part === "week") && year) return value.slice(0, 10);
  return value.replace(/ 00:00:00(\.0+)?$/, "");
}

/** The text of a value of a filter. A filter keeps its values as texts. */
export function formatValue(value: string | null, part?: DatePart): string {
  return formatGroup(part && value !== null && /^\d+$/.test(value) ? Number(value) : value, part);
}

/** The text of a cell of a table. */
export function formatCell(value: Cell, format?: Format, part?: DatePart): string {
  if (value === null) return "";
  return typeof value === "number" && !part ? formatNumber(value, format) : formatGroup(value, part);
}
