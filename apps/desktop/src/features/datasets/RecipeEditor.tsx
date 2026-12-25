import { Plus, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button, Card, TextField } from "../../components/ui";
import { FormulaInput } from "../formulas/FormulaInput";
import { useApplyRecipe, useDataset, useDatasets, type Step } from "./api";
import {
  COLUMN_TYPES,
  CONDITIONS,
  DATE_FORMATS,
  FILL_STRATEGIES,
  FUNCTIONS,
  JOIN_KINDS,
  TEXT_CASES,
  MAX_STEPS,
  describe,
  needsList,
  needsValue,
  outputName,
  type AggregateFunction,
  type Aggregation,
  type ColumnType,
  type Condition,
  type FillStrategy,
  type JoinKind,
  type TextCase,
} from "./steps";

type Op = Step["op"];

const OPS: Record<Op, string> = {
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
  join: "Join a dataset",
  union: "Add rows of a dataset",
  fill_null: "Fill nulls",
  drop_nulls: "Remove rows with nulls",
  trim: "Trim white space",
  change_case: "Change case",
  replace: "Replace a value",
  remove_outliers: "Remove outliers",
  split: "Split a column",
  unpivot: "Turn columns into rows",
  add_index: "Add the row number",
  limit: "Keep the first rows",
  sample: "Keep a sample of rows",
  sql: "SQL query",
};

/**
 * Builds a recipe step by step (spec 11.11). The Data card shows each change at once.
 * "Apply" saves the result as a new version in a job.
 */
