import { Plus, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, Select, TextField } from "../../components/ui";
import { FormulaInput } from "../formulas/FormulaInput";
import { candidates } from "../model/detect";
import { useDataset, type Step } from "./api";
import {
  COLUMN_TYPES,
  CONDITIONS,
  DATE_FORMATS,
  FILL_STRATEGIES,
  FUNCTIONS,
  JOIN_KINDS,
  MAX_REMOVED_ROWS,
  TEXT_CASES,
  needsList,
  needsValue,
  outputName,
  parseRowsText,
  rowsText,
  sqlTables,
  type AggregateFunction,
  type Aggregation,
  type ColumnType,
  type Condition,
  type FillStrategy,
  type JoinKind,
  type TextCase,
} from "./steps";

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
  remove_outliers: "Remove outliers",
  split: "Split a column",
  split_rows: "Split a column into rows",
  blank_values: "Make values blank",
  map_values: "Correct values",
  unpivot: "Turn columns into rows",
  add_index: "Add the row number",
  limit: "Keep the first rows",
  sample: "Keep a sample of rows",
  remove_rows: "Remove rows by number",
  skip_rows: "Remove the first or last rows",
  promote_header: "Use the first row as names",
  unify: "Give one spelling to equal values",
  remove_totals: "Remove rows with totals",
  sql: "SQL query",
};

type MaskHow = Extract<Step, { op: "mask" }>["how"];

/** How a step hides the values of a column. */
export const MASKS: Record<MaskHow, string> = {
  code: "A code: equal values get the same code",
  partial: "Asterisks: the last characters stay",
};

const ARROW = " → ";
const NUMBER_FUNCTIONS: AggregateFunction[] = ["sum", "mean", "median", "std", "q1", "q3"];

/** The fields of the form for a step that the user edits. */
function fieldsOf(step: Step | undefined) {
  const fields = {
    column: "",
    chosen: [] as string[],
    text: "",
    newText: "",
    condition: "equals" as Condition,
    type: "String" as ColumnType,
    flag: false,
    aggregations: [] as Aggregation[],
    otherId: "",
    how: "left" as JoinKind,
    otherColumn: "",
    strategy: "value" as FillStrategy,
    textCase: "lower" as TextCase,
    mask: "code" as MaskHow,
    format: "%d/%m/%Y",
  };
  if (!step) return fields;
  if ("column" in step) fields.column = step.column;
  if ("columns" in step) fields.chosen = step.columns;
  switch (step.op) {
    case "rename":
      return { ...fields, column: step.from, text: step.to };
    case "cast":
      return { ...fields, type: step.to };
    case "add_column":
      return { ...fields, newText: step.name, text: step.formula };
    case "parse_date":
      return { ...fields, format: step.format };
    case "parse_number":
      return { ...fields, flag: step.decimal_comma, newText: step.unit ?? "" };
    case "filter":
      return { ...fields, condition: step.condition, text: step.values?.join(", ") ?? step.value ?? "" };
    case "sort":
      return { ...fields, flag: step.descending };
    case "aggregate":
      return { ...fields, chosen: step.by, aggregations: step.aggregations };
    case "join":
      return {
        ...fields,
        otherId: step.dataset_id,
        how: step.how,
        column: step.on[0]?.left ?? "",
        otherColumn: step.on[0]?.right ?? "",
      };
    case "union":
      return { ...fields, otherId: step.dataset_id };
    case "fill_null":
      return { ...fields, strategy: step.strategy, text: step.value ?? "" };
    case "change_case":
      return { ...fields, textCase: step.case };
    case "mask":
      return { ...fields, mask: step.how };
    case "replace":
      return { ...fields, text: step.from, newText: step.to ?? "" };
    case "blank_values":
      return { ...fields, text: step.values.join("\n") };
    case "map_values":
      return { ...fields, text: step.pairs.map((p) => `${p.from}${ARROW}${p.to}`).join("\n") };
    case "add_index":
      return { ...fields, text: step.name };
    case "limit":
    case "sample":
      return { ...fields, text: String(step.rows) };
    case "remove_rows":
      return { ...fields, text: rowsText(step.rows) };
    case "skip_rows":
      return { ...fields, text: String(step.first), newText: String(step.last) };
    case "sql":
      return { ...fields, text: step.query };
    default:
      return fields;
  }
}

