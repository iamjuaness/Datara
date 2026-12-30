import { isKey } from "../report/fields";
import { isNumberType, isWholeType } from "../report/query";
import type { ColumnProfile, Profile, QualityIssue, Step } from "./api";

// Keep in sync with crates/domain/src/dataset/transform.rs.
export type Condition = Extract<Step, { op: "filter" }>["condition"];
export type ColumnType = Extract<Step, { op: "cast" }>["to"];
export type Aggregation = Extract<Step, { op: "aggregate" }>["aggregations"][number];
export type AggregateFunction = Aggregation["function"];
export type JoinKind = Extract<Step, { op: "join" }>["how"];
export type FillStrategy = Extract<Step, { op: "fill_null" }>["strategy"];
export type TextCase = Extract<Step, { op: "change_case" }>["case"];
type StepOf<O extends Step["op"]> = Extract<Step, { op: O }>;
export type OutlierMethod = NonNullable<StepOf<"remove_outliers">["method"]>;
export type OutlierAction = NonNullable<StepOf<"remove_outliers">["action"]>;
export type WindowFunction = StepOf<"window">["function"];
export type BinMethod = StepOf<"bin">["method"];
export type EncodeMode = StepOf<"encode">["how"];
export type ScaleMode = StepOf<"scale">["how"];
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
  interpolate: "A straight line between the near values",
};

/** The text of each way to find outliers. */
export const OUTLIER_METHODS: Record<OutlierMethod, string> = {
  iqr: "Interquartile range (IQR)",
  zscore: "Z-score: distance from the mean",
  mad: "MAD: distance from the median",
  percentile: "Percentiles",
};

/** The name and the usual value of the limit of each method. */
export const OUTLIER_LIMITS: Record<OutlierMethod, { label: string; usual: string }> = {
  iqr: { label: "Interquartile ranges", usual: "1.5" },
  zscore: { label: "Standard deviations", usual: "3" },
  mad: { label: "Modified z-score", usual: "3.5" },
  percentile: { label: "Percent on each side", usual: "1" },
};

/** The text of each action on an outlier. */
export const OUTLIER_ACTIONS: Record<OutlierAction, string> = {
  remove: "Remove the row",
  cap: "Change it to the limit",
  blank: "Make it blank",
  flag: "Mark it in a new column",
};

/** The text of each calculation on near rows. */
export const WINDOW_FUNCTIONS: Record<WindowFunction, string> = {
  rank: "Rank (equal values share it, then it skips)",
  dense_rank: "Rank without gaps",
  row_number: "Row number",
  lag: "Value of a row before",
  lead: "Value of a row after",
  difference: "Difference from a row before",
  percent_change: "Percent change from a row before",
  running_total: "Running total",
  moving_average: "Moving average",
  moving_sum: "Moving sum",
  share_of_total: "Share of the total",
};

/** The usual `size` of a calculation. A calculation without `size` is not here. */
export const WINDOW_SIZES: Partial<Record<WindowFunction, number>> = { lag: 1, lead: 1, difference: 1, percent_change: 1, moving_average: 3, moving_sum: 3 };

/** These calculations read the complete group, so the order of the rows does not change them. */
export const hasOrder = (fn: WindowFunction) => fn !== "rank" && fn !== "dense_rank" && fn !== "share_of_total";

/** The text of each way to make ranges. */
export const BIN_METHODS: Record<BinMethod, string> = {
  width: "The same width",
  quantile: "The same number of rows",
  edges: "My limits",
};

/** The text of each kind of code. */
export const ENCODINGS: Record<EncodeMode, string> = {
  one_hot: "One column for each value (1 or 0)",
  ordinal: "One column with the position in the list",
};

