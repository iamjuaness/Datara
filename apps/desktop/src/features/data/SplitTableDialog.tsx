import { useQueries } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Button, Dialog, DialogContent, Select, TextField } from "../../components/ui";
import { useDeriveDataset, type DatasetDetail, type Step } from "../datasets/api";
import { SEED } from "../datasets/steps";
import { completed } from "../jobs/api";
import { rowsQuery } from "../report/engine";
import { isDateType, isNumberType } from "../report/query";
import { useWorkspace } from "../workspace/context";
import { useValues, ValuePicker } from "./ValuePicker";

type Kind = "random" | "values" | "limit";
type Part = { key: string; name: string; steps: Step[] };
/** `null` is a table that Datara makes now, and an empty text is a table that is ready. */
type Outcome = Record<string, string | null>;

const KINDS: Record<Kind, string> = {
  random: "Train and test: two random parts",
  values: "One table for each value of a column",
  limit: "Before and from a date or a number",
};
const MAX_TABLES = 20;
const number = (n: number) => n.toLocaleString("en");

/** The two random parts of a table. The first one has `percent` of the rows. */
export function randomParts(name: string, percent: number, seed: number, by: string): Part[] {
  const shares = by ? { by: [by] } : {};
  return [
    { key: "train", name: `${name} train`, steps: [{ op: "partition", from: 0, to: percent, seed, ...shares }] },
    { key: "test", name: `${name} test`, steps: [{ op: "partition", from: percent, to: 100, seed, ...shares }] },
  ];
}

