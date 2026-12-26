import { isKey } from "../report/fields";
import type { ColumnProfile, Profile, QualityIssue, Step } from "./api";

// Keep in sync with crates/domain/src/dataset/transform.rs.
export type Condition = Extract<Step, { op: "filter" }>["condition"];
export type ColumnType = Extract<Step, { op: "cast" }>["to"];
export type Aggregation = Extract<Step, { op: "aggregate" }>["aggregations"][number];
export type AggregateFunction = Aggregation["function"];
export type JoinKind = Extract<Step, { op: "join" }>["how"];
export type FillStrategy = Extract<Step, { op: "fill_null" }>["strategy"];
export type TextCase = Extract<Step, { op: "change_case" }>["case"];
export type SplitMode = NonNullable<Extract<Step, { op: "split" }>["mode"]>;

/** Tells if a split reads the names of persons. */
export const isNameMode = (mode: SplitMode | undefined) => mode === "one_surname" || mode === "two_surnames";

/** The text of each fill strategy. */
export const FILL_STRATEGIES: Record<FillStrategy, string> = {
  value: "A value",
  mean: "The mean",
  median: "The median",
  mode: "The most frequent value",
  forward: "The value above",
  backward: "The value below",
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
export const FUNCTIONS: Record<Exclude<AggregateFunction, "measure">, string> = {
  count: "Count of rows",
  distinct: "Count of different values",
  sum: "Sum",
  mean: "Mean",
  median: "Median",
  min: "Minimum",
  max: "Maximum",
  std: "Standard deviation",
  q1: "First quartile",
  q3: "Third quartile",
};

/** The name of the result column, like the backend: `count`, the name of the measure, or `<column>_<function>`. */
export function outputName(aggregation: Aggregation): string {
  if (aggregation.function === "measure") return aggregation.column ?? "";
  return aggregation.function === "count" ? "count" : `${aggregation.column ?? ""}_${aggregation.function}`;
}

export const COLUMN_TYPES: ColumnType[] = ["String", "Int64", "Float64", "Boolean", "Date", "Datetime"];

/** The name of each type for the user. */
export const TYPE_NAMES: Record<ColumnType, string> = {
  String: "Text",
  Int64: "Whole number",
  Float64: "Decimal number",
  Boolean: "True/False",
  Date: "Date",
  Datetime: "Date and time",
};

/** The name of an engine type for the user. `UInt32` is a whole number and `Datetime(…)` is a date and time. */
export function typeName(type: string): string {
  const known = /^U?Int/.test(type) ? "Int64" : /^(Float|Decimal)/.test(type) ? "Float64" : type.replace(/\(.*/, "");
  return TYPE_NAMES[known as ColumnType] ?? type;
}

/** The maximum number of steps in one recipe. */
export const MAX_STEPS = 200;

/** `false` for the conditions that do not compare with one value. */
export function needsValue(condition: Condition): boolean {
  return !["is_null", "is_not_null", "in", "not_in"].includes(condition);
}

/** `true` for the conditions that compare with a list of values. */
export function needsList(condition: Condition): boolean {
  return condition === "in" || condition === "not_in";
}

/** The date formats of the date step. The names use the letters of Excel and Power BI. */
export const DATE_FORMATS: Record<string, string> = {
  "%Y-%m-%d": "yyyy-MM-dd",
  "%d/%m/%Y": "dd/MM/yyyy",
  "%m/%d/%Y": "MM/dd/yyyy",
  "%Y/%m/%d": "yyyy/MM/dd",
  "%d-%m-%Y": "dd-MM-yyyy",
  "%m-%d-%Y": "MM-dd-yyyy",
  "%d.%m.%Y": "dd.MM.yyyy",
  "%d %b %Y": "dd MMM yyyy",
  "%B %d, %Y": "MMMM dd, yyyy",
  "%d/%m/%Y %H:%M": "dd/MM/yyyy HH:mm",
  "%m/%d/%Y %H:%M": "MM/dd/yyyy HH:mm",
  "%Y-%m-%d %H:%M:%S": "yyyy-MM-dd HH:mm:ss",
};

/** The text of each filter condition. */
export const CONDITIONS: Record<Condition, string> = {
  equals: "is",
  not_equals: "is not",
  greater: "is greater than",
  greater_or_equal: "is greater than or equal to",
  less: "is less than",
  less_or_equal: "is less than or equal to",
  contains: "contains",
  not_contains: "does not contain",
  starts_with: "starts with",
  ends_with: "ends with",
  in: "is one of",
  not_in: "is not one of",
  is_null: "is blank",
  is_not_null: "is not blank",
};

/** The tables of the project that a query names. A SQL step sends only these tables. */
export function sqlTables(query: string, datasets: { id: string; name: string }[]): { name: string; dataset_id: string }[] {
  const text = query.toLowerCase();
  return datasets
    .filter((d) => d.name.toLowerCase() !== "data" && text.includes(d.name.toLowerCase()))
    .map((d) => ({ name: d.name, dataset_id: d.id }));
}

/** A query as a step. It reads the tables that it names. `data` is the first of them, or `fallback`. */
export function sqlStep(query: string, datasets: { id: string; name: string }[], fallback: string | null): { base: string; step: Step } {
  const tables = sqlTables(query, datasets);
  return { base: tables.at(0)?.dataset_id ?? fallback ?? "", step: { op: "sql", query, tables } };
}

/** Writes row numbers with ranges, for example `3-5, 9`. */
export function rowsText(rows: number[]): string {
  const parts: [number, number][] = [];
  for (const row of [...rows].sort((a, b) => a - b)) {
    const last = parts[parts.length - 1] as [number, number] | undefined;
    if (last && row <= last[1] + 1) last[1] = row;
    else parts.push([row, row]);
  }
  return parts.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(", ");
}

/** The maximum number of positions in one step. Keep in sync with crates/domain/src/dataset/transform.rs. */
export const MAX_REMOVED_ROWS = 10_000;

/** Reads row numbers with ranges. `null` if the text has another form or too many rows. */
export function parseRowsText(text: string): number[] | null {
  const rows = new Set<number>();
  for (const part of text.split(",").map((p) => p.trim()).filter(Boolean)) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    const [from, to] = [Number(match?.[1]), Number(match?.[2] ?? match?.[1])];
    if (!match || from < 1 || to < from || to - from >= MAX_REMOVED_ROWS) return null;
    for (let row = from; row <= to; row++) rows.add(row);
  }
  return rows.size > 0 && rows.size <= MAX_REMOVED_ROWS ? [...rows].sort((a, b) => a - b) : null;
}

const countRows = (n: number) => (n === 1 ? "row" : `${n.toLocaleString("en")} rows`);

/** The first items of a list in a sentence. */
const listText = (items: string[]) => (items.length > 3 ? `${items.slice(0, 3).join(", ")} and ${items.length - 3} more` : items.join(", "));

/** One line of text for a step. `names` gives the name of each dataset of the project by id. */
export function describe(step: Step, names?: Map<string, string>): string {
  const other = (id: string) => names?.get(id) ?? "another dataset";
  switch (step.op) {
    case "select":
      return `Keep the columns ${step.columns.join(", ")}`;
    case "drop":
      return `Remove the ${step.columns.length === 1 ? "column" : "columns"} ${step.columns.join(", ")}`;
    case "rename":
      return `Rename ${step.from} to ${step.to}`;
    case "cast":
      return `Change the type of ${step.column} to ${step.to}`;
    case "add_column":
      return `Calculate ${step.name} = ${step.formula.replace(/^\s*=/, "").replace(/\s+/g, " ").trim()}`;
    case "parse_date":
      return `Read ${step.column} as dates (${DATE_FORMATS[step.format] ?? step.format})`;
    case "parse_number":
      return `Read ${step.column} as numbers${step.unit ? ` in ${step.unit}` : ""}${step.decimal_comma ? " with a decimal comma" : ""}`;
    case "filter":
      if (needsList(step.condition)) {
        const values = (step.values ?? []).map((v) => v ?? "blank");
        const list = values.length > 5 ? `${values.slice(0, 5).join(", ")} and ${values.length - 5} more` : values.join(", ");
        return `Keep the rows where ${step.column} ${CONDITIONS[step.condition]} ${list}`;
      }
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
        ? `Fill the blanks of ${step.column} with "${step.value ?? ""}"`
        : `Fill the blanks of ${step.column} with ${FILL_STRATEGIES[step.strategy].toLowerCase()}`;
    case "drop_nulls":
      return step.columns.length
        ? `Remove the rows with blanks in ${step.columns.join(", ")}`
        : "Remove the rows with blanks";
    case "trim":
      return `Remove the white space at the start and end of ${step.column}`;
    case "change_case":
      return `Change ${step.column} to ${TEXT_CASES[step.case]}`;
    case "mask":
      return step.how === "code" ? `Hide the values of ${step.column} with codes` : `Hide the values of ${step.column} with asterisks`;
    case "replace":
      return `Replace "${step.from}" with ${step.to == null ? "blank" : `"${step.to}"`} in ${step.column}`;
    case "remove_outliers":
      return `Remove the rows with outliers in ${step.column}`;
    case "split":
      if (isNameMode(step.mode)) {
        return `Split the names of ${step.column} into ${(step.names ?? []).join(", ")} with ${step.mode === "two_surnames" ? "two surnames" : "one surname"}`;
      }
      return `Split ${step.column} at ${step.mode === "last" ? "the last " : ""}${separatorName(step.separator)} into ${step.names?.join(", ") || `${step.parts} columns`}`;
    case "split_rows":
      return `Make one row for each part of ${step.column} at ${separatorName(step.separator)}`;
    case "blank_values":
      return `Make ${listText(step.values.map((v) => (v.trim() === "" ? "empty text" : `"${v}"`)))} blank in ${step.column}`;
    case "map_values":
      return `Change ${listText(step.pairs.map((p) => `"${p.from}" to "${p.to}"`))} in ${step.column}`;
    case "unpivot":
      return `Turn the columns ${step.columns.join(", ")} into rows`;
    case "add_index":
      return `Add the row number as ${step.name}`;
    case "limit":
      return `Keep the first ${step.rows.toLocaleString("en")} rows`;
    case "remove_rows": {
      const text = rowsText(step.rows);
      return `Remove ${step.rows.length === 1 ? "row" : "the rows"} ${text.length > 60 ? `${text.slice(0, 60)}… (${step.rows.length} rows)` : text}`;
    }
    case "skip_rows":
      return `Remove ${[step.first > 0 && `the first ${countRows(step.first)}`, step.last > 0 && `the last ${countRows(step.last)}`].filter(Boolean).join(" and ")}`;
    case "unify":
      return `Give one spelling to the equal values of ${step.column}`;
    case "remove_totals":
      return `Remove the rows with totals in ${step.column}`;
    case "promote_header":
      return "Use the first row as the column names";
    case "sample":
      return `Keep a sample of ${step.rows.toLocaleString("en")} rows`;
    case "sql":
      return `SQL: ${step.query.replace(/\s+/g, " ").trim()}`;
  }
}

/** The text of a separator in a sentence. */
export const separatorName = (separator: string) => (separator.trim() === "" ? "a space" : `"${separator}"`);

/** Two columns of a table cannot have the same name, so a new name gets a number. `removed` is free. */
export function freeNames(names: string[], columns: string[], removed: string | null): string[] {
  const used = new Set(columns.filter((c) => c !== removed));
  return names.map((name) => {
    let free = name;
    for (let n = 2; used.has(free); n++) free = `${name} ${n}`;
    used.add(free);
    return free;
  });
}

/** The step that a split hint describes. */
export function splitStep(column: string, hint: NonNullable<ColumnProfile["split"]>, columns: string[]): Step {
  if (hint.type === "rows") return { op: "split_rows", column, separator: hint.separator };
  const { separator, mode } = hint;
  return { op: "split", column, separator, mode, parts: hint.names.length, names: freeNames(hint.names, columns, column), remove: true };
}

/** The share of blanks from which a column has too little data to fill. */
const MOST_BLANKS = 0.6;

/** The steps for the blanks of a column, the best for its data first. */
function blankSteps(column: ColumnProfile | undefined, name: string, blanks: number, rows: number): Step[] {
  const fill = (strategy: FillStrategy, value: string | null = null): Step => ({ op: "fill_null", column: name, strategy, value });
  const remove: Step = { op: "drop_nulls", columns: [name] };
  const drop: Step = { op: "drop", columns: [name] };
  if (blanks === rows) return [drop];
  const filled = rows - blanks;
  let best: Step[] = [remove, fill("forward")];
  if (column?.numeric) {
    const { mean, median, std } = column.numeric;
    // A few very large values move the mean, but not the median.
    const symmetric = mean !== null && median !== null && std !== null && Math.abs(mean - median) <= std / 5;
    best = isKey(name) ? [remove] : !symmetric ? [fill("median"), fill("mean"), remove] : [fill("mean"), fill("median"), remove];
  } else if (!column || column.data_type === "Boolean") {
    best = [fill("mode"), remove];
  } else if (column.data_type === "String") {
    const frequent = (column.top_values[0]?.count ?? 0) >= filled / 2;
    best = isKey(name) ? [remove] : frequent ? [fill("mode"), fill("value", UNKNOWN), remove] : [fill("value", UNKNOWN), fill("mode"), remove];
  }
  return blanks >= rows * MOST_BLANKS ? [drop, ...best] : [...best, drop];
}

/** The text for a blank in a column of categories. */
export const UNKNOWN = "Unknown";

/**
 * The recipe steps that fix a quality issue (spec 11.12). More than one step are alternatives: the user
 * selects one, and the first is the best for the data. The list is empty when no step fixes the issue.
 */
export function suggestSteps(issue: QualityIssue, profile: Pick<Profile, "row_count" | "columns">): Step[] {
  if (issue.kind === "duplicate_rows") return [{ op: "dedupe", columns: [] }];
  const column = issue.column;
  if (column === null) return [];
  const found = profile.columns.find((c) => c.name === column);
  switch (issue.kind) {
    case "nulls":
      return blankSteps(found, column, issue.count, profile.row_count);
    case "variants":
      return [{ op: "unify", column }];
    case "totals":
      return [{ op: "remove_totals", column }];
    case "whitespace":
      return [{ op: "trim", column }];
    case "constant":
      return [{ op: "drop", columns: [column] }];
    case "outliers":
      return [{ op: "remove_outliers", column }];
    case "placeholders":
      return found?.placeholders?.length ? [{ op: "blank_values", column, values: found.placeholders.map((p) => p.value) }] : [];
    case "typos":
      return found?.typos?.length ? [{ op: "map_values", column, pairs: found.typos.map(({ from, to }) => ({ from, to })) }] : [];
    case "split": {
      if (!found?.split) return [];
      const step = splitStep(column, found.split, profile.columns.map((c) => c.name));
      if (step.op !== "split" || !isNameMode(step.mode)) return [step];
      return [step, { ...step, mode: step.mode === "one_surname" ? "two_surnames" : "one_surname" }];
    }
    case "text_date":
      if (issue.hint?.type !== "date") return [];
      return [issue.hint.format, issue.hint.other].flatMap((format) =>
        format ? [{ op: "parse_date" as const, column, format }] : [],
      );
    case "text_number":
      return issue.hint?.type === "number"
        ? [{ op: "parse_number", column, decimal_comma: issue.hint.decimal_comma, unit: issue.hint.unit ?? null }]
        : [];
  }
}