/** The text of each scale. */
export const SCALES: Record<ScaleMode, string> = {
  standard: "Standard: mean 0 and standard deviation 1",
  min_max: "From 0 to 1",
  robust: "Robust: median 0 and interquartile range 1",
  log: "Natural logarithm",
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
  full: "All rows of the two tables",
  semi: "Only rows with a match, no new columns",
  anti: "Rows without a match",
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

/** The groups of a step in a sentence, for example ` by sex and ranges of age (18, 60)`. */
function groupText(by: string[] = [], bands: { column: string; edges: string[] }[] = []): string {
  const groups = [...by, ...bands.map((b) => `ranges of ${b.column} (${b.edges.join(", ")})`)];
  return groups.length ? ` by ${groups.join(" and ")}` : "";
}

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
      return `Sort by ${[step, ...(step.then ?? [])].map((k) => `${k.column}${k.descending ? ", descending" : ""}`).join(", then by ")}`;
    case "dedupe":
      return step.columns.length ? `Remove duplicate rows by ${step.columns.join(", ")}` : "Remove duplicate rows";
    case "aggregate": {
      const results = step.aggregations.map(outputName).join(", ");
      return step.by.length ? `Group by ${step.by.join(", ")} with ${results}` : `Summarize all rows with ${results}`;
    }
    case "join": {
      const keys = step.on.map((k) => `${k.left} = ${k.right}`).join(", ");
      if (step.how === "semi") return `Keep the rows with a match in ${other(step.dataset_id)} on ${keys}`;
      if (step.how === "anti") return `Keep the rows without a match in ${other(step.dataset_id)} on ${keys}`;
      return `Join ${other(step.dataset_id)} on ${keys} (${JOIN_KINDS[step.how].toLowerCase()})`;
    }
    case "union":
      return `Add the rows of ${other(step.dataset_id)}${step.fill ? " with all the columns" : ""}${step.source ? `, and the origin of each row in ${step.source.name}` : ""}`;
    case "fill_null": {
      const groups = groupText(step.by, step.bands);
      const text =
        step.strategy === "value"
          ? `Fill the blanks of ${step.column} with "${step.value ?? ""}"`
          : `Fill the blanks of ${step.column} with ${FILL_STRATEGIES[step.strategy].toLowerCase()}${groups}${groups && step.fallback === "blank" ? ". A group without values stays blank" : ""}`;
      const rounded = step.round ? `${text}. Round for a whole-number column` : text;
      return step.flag ? `${rounded}. Mark them in ${step.flag}` : rounded;
    }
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
    case "remove_outliers": {
      const method = step.method ?? "iqr";
      const how = step.method || step.limit ? ` (${OUTLIER_METHODS[method].split(":")[0]}, ${step.limit ?? OUTLIER_LIMITS[method].usual})` : "";
      const text = {
        remove: `Remove the rows with outliers in ${step.column}`,
        cap: `Limit the outliers of ${step.column}`,
        blank: `Make the outliers of ${step.column} blank`,
        flag: `Mark the outliers of ${step.column} in ${step.name ?? `${step.column}_outlier`}`,
      }[step.action ?? "remove"];
      return `${text}${groupText(step.by)}${how}`;
    }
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
      return `Keep a ${step.seed == null ? "" : "random "}sample of ${step.rows.toLocaleString("en")} rows${step.by?.length ? ` with the shares of ${step.by.join(", ")}` : ""}`;
    case "partition":
      return `Keep the random part from ${step.from}% to ${step.to}% (seed ${step.seed})${step.by?.length ? ` with the shares of ${step.by.join(", ")}` : ""}`;
    case "pivot": {
      const cells = step.function === "count" || step.function === "measure" ? "the count of rows" : `the ${FUNCTIONS[step.function].toLowerCase()} of ${step.value}`;
      return `Turn ${listText(step.values)} of ${step.column} into columns with ${cells} by ${step.rows.join(", ")}`;
    }
    case "window": {
      const size = WINDOW_SIZES[step.function] && ` (${countRows(step.size ?? WINDOW_SIZES[step.function] ?? 1).replace(/^row$/, "1 row")})`;
      const order = step.order_by && hasOrder(step.function) ? ` in the order of ${step.order_by}` : "";
      return `Calculate ${step.name} = ${WINDOW_FUNCTIONS[step.function].replace(/ \(.*/, "").toLowerCase()}${step.column ? ` of ${step.column}` : ""}${size ?? ""}${groupText(step.by)}${order}${step.descending ? ", descending" : ""}`;
    }
    case "bin":
      return `Put the ranges of ${step.column} in ${step.name} (${step.method === "edges" ? (step.edges ?? []).join(", ") : `${step.count ?? 2} with ${BIN_METHODS[step.method].toLowerCase()}`})`;
    case "encode":
      return step.how === "one_hot" ? `Make a column with 1 or 0 for ${listText(step.values)} of ${step.column}` : `Change ${step.column} to codes in the order ${listText(step.values)}`;
    case "scale":
      return `Scale ${step.column}${step.name ? ` as ${step.name}` : ""} (${SCALES[step.how].split(":")[0].toLowerCase()})`;
    case "extract":
      return `Take the part of ${step.column} that fits ${step.pattern} as ${step.name}`;
    case "replace_pattern":
      return `Replace the parts of ${step.column} that fit ${step.pattern} with "${step.to}"`;
    case "sql":
      return `SQL: ${step.query.replace(/\s+/g, " ").trim()}`;
  }
}

