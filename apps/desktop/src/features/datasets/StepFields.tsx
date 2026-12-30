import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Select, TextField } from "../../components/ui";
import { useValues, ValuePicker } from "../data/ValuePicker";
import { FormulaInput } from "../formulas/FormulaInput";
import { candidates } from "../model/detect";
import { isDateType, isNumberType, isWholeType } from "../report/query";
import { useRows } from "../report/engine";
import { useDataset, type Step } from "./api";
import {
  BIN_METHODS,
  COLUMN_TYPES,
  columnsFor,
  CONDITIONS,
  DATE_FORMATS,
  describe,
  ENCODINGS,
  FILL_STRATEGIES,
  FUNCTIONS,
  hasOrder,
  JOIN_KINDS,
  needsList,
  needsValue,
  numberList,
  OUTLIER_ACTIONS,
  OUTLIER_LIMITS,
  OUTLIER_METHODS,
  outputName,
  parseRowsText,
  rowsText,
  SCALES,
  SEED,
  sqlTables,
  TEXT_CASES,
  TYPE_NAMES,
  usualName,
  WINDOW_FUNCTIONS,
  WINDOW_SIZES,
  type AggregateFunction,
  type Aggregation,
  type StepColumns,
  roundFill,
} from "./steps";

/** The rows before the step: `steps` on a version of a table. */
export type StepSource = { datasetId: string; versionId: string | null; steps: Step[]; name: string };

type StepOf<O extends Step["op"]> = Extract<Step, { op: O }>;
type Context = { columns: StepColumns; datasets: { id: string; name: string }[]; source: StepSource; onChange: (step: Step) => void };

/** How a step hides the values of a column. */
export const MASKS: Record<StepOf<"mask">["how"], string> = {
  code: "A code: equal values get the same code",
  partial: "Asterisks: the last characters stay",
};

const NUMBER_FUNCTIONS: AggregateFunction[] = ["sum", "mean", "median", "std", "q1", "q3"];
const row = "flex flex-wrap items-end gap-3";
const check = "flex h-9 items-center gap-2";
const area = "rounded-md border border-border bg-bg px-3 py-2 font-mono text-text placeholder:text-text-muted";
/** A number from a text field. An empty field is 0, and the form asks for a value. */
const whole = (text: string) => Math.max(0, Math.floor(Number(text) || 0));

