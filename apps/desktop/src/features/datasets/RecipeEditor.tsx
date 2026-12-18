import { Plus, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button, Card, TextField } from "../../components/ui";
import { useApplyRecipe, type Step } from "./api";
import {
  COLUMN_TYPES,
  CONDITIONS,
  FUNCTIONS,
  MAX_STEPS,
  describe,
  needsValue,
  outputName,
  type AggregateFunction,
  type Aggregation,
  type ColumnType,
  type Condition,
} from "./steps";

type Op = Step["op"];

const OPS: Record<Op, string> = {
  filter: "Filter rows",
  select: "Keep columns",
  rename: "Rename a column",
  cast: "Change a type",
  sort: "Sort rows",
  dedupe: "Remove duplicates",
  aggregate: "Group and summarize",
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
                <span className="min-w-0 flex-1 truncate">{describe(step)}</span>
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
          <StepForm columns={columns} onAdd={(step) => onChange([...steps, step])} />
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

function StepForm({ columns, onAdd }: { columns: string[]; onAdd: (step: Step) => void }) {
  const [op, setOp] = useState<Op>("filter");
  const [column, setColumn] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [condition, setCondition] = useState<Condition>("equals");
  const [type, setType] = useState<ColumnType>("String");
  const [descending, setDescending] = useState(false);
  const [aggregations, setAggregations] = useState<Aggregation[]>([]);
  const [fn, setFn] = useState<AggregateFunction>("count");
  const [error, setError] = useState<string | null>(null);
  // A column that a previous step removed or renamed falls back to the first column.
  const selected = columns.includes(column) ? column : (columns[0] ?? "");

  function build(): Step | string {
    switch (op) {
      case "select":
        return chosen.length ? { op, columns: columns.filter((c) => chosen.includes(c)) } : "Select one or more columns.";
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
      case "filter":
        if (needsValue(condition) && text === "") return "Enter a value.";
        return { op, column: selected, condition, value: needsValue(condition) ? text : null };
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
            {needsValue(condition) && (
              <TextField label="Value" value={text} onChange={(e) => setText(e.target.value)} className="w-40" />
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
        {op === "sort" && (
          <>
            {columnSelect}
            <label className="flex h-9 items-center gap-2">
              <input type="checkbox" checked={descending} onChange={(e) => setDescending(e.target.checked)} />
              Descending
            </label>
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

      {(op === "select" || op === "dedupe" || op === "aggregate") && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 font-medium">
            {op === "select"
              ? "Columns to keep"
              : op === "dedupe"
                ? "Compare these columns (none compares all columns)"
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
