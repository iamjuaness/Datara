import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Dialog, DialogContent, Select, TextField } from "../../components/ui";
import type { ModelDoc, ModelMeasure, Table } from "../model/doc";
import { useWorkspace } from "../workspace/context";
import type { Field, Page } from "./doc";
import { fetchAnswer, fetchRows } from "./engine";
import { formatNumber } from "./format";
import { datesOf, groupsOf, periodOf, quickReport, shareMeasure, suggestGoal, valueField, valueName, valuesOf, withMeasures, type TableFacts, type Value } from "./quickReport";

const MAX_GROUPS = 3;
const SUMMARIES = { sum: "Sum", mean: "Mean" } as const;

/** Asks the engine for the facts of a table and of the tables that its rows point to. */
async function readFacts(client: QueryClient, table: Table, tables: Table[], model: ModelDoc): Promise<TableFacts> {
  const near = model.relationships.filter((r) => r.from === table.id).map((r) => r.to);
  const parts = await Promise.all(
    tables
      .filter((t) => t.id === table.id || near.includes(t.id))
      .map(async (t) => {
        const aggregations = t.columns.flatMap(({ name }) => (["distinct", "min", "max"] as const).map((fn) => ({ function: fn, column: name })));
        const { rows } = await fetchRows(client, t.id, [{ op: "aggregate", by: [], aggregations: [{ function: "count", column: null }, ...aggregations] }]);
        const cells = rows[0] ?? [];
        const columns = t.columns.map((c, i) => ({ dataset: t.id, name: c.name, type: c.data_type, distinct: Number(cells[1 + i * 3] ?? 0), min: cells[2 + i * 3] ?? null, max: cells[3 + i * 3] ?? null }));
        return { id: t.id, rows: Number(cells[0] ?? 0), columns };
      }),
  );
  // The columns of the table come before the columns of the other tables.
  parts.sort((a, b) => Number(b.id === table.id) - Number(a.id === table.id));
  return { rows: parts[0]?.rows ?? 0, columns: parts.flatMap((p) => p.columns) };
}

const valueKey = (value: Value) => (value.fn === "share" ? `share:${value.column}` : `value:${value.column ?? ""}`);
const valueText = (value: Value) => (value.fn === "count" ? "Count of rows" : value.fn === "share" ? `${valueName(value)} (percent of rows)` : value.column);