/** The fields of a step. Each change gives the complete step, so the options that have no field stay. */
export function StepFields({ step, columns, datasets, source, onChange }: Context & { step: Step }) {
  const names = columns.map((c) => c.name);
  const numbers = columns.filter((c) => isNumberType(c.data_type)).map((c) => c.name);
  const context = { columns, datasets, source, onChange };
  const column =
    "column" in step && step.op !== "window" ? (
      <ColumnSelect value={step.column ?? ""} columns={columnsFor(step.op, columns)} onChange={(value) => onChange({ ...step, column: value } as Step)} />
    ) : null;

  switch (step.op) {
    case "filter":
      return <FilterFields step={step} column={column} {...context} />;
    case "select":
    case "drop":
    case "dedupe":
    case "drop_nulls": {
      const legends = {
        select: "Columns to keep",
        drop: "Columns to remove",
        dedupe: "Compare these columns (none compares all columns)",
        drop_nulls: "Check these columns (none checks all columns)",
      };
      return <ColumnChecks legend={legends[step.op]} columns={names} chosen={step.columns} onChange={(chosen) => onChange({ ...step, columns: chosen })} />;
    }
    case "unpivot":
      return (
        <>
          <ColumnChecks legend="Columns to turn into rows" columns={names} chosen={step.columns} onChange={(chosen) => onChange({ ...step, columns: chosen })} />
          <div className={row}>
            <TextField label="Column for the names" value={step.name} onChange={(e) => onChange({ ...step, name: e.target.value })} className="w-48" />
            <TextField label="Column for the values" value={step.value} onChange={(e) => onChange({ ...step, value: e.target.value })} className="w-48" />
          </div>
        </>
      );
    case "rename":
      return (
        <div className={row}>
          <ColumnSelect value={step.from} columns={names} onChange={(from) => onChange({ ...step, from })} />
          <TextField label="New name" value={step.to} onChange={(e) => onChange({ ...step, to: e.target.value })} className="w-48" />
        </div>
      );
    case "cast":
      return (
        <div className={row}>
          {column}
          <Select label="Type" value={step.to} onChange={(to) => onChange({ ...step, to })}>
            {COLUMN_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_NAMES[t]}
              </option>
            ))}
          </Select>
        </div>
      );
    case "add_column":
      return (
        <div className="flex items-end gap-3">
          <TextField label="New name" value={step.name} onChange={(e) => onChange({ ...step, name: e.target.value })} className="w-48" />
          <FormulaInput label="Formula" value={step.formula} onChange={(formula) => onChange({ ...step, formula })} names={names} placeholder="=[Price] * [Quantity]" />
        </div>
      );
    case "parse_date":
      return (
        <div className={row}>
          {column}
          <Select label="Format" value={step.format} onChange={(format) => onChange({ ...step, format })} options={DATE_FORMATS}>
            {!(step.format in DATE_FORMATS) && <option value={step.format}>{step.format}</option>}
          </Select>
        </div>
      );
    case "parse_number":
      return (
        <div className={row}>
          {column}
          <Check label="Decimal comma (1,5)" checked={step.decimal_comma} onChange={(decimal_comma) => onChange({ ...step, decimal_comma })} />
          <TextField label="Unit to remove" value={step.unit ?? ""} placeholder="kg" onChange={(e) => onChange({ ...step, unit: e.target.value.trim() || null })} className="w-32" />
        </div>
      );
    case "blank_values":
      return (
        <>
          {column}
          <Lines label="Values, one in each line" placeholder="N/A" value={step.values} onChange={(values) => onChange({ ...step, values })} />
        </>
      );
    case "map_values":
      return (
        <>
          {column}
          <Lines
            label="Values and their corrections, one in each line"
            placeholder="Calli → Cali"
            value={step.pairs.map((p) => `${p.from} → ${p.to}`)}
            onChange={(lines) =>
              onChange({
                ...step,
                pairs: lines.flatMap((line) => {
                  const [from, to] = line.split(/\s*(?:→|->|=>)\s*/);
                  return from.trim() && to?.trim() ? [{ from: from.trim(), to: to.trim() }] : [];
                }),
              })
            }
          />
        </>
      );
    case "add_index":
      return <NewName step={step} onChange={(name) => onChange({ ...step, name })} />;
    case "limit":
      return <NumberField label="Rows" min={1} value={step.rows} onChange={(rows) => onChange({ ...step, rows })} />;
    case "sample":
      return (
        <>
          <div className={row}>
            <NumberField label="Rows" min={1} value={step.rows} onChange={(rows) => onChange({ ...step, rows })} />
            <Check label="Random rows" checked={step.seed != null} onChange={(random) => onChange({ ...step, seed: random ? SEED : null })} />
            {step.seed != null && <Seed value={step.seed} onChange={(seed) => onChange({ ...step, seed })} />}
          </div>
          <p className="text-text-muted">{step.seed == null ? "Datara keeps rows with an equal distance between them." : "The same seed gives the same rows each time."}</p>
          <Shares columns={names} by={step.by} onChange={(by) => onChange({ ...step, by })} />
        </>
      );
    case "partition":
      return (
        <>
          <div className={row}>
            <NumberField label="From (%)" value={step.from} onChange={(from) => onChange({ ...step, from })} />
            <NumberField label="To (%)" value={step.to} onChange={(to) => onChange({ ...step, to })} />
            <Seed value={step.seed} onChange={(seed) => onChange({ ...step, seed })} />
          </div>
          <p className="text-text-muted">
            Datara puts the rows in a random order and keeps this part of them. Parts with the same seed and the same columns never share a row.
          </p>
          <Shares columns={names} by={step.by} onChange={(by) => onChange({ ...step, by })} />
        </>
      );
    case "remove_rows":
      return <RowNumbers rows={step.rows} onChange={(rows) => onChange({ ...step, rows })} />;
    case "skip_rows":
      return (
        <div className={row}>
          <NumberField label="First rows" value={step.first} onChange={(first) => onChange({ ...step, first })} />
          <NumberField label="Last rows" value={step.last} onChange={(last) => onChange({ ...step, last })} />
        </div>
      );
    case "sort": {
      const keys = [{ column: step.column, descending: step.descending }, ...(step.then ?? [])];
      const change = ([first, ...then]: typeof keys) => onChange({ ...step, ...first, then });
      return (
        <Rows items={keys} onChange={change} add="Then by another column" empty={{ column: names.find((n) => !keys.some((k) => k.column === n)) ?? names[0], descending: false }}>
          {(key, set, n) => (
            <>
              <ColumnSelect label={`Column${n}`} value={key.column} columns={names} onChange={(value) => set({ ...key, column: value })} />
              <Check label={`Descending${n}`} checked={key.descending} onChange={(descending) => set({ ...key, descending })} />
            </>
          )}
        </Rows>
      );
    }
    case "trim":
    case "unify":
    case "remove_totals":
      return column;
    case "fill_null":
      return <FillFields step={step} column={column} {...context} />;
    case "remove_outliers": {
      const method = step.method ?? "iqr";
      const limit = OUTLIER_LIMITS[method];
      return (
        <>
          <div className={row}>
            {column}
            <Select label="Method" value={method} onChange={(next) => onChange({ ...step, method: next, limit: null })} options={OUTLIER_METHODS} />
            <TextField label={limit.label} inputMode="decimal" value={step.limit ?? ""} placeholder={limit.usual} onChange={(e) => onChange({ ...step, limit: e.target.value.trim() || null })} className="w-40" />
            <Select label="Action" value={step.action ?? "remove"} onChange={(action) => onChange({ ...step, action })} options={OUTLIER_ACTIONS} />
            {step.action === "flag" && (
              <TextField label="New column" value={step.name ?? ""} placeholder={usualName(step)} onChange={(e) => onChange({ ...step, name: e.target.value.trim() || null })} className="w-48" />
            )}
          </div>
          <p className="text-text-muted">
            {
              {
                iqr: "Good for most columns. It uses the middle half of the values.",
                zscore: "Good for values with the form of a bell. Some very large values can hide the others.",
                mad: "Good for columns with many outliers. It uses the median.",
                percentile: "It always finds outliers, because it selects the ends of the values.",
              }[method]
            }
          </p>
          <ColumnChecks legend="Compare with the rows of the same group (optional)" columns={names.filter((n) => n !== step.column)} chosen={step.by ?? []} onChange={(by) => onChange({ ...step, by })} />
        </>
      );
    }
    case "mask":
      return (
        <div className={row}>
          {column}
          <Select label="Replace each value with" value={step.how} options={MASKS} onChange={(how) => onChange({ ...step, how })} />
        </div>
      );
    case "change_case":
      return (
        <div className={row}>
          {column}
          <Select label="Case" value={step.case} onChange={(value) => onChange({ ...step, case: value })} options={TEXT_CASES} />
        </div>
      );
    case "replace":
      return (
        <div className={row}>
          {column}
          <TextField label="Value" value={step.from} onChange={(e) => onChange({ ...step, from: e.target.value })} className="w-36" />
          {/* An empty new value makes the cells null. */}
          <TextField label="New value" hint="Empty makes a blank" value={step.to ?? ""} onChange={(e) => onChange({ ...step, to: e.target.value || null })} className="w-36" />
        </div>
      );
    case "aggregate":
      return (
        <>
          <ColumnChecks legend="Group by (none makes one row for all rows)" columns={names} chosen={step.by} onChange={(by) => onChange({ ...step, by })} />
          <Rows items={step.aggregations} onChange={(aggregations) => onChange({ ...step, aggregations })} add="Add summary" empty={nextSummary(step.aggregations, numbers)}>
            {(item, set, n) =>
              item.function === "measure" ? (
                <p className={check}>Measure {outputName(item)}</p>
              ) : (
                <SummaryFields item={item} n={n} names={names} numbers={numbers} onChange={set} />
              )
            }
          </Rows>
        </>
      );
    case "pivot":
      return (
        <>
          <ColumnChecks legend="Rows: one row for each group" columns={names.filter((n) => n !== step.column)} chosen={step.rows} onChange={(rows) => onChange({ ...step, rows })} />
          <div className={row}>
            <ColumnSelect label="Values to columns" value={step.column} columns={names} onChange={(value) => onChange({ ...step, column: value, values: [], rows: step.rows.filter((r) => r !== value) })} />
            <Select
              label="Summary"
              value={step.function as Exclude<AggregateFunction, "measure">}
              options={FUNCTIONS}
              onChange={(fn) => onChange({ ...step, function: fn, value: NUMBER_FUNCTIONS.includes(fn) && !numbers.includes(step.value) ? (numbers[0] ?? "") : step.value || names[0] })}
            />
            {step.function !== "count" && (
              <ColumnSelect label="Column to summarize" value={step.value} columns={NUMBER_FUNCTIONS.includes(step.function) ? numbers : names} onChange={(value) => onChange({ ...step, value })} />
            )}
          </div>
          <ValueList legend="Values that become columns" column={step.column} source={source} selected={step.values} onChange={(values) => onChange({ ...step, values: texts(values) })} />
          <p className="text-text-muted">A value that is not in this list has no column. If new data have a new value, edit this step.</p>
        </>
      );
    case "window":
      return <WindowFields step={step} {...context} />;
    case "bin":
      return (
        <>
          <div className={row}>
            {column}
            <Select label="Ranges with" value={step.method} options={BIN_METHODS} onChange={(method) => onChange({ ...step, method, labels: undefined, ...(method === "edges" ? { count: null } : { edges: undefined, count: step.count ?? 5 }) })} />
            {step.method === "edges" ? (
              <Edges label="Limits" value={step.edges ?? []} onChange={(edges) => onChange({ ...step, edges })} />
            ) : (
              <NumberField label="Number of ranges" min={2} value={step.count ?? 0} onChange={(count) => onChange({ ...step, count })} />
            )}
            <NewName step={step} onChange={(name) => onChange({ ...step, name })} />
          </div>
          <p className="text-text-muted">A limit belongs to the range above it: with 18 and 30, the ranges are Under 18, 18-30 and 30 or more.</p>
          <Lines key={step.method} label="Names of the ranges, one in each line (optional)" placeholder="Child" value={step.labels ?? []} rows={3} onChange={(labels) => onChange({ ...step, labels: labels.length ? labels : undefined })} />
        </>
      );
    case "encode": {
      const values = <ValueList legend="Values with a code" column={step.column} source={source} selected={step.values} onChange={(next) => onChange({ ...step, values: texts(next) })} />;
      return (
        <>
          <div className={row}>
            <ColumnSelect value={step.column} columns={names} onChange={(value) => onChange({ ...step, column: value, values: [] })} />
            <Select label="Codes" value={step.how} options={ENCODINGS} onChange={(how) => onChange({ ...step, how })} />
            <Check label={`Remove ${step.column}`} checked={step.remove ?? false} onChange={(remove) => onChange({ ...step, remove })} />
          </div>
          {values}
          {step.how === "ordinal" && step.values.length > 0 && <Order values={step.values} onChange={(next) => onChange({ ...step, values: next })} />}
          <p className="text-text-muted">{step.how === "ordinal" ? "The first value gets 0. A value that is not in the list becomes blank." : "A value that is not in the list, or a blank, has 0 in all the columns."}</p>
        </>
      );
    }
    case "scale":
      return (
        <>
          <div className={row}>
            {column}
            <Select label="Scale" value={step.how} options={SCALES} onChange={(how) => onChange({ ...step, how })} />
            <TextField label="New column" hint="Empty changes the column" value={step.name ?? ""} onChange={(e) => onChange({ ...step, name: e.target.value.trim() || null })} className="w-48" />
          </div>
          {step.how === "log" && <p className="text-text-muted">A value that is 0 or less becomes blank.</p>}
        </>
      );
    case "extract":
    case "replace_pattern":
      return (
        <>
          <div className={row}>
            {column}
            <TextField label="Pattern" value={step.pattern} placeholder="\d+" spellCheck={false} onChange={(e) => onChange({ ...step, pattern: e.target.value })} className="w-56 font-mono" />
            {step.op === "extract" ? (
              <NewName step={step} onChange={(name) => onChange({ ...step, name })} />
            ) : (
              <TextField label="New text" hint="Empty removes the part" value={step.to} onChange={(e) => onChange({ ...step, to: e.target.value })} className="w-48" />
            )}
          </div>
          <p className="text-text-muted">
            The pattern is a regular expression: <code>\d+</code> is a number, <code>^\w+</code> is the first word.{" "}
            {step.op === "extract" ? (
              <>
                Parentheses select one part: <code>(\d+) kg</code> takes the number before kg.
              </>
            ) : (
              <>
                <code>$1</code> in the new text is the first part in parentheses.
              </>
            )}
          </p>
        </>
      );
    case "join":
      return <JoinFields step={step} {...context} />;
    case "union":
      return <UnionFields step={step} {...context} />;
    case "sql":
      return (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="sql-query" className="font-medium">
            Query
          </label>
          <textarea
            id="sql-query"
            value={step.query}
            onChange={(e) => {
              const query = e.target.value;
              const found = sqlTables(query, datasets);
              // A table can have a new name in the project. The query keeps the name that it uses.
              const kept = (step.tables ?? []).filter((t) => query.toLowerCase().includes(t.name.toLowerCase()) && !found.some((f) => f.name.toLowerCase() === t.name.toLowerCase()));
              onChange({ ...step, query, tables: [...kept, ...found] });
            }}
            rows={6}
            spellCheck={false}
            placeholder="SELECT * FROM data"
            className={area}
          />
          <span className="text-xs text-text-muted">
            One SELECT query. The table <code>data</code> has the rows of the previous steps. The query can also read the other tables of the project by name.
          </span>
        </div>
      );
    case "promote_header":
      return <p className="text-text-muted">The values of the first row become the names of the columns.</p>;
    case "split":
    case "split_rows":
      // The dialog SplitForm edits these steps.
      return null;
  }
}