/** Makes some new tables from the rows of one table. The table does not change. */
export function SplitTableDialog({ dataset, onClose }: { dataset: DatasetDetail; onClose: () => void }) {
  const { project, drafts, notify } = useWorkspace();
  const derive = useDeriveDataset(project.id);
  const names = dataset.columns.map((c) => c.name);
  const limits = dataset.columns.filter((c) => isDateType(c.data_type) || isNumberType(c.data_type));
  const [kind, setKind] = useState<Kind>("random");
  const [percent, setPercent] = useState("80");
  const [seed, setSeed] = useState(String(SEED));
  const [by, setBy] = useState("");
  const [column, setColumn] = useState(dataset.columns.find((c) => c.data_type === "String")?.name ?? names[0] ?? "");
  const [chosen, setChosen] = useState<(string | null)[]>([]);
  const [limitColumn, setLimitColumn] = useState((limits.find((c) => isDateType(c.data_type)) ?? limits.at(0))?.name ?? "");
  const [limit, setLimit] = useState("");
  const [given, setGiven] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<Outcome>({});
  const [busy, setBusy] = useState(false);
  const { values, more, error: valuesError, loading } = useValues(kind === "values" ? dataset.id : null, column);

  const type = limits.find((c) => c.name === limitColumn)?.data_type ?? "";
  const share = Number(percent);
  const parts = ((): Part[] => {
    switch (kind) {
      case "random":
        return Number.isInteger(share) && share > 0 && share < 100 ? randomParts(dataset.name, share, Math.max(0, Math.floor(Number(seed) || 0)), by) : [];
      case "values":
        return chosen.map((value) => ({
          key: value === null ? "blank" : `value ${value}`,
          name: `${dataset.name} ${value ?? "(blank)"}`,
          steps: [{ op: "filter", column, condition: "in", value: null, values: [value] }],
        }));
      case "limit": {
        if (limit.trim() === "" || !limitColumn) return [];
        // The engine reads a date with a time only if the text has a time.
        const value = type.startsWith("Datetime") ? `${limit} 00:00:00` : limit.trim();
        return [
          { key: "before", name: `${dataset.name} before ${limit}`, steps: [{ op: "filter", column: limitColumn, condition: "less", value }] },
          { key: "from", name: `${dataset.name} from ${limit}`, steps: [{ op: "filter", column: limitColumn, condition: "greater_or_equal", value }] },
        ];
      }
    }
  })();
  const counts = useQueries({ queries: parts.map((p) => rowsQuery(dataset.id, p.steps, 1)) });
  const rows = counts.map((c) => c.data?.total_rows ?? null);
  const countError = counts.find((c) => c.error)?.error?.message ?? valuesError;
  const total = dataset.row_count;
  const out = total !== null && parts.length > 0 && rows.every((n) => n !== null) ? total - rows.reduce((sum, n) => sum + n, 0) : 0;

  const problem =
    parts.length === 0
      ? { random: "Enter a percent from 1 to 99.", values: "Select one or more values.", limit: limitColumn ? "Enter the limit." : "The table has no dates and no numbers." }[kind]
      : parts.length > MAX_TABLES
        ? `Select a maximum of ${MAX_TABLES} values. You selected ${parts.length}.`
        : rows.some((n) => n === 0)
          ? "One of the tables has no rows. Change the split."
          : parts.some((p) => !(given[p.key] ?? p.name).trim())
            ? "Enter a name for each table."
            : null;

  /** A change of the split starts again: the tables of the last split are no longer in the list. */
  function edit(change: () => void) {
    change();
    setGiven({});
    setOutcome({});
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (problem || busy) return;
    setBusy(true);
    const result = { ...outcome };
    const failed: string[] = [];
    for (const part of parts.filter((p) => result[p.key] !== "")) {
      const name = (given[part.key] ?? part.name).trim();
      result[part.key] = null;
      setOutcome({ ...result });
      try {
        await completed(await derive.mutateAsync({ datasetId: dataset.id, name, steps: part.steps }), "Datara did not make the table.");
        result[part.key] = "";
      } catch (error) {
        result[part.key] = error instanceof Error ? error.message : String(error);
        failed.push(name);
      }
      setOutcome({ ...result });
    }
    setBusy(false);
    if (failed.length === 0) {
      notify({ kind: "info", text: `Datara made ${parts.length} tables from ${dataset.name}.` });
      onClose();
    } else {
      // The user can close the dialog while Datara works.
      notify({ kind: "error", text: `Datara made ${parts.length - failed.length} of ${parts.length} tables. These tables failed: ${failed.join(", ")}.` });
    }
  }

  const failures = parts.some((p) => outcome[p.key]);
  const select = (label: string, value: string, options: string[], onChange: (value: string) => void, none?: string) => (
    <Select label={label} value={value} onChange={(next) => edit(() => onChange(next))} disabled={busy}>
      {none !== undefined && <option value="">{none}</option>}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </Select>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={`Split ${dataset.name}`} description="Datara makes new tables. This table does not change." size="lg">
        <form onSubmit={(event) => void create(event)} aria-label="Split the table" className="flex flex-col gap-4">
          {drafts[dataset.id] && <p role="note">This table has steps that you did not apply. The split uses the saved data, so apply the steps first.</p>}
          <div className="flex flex-wrap items-end gap-3">
            <Select label="Split into" value={kind} options={KINDS} disabled={busy} onChange={(next) => edit(() => setKind(next))} />
            {kind === "random" && (
              <>
                <TextField label="Train (%)" type="number" min={1} max={99} value={percent} disabled={busy} onChange={(e) => edit(() => setPercent(e.target.value))} className="w-28" />
                <TextField label="Seed" type="number" min={0} max={4_294_967_295} value={seed} disabled={busy} onChange={(e) => edit(() => setSeed(e.target.value))} className="w-28" />
                {select("Keep the shares of", by, names, setBy, "No column")}
              </>
            )}
            {kind === "values" && select("Column", column, names, (next) => (setColumn(next), setChosen([])))}
            {kind === "limit" && limits.length > 0 && (
              <>
                {select("Column", limitColumn, limits.map((c) => c.name), (next) => (setLimitColumn(next), setLimit("")))}
                <TextField label="Limit" type={isDateType(type) ? "date" : "number"} step="any" value={limit} disabled={busy} onChange={(e) => edit(() => setLimit(e.target.value))} className="w-40" />
              </>
            )}
          </div>
          {kind === "random" && (
            <p className="text-text-muted">
              Train a model with the first table and test it with the second one. They share no rows, and the same seed gives the same tables.
              {by && ` Each value of ${by} has the same share in the two tables.`}
            </p>
          )}
          {kind === "values" &&
            (loading ? <p role="status">Reading the values…</p> : <ValuePicker values={values} selected={chosen} onChange={(next) => !busy && edit(() => setChosen(next))} more={more} className="max-h-48" />)}
          {kind === "limit" && <p className="text-text-muted">The limit itself goes in the second table.</p>}

          {parts.length > 0 && parts.length <= MAX_TABLES && (
            <table aria-label="New tables" className="w-full text-left">
              <thead>
                <tr>
                  <th className="py-1 pr-3 font-medium">Name</th>
                  <th className="py-1 pr-3 text-right font-medium">Rows</th>
                  <th className="py-1 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {parts.map((part, i) => (
                  <tr key={part.key} className="border-t border-border">
                    <td className="py-1 pr-3">
                      <input
                        aria-label={`Name of table ${i + 1}`}
                        value={given[part.key] ?? part.name}
                        disabled={busy || outcome[part.key] === ""}
                        onChange={(e) => setGiven({ ...given, [part.key]: e.target.value })}
                        className="h-8 w-full rounded-md border border-border bg-bg px-2 text-text"
                      />
                    </td>
                    <td className="py-1 pr-3 text-right tabular-nums">{rows[i] === null ? "…" : number(rows[i])}</td>
                    <td className="py-1">
                      {outcome[part.key] === undefined ? "" : outcome[part.key] === null ? "Datara makes it…" : outcome[part.key] === "" ? <span className="text-success">Ready</span> : <span className="text-danger-text">{outcome[part.key]}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {out > 0 && !countError && (
            <p>
              {number(out)} {out === 1 ? "row goes" : "rows go"} in no table{kind === "limit" ? `, because ${limitColumn} is blank` : ""}.
            </p>
          )}
          {(countError ?? problem) && (
            <p role={countError ? "alert" : undefined} className={countError ? "text-danger-text" : "text-text-muted"}>
              {countError ?? problem}
            </p>
          )}
          <Button type="submit" className="self-start" disabled={busy || problem !== null || countError !== null || rows.some((n) => n === null)}>
            {busy ? "Datara makes the tables…" : failures ? "Try the failed tables again" : `Make ${parts.length || 2} ${parts.length === 1 ? "table" : "tables"}`}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
