import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "../../components/ui";
import type { Step } from "./api";
import { StepFields, type StepSource } from "./StepFields";
import { newStep, stepProblem, tidy, type StepColumns } from "./steps";

export type Op = Step["op"];

/** The title of each step. */
export const OPS: Record<Op, string> = {
  filter: "Filter rows",
  select: "Keep columns",
  drop: "Remove columns",
  add_column: "Add a column with a formula",
  rename: "Rename a column",
  cast: "Change a type",
  parse_date: "Read text as dates",
  parse_number: "Read text as numbers",
  sort: "Sort rows",
  dedupe: "Remove duplicates",
  aggregate: "Group and summarize",
  join: "Merge with another table",
  union: "Append the rows of another table",
  fill_null: "Fill blanks",
  drop_nulls: "Remove rows with blanks",
  trim: "Trim white space",
  change_case: "Change case",
  mask: "Hide personal data",
  replace: "Replace a value",
  remove_outliers: "Correct outliers",
  split: "Split a column",
  split_rows: "Split a column into rows",
  blank_values: "Make values blank",
  map_values: "Correct values",
  unpivot: "Turn columns into rows",
  pivot: "Turn values into columns (pivot)",
  window: "Calculate over rows",
  bin: "Make ranges of numbers",
  encode: "Change categories to codes",
  scale: "Change the scale of numbers",
  extract: "Take a part of a text (pattern)",
  replace_pattern: "Replace a part of a text (pattern)",
  add_index: "Add the row number",
  limit: "Keep the first rows",
  sample: "Keep a sample of rows",
  partition: "Keep a random part of the rows",
  remove_rows: "Remove rows by number",
  skip_rows: "Remove the first or last rows",
  promote_header: "Use the first row as names",
  unify: "Give one spelling to equal values",
  remove_totals: "Remove rows with totals",
  sql: "SQL query",
};

/** The steps by purpose. Each step is in one group. */
export const STEP_GROUPS: Record<string, Op[]> = {
  "Blanks and outliers": ["fill_null", "drop_nulls", "blank_values", "remove_outliers"],
  Rows: ["filter", "sort", "dedupe", "limit", "sample", "partition", "skip_rows", "remove_rows", "remove_totals"],
  Columns: ["select", "drop", "rename", "cast", "add_column", "add_index", "promote_header", "mask"],
  Text: ["trim", "change_case", "unify", "replace", "map_values", "extract", "replace_pattern", "split", "split_rows", "parse_date", "parse_number"],
  "Numbers and categories": ["window", "bin", "scale", "encode"],
  "Shape of the table": ["aggregate", "pivot", "unpivot"],
  "Other tables and SQL": ["join", "union", "sql"],
};

/** Other words for a step, so the user finds it with the name of another tool. */
const WORDS: Partial<Record<Op, string>> = {
  fill_null: "impute missing null mean median interpolate",
  drop_nulls: "missing null",
  remove_outliers: "iqr z-score mad winsorize",
  add_column: "calculated dax",
  partition: "train test split",
  sample: "random",
  extract: "regex regular expression",
  replace_pattern: "regex regular expression",
  window: "lag lead rank running total moving average percent change",
  bin: "cut discretize bands group intervals",
  scale: "normalize standardize min-max logarithm",
  encode: "one-hot dummies ordinal label",
  aggregate: "group by sum",
  pivot: "crosstab wide dcast",
  unpivot: "melt long",
  join: "vlookup inner left full",
  union: "concatenate stack",
  dedupe: "distinct unique",
};

/** The groups with the steps that have all the words of `search`. The step `current` is always in the list. */
export function findSteps(search: string, current: Op): [group: string, ops: Op[]][] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.entries(STEP_GROUPS).flatMap(([group, ops]) => {
    const found = ops.filter((op) => {
      const text = `${OPS[op]} ${group} ${WORDS[op] ?? ""}`.toLowerCase();
      return op === current || words.every((w) => text.includes(w));
    });
    return found.length ? [[group, found] as [string, Op[]]] : [];
  });
}

/** The form of one recipe step (spec 11.11). With `initial`, it edits that step. */
export function StepForm({
  columns,
  datasets,
  source,
  op: firstOp = "filter",
  column,
  initial,
  submitLabel = "Add step",
  onAdd,
  onOp,
}: {
  /** The columns before the step. */
  columns: StepColumns;
  /** The other tables of the project, for a join or a union. */
  datasets: { id: string; name: string }[];
  /** The rows before the step. The form reads values and counts rows. */
  source: StepSource;
  op?: Op;
  /** The column that the form shows first. */
  column?: string;
  initial?: Step;
  submitLabel?: string;
  onAdd: (step: Step) => void;
  /** Tells the dialog which step the user selected. A step that splits a column has another form. */
  onOp?: (op: Op) => void;
}) {
  const other = datasets.at(0)?.id ?? "";
  // The form changes only the fields that the user edits, so a step keeps all its other options.
  const [step, setStep] = useState<Step>(() => initial ?? newStep(firstOp, columns, column, other));
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const groups = findSteps(search, step.op);

  function choose(op: Op) {
    if (op === step.op) return;
    onOp?.(op);
    if (op === "split" || op === "split_rows") return;
    // The steps of a table without a column selected start with the column of the step before.
    setStep(initial?.op === op ? initial : newStep(op, columns, "column" in step && step.column ? step.column : column, other));
    setError(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const ready = step === initial ? step : tidy(step);
    const problem = stepProblem(ready);
    setError(problem);
    if (problem === null) onAdd(ready);
  }

  return (
    <form onSubmit={submit} aria-label="Add a step" className="flex flex-col gap-4 md:flex-row">
      <div className="flex shrink-0 flex-col gap-1.5 md:w-60">
        <input
          type="search"
          aria-label="Find a step"
          placeholder="Find a step"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            // Enter selects the first step that fits, and does not add the step.
            e.preventDefault();
            const found = groups.flatMap(([, ops]) => ops).find((op) => op !== step.op);
            if (search.trim() && found) choose(found);
          }}
          className="h-8 rounded-md border border-border bg-bg px-2 text-text"
        />
        <select
          aria-label="Step"
          size={14}
          value={step.op}
          onChange={(e) => choose(e.target.value as Op)}
          className="max-h-[50vh] rounded-md border border-border bg-bg p-1 text-text"
        >
          {groups.map(([group, ops]) => (
            <optgroup key={group} label={group}>
              {ops.map((op) => (
                <option key={op} value={op}>
                  {OPS[op]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <StepFields key={step.op} step={step} onChange={setStep} columns={columns} datasets={datasets} source={source} />
        {error && (
          <p role="alert" className="text-xs text-danger-text">
            {error}
          </p>
        )}
        <Button type="submit" className="self-start" disabled={columns.length === 0}>
          <Plus size={14} aria-hidden />
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