const texts = (values: (string | null)[]) => values.filter((v) => v !== null);

function FilterFields({ step, column, source, onChange }: Context & { step: StepOf<"filter">; column: ReactNode }) {
  const list = needsList(step.condition);
  return (
    <>
      <div className={row}>
        {column}
        <Select
          label="Condition"
          value={step.condition}
          options={CONDITIONS}
          onChange={(condition) => {
            const { values, ...rest } = step;
            onChange(needsList(condition) ? { ...rest, condition, value: null, values: values ?? [] } : { ...rest, condition, value: needsValue(condition) ? (step.value ?? "") : null });
          }}
        />
        {needsValue(step.condition) && <TextField label="Value" value={step.value ?? ""} onChange={(e) => onChange({ ...step, value: e.target.value })} className="w-40" />}
      </div>
      {list && <ValueList legend="Values" blanks column={step.column} source={source} selected={step.values ?? []} onChange={(values) => onChange({ ...step, values })} />}
    </>
  );
}

function FillFields({ step, column, columns, onChange }: Context & { step: StepOf<"fill_null">; column: ReactNode }) {
  const type = columns.find((c) => c.name === step.column)?.data_type ?? "";
  const [number, date] = [isNumberType(type), isDateType(type)];
  const strategies = Object.entries(FILL_STRATEGIES).filter(
    ([s]) => s === step.strategy || ((s !== "mean" && s !== "median") || number) && (s !== "interpolate" || number || date),
  );
  const names = columns.map((c) => c.name);
  const numbers = columnsFor("bin", columns);
  const grouped = (step.by?.length ?? 0) + (step.bands?.length ?? 0) > 0;
  const average = step.strategy === "mean" || step.strategy === "median";
  // A change of the column also sets the usual rounding. A saved step stays as it is.
  const previous = useRef(step.column);
  useEffect(() => {
    if (previous.current === step.column) return;
    previous.current = step.column;
    onChange({ ...step, round: roundFill(step.strategy, type).round });
  });
  return (
    <>
      <div className={row}>
        {column}
        <Select
          label="Fill with"
          value={step.strategy}
          options={Object.fromEntries(strategies)}
          onChange={(strategy) => onChange({ ...step, strategy, value: strategy === "value" ? (step.value ?? "") : null, round: roundFill(strategy, type).round })}
        />
        {step.strategy === "value" && <TextField label="Value" value={step.value ?? ""} onChange={(e) => onChange({ ...step, value: e.target.value })} className="w-40" />}
        {average && isWholeType(type) && <Check label="Round to a whole number" checked={step.round ?? false} onChange={(round) => onChange({ ...step, round: round || undefined })} />}
        <TextField
          label="Column that marks the filled cells"
          placeholder="None"
          value={step.flag ?? ""}
          onChange={(e) => onChange({ ...step, flag: e.target.value.trim() || null })}
          className="w-60"
        />
      </div>
      {step.strategy !== "value" && (
        <>
          <ColumnChecks
            legend="Use the value of the same group (optional)"
            columns={names.filter((n) => n !== step.column)}
            chosen={step.by ?? []}
            onChange={(by) => onChange({ ...step, by })}
          />
          <Rows optional items={step.bands ?? []} onChange={(bands) => onChange({ ...step, bands })} add="Add ranges of a number column" empty={numbers.length ? { column: numbers.find((n) => n !== step.column) ?? numbers[0], edges: [] } : undefined}>
            {(band, set, n) => (
              <>
                <ColumnSelect label={`Ranges of${n}`} value={band.column} columns={numbers} onChange={(value) => set({ ...band, column: value })} />
                <Edges label={`Limits${n}`} value={band.edges} onChange={(edges) => set({ ...band, edges })} />
              </>
            )}
          </Rows>
          {grouped && (
            <Select
              label="A group without values"
              className="self-start"
              value={step.fallback ?? "overall"}
              options={{ overall: "Uses the value of the complete column", blank: "Stays blank" }}
              onChange={(fallback) => onChange({ ...step, fallback })}
            />
          )}
        </>
      )}
    </>
  );
}