/** The columns of a table for a new step. */
export type StepColumns = { name: string; data_type: string }[];

const NUMBER_STEPS: Step["op"][] = ["remove_outliers", "bin", "scale"];
const TEXT_STEPS: Step["op"][] = ["trim", "change_case", "unify", "remove_totals", "parse_date", "parse_number", "blank_values", "map_values", "extract", "replace_pattern", "split_rows", "split"];

/** The names of the columns that a step can read. */
export function columnsFor(op: Step["op"], columns: StepColumns): string[] {
  const fits = NUMBER_STEPS.includes(op) ? isNumberType : TEXT_STEPS.includes(op) ? (type: string) => type === "String" : () => true;
  return columns.filter((c) => fits(c.data_type)).map((c) => c.name);
}

/** A new step with its usual options. `wanted` is the selected column, and `other` is another table. */
export function newStep(op: Step["op"], columns: StepColumns, wanted: string | undefined, other: string): Step {
  const choices = columnsFor(op, columns);
  const column = wanted !== undefined && choices.includes(wanted) ? wanted : (choices[0] ?? "");
  const chosen = wanted === undefined ? [] : [wanted];
  switch (op) {
    case "select":
    case "drop":
    case "dedupe":
    case "drop_nulls":
      return { op, columns: chosen };
    case "unpivot":
      return { op, columns: chosen, name: "Attribute", value: "Value" };
    case "rename":
      return { op, from: column, to: "" };
    case "cast":
      return { op, column, to: "String" };
    case "add_column":
      return { op, name: "", formula: "" };
    case "parse_date":
      return { op, column, format: "%d/%m/%Y" };
    case "parse_number":
      return { op, column, decimal_comma: false, unit: null };
    case "filter":
      return { op, column, condition: "equals", value: "" };
    case "sort":
      return { op, column, descending: false };
    case "aggregate":
      return { op, by: chosen, aggregations: [{ function: "count", column: null }] };
    case "join":
      return { op, dataset_id: other, version_id: null, how: "left", on: [] };
    case "union":
      return { op, dataset_id: other, version_id: null };
    case "fill_null":
      return { op, column, strategy: "value", value: "" };
    case "change_case":
      return { op, column, case: "lower" };
    case "mask":
      return { op, column, how: "code" };
    case "replace":
      return { op, column, from: "", to: null };
    case "trim":
    case "unify":
    case "remove_totals":
    case "remove_outliers":
      return { op, column };
    case "split":
      return { op, column, separator: " ", parts: 2 };
    case "split_rows":
      return { op, column, separator: "," };
    case "blank_values":
      return { op, column, values: [] };
    case "map_values":
      return { op, column, pairs: [] };
    case "add_index":
      return { op, name: "" };
    case "limit":
    case "sample":
      return { op, rows: 0 };
    case "remove_rows":
      return { op, rows: [] };
    case "skip_rows":
      return { op, first: 0, last: 0 };
    case "promote_header":
      return { op };
    case "sql":
      return { op, query: "", tables: [] };
    case "partition":
      return { op, from: 0, to: 80, seed: SEED };
    case "pivot":
      return { op, rows: [], column, values: [], value: columns.find((c) => isNumberType(c.data_type))?.name ?? "", function: columns.some((c) => isNumberType(c.data_type)) ? "sum" : "count" };
    case "window":
      return { op, name: "", function: "rank", column };
    case "bin":
      return { op, column, name: "", method: "width", count: 5 };
    case "encode":
      return { op, column, how: "one_hot", values: [] };
    case "scale":
      return { op, column, how: "standard" };
    case "extract":
      return { op, column, pattern: "", name: "" };
    case "replace_pattern":
      return { op, column, pattern: "", to: "" };
  }
}

