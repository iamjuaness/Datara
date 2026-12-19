import type { QualityIssue, Step } from "./api";

// Keep in sync with crates/domain/src/dataset/transform.rs.
export type Condition = Extract<Step, { op: "filter" }>["condition"];
export type ColumnType = Extract<Step, { op: "cast" }>["to"];
export type Aggregation = Extract<Step, { op: "aggregate" }>["aggregations"][number];
export type AggregateFunction = Aggregation["function"];
export type JoinKind = Extract<Step, { op: "join" }>["how"];
export type FillStrategy = Extract<Step, { op: "fill_null" }>["strategy"];
export type TextCase = Extract<Step, { op: "change_case" }>["case"];

/** The text of each fill strategy. */
export const FILL_STRATEGIES: Record<FillStrategy, string> = {
  value: "A value",
  mean: "The mean",
  median: "The median",
  mode: "The most frequent value",
};

/** The text of each text case. */
export const TEXT_CASES: Record<TextCase, string> = {
  lower: "lowercase",
  upper: "UPPERCASE",
};

/** The text of each join kind. */
export const JOIN_KINDS: Record<JoinKind, string> = {
  inner: "Only rows with a match",
  left: "All rows",
};

/** The text of each aggregate function. */
export const FUNCTIONS: Record<AggregateFunction, string> = {
  count: "Count of rows",
  sum: "Sum",
  mean: "Mean",
  min: "Minimum",
  max: "Maximum",
};

/** The name of the result column, like the backend: `count` or `<column>_<function>`. */
export function outputName(aggregation: Aggregation): string {
  return aggregation.function === "count" ? "count" : `${aggregation.column ?? ""}_${aggregation.function}`;
}

export const COLUMN_TYPES: ColumnType[] = ["String", "Int64", "Float64", "Boolean", "Date", "Datetime"];

/** The maximum number of steps in one recipe. */
export const MAX_STEPS = 50;

/** `false` for the conditions that do not compare with a value. */
export function needsValue(condition: Condition): boolean {
  return condition !== "is_null" && condition !== "is_not_null";
}

/** The text of each filter condition. */
export const CONDITIONS: Record<Condition, string> = {
  equals: "is",
  not_equals: "is not",
  greater: "is greater than",
  greater_or_equal: "is greater than or equal to",
  less: "is less than",
  less_or_equal: "is less than or equal to",
  contains: "contains",
  is_null: "is null",
  is_not_null: "is not null",
};

/** One line of text for a step. `names` gives the name of each dataset of the project by id. */
export function describe(step: Step, names?: Map<string, string>): string {
  const other = (id: string) => names?.get(id) ?? "another dataset";
  switch (step.op) {
    case "select":
      return `Keep the columns ${step.columns.join(", ")}`;
    case "rename":
      return `Rename ${step.from} to ${step.to}`;
    case "cast":
      return `Change the type of ${step.column} to ${step.to}`;
    case "filter":
      if (!needsValue(step.condition)) return `Keep the rows where ${step.column} ${CONDITIONS[step.condition]}`;
      return `Keep the rows where ${step.column} ${CONDITIONS[step.condition]} "${step.value ?? ""}"`;
    case "sort":
      return `Sort by ${step.column}${step.descending ? ", descending" : ""}`;
    case "dedupe":
      return step.columns.length ? `Remove duplicate rows by ${step.columns.join(", ")}` : "Remove duplicate rows";
    case "aggregate": {
      const results = step.aggregations.map(outputName).join(", ");
      return step.by.length ? `Group by ${step.by.join(", ")} with ${results}` : `Summarize all rows with ${results}`;
    }
    case "join": {
      const keys = step.on.map((k) => `${k.left} = ${k.right}`).join(", ");
      return `Join ${other(step.dataset_id)} on ${keys} (${JOIN_KINDS[step.how].toLowerCase()})`;
    }
    case "union":
      return `Add the rows of ${other(step.dataset_id)}`;
    case "fill_null":
      return step.strategy === "value"
        ? `Fill the nulls of ${step.column} with "${step.value ?? ""}"`
        : `Fill the nulls of ${step.column} with ${FILL_STRATEGIES[step.strategy].toLowerCase()}`;
    case "drop_nulls":
      return step.columns.length
        ? `Remove the rows with nulls in ${step.columns.join(", ")}`
        : "Remove the rows with nulls";
    case "trim":
      return `Remove the white space at the start and end of ${step.column}`;
    case "change_case":
      return `Change ${step.column} to ${TEXT_CASES[step.case]}`;
    case "replace":
      return `Replace "${step.from}" with ${step.to == null ? "null" : `"${step.to}"`} in ${step.column}`;
    case "remove_outliers":
      return `Remove the rows with outliers in ${step.column}`;
    case "sql":
      return `SQL: ${step.query.replace(/\s+/g, " ").trim()}`;
  }
}

/**
 * The recipe step that fixes a quality issue (spec 11.12). `columns` are the columns of the version.
 * A null column is numeric when `numeric` is true. The function returns null when no step fixes the issue.
 */
export function suggestStep(issue: QualityIssue, columns: string[], numeric: boolean): Step | null {
  const column = issue.column;
  switch (issue.kind) {
    case "duplicate_rows":
      return { op: "dedupe", columns: [] };
    case "nulls":
      return column === null ? null : { op: "fill_null", column, strategy: numeric ? "median" : "mode" };
    case "whitespace":
      return column === null ? null : { op: "trim", column };
    case "constant":
      return column === null ? null : { op: "select", columns: columns.filter((name) => name !== column) };
    case "outliers":
      return column === null ? null : { op: "remove_outliers", column };
  }
}