function WindowFields({ step, columns, onChange }: Context & { step: StepOf<"window"> }) {
  const names = columns.map((c) => c.name);
  const any = ["rank", "dense_rank", "lag", "lead"].includes(step.function);
  const fits = columns.filter((c) => any || isNumberType(c.data_type) || (step.function === "difference" && isDateType(c.data_type))).map((c) => c.name);
  const size = WINDOW_SIZES[step.function];
  const ranks = step.function === "rank" || step.function === "dense_rank";
  return (
    <>
      <div className={row}>
        <Select
          label="Calculation"
          value={step.function}
          options={WINDOW_FUNCTIONS}
          onChange={(fn) => {
            const next = { ...step, function: fn, size: null };
            const number = columnsFor("bin", columns);
            const free = ["rank", "dense_rank", "lag", "lead"].includes(fn);
            const kept = step.column && (free || number.includes(step.column)) ? step.column : ((free ? names : number)[0] ?? "");
            onChange({ ...next, column: fn === "row_number" ? null : kept });
          }}
        />
        {step.function !== "row_number" && <ColumnSelect value={step.column ?? ""} columns={fits} onChange={(column) => onChange({ ...step, column })} />}
        {size !== undefined && (
          <NumberField label={step.function.startsWith("moving") ? "Rows in each calculation" : "Distance in rows"} min={1} value={step.size ?? size} onChange={(value) => onChange({ ...step, size: value || null })} />
        )}
        <NewName step={step} onChange={(name) => onChange({ ...step, name })} />
      </div>
      <div className={row}>
        {hasOrder(step.function) && (
          <ColumnSelect label="Order of the rows" none="The order of the table" value={step.order_by ?? ""} columns={names} onChange={(order) => onChange({ ...step, order_by: order || null })} />
        )}
        {(ranks || (step.order_by && hasOrder(step.function))) && (
          <Check label={ranks ? "The largest value is the first" : "Descending"} checked={step.descending ?? false} onChange={(descending) => onChange({ ...step, descending })} />
        )}
      </div>
      <ColumnChecks legend="Start again in each group (optional)" columns={names} chosen={step.by ?? []} onChange={(by) => onChange({ ...step, by })} />
      <p className="text-text-muted">The rows keep their order in the table.</p>
    </>
  );
}