/** The first seed of a random step. Another number gives other rows. */
export const SEED = 42;

/** The usual name of the new column of a step. */
export function usualName(step: Step): string {
  switch (step.op) {
    case "add_index":
      return "Index";
    case "window":
      return step.function === "row_number" ? "row_number" : `${step.column ?? ""}_${step.function}`;
    case "bin":
      return `${step.column}_range`;
    case "extract":
      return `${step.column}_part`;
    case "remove_outliers":
      return `${step.column}_outlier`;
    default:
      return "";
  }
}

/** Removes the spaces at the ends of the names, and gives the usual name to a new column without a name. */
export function tidy(step: Step): Step {
  switch (step.op) {
    case "rename":
      return { ...step, to: step.to.trim() };
    case "add_column":
      return { ...step, name: step.name.trim(), formula: step.formula.trim() };
    case "add_index":
    case "window":
    case "bin":
    case "extract":
      return { ...step, name: step.name.trim() || usualName(step) };
    case "sql":
      return { ...step, query: step.query.trim() };
    default:
      return step;
  }
}

/** Reads numbers between commas, semicolons or spaces, for example `18, 30`. */
export const numberList = (text: string) => text.split(/[,;\s]+/).filter(Boolean);

/** What is wrong with a list of limits. */
function edgesProblem(edges: string[]): string | null {
  if (edges.length === 0) return "Enter the limits of the ranges, for example 18, 30, 45.";
  const numbers = edges.map(Number);
  if (numbers.some((n) => !Number.isFinite(n))) return `${edges[numbers.findIndex((n) => !Number.isFinite(n))]} is not a number. Write decimals with a point.`;
  return numbers.some((n, i) => i > 0 && n <= numbers[i - 1]) ? "Write the limits from small to large." : null;
}

const MAX_VALUE_COLUMNS = 200;
const valuesProblem = (values: string[], most: number) =>
  values.length === 0 ? "Select one or more values." : values.length > most ? `Select a maximum of ${most.toLocaleString("en")} values.` : null;

