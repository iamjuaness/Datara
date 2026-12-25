import { FUNCTION_GROUPS } from "./functions";

/** One entry of the list under the formula box. `insert` replaces the text from `start` to the caret. */
export type Suggestion = { label: string; detail: string; insert: string; start: number };

const FUNCTIONS = FUNCTION_GROUPS.flatMap((g) => g.functions).filter((f) => f.name !== "&");

const MAX = 8;

/** `true` if the position is in a text between quotes. */
function inText(before: string): boolean {
  return (before.match(/"/g) ?? []).length % 2 === 1;
}

/**
 * The entries that complete the word before the caret: functions and names of columns or measures.
 * A name can have a table, for example `Orders[Sales]`.
 */
export function suggest(text: string, caret: number, names: string[]): Suggestion[] {
  const before = text.slice(0, caret);
  if (inText(before)) return [];
  const open = before.lastIndexOf("[");
  if (open > before.lastIndexOf("]")) {
    const typed = before.slice(open + 1).toLowerCase();
    return rank(names, typed)
      .map((name) => ({ label: name, detail: "Column", insert: `[${name}]`, start: open }))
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
  const columns = rank(names, typed).map((name) => ({ label: name, detail: "Column", insert: `[${name}]`, start }));
  return [...functions, ...columns].slice(0, MAX);
}

/** The names that contain the text. The names that start with it are first. */
function rank(names: string[], typed: string): string[] {
  const starts = names.filter((n) => n.toLowerCase().startsWith(typed));
  const contains = names.filter((n) => !n.toLowerCase().startsWith(typed) && n.toLowerCase().includes(typed));
  return [...starts, ...contains];
}