function JoinFields({ step, columns, datasets, source, onChange }: Context & { step: StepOf<"join"> }) {
  const names = columns.map((c) => c.name);
  const others = (useDataset(step.dataset_id).data?.columns ?? []).map((c) => c.name);
  const table = (id: string, own: string[]) => ({ id, name: datasets.find((d) => d.id === id)?.name ?? "", columns: own.map((name) => ({ name, data_type: "String" })) });
  const suggest = () => {
    // The columns with the same name in the two tables are the best keys.
    const best = candidates(table("", names), table(step.dataset_id, others)).at(0);
    return [{ left: best?.fromColumn ?? names[0] ?? "", right: best?.toColumn ?? others[0] }];
  };
  const missing = step.on.length === 0 && others.length > 0;
  useEffect(() => {
    if (missing) onChange({ ...step, on: suggest() });
  });
  const added = step.how !== "semi" && step.how !== "anti";
  return (
    <>
      <div className={row}>
        <TableSelect value={step.dataset_id} datasets={datasets} onChange={(dataset_id) => onChange({ ...step, dataset_id, version_id: null, on: [], steps: undefined })} />
        <Select label="Keep" value={step.how} options={JOIN_KINDS} onChange={(how) => onChange({ ...step, how })} />
        {added && (
          <TextField
            label="Start of the new names"
            hint="Empty adds _right to an equal name"
            value={step.prefix ?? ""}
            onChange={(e) => onChange({ ...step, prefix: e.target.value || null })}
            className="w-56"
          />
        )}
      </div>
      <Rows items={step.on} onChange={(on) => onChange({ ...step, on })} add="Add another key" empty={{ left: names[0], right: others[0] ?? "" }}>
        {(key, set, n) => (
          <>
            <ColumnSelect label={`Column${n}`} value={key.left} columns={names} onChange={(left) => set({ ...key, left })} />
            <span aria-hidden className={check}>
              =
            </span>
            <ColumnSelect label={`Other column${n}`} value={key.right} columns={others} onChange={(right) => set({ ...key, right })} />
          </>
        )}
      </Rows>
      {(step.steps?.length ?? 0) > 0 && <p className="text-text-muted">First, these steps change the other table: {step.steps?.map((s) => describe(s)).join("; ")}.</p>}
      {step.dataset_id && step.on.length > 0 && step.on.every((k) => k.left && k.right) && <JoinCounts step={step} source={source} other={table(step.dataset_id, []).name} />}
    </>
  );
}

