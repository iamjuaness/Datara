import type { Step } from "./api";

// Keep in sync with crates/domain/src/dataset/transform.rs.
export type Condition = Extract<Step, { op: "filter" }>["condition"];
export type ColumnType = Extract<Step, { op: "cast" }>["to"];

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

/** One line of text for a step. */
export function describe(step: Step): string {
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
  }
}
