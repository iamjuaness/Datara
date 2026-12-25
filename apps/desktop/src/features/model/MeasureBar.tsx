import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Select } from "../../components/ui";
import { toIpcError } from "../../lib/ipc";
import { FormulaInput } from "../formulas/FormulaInput";
import { fetchRows } from "../report/engine";
import { renameField } from "../report/edit";
import { compile, QueryError } from "../report/query";
import { useWorkspace } from "../workspace/context";
import { columnRef, findMeasure, homeOf, renameMeasure, tableRef, type Format, type ModelDoc, type ModelMeasure } from "./doc";

const STYLES: Record<Format["style"], string> = {
  auto: "Automatic",
  number: "Number",
  percent: "Percent",
  currency: "Currency",
};

/** The names that a formula of a table can use: its columns, the measures and the columns of other tables. */
export function useFormulaNames(tableId: string): string[] {
  const { tables, model } = useWorkspace();
  const own = tables.find((t) => t.id === tableId)?.columns.map((c) => c.name) ?? [];
  const others = tables.filter((t) => t.id !== tableId).flatMap((t) => t.columns.map((c) => tableRef(t.name, c.name)));
  return [...own, ...model.doc.measures.map((m) => m.name), ...others];
}

export type MeasureDraft = {
  /** The measure that the user changes. `null` makes a new measure. */
  name: string | null;
  dataset: string;
  formula?: string;
};

/** The formula bar of a measure (spec 11.20). The engine checks the formula before the save. */
export function MeasureBar({
  draft,
  onClose,
  onSaved,
}: {
  draft: MeasureDraft;
  onClose: () => void;
  onSaved?: (measure: ModelMeasure) => void;
}) {
  const { tables, model, report } = useWorkspace();
  const client = useQueryClient();
  const old = draft.name === null ? undefined : findMeasure(model.doc, draft.name);
  const [name, setName] = useState(old?.name ?? freeMeasureName(model.doc));
  const [formula, setFormula] = useState(old?.formula ?? draft.formula ?? "");
  // `null` follows the formula.
  const [table, setTable] = useState(old?.dataset ?? null);
  const dataset = table ?? homeOf(formula, tables, draft.dataset);
  const [format, setFormat] = useState<Format>(old?.format ?? { style: "auto", decimals: null, symbol: "$", short: false });
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const names = useFormulaNames(dataset);

  async function save() {
    const measure: ModelMeasure = { name: name.trim(), formula: formula.trim(), dataset, format };
    const other = findMeasure(model.doc, measure.name);
    if (!measure.name || /[[\]]/.test(measure.name)) return setError("Enter a name without brackets.");
    if (other && other.name !== old?.name) return setError(`The measure ${other.name} already exists.`);
    if (tables.some((t) => t.id === dataset && t.columns.some((c) => c.name.toLowerCase() === measure.name.toLowerCase()))) {
      return setError("A column of the table has this name.");
    }
    if (!measure.formula) return setError("Enter a formula.");
    const update = (doc: ModelDoc): ModelDoc => {
      const renamed = old && old.name !== measure.name ? renameMeasure(doc, old.name, measure.name) : doc;
      const measures = renamed.measures.some((m) => m.name === measure.name)
        ? renamed.measures.map((m) => (m.name === measure.name ? measure : m))
        : [...renamed.measures, measure];
      return { ...renamed, measures };
    };
    setChecking(true);
    try {
      const field = { dataset, column: measure.name, measure: true };
      const queries = compile({ groups: [], values: [field], filters: [] }, { tables, model: update(model.doc) });
      await Promise.all(queries.map((q) => fetchRows(client, q.dataset, q.steps, 1)));
    } catch (e) {
      setError(e instanceof QueryError ? e.message : toMessage(e));
      return;
    } finally {
      setChecking(false);
    }
    model.change(update);
    if (old && old.name !== measure.name) report.change((doc) => renameField(doc, old.name, measure.name));
    onSaved?.(measure);
    onClose();
  }

  return (
    <form
      aria-label="Measure"
      className="flex flex-col gap-1.5 border-b border-border bg-surface px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex items-start gap-2">
        <input
          aria-label="Measure name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-8 w-44 rounded-md border border-border bg-bg px-2 font-semibold"
        />
        <span aria-hidden className="pt-1.5 font-mono">
          =
        </span>
        <FormulaInput
          label="Formula"
          value={formula}
          onChange={setFormula}
          names={names}
          onSubmit={() => void save()}
          placeholder="SUM([Sales]) or DIVIDE([Total], CALCULATE([Total], ALL(Table)))"
          autoFocus
        />
        <Button type="submit" size="sm" className="h-8" disabled={checking}>
          {checking ? "Checking…" : "Save"}
        </Button>
        <Button variant="ghost" size="sm" className="h-8" onClick={onClose}>
          Cancel
        </Button>
      </div>
      <div className="flex items-end gap-2">
        <Select compact label="Table" value={dataset} onChange={setTable} className="w-44">
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
        <Select compact label="Format" value={format.style} onChange={(style) => setFormat({ ...format, style })} options={STYLES} />
        <Select
          compact
          label="Decimals"
          value={format.decimals === null ? "" : String(format.decimals)}
          onChange={(value) => setFormat({ ...format, decimals: value === "" ? null : Number(value) })}
          options={{ "": "Automatic", 0: "0", 1: "1", 2: "2", 3: "3", 4: "4" } as Record<string, string>}
        />
        {format.style === "currency" && (
          <label className="flex flex-col gap-0.5 text-xs">
            <span className="text-text-muted">Symbol</span>
            <input
              value={format.symbol}
              maxLength={4}
              onChange={(e) => setFormat({ ...format, symbol: e.target.value })}
              className="h-7 w-14 rounded-md border border-border bg-surface px-2"
            />
          </label>
        )}
        {error && (
          <p role="alert" className="self-center text-xs text-danger-text">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : toIpcError(error).message;
}

function freeMeasureName(model: ModelDoc): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? "Measure" : `Measure ${n}`;
    if (!findMeasure(model, name)) return name;
  }
}

/** A new measure that adds a column: the quick way without a formula. */
export function quickMeasure(column: string, label: string, fn: string): { name: string; formula: string } {
  return { name: `${label} of ${column}`, formula: `${fn}(${columnRef(column)})` };
}