/** The form of one recipe step (spec 11.11). With `initial`, it edits that step. */
export function StepForm({
  columns,
  numbers = columns,
  datasets,
  op: firstOp = "filter",
  column: firstColumn = "",
  initial,
  submitLabel = "Add step",
  onAdd,
}: {
  columns: string[];
  /** The columns with numbers. */
  numbers?: string[];
  /** The other tables of the project, for a join or a union. */
  datasets: { id: string; name: string }[];
  op?: Op;
  /** The column that the form shows first. */
  column?: string;
  initial?: Step;
  submitLabel?: string;
  onAdd: (step: Step) => void;
}) {
  const [first] = useState(() => fieldsOf(initial));
  const [op, setOp] = useState<Op>(initial?.op ?? firstOp);
  const [column, setColumn] = useState(firstColumn || first.column);
  const [chosen, setChosen] = useState(firstColumn ? [firstColumn] : first.chosen);
  const [text, setText] = useState(first.text);
  const [condition, setCondition] = useState(first.condition);
  const [type, setType] = useState(first.type);
  const [descending, setDescending] = useState(first.flag);
  const [aggregations, setAggregations] = useState(first.aggregations);
  const [fn, setFn] = useState<AggregateFunction>("count");
  const [otherId, setOtherId] = useState(first.otherId);
  const [how, setHow] = useState(first.how);
  const [otherColumn, setOtherColumn] = useState(first.otherColumn);
  const [strategy, setStrategy] = useState(first.strategy);
  const [textCase, setTextCase] = useState(first.textCase);
  const [mask, setMask] = useState(first.mask);
  const [newText, setNewText] = useState(first.newText);
  const [format, setFormat] = useState(first.format);
  const [error, setError] = useState<string | null>(null);
  const other = datasets.some((d) => d.id === otherId) ? otherId : (datasets[0]?.id ?? "");
  // The columns of the current version of the other dataset. The backend reads that version.
  const otherColumns = (useDataset(other).data?.columns ?? []).map((c) => c.name);
  // The columns with the same name in the two tables are the best keys of a join.
  const asTable = (id: string, names: string[]) => ({ id, name: datasets.find((d) => d.id === id)?.name ?? "", columns: names.map((name) => ({ name, data_type: "String" })) });
  const [keys] = op === "join" ? candidates(asTable("", columns), asTable(other, otherColumns)) : [];
  const otherSelected = otherColumns.includes(otherColumn) ? otherColumn : (keys?.toColumn ?? otherColumns[0] ?? "");
  const choices = op === "remove_outliers" || (op === "aggregate" && NUMBER_FUNCTIONS.includes(fn)) ? numbers : columns;
  // A column that a previous step removed or renamed falls back to the best column.
  const selected = choices.includes(column) ? column : (keys?.fromColumn ?? choices[0] ?? "");

  const summary: Aggregation = fn === "count" ? { function: fn, column: null } : { function: fn, column: selected };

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
        return { op, column: selected, decimal_comma: descending, unit: newText.trim() || null };
      case "split":
      case "split_rows":
        // The dialog SplitForm makes these steps.
        return "Use the button Split column.";
      case "blank_values": {
        const values = text.split("\n").map((v) => v.trim()).filter(Boolean);
        return values.length ? { op, column: selected, values } : "Enter one or more values.";
      }
      case "map_values": {
        const pairs = text.split("\n").flatMap((line) => {
          const [from, to] = line.split(/\s*(?:→|->|=>)\s*/);
          return from?.trim() && to?.trim() ? [{ from: from.trim(), to: to.trim() }] : [];
        });
        return pairs.length ? { op, column: selected, pairs } : "Enter one or more lines, for example Calli → Cali.";
      }
      case "add_index":
        return text.trim() ? { op, name: text.trim() } : "Enter the new name.";
      case "limit":
      case "sample":
        return Number(text) > 0 ? { op, rows: Math.floor(Number(text)) } : "Enter a number of rows.";
      case "remove_rows": {
        const rows = parseRowsText(text);
        return rows ? { op, rows } : `Enter row numbers, for example 3-5, 9. One step removes a maximum of ${MAX_REMOVED_ROWS.toLocaleString("en")} rows.`;
      }
      case "skip_rows": {
        const [first, last] = [text, newText].map((n) => Math.max(0, Math.floor(Number(n) || 0)));
        return first + last > 0 ? { op, first, last } : "Enter a number of rows.";
      }
      case "promote_header":
        return { op };
      case "dedupe":
        return { op, columns: columns.filter((c) => chosen.includes(c)) };
      case "aggregate":
        return { op, by: columns.filter((c) => chosen.includes(c)), aggregations: aggregations.length ? aggregations : [summary] };
      case "rename":
        return text.trim() ? { op, from: selected, to: text.trim() } : "Enter the new name.";
      case "cast":
        return { op, column: selected, to: type };
      case "sort":
        return { op, column: selected, descending };
      case "join":
        if (!other || !otherSelected) return "Select a table and its key column.";
        // shortcut: the form makes one key pair. The step takes more; add rows here when users ask.
        return { op, dataset_id: other, version_id: null, how, on: [{ left: selected, right: otherSelected }] };
      case "union":
        return other ? { op, dataset_id: other, version_id: null } : "Select a table.";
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
      case "unify":
      case "remove_totals":
      case "remove_outliers":
        return { op, column: selected };
      case "change_case":
        return { op, column: selected, case: textCase };
      case "mask":
        return { op, column: selected, how: mask };
      case "replace":
        if (text === "") return "Enter the value to replace.";
        // An empty new value makes the cells null.
        return { op, column: selected, from: text, to: newText === "" ? null : newText };
      case "sql":
        return text.trim() ? { op, query: text.trim(), tables: sqlTables(text, datasets) } : "Enter a SQL query.";
    }
  }

  function addSummary() {
    const name = outputName(summary);
    if (aggregations.some((a) => outputName(a) === name)) {
      setError(`The summary ${name} is already in the list.`);
      return;
    }
    setError(null);
    setAggregations([...aggregations, summary]);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const step = build();
    if (typeof step === "string") {
      setError(step);
      return;
    }
    setError(null);
    onAdd(step);
  }

  const columnSelect = (
    <Select label="Column" value={selected} onChange={setColumn}>
      {choices.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </Select>
  );

  return (
    <form onSubmit={submit} aria-label="Add a step" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Step"
          value={op}
          onChange={(value) => {
            setOp(value);
            setError(null);
          }}
        >
          {Object.entries(OPS).filter(([value]) => value !== "split" && value !== "split_rows").map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>

        {op === "filter" && (
          <>
            {columnSelect}
            <Select label="Condition" value={condition} onChange={setCondition}>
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
            <Select label="Type" value={type} onChange={setType}>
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
            <TextField label="Unit to remove" value={newText} placeholder="kg" onChange={(e) => setNewText(e.target.value)} className="w-32" />
          </>
        )}
        {(op === "blank_values" || op === "map_values") && (
          <>
            {columnSelect}
            <label className="flex w-full flex-col gap-1.5">
              <span className="font-medium">{op === "map_values" ? "Values and their corrections, one in each line" : "Values, one in each line"}</span>
              <textarea
                rows={6}
                value={text}
                placeholder={op === "map_values" ? "Calli → Cali" : "N/A"}
                onChange={(e) => setText(e.target.value)}
                className="rounded-md border border-border bg-bg px-3 py-2 font-mono text-text"
              />
            </label>
          </>
        )}
        {op === "add_index" && (
          <TextField label="New name" value={text} onChange={(e) => setText(e.target.value)} className="w-48" />
        )}
        {(op === "limit" || op === "sample") && (
          <TextField label="Rows" type="number" min={1} value={text} onChange={(e) => setText(e.target.value)} className="w-32" />
        )}
        {op === "remove_rows" && (
          <TextField label="Row numbers" hint="For example 3-5, 9" value={text} onChange={(e) => setText(e.target.value)} className="w-64" />
        )}
        {op === "skip_rows" && (
          <>
            <TextField label="First rows" type="number" min={0} value={text} placeholder="0" onChange={(e) => setText(e.target.value)} className="w-28" />
            <TextField label="Last rows" type="number" min={0} value={newText} placeholder="0" onChange={(e) => setNewText(e.target.value)} className="w-28" />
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

        {(op === "trim" || op === "unify" || op === "remove_totals" || op === "remove_outliers") && columnSelect}
        {op === "fill_null" && (
          <>
            {columnSelect}
            <Select label="Fill with" value={strategy} onChange={setStrategy}>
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
        {op === "mask" && (
          <>
            {columnSelect}
            <Select label="Replace each value with" value={mask} options={MASKS} onChange={setMask} />
          </>
        )}
        {op === "change_case" && (
          <>
            {columnSelect}
            <Select label="Case" value={textCase} onChange={setTextCase}>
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
              hint="Empty makes a blank"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              className="w-36"
            />
          </>
        )}

        {op === "aggregate" && (
          <>
            <Select label="Summary" value={fn} onChange={setFn}>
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
          <Select label="Table" value={other} onChange={setOtherId}>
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
            <Select label="Keep" value={how} onChange={setHow}>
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
              One SELECT query. The table <code>data</code> has the rows of the previous steps. The query can also read the
              other tables of the project by name.
            </span>
          </div>
        )}

        <Button type="submit" variant="secondary" disabled={columns.length === 0}>
          <Plus size={14} aria-hidden />
          {submitLabel}
        </Button>
      </div>

      {op === "aggregate" && (
        <div className="flex flex-col gap-1.5">
          <span className="font-medium">Summaries</span>
          {aggregations.length === 0 ? (
            <p className="text-xs text-text-muted">The step uses the selected summary. Add each summary to have more than one.</p>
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
