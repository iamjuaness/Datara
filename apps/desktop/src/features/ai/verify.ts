import type { Visual } from "../report/doc";
import type { Cell } from "../report/query";

/** A result that a text can use: its number in the list, its title, the names of the columns and the rows. */
export type Evidence = { chart: number; title: string; columns: string[]; rows: Cell[][]; facts: string[] };
/** The result of a chart. */
export type ChartResult = Evidence & { visual: Visual };

/** The rows of one chart that go to the model. */
const MAX_ROWS = 30;
/** A rounded number can be different from the result by this part. */
const ROUNDING = 0.05;

const clean = (cell: Cell) => (cell === null ? "(blank)" : typeof cell === "number" ? String(Number(cell.toPrecision(8))) : String(cell));

/** The results as text for the model: groups and values, never the rows of a table. */
export function resultsText(results: Evidence[]): string {
  return results
    .map(({ chart, title, columns, rows, facts }) =>
      [
        `Chart ${chart}: ${title}`,
        columns.join(" | "),
        ...rows.slice(0, MAX_ROWS).map((row) => row.map(clean).join(" | ")),
        ...(rows.length > MAX_ROWS ? [`(${rows.length - MAX_ROWS} more rows)`] : []),
        ...facts.map((f) => `Fact: ${f}`),
      ].join("\n"),
    )
    .join("\n\n");
}

/** Puts the title in the place of "Chart 2". The user does not see the numbers of the charts, and they are not values to check. */
export const withTitles = (text: string, results: Evidence[], name = (r: Evidence) => `“${r.title.replace(/\.$/, "")}”`) =>
  text.replace(/\b(?:chart|gr[áa]fic[oa])\s+(\d+)\b/gi, (reference, chart) => {
    const result = results.find((r) => r.chart === Number(chart));
    return result ? name(result) : reference;
  });

/** A number with its separators, and a percent sign or a word for a scale. */
const NUMBER = /\d(?:[\d.,\u00a0\u202f]*\d)?/g;
const SCALE = /^\s*(%|mil millones|millones|millón|million|millions|mill\.?|mil|thousand|billion|k\b|m\b|b\b)/i;
const SCALES: Record<string, number> = { "%": 0.01, mil: 1e3, thousand: 1e3, k: 1e3, "mil millones": 1e9, billion: 1e9, b: 1e9 };

/** The values that a text number can have. `1.234` is 1234 in Spanish and 1.234 in English. */
function readings(text: string): { value: number; unit: number }[] {
  const digits = text.replace(/[\u00a0\u202f]/g, "");
  const result: { value: number; unit: number }[] = [];
  for (const [thousands, decimal] of [
    [",", "."],
    [".", ","],
  ]) {
    const [whole, part, ...rest] = digits.split(decimal);
    if (rest.length > 0 || part?.includes(thousands)) continue;
    const groups = whole.split(thousands);
    if (groups.length > 1 && groups.slice(1).some((g) => g.length !== 3)) continue;
    const value = Number(`${groups.join("")}.${part ?? "0"}`);
    // The zeros at the end of a whole number come from the rounding: 1,230,000 is 1,234,567.
    const zeros = value === 0 ? 0 : (/0*$/.exec(part ? "" : groups.join(""))?.[0].length ?? 0);
    if (Number.isFinite(value)) result.push({ value, unit: 10 ** (zeros - (part?.length ?? 0)) });
  }
  return result;
}

/** The numbers of a text with all their possible values. */
function numbersIn(text: string): { text: string; values: { value: number; unit: number }[] }[] {
  return [...text.matchAll(NUMBER)].map((match) => {
    const scale = SCALE.exec(text.slice(match.index + match[0].length))?.[1]?.toLowerCase();
    const factor = scale ? (SCALES[scale] ?? 1e6) : 1;
    const plain = readings(match[0]);
    const scaled = scale ? plain.map(({ value, unit }) => ({ value: value * factor, unit: unit * factor })) : [];
    return { text: match[0] + (scale === "%" ? "%" : scale ? ` ${scale}` : ""), values: scale === "%" ? [...plain, ...scaled] : scale ? scaled : plain };
  });
}

/** `false` for a text that has nothing to check. */
export const hasNumber = (text: string) => numbersIn(text).length > 0;

/**
 * The numbers of a text that are not in the results (spec 11.21). A number can be a rounded value or fact
 * of `source`, the chart of the text. A number of another chart must be exact, because between many values
 * there is almost always one that is near. The numbers in the names of the groups are correct too, for
 * example a year.
 */
export function unverified(text: string, results: Evidence[], source?: Evidence): string[] {
  const names = new Set(results.flatMap((r) => [r.title, ...r.columns, String(r.rows.length), ...r.rows.flat().filter((c) => typeof c === "string")]).flatMap((t) => String(t).match(/\d+/g) ?? []));
  // A year in a fact is the name of a group. It is not a value that a text can round.
  const known = results.flatMap((r) => {
    const facts = r.facts.flatMap((f) => numbersIn(f).filter((n) => !names.has(n.text))).flatMap((n) => n.values.map((v) => v.value));
    const cells = r.rows.flat().filter((c) => typeof c === "number");
    return [...cells, ...facts].map((k) => ({ k: Math.abs(k), near: r === source }));
  });
  const isKnown = ({ value, unit }: { value: number; unit: number }) =>
    known.some(({ k, near }) => Math.abs(k - value) <= Math.max(near ? Math.min((unit / 2) * 1.0001, k * ROUNDING) : 0, k * 1e-5));
  return numbersIn(text)
    .filter((n) => !names.has(n.text.replace(/^0+(?=\d)/, "")) && !names.has(n.text) && !n.values.some(isKnown))
    .map((n) => n.text);
}