/** The rows of the table with and without a match, before the user adds the join. */
function JoinCounts({ step, source, other }: { step: StepOf<"join">; source: StepSource; other: string }) {
  const after = (added: Step[]) => [...source.steps, ...added];
  const base: Step = { ...step, prefix: null };
  const all = useRows(source.datasetId, after([]), 1, source.versionId);
  const matched = useRows(source.datasetId, after([{ ...base, how: "semi" }]), 1, source.versionId);
  const joined = useRows(source.datasetId, after([{ ...base, how: "left" }]), 1, source.versionId);
  const error = all.error ?? matched.error ?? joined.error;
  if (error) {
    return (
      <p role="alert" className="text-xs text-danger-text">
        {error.message}
      </p>
    );
  }
  if (!all.data || !matched.data || !joined.data) return <p role="status">Datara counts the rows…</p>;
  const [total, found, left] = [all, matched, joined].map((q) => q.data?.total_rows ?? 0);
  const n = (value: number) => value.toLocaleString("en");
  const result = step.how === "inner" ? left - (total - found) : left;
  const repeats = left > total && step.how !== "semi" && step.how !== "anti";
  return (
    <div role="status" className="flex flex-col gap-1 rounded-md border border-border bg-surface-raised p-3">
      <p>
        {n(found)} of the {n(total)} rows have a match in {other}. {n(total - found)} have no match.
      </p>
      {repeats && (
        <p className="text-danger-text">
          The join repeats rows, because some keys are in more than one row of {other}: {n(step.how === "inner" ? found : total)} rows become {n(result)}
          {step.how === "full" ? " or more" : ""}. A sum after this step counts the repeated rows again.
        </p>
      )}
    </div>
  );
}

function UnionFields({ step, datasets, source, onChange }: Context & { step: StepOf<"union"> }) {
  const origin = step.source;
  const other = datasets.find((d) => d.id === step.dataset_id)?.name ?? "";
  return (
    <>
      <div className={row}>
        <TableSelect
          value={step.dataset_id}
          datasets={datasets}
          onChange={(dataset_id) => {
            const name = datasets.find((d) => d.id === dataset_id)?.name ?? "";
            onChange({ ...step, dataset_id, version_id: null, ...(origin && { source: { ...origin, other: origin.other === other ? name : origin.other } }) });
          }}
        />
        <Check label="The tables can have different columns" checked={step.fill ?? false} onChange={(fill) => onChange({ ...step, fill })} />
        <Check label="Add a column with the origin of each row" checked={origin != null} onChange={(on) => onChange({ ...step, source: on ? { name: "source", this: source.name, other } : null })} />
      </div>
      {origin && (
        <div className={row}>
          <TextField label="New column" value={origin.name} onChange={(e) => onChange({ ...step, source: { ...origin, name: e.target.value } })} className="w-40" />
          <TextField label="Text for the rows of this table" value={origin.this} onChange={(e) => onChange({ ...step, source: { ...origin, this: e.target.value } })} className="w-52" />
          <TextField label="Text for the added rows" value={origin.other} onChange={(e) => onChange({ ...step, source: { ...origin, other: e.target.value } })} className="w-52" />
        </div>
      )}
      <p className="text-text-muted">{step.fill ? "A column that only one of the tables has is blank in the rows of the other." : "The two tables must have the same column names."}</p>
    </>
  );
}

