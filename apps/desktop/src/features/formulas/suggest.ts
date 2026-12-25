import { FUNCTION_GROUPS } from "./functions";

/** One entry of the list under the formula box. `insert` replaces the text from `start` to the caret. */
export type Suggestion = { label: string; detail: string; insert: string; start: number };

const FUNCTIONS = FUNCTION_GROUPS.flatMap((g) => g.functions).filter((f) => f.name !== "&");

const MAX = 8;

/** `true` if the position is in a text between quotes. */
function inText(before: string): boolean {
  return (before.match(/"/g) ?? []).length % 2 === 1;
}

/** The table name just before a `[`. */
const TABLE = /(?:'([^']+)'|([\p{L}_][\p{L}\p{N}_]*))$/u;

/** A name with a table, for example `'Orders'[Sales]`, already has its brackets. */
const written = (name: string) => (name.includes("[") ? name : `[${name}]`);

/**
 * The entries that complete the word before the caret: functions and names of columns or measures.
 * A name can have a table, for example `'Orders'[Sales]`.
 */
export function suggest(text: string, caret: number, names: string[]): Suggestion[] {
  const before = text.slice(0, caret);
  if (inText(before)) return [];
  const open = before.lastIndexOf("[");
  if (open > before.lastIndexOf("]")) {
    const typed = before.slice(open + 1).toLowerCase();
    const table = TABLE.exec(before.slice(0, open));
    const prefix = table && `'${table[1] ?? table[2]}'[`.toLowerCase();
    const list = names.filter((n) => (prefix ? n.toLowerCase().startsWith(prefix) : !n.includes("[")));
    return rank(list, typed)
      .map((name) => ({ label: name, detail: "Column", insert: written(name), start: open - (table?.[0].length ?? 0) }))
      .slice(0, MAX);
  }
  const word = /[\p{L}_][\p{L}\p{N}_.]*$/u.exec(before)?.[0] ?? "";
  if (word === "") return [];
  const start = caret - word.length;
  const typed = word.toLowerCase();
  const functions = FUNCTIONS.filter((f) => f.name.toLowerCase().startsWith(typed)).map((f) => ({
    label: f.name,
    detail: f.text,
    insert: `${f.name}(`,
    start,
  }));
  const columns = rank(names, typed).map((name) => ({ label: name, detail: "Column", insert: written(name), start }));
  return [...functions, ...columns].slice(0, MAX);
}

/** The names that contain the text. The names that start with it are first. */
function rank(names: string[], typed: string): string[] {
  const starts = names.filter((n) => n.toLowerCase().startsWith(typed));
  const contains = names.filter((n) => !n.toLowerCase().startsWith(typed) && n.toLowerCase().includes(typed));
  return [...starts, ...contains];
}