/** Makes a report with goals from five answers. Datara suggests each answer. */
export function QuickReportDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (pages: Page[], measures: ModelMeasure[]) => void }) {
  const { tables, tableId, model } = useWorkspace();
  const [chosen, setChosen] = useState(() => (tables.find((t) => t.id === tableId) ?? tables[0]).id);
  const table = tables.find((t) => t.id === chosen) ?? tables[0];
  const client = useQueryClient();
  const facts = useQuery({
    queryKey: ["datasets", table.id, "facts", model.doc.relationships],
    queryFn: () => readFacts(client, table, tables, model.doc),
    retry: false,
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Quick report" description="Datara makes a report with charts, filters and goals. You can change all of it later." size="lg">
        <div className="flex flex-col gap-4">
          {tables.length > 1 && <Select label="Table" value={table.id} onChange={setChosen} options={Object.fromEntries(tables.map((t) => [t.id, t.name]))} />}
          {facts.error && (
            <p role="alert" className="text-danger-text">
              {facts.error.message}
            </p>
          )}
          {facts.isPending && <p className="text-text-muted">Datara reads the columns…</p>}
          {facts.data && <Answers key={table.id} table={table} facts={facts.data} onClose={onClose} onCreate={onCreate} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Answers({ table, facts, onClose, onCreate }: { table: Table; facts: TableFacts; onClose: () => void; onCreate: (pages: Page[], measures: ModelMeasure[]) => void }) {
  const { tables, model } = useWorkspace();
  const client = useQueryClient();
  const values = valuesOf(table, facts);
  const dates = datesOf(table, facts);
  const [value, setValue] = useState<Value>(values[0]);
  const [date, setDate] = useState(dates[0] ?? "");
  const [picked, setPicked] = useState<Field[] | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [lowerIsBetter, setLower] = useState(false);

  const options = groupsOf(facts, value).map((c): Field => ({ dataset: c.dataset, column: c.name }));
  const same = (a: Field, b: Field) => a.dataset === b.dataset && a.column === b.column;
  const groups = (picked ?? options.slice(0, MAX_GROUPS)).filter((g) => options.some((o) => same(o, g)));
  const period = date ? periodOf(facts, table.id, date) : null;
  const percent = value.fn === "share";
  const each = period ? ` for each ${period}` : "";

  const results = useQuery({
    queryKey: ["datasets", table.id, "goal", value, date, period],
    queryFn: async () => {
      const question = { groups: date && period ? [{ dataset: table.id, column: date, part: period }] : [], values: [valueField(value, table.id)], filters: [] };
      const answer = await fetchAnswer(client, question, { tables, model: withMeasures(model.doc, shareMeasure(value, facts, table.id)) });
      return answer.rows.flatMap((row) => (typeof row[row.length - 1] === "number" ? [row[row.length - 1] as number] : []));
    },
    retry: false,
  });
  const suggested = results.data ? suggestGoal(results.data, lowerIsBetter) : null;
  const scale = percent ? 100 : 1;
  const text = typed ?? (suggested === null ? "" : String(Number((suggested * scale).toPrecision(6))));
  const goal = Number(text) / scale;
  const mean = results.data?.length ? results.data.reduce((a, b) => a + b, 0) / results.data.length : null;
  const ready = text.trim() !== "" && Number.isFinite(goal) && goal !== 0;
  const pick = (next: Value) => {
    setValue(next);
    setTyped(null);
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        const { pages, measures } = quickReport({ table, value, date: date || null, groups, goal, lowerIsBetter }, facts, model.doc);
        onCreate(pages, measures);
      }}
    >
      <div className="grid grid-cols-3 gap-4">
        <Select
          label="What do you want to explain?"
          value={valueKey(value)}
          onChange={(key) => pick(values.find((v) => valueKey(v) === key) ?? values[0])}
          options={Object.fromEntries(values.map((v) => [valueKey(v), valueText(v)]))}
        />
        <Select
          label="Summary"
          value={value.fn === "mean" ? "mean" : "sum"}
          disabled={value.fn === "count" || value.fn === "share"}
          onChange={(fn) => value.column !== null && pick({ fn, column: value.column })}
          options={SUMMARIES}
        />
        <Select
          label="Date"
          value={date}
          onChange={(next) => {
            setDate(next);
            setTyped(null);
          }}
        >
          {dates.map((name) => (
            <option key={name}>{name}</option>
          ))}
          <option value="">No date</option>
        </Select>
      </div>
      {options.length > 0 && (
        <fieldset>
          <legend className="font-medium">Compare by (3 at most)</legend>
          <div className="mt-1.5 flex max-h-32 flex-wrap gap-x-5 gap-y-1.5 overflow-y-auto">
            {options.map((option) => {
              const checked = groups.some((g) => same(g, option));
              return (
                <label key={`${option.dataset} ${option.column}`} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && groups.length >= MAX_GROUPS}
                    onChange={() => setPicked(checked ? groups.filter((g) => !same(g, option)) : [...groups, option])}
                  />
                  {option.column}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap items-end gap-4">
        <TextField label={`Goal${percent ? " (%)" : ""}${each}`} type="number" step="any" value={text} onChange={(e) => setTyped(e.target.value)} className="w-56" />
        <label className="flex h-9 items-center gap-2">
          <input type="checkbox" checked={lowerIsBetter} onChange={(e) => setLower(e.target.checked)} />
          A smaller value is better
        </label>
      </div>
      <p className="-mt-2 text-xs text-text-muted">
        {results.error
          ? results.error.message
          : mean === null
            ? "Datara calculates a goal…"
            : `The mean${each} is ${formatNumber(percent ? mean * 100 : mean)}${percent ? "%" : ""}. Datara suggests a goal that is 10% better.`}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          Make the report
        </Button>
      </div>
    </form>
  );
}