/** A summary that is not in the list yet. */
function nextSummary(items: Aggregation[], numbers: string[]): Aggregation {
  const used = new Set(items.map(outputName));
  const next = numbers.map((column): Aggregation => ({ function: "sum", column })).find((a) => !used.has(outputName(a)));
  return next ?? { function: "count", column: null };
}

function SummaryFields({ item, n, names, numbers, onChange }: { item: Aggregation; n: string; names: string[]; numbers: string[]; onChange: (item: Aggregation) => void }) {
  const choices = (fn: AggregateFunction) => (NUMBER_FUNCTIONS.includes(fn) ? numbers : names);
  return (
    <>
      <Select
        label={`Summary${n}`}
        value={item.function as Exclude<AggregateFunction, "measure">}
        options={FUNCTIONS}
        onChange={(fn) => {
          const kept = item.column != null && choices(fn).includes(item.column) ? item.column : (choices(fn)[0] ?? "");
          onChange({ function: fn, column: fn === "count" ? null : kept });
        }}
      />
      {item.function !== "count" && <ColumnSelect label={`Column${n}`} value={item.column ?? ""} columns={choices(item.function)} onChange={(column) => onChange({ ...item, column })} />}
    </>
  );
}

/** A list of rows with fields. `n` makes the labels different: it is empty in the first row and ` 2` in the second one. */
function Rows<T>({
  items,
  onChange,
  add,
  empty,
  optional = false,
  children,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  /** The text of the button. */
  add: string;
  /** The next row. Without it, the user cannot add a row. */
  empty?: T;
  /** `true` if the list can have no rows. */
  optional?: boolean;
  children: (item: T, set: (item: T) => void, n: string) => ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      {items.map((item, i) => (
        <div key={i} className={row}>
          {children(item, (next) => onChange(items.map((x, j) => (j === i ? next : x))), i === 0 ? "" : ` ${i + 1}`)}
          {(items.length > 1 || optional) && (
            <Button variant="ghost" size="sm" className="mb-1" aria-label={`Remove line ${i + 1}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>
              <X size={12} aria-hidden />
            </Button>
          )}
        </div>
      ))}
      {empty !== undefined && (
        <Button variant="ghost" size="sm" onClick={() => onChange([...items, empty])}>
          <Plus size={12} aria-hidden />
          {add}
        </Button>
      )}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={check}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function NumberField({ label, value, min = 0, onChange }: { label: string; value: number; min?: number; onChange: (value: number) => void }) {
  return <TextField label={label} type="number" min={min} value={value || (min === 0 ? 0 : "")} onChange={(e) => onChange(whole(e.target.value))} className="w-32" />;
}

/** The engine reads a seed with 32 bits. */
const Seed = ({ value, onChange }: { value: number; onChange: (value: number) => void }) => (
  <NumberField label="Seed" value={value} onChange={(seed) => onChange(Math.min(seed, 4_294_967_295))} />
);

/** The name of the new column. An empty field uses the name that it shows. */
function NewName({ step, onChange }: { step: Step & { name: string }; onChange: (name: string) => void }) {
  return <TextField label="New name" value={step.name} placeholder={usualName(step)} onChange={(e) => onChange(e.target.value)} className="w-48" />;
}

function Shares({ columns, by, onChange }: { columns: string[]; by: string[] | undefined; onChange: (by: string[]) => void }) {
  return <ColumnChecks legend="Keep the shares of the values of these columns (optional)" columns={columns} chosen={by ?? []} onChange={onChange} />;
}

/** A column that the table does not have stays in the list, so the user sees the problem and can change it. */
function ColumnSelect({ label = "Column", value, columns, none, onChange }: { label?: string; value: string; columns: string[]; none?: string; onChange: (value: string) => void }) {
  return (
    <Select label={label} value={value} onChange={onChange}>
      {none !== undefined && <option value="">{none}</option>}
      {value !== "" && !columns.includes(value) && <option value={value}>{value} (not in the table)</option>}
      {columns.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </Select>
  );
}

function TableSelect({ value, datasets, onChange }: { value: string; datasets: { id: string; name: string }[]; onChange: (id: string) => void }) {
  return (
    <Select label="Table" value={value} onChange={onChange}>
      {!datasets.some((d) => d.id === value) && <option value={value}>{value ? "A table that is not in the project" : "Select a table"}</option>}
      {datasets.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}
        </option>
      ))}
    </Select>
  );
}

function ColumnChecks({ legend, columns, chosen, onChange }: { legend: string; columns: string[]; chosen: string[]; onChange: (chosen: string[]) => void }) {
  const missing = chosen.filter((c) => !columns.includes(c));
  function toggle(name: string, on: boolean) {
    if (!on) return onChange(chosen.filter((c) => c !== name));
    // The columns follow the order of the table, but an order that the step already has stays.
    const places = chosen.map((c) => columns.indexOf(c));
    const sorted = missing.length === 0 && places.every((p, i) => i === 0 || p > places[i - 1]);
    onChange(sorted ? columns.filter((c) => c === name || chosen.includes(c)) : [...chosen, name]);
  }
  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="mb-1.5 font-medium">{legend}</legend>
      <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
        {[...columns, ...missing].map((c) => (
          <label key={c} className="flex items-center gap-1.5">
            <input type="checkbox" checked={chosen.includes(c)} onChange={(e) => toggle(c, e.target.checked)} />
            {c}
            {missing.includes(c) && " (not in the table)"}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** One value in each line. The field keeps the text of the user. */
function Lines({ label, value, placeholder, rows = 6, onChange }: { label: string; value: string[]; placeholder: string; rows?: number; onChange: (value: string[]) => void }) {
  const [text, setText] = useState(value.join("\n"));
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      <textarea
        rows={rows}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          onChange(
            e.target.value
              .split("\n")
              .map((v) => v.trim())
              .filter(Boolean),
          );
        }}
        className={area}
      />
    </label>
  );
}

function Edges({ label, value, onChange }: { label: string; value: string[]; onChange: (value: string[]) => void }) {
  const [text, setText] = useState(value.join(", "));
  // A removed line gives the limits of the next line to this field.
  const shown = numberList(text).join() === value.join() ? text : value.join(", ");
  return (
    <TextField
      label={label}
      value={shown}
      placeholder="18, 30, 45, 60"
      onChange={(e) => {
        setText(e.target.value);
        onChange(numberList(e.target.value));
      }}
      className="w-56"
    />
  );
}

function RowNumbers({ rows, onChange }: { rows: number[]; onChange: (rows: number[]) => void }) {
  const [text, setText] = useState(rowsText(rows));
  return (
    <TextField
      label="Row numbers"
      hint="For example 3-5, 9"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseRowsText(e.target.value) ?? []);
      }}
      className="w-64"
    />
  );
}

/** The values of a column with check marks. The user can add a value that the column does not have. */
function ValueList({
  legend,
  column,
  source,
  selected,
  blanks = false,
  onChange,
}: {
  legend: string;
  column: string;
  source: StepSource;
  selected: (string | null)[];
  /** `true` if a blank is a value. */
  blanks?: boolean;
  onChange: (selected: (string | null)[]) => void;
}) {
  const [extra, setExtra] = useState("");
  const { values, more, error, loading } = useValues(column ? source.datasetId : null, column, source.steps, source.versionId);
  const found = values.filter((v) => blanks || v.value !== null);
  const known = new Set(found.map((v) => v.value));
  const shown: { value: string | null; count?: number }[] = [...selected.filter((v) => !known.has(v)).map((value) => ({ value })), ...found];
  function change(next: (string | null)[]) {
    // The values that the user adds at the same time get the order of their text or number.
    const added = next.filter((v) => !selected.includes(v)).sort((a, b) => (a ?? "").localeCompare(b ?? "", undefined, { numeric: true }));
    onChange([...selected.filter((v) => next.includes(v)), ...added]);
  }
  function add() {
    if (extra !== "" && !selected.includes(extra)) onChange([...selected, extra]);
    setExtra("");
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1.5 font-medium">{legend}</legend>
      {error && (
        <p role="alert" className="text-xs text-danger-text">
          {error}
        </p>
      )}
      {loading && column && !error ? <p role="status">Reading the values…</p> : <ValuePicker values={shown} selected={selected} onChange={change} more={more} className="max-h-48" />}
      <div className={row}>
        <TextField
          label="Another value"
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            add();
          }}
          className="w-48"
        />
        <Button variant="secondary" disabled={extra === ""} onClick={add}>
          Add value
        </Button>
      </div>
    </fieldset>
  );
}

/** The order of the values, which gives their codes. */
function Order({ values, onChange }: { values: string[]; onChange: (values: string[]) => void }) {
  const move = (from: number, to: number) => {
    const next = [...values];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  return (
    <ol aria-label="Order of the codes" className="flex max-h-48 flex-col overflow-y-auto text-xs">
      {values.map((value, i) => (
        <li key={value} className="flex items-center gap-2">
          <span className="w-6 text-right text-text-muted">{i}</span>
          <span className="min-w-0 flex-1 truncate">{value}</span>
          <Button variant="ghost" size="sm" aria-label={`Move ${value} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
            <ArrowUp size={12} aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" aria-label={`Move ${value} down`} disabled={i === values.length - 1} onClick={() => move(i, i + 1)}>
            <ArrowDown size={12} aria-hidden />
          </Button>
        </li>
      ))}
    </ol>
  );
}