export function RecipeEditor({
  datasetId,
  projectId,
  steps,
  columns,
  onChange,
}: {
  datasetId: string;
  projectId: string;
  steps: Step[];
  /** The columns after the current steps. */
  columns: string[];
  onChange: (steps: Step[]) => void;
}) {
  const apply = useApplyRecipe(projectId);
  const datasets = useDatasets(projectId).data ?? [];
  const names = new Map(datasets.map((d) => [d.id, d.name]));

  return (
    <Card
      title="Recipe"
      description="Add steps to change the data. The Data card shows the result. The stored file does not change until you apply the recipe."
    >
      <div className="flex flex-col gap-4">
        {steps.length > 0 && (
          <ol className="flex flex-col gap-1" aria-label="Recipe steps">
            {steps.map((step, index) => (
              <li key={index} className="flex items-center gap-2">
                <span className="w-6 text-right text-text-muted">{index + 1}.</span>
                <span className="min-w-0 flex-1 truncate">{describe(step, names)}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove step ${index + 1}`}
                  onClick={() => onChange(steps.filter((_, i) => i !== index))}
                >
                  <X size={14} aria-hidden />
                </Button>
              </li>
            ))}
          </ol>
        )}

        {steps.length < MAX_STEPS ? (
          <StepForm
            columns={columns}
            datasets={datasets.map((d) => ({ id: d.id, name: d.id === datasetId ? `${d.name} (this dataset)` : d.name }))}
            onAdd={(step) => onChange([...steps, step])}
          />
        ) : (
          <p className="text-text-muted">A recipe can have a maximum of {MAX_STEPS} steps.</p>
        )}

        {apply.error && (
          <p role="alert" className="text-danger-text">
            {apply.error.message}
          </p>
        )}
        {apply.isSuccess && steps.length === 0 && (
          <p role="status" className="text-text-muted">
            The recipe runs in a job. The Jobs card shows its progress.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={steps.length === 0} onClick={() => onChange([])}>
            Clear
          </Button>
          <Button
            disabled={steps.length === 0 || apply.isPending}
            onClick={() => apply.mutate({ datasetId, steps }, { onSuccess: () => onChange([]) })}
          >
            Apply as new version
          </Button>
        </div>
      </div>
    </Card>
  );
}

function StepForm({
  columns,
  datasets,
  onAdd,
}: {
  columns: string[];
  /** The datasets of the project, for a join or a union. */
  datasets: { id: string; name: string }[];
  onAdd: (step: Step) => void;
}) {
  const [op, setOp] = useState<Op>("filter");
  const [column, setColumn] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [condition, setCondition] = useState<Condition>("equals");
  const [type, setType] = useState<ColumnType>("String");
  const [descending, setDescending] = useState(false);
  const [aggregations, setAggregations] = useState<Aggregation[]>([]);
  const [fn, setFn] = useState<AggregateFunction>("count");
  const [otherId, setOtherId] = useState("");
  const [how, setHow] = useState<JoinKind>("left");
  const [otherColumn, setOtherColumn] = useState("");
  const [strategy, setStrategy] = useState<FillStrategy>("value");
  const [textCase, setTextCase] = useState<TextCase>("lower");
  const [newText, setNewText] = useState("");
  const [format, setFormat] = useState("%d/%m/%Y");
  const [error, setError] = useState<string | null>(null);
  // A column that a previous step removed or renamed falls back to the first column.
  const selected = columns.includes(column) ? column : (columns[0] ?? "");
  const other = datasets.some((d) => d.id === otherId) ? otherId : (datasets[0]?.id ?? "");
  // The columns of the current version of the other dataset. The backend reads that version.
  const otherColumns = (useDataset(other).data?.columns ?? []).map((c) => c.name);
  const otherSelected = otherColumns.includes(otherColumn) ? otherColumn : (otherColumns[0] ?? "");

  function build(): Step | string {
    switch (op) {
      case "select":
        return chosen.length ? { op, columns: columns.filter((c) => chosen.includes(c)) } : "Select one or more columns.";
      case "drop":
        return chosen.length ? { op, columns: columns.filter((c) => chosen.includes(c)) } : "Select one or more columns.";
      case "unpivot":
        return chosen.length
          ? { op, columns: columns.filter((c) => chosen.includes(c)), name: "Attribute", value: "Value" }
          : "Select one or more columns.";
      case "add_column":
        if (!newText.trim()) return "Enter the name of the column.";
        return text.trim() ? { op, name: newText.trim(), formula: text.trim() } : "Enter a formula.";
      case "parse_date":
        return { op, column: selected, format };
      case "parse_number":
        return { op, column: selected, decimal_comma: descending };
      case "split":
        return text ? { op, column: selected, separator: text, parts: Number(newText) || 2 } : "Enter a separator.";
      case "add_index":
        return text.trim() ? { op, name: text.trim() } : "Enter the new name.";
      case "limit":
      case "sample":
        return Number(text) > 0 ? { op, rows: Math.floor(Number(text)) } : "Enter a number of rows.";
      case "dedupe":
        return { op, columns: columns.filter((c) => chosen.includes(c)) };
      case "aggregate":
        return aggregations.length
          ? { op, by: columns.filter((c) => chosen.includes(c)), aggregations }
          : "Add one or more summaries.";
      case "rename":
        return text.trim() ? { op, from: selected, to: text.trim() } : "Enter the new name.";
      case "cast":
        return { op, column: selected, to: type };
      case "sort":
        return { op, column: selected, descending };
      case "join":
        if (!other || !otherSelected) return "Select a dataset and its key column.";
        // shortcut: the form makes one key pair. The step takes more; add rows here when users ask.
        return { op, dataset_id: other, version_id: null, how, on: [{ left: selected, right: otherSelected }] };
      case "union":
        return other ? { op, dataset_id: other, version_id: null } : "Select a dataset.";
      case "filter":
        if (needsList(condition)) {
          const values = text.split(",").map((v) => v.trim()).filter(Boolean);
          return values.length ? { op, column: selected, condition, values } : "Enter one or more values.";
        }
        if (needsValue(condition) && text === "") return "Enter a value.";
        return { op, column: selected, condition, value: needsValue(condition) ? text : null };
      case "fill_null":
        if (strategy === "value" && text === "") return "Enter a value.";
        return { op, column: selected, strategy, value: strategy === "value" ? text : null };
      case "drop_nulls":
        return { op, columns: columns.filter((c) => chosen.includes(c)) };
      case "trim":
      case "remove_outliers":
        return { op, column: selected };
      case "change_case":
        return { op, column: selected, case: textCase };
      case "replace":
        if (text === "") return "Enter the value to replace.";
        // An empty new value makes the cells null.
        return { op, column: selected, from: text, to: newText === "" ? null : newText };
      case "sql":
        return text.trim() ? { op, query: text.trim() } : "Enter a SQL query.";
    }
  }

  function addSummary() {
    const aggregation: Aggregation = fn === "count" ? { function: fn, column: null } : { function: fn, column: selected };
    const name = outputName(aggregation);
    if (aggregations.some((a) => outputName(a) === name)) {
      setError(`The summary ${name} is already in the list.`);
      return;
    }
    setError(null);
    setAggregations([...aggregations, aggregation]);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const step = build();
    if (typeof step === "string") {
      setError(step);
      return;
    }
    setError(null);
    setText("");
    setNewText("");
    setChosen([]);
    setAggregations([]);
    onAdd(step);
  }

  const columnSelect = (
    <Select label="Column" value={selected} onChange={setColumn}>
      {columns.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </Select>
  );

  return (
    <form onSubmit={submit} aria-label="Add a step" className="flex flex-col gap-3 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Step"
          value={op}
          onChange={(value) => {
            setOp(value as Op);
            setError(null);
          }}
        >
          {Object.entries(OPS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>

        {op === "filter" && (
          <>
            {columnSelect}
            <Select label="Condition" value={condition} onChange={(value) => setCondition(value as Condition)}>
              {Object.entries(CONDITIONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            {(needsValue(condition) || needsList(condition)) && (
              <TextField label={needsList(condition) ? "Values, comma-separated" : "Value"} value={text} onChange={(e) => setText(e.target.value)} className="w-40" />
            )}
          </>
        )}
        {op === "rename" && (
          <>
            {columnSelect}
            <TextField label="New name" value={text} onChange={(e) => setText(e.target.value)} className="w-48" />
          </>
        )}
        {op === "cast" && (
          <>
            {columnSelect}
            <Select label="Type" value={type} onChange={(value) => setType(value as ColumnType)}>
              {COLUMN_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </>
        )}
        {op === "add_column" && (
          <div className="flex w-full items-end gap-3">
            <TextField label="New name" value={newText} onChange={(e) => setNewText(e.target.value)} className="w-48" />
            <FormulaInput
              label="Formula"
              value={text}
              onChange={setText}
              names={columns}
              placeholder="=[Price] * [Quantity]"
            />
          </div>
        )}
        {op === "parse_date" && (
          <>
            {columnSelect}
            <Select label="Format" value={format} onChange={setFormat}>
              {Object.entries(DATE_FORMATS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </>
        )}
        {op === "parse_number" && (
          <>
            {columnSelect}
            <label className="flex h-9 items-center gap-2">
              <input type="checkbox" checked={descending} onChange={(e) => setDescending(e.target.checked)} />
              Decimal comma (1,5)
            </label>
          </>
        )}
        {op === "split" && (
          <>
            {columnSelect}
            <TextField label="Separator" value={text} onChange={(e) => setText(e.target.value)} className="w-24" />
            <TextField
              label="Columns"
              type="number"
              min={2}
              max={20}
              value={newText}
              placeholder="2"
              onChange={(e) => setNewText(e.target.value)}
              className="w-24"
            />
          </>
        )}
        {op === "add_index" && (
          <TextField label="New name" value={text} onChange={(e) => setText(e.target.value)} className="w-48" />
        )}
        {(op === "limit" || op === "sample") && (
          <TextField label="Rows" type="number" min={1} value={text} onChange={(e) => setText(e.target.value)} className="w-32" />
        )}
        {op === "sort" && (
          <>
            {columnSelect}
            <label className="flex h-9 items-center gap-2">
              <input type="checkbox" checked={descending} onChange={(e) => setDescending(e.target.checked)} />
              Descending
            </label>
          </>
        )}

        {(op === "trim" || op === "remove_outliers") && columnSelect}
        {op === "fill_null" && (
          <>
            {columnSelect}
            <Select label="Fill with" value={strategy} onChange={(value) => setStrategy(value as FillStrategy)}>
              {Object.entries(FILL_STRATEGIES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            {strategy === "value" && (
              <TextField label="Value" value={text} onChange={(e) => setText(e.target.value)} className="w-40" />
            )}
          </>
        )}
        {op === "change_case" && (
          <>
            {columnSelect}
            <Select label="Case" value={textCase} onChange={(value) => setTextCase(value as TextCase)}>
              {Object.entries(TEXT_CASES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </>
        )}
        {op === "replace" && (
          <>
            {columnSelect}
            <TextField label="Value" value={text} onChange={(e) => setText(e.target.value)} className="w-36" />
            <TextField
              label="New value"
              hint="Empty makes null"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              className="w-36"
            />
          </>
        )}

        {op === "aggregate" && (
          <>
            <Select label="Summary" value={fn} onChange={(value) => setFn(value as AggregateFunction)}>
              {Object.entries(FUNCTIONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            {fn !== "count" && columnSelect}
            <Button variant="secondary" onClick={addSummary}>
              Add summary
            </Button>
          </>
        )}

        {(op === "join" || op === "union") && (
          <Select label="Dataset" value={other} onChange={setOtherId}>
            {datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        )}
        {op === "join" && (
          <>
            {columnSelect}
            <Select label="Other column" value={otherSelected} onChange={setOtherColumn}>
              {otherColumns.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Select label="Keep" value={how} onChange={(value) => setHow(value as JoinKind)}>
              {Object.entries(JOIN_KINDS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </>
        )}

        {op === "sql" && (
          <div className="flex w-full flex-col gap-1.5">
            <label htmlFor="sql-query" className="font-medium">
              Query
            </label>
            <textarea
              id="sql-query"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              spellCheck={false}
              placeholder="SELECT * FROM data"
              className="rounded-md border border-border bg-bg px-3 py-2 font-mono text-text placeholder:text-text-muted"
            />
            <span className="text-xs text-text-muted">
              One SELECT query. The table <code>data</code> has the rows of the previous steps.
            </span>
          </div>
        )}

        <Button type="submit" variant="secondary" disabled={columns.length === 0}>
          <Plus size={14} aria-hidden />
          Add step
        </Button>
      </div>

      {op === "aggregate" && (
        <div className="flex flex-col gap-1.5">
          <span className="font-medium">Summaries</span>
          {aggregations.length === 0 ? (
            <p className="text-xs text-text-muted">No summaries yet. Add one or more.</p>
          ) : (
            <ul aria-label="Summaries" className="flex flex-wrap gap-2">
              {aggregations.map((a, i) => (
                <li key={i} className="flex items-center gap-1 rounded-md border border-border py-0.5 pr-0.5 pl-2 text-xs">
                  {outputName(a)}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove summary ${outputName(a)}`}
                    onClick={() => setAggregations(aggregations.filter((_, j) => j !== i))}
                  >
                    <X size={12} aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {(op === "select" || op === "drop" || op === "unpivot" || op === "dedupe" || op === "aggregate" || op === "drop_nulls") && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 font-medium">
            {op === "select"
              ? "Columns to keep"
              : op === "drop"
                ? "Columns to remove"
                : op === "unpivot"
                  ? "Columns to turn into rows"
              : op === "dedupe"
                ? "Compare these columns (none compares all columns)"
                : op === "drop_nulls"
                  ? "Check these columns (none checks all columns)"
                  : "Group by (none makes one row for all rows)"}
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {columns.map((c) => (
              <label key={c} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={chosen.includes(c)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, c] : chosen.filter((x) => x !== c))}
                />
                {c}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {error && (
        <p role="alert" className="text-xs text-danger-text">
          {error}
        </p>
      )}
    </form>
  );
}

function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      <select
        className="h-9 rounded-md border border-border bg-bg px-2 text-text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </label>
  );
}