/** What the user must correct before the step can run, or `null`. The engine checks the rest. */
export function stepProblem(step: Step): string | null {
  // An empty column means that the table has no column of the correct type.
  if ("column" in step && step.column === "") return "The table has no column for this step.";
  switch (step.op) {
    case "select":
    case "drop":
    case "unpivot":
      if (step.columns.length === 0) return "Select one or more columns.";
      return step.op === "unpivot" && (!step.name.trim() || !step.value.trim() || step.name === step.value) ? "Enter two different names for the new columns." : null;
    case "rename":
      return step.to.trim() ? null : "Enter the new name.";
    case "add_column":
      return !step.name.trim() ? "Enter the name of the column." : step.formula.trim() ? null : "Enter a formula.";
    case "filter":
      if (needsList(step.condition)) return step.values?.length ? null : "Select one or more values.";
      return needsValue(step.condition) && !step.value ? "Enter a value." : null;
    case "aggregate": {
      const names = step.aggregations.map(outputName);
      const twice = names.find((n, i) => names.indexOf(n) !== i);
      return names.length === 0 ? "Add one or more summaries." : twice === undefined ? null : `The summary ${twice} is two times in the list.`;
    }
    case "join":
      return step.dataset_id && step.on.length && step.on.every((k) => k.left && k.right) ? null : "Select a table and its key column.";
    case "union":
      if (!step.dataset_id) return "Select a table.";
      return step.source && !step.source.name.trim() ? "Enter the name of the column with the origin." : null;
    case "fill_null":
      if (step.strategy === "value") return step.value ? null : "Enter a value.";
      return (step.bands ?? []).map((b) => edgesProblem(b.edges)).find((e) => e !== null) ?? null;
    case "remove_outliers": {
      if (step.limit == null) return null;
      const limit = step.limit.trim() === "" ? NaN : Number(step.limit);
      return limit > 0 && limit < (step.method === "percentile" ? 50 : Infinity) ? null : "The limit is a number larger than 0. For the percentiles, it is less than 50.";
    }
    case "replace":
      return step.from === "" ? "Enter the value to replace." : null;
    case "blank_values":
      return step.values.length ? null : "Enter one or more values.";
    case "map_values":
      return step.pairs.length ? null : "Enter one or more lines, for example Calli → Cali.";
    case "limit":
    case "sample":
      return step.rows > 0 ? null : "Enter a number of rows.";
    case "remove_rows":
      return step.rows.length ? null : `Enter row numbers, for example 3-5, 9. One step removes a maximum of ${MAX_REMOVED_ROWS.toLocaleString("en")} rows.`;
    case "skip_rows":
      return step.first + step.last > 0 ? null : "Enter a number of rows.";
    case "sql":
      return step.query.trim() ? null : "Enter a SQL query.";
    case "partition":
      return step.from < step.to && step.to <= 100 ? null : "A part goes from a smaller to a larger percent, from 0 to 100.";
    case "pivot":
      if (step.rows.length === 0) return "Select one or more columns for the rows.";
      return step.function !== "count" && !step.value ? "Select the column to summarize." : valuesProblem(step.values, MAX_VALUE_COLUMNS);
    case "window":
      return step.function !== "row_number" && !step.column ? "Select the column of the calculation." : null;
    case "bin": {
      const ranges = step.method === "edges" ? (step.edges ?? []).length + 1 : (step.count ?? 0);
      const wrong = step.method === "edges" ? edgesProblem(step.edges ?? []) : ranges >= 2 && ranges <= 100 ? null : "Make from 2 to 100 ranges.";
      return wrong ?? (step.labels?.length && step.labels.length !== ranges ? `The step makes ${ranges} ranges. Write a name for each one.` : null);
    }
    case "encode":
      return valuesProblem(step.values, step.how === "one_hot" ? MAX_VALUE_COLUMNS : 1000);
    case "extract":
    case "replace_pattern":
      return step.pattern ? null : "Enter a pattern.";
    default:
      return null;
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

/** A new mean or median fill of a whole-number column rounds. An old step keeps its result. */
export function roundFill(strategy: FillStrategy, type: string | undefined): { round?: true } {
  return (strategy === "mean" || strategy === "median") && isWholeType(type ?? "") ? { round: true } : {};
}

/** The share of blanks from which a column has too little data to fill. */
const MOST_BLANKS = 0.6;

/** The steps for the blanks of a column, the best for its data first. */
function blankSteps(column: ColumnProfile | undefined, name: string, blanks: number, rows: number): Step[] {
  const fill = (strategy: FillStrategy, value: string | null = null): Step => ({ op: "fill_null", column: name, strategy, value, ...roundFill(strategy, column?.data_type) });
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
