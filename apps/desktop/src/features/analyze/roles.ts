import { isKey, isPrediction } from "../report/fields";
import { datesOf, groupsOf, periodOf, valuesOf, type TableFacts } from "../report/quickReport";
import { isDateType, isNumberType } from "../report/query";
import type { Table } from "../model/doc";

/** The Python Worker refuses a text column with more categories. */
const MAX_CATEGORIES = 50;

/** The columns that fit each part of an analysis, the best first. The user can select other columns. */
export type Roles = {
  /** `null` without the facts of the table. */
  rows: number | null;
  all: string[];
  numbers: string[];
  groups: string[];
  /** The groups with two values, for a comparison of two means. */
  pairs: string[];
  dates: string[];
  /** The period that gives a clear forecast for the first date. */
  period: "day" | "month";
  /** The columns that can explain another column. */
  features: string[];
  /** The column that a prediction model can predict, and its kind. */
  target: { column: string; task: "regression" | "classification" } | null;
};

export function rolesOf(table: Table, facts: TableFacts | null): Roles {
  const all = table.columns.map((c) => c.name);
  if (!facts) return { rows: null, all, numbers: [], groups: [], pairs: [], dates: [], period: "day", features: [], target: null };
  const own = { ...facts, columns: facts.columns.filter((c) => c.dataset === table.id) };
  const values = valuesOf(table, facts);
  const isNumber = (name: string) => own.columns.some((c) => c.name === name && isNumberType(c.type));
  const names = (share: boolean) => values.flatMap((v) => (v.column !== null && (v.fn === "share") === share ? [v.column] : []));
  const groups = groupsOf(own, { fn: "count", column: null }).map((c) => c.name);
  const best = values[0];
  const dates = datesOf(table, facts);
  return {
    rows: facts.rows,
    all,
    // A column with 0 and 1 is a number too.
    numbers: [...names(false), ...names(true).filter(isNumber)],
    groups,
    pairs: groups.filter((name) => own.columns.some((c) => c.name === name && c.distinct === 2)),
    dates,
    period: dates.length > 0 && periodOf(facts, table.id, dates[0]) !== "day" ? "month" : "day",
    features: own.columns
      .filter((c) => !isKey(c.name) && !isPrediction(c.name) && !isDateType(c.type) && c.distinct > 1 && (isNumberType(c.type) ? c.distinct < facts.rows || !/^U?Int/.test(c.type) : c.distinct <= MAX_CATEGORIES))
      .map((c) => c.name),
    target: best.column === null ? null : { column: best.column, task: best.fn === "share" ? "classification" : "regression" },
  };
}

/** The kind of the model that predicts a column. */
export function taskOf(roles: Roles, column: string): "regression" | "classification" {
  if (roles.target?.column === column) return roles.target.task;
  return roles.numbers.includes(column) && !roles.pairs.includes(column) ? "regression" : "classification";
}
