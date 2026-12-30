import { useQueries } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button, Select, TextField } from "../../components/ui";
import type { Profile, Step } from "../datasets/api";
import { StepForm } from "../datasets/StepForm";
import { DATE_FORMATS, describe } from "../datasets/steps";
import { columnRef } from "../model/doc";
import { rowsQuery, useRows } from "../report/engine";
import { isNumberType } from "../report/query";
import { candidates, changed, columnOf, PROPOSERS, share, shareSteps, whyOf, type Fill, type Groups, type Source, type Suggestion } from "./evidence";

/** The one card of a suggestion: what, why, how, the change of the analyst and the decision (stage 30). */
export function SuggestionCard({
  suggestion,
  source,
  profile,
  heading,
  alternatives = [],
  busy,
  onChange,
  onApply,
  onDismiss,
}: {
  suggestion: Suggestion;
  source: Source;
  profile: Profile | null;
  heading?: ReactNode;
  /** Other steps of the proposer for the same problem. */
  alternatives?: Step[];
  busy?: boolean;
  onChange: (step: Step) => void;
  /** Absent if the analyst applies the step together with others. */
  onApply?: () => void;
  onDismiss: (reason: string) => void;
}) {
  const { by, step } = suggestion;
  const [open, setOpen] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const name = describe(step);
  // Only the analyst knows the order of the day and the month.
  const dates = step.op === "parse_date";
  const dismiss = (event: FormEvent) => {
    event.preventDefault();
    if (reason.trim()) onDismiss(reason.trim());
  };

  return (
    <article aria-label={`Suggestion: ${name}`} className="flex min-w-0 flex-1 flex-col gap-1">
      {heading}
      <p>
        <span className="font-medium">{name}</span>
        <span className="ml-2 text-xs text-text-muted">
          Proposed by {PROPOSERS[by]}
          {changed(suggestion) && " · changed by you"}
        </span>
      </p>
      <p className="text-xs text-text-muted">{whyOf(suggestion, profile)}</p>
      <div className="flex flex-wrap items-center gap-2">
        {alternatives.length > 1 && (
          <Select
            compact
            label={dates ? `Order of the dates of ${columnOf(step)}` : `Correction of ${columnOf(step) ?? "all rows"}`}
            value={String(alternatives.findIndex((s) => JSON.stringify(s) === JSON.stringify(step)))}
            onChange={(i) => alternatives[Number(i)] && onChange(alternatives[Number(i)])}
          >
            <option value="-1">Your change</option>
            {alternatives.map((s, i) => (
              <option key={i} value={i}>
                {s.op === "parse_date" ? (DATE_FORMATS[s.format] ?? s.format) : describe(s)}
              </option>
            ))}
          </Select>
        )}
        <Button size="sm" variant="secondary" aria-expanded={open} aria-label={`Preview and change: ${name}`} onClick={() => setOpen(!open)}>
          Preview and change
        </Button>
        {onApply && (
          <Button size="sm" disabled={busy} aria-label={`Apply: ${name}`} onClick={onApply}>
            Apply
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} aria-expanded={dismissing} aria-label={`Dismiss: ${name}`} onClick={() => setDismissing(!dismissing)}>
          Dismiss
        </Button>
      </div>
      {dismissing && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={dismiss}>
          <TextField label="Why do you dismiss it?" value={reason} onChange={(e) => setReason(e.target.value)} className="min-w-64 flex-1" />
          <Button size="sm" type="submit" disabled={!reason.trim()}>
            Confirm
          </Button>
        </form>
      )}
      {open && <Details source={source} profile={profile} step={step} onChange={onChange} />}
    </article>
  );
}

function Details({ source, profile, step, onChange }: { source: Source; profile: Profile | null; step: Step; onChange: (step: Step) => void }) {
  const [editing, setEditing] = useState(false);
  const table = useRows(source.datasetId, source.steps, 1, source.versionId);
  if (table.error) return <p role="alert">{table.error.message}</p>;
  if (!table.data) return <p role="status">Datara reads the table…</p>;
  return (
    <div className="mt-2 flex flex-col gap-3 rounded-md border border-border p-3">
      {step.op === "fill_null" && step.strategy !== "value" && profile && <GroupProposals source={source} profile={profile} step={step} onChange={onChange} />}
      <Preview source={source} step={step} before={table.data.total_rows} />
      {editing ? (
        <StepForm
          columns={table.data.columns}
          source={source}
          datasets={[]}
          op={step.op}
          initial={step}
          submitLabel="Save change"
          onAdd={(next) => {
            onChange(next);
            setEditing(false);
          }}
          onSplit={() => undefined}
        />
      ) : (
        <Button size="sm" variant="secondary" className="self-start" onClick={() => setEditing(true)}>
          Change the step
        </Button>
      )}
    </div>
  );
}

const percent = (part: number) => `${Math.round(part * 100)}%`;
const names = ({ by = [], bands = [] }: Groups) => [...by, ...bands.map((b) => `ranges of ${b.column}`)].join(" and ");

/** The groups that explain the column best, and how much the groups of the step explain. */
function GroupProposals({ source, profile, step, onChange }: { source: Source; profile: Profile; step: Fill; onChange: (step: Step) => void }) {
  const target = step.column;
  const numeric = isNumberType(profile.columns.find((c) => c.name === target)?.data_type ?? "");
  const own: Groups = { by: step.by ?? [], bands: step.bands ?? [] };
  const grouped = (own.by?.length ?? 0) + (own.bands?.length ?? 0) > 0;
  const list = candidates(profile, target);
  const sets: Groups[] = [{}, ...list.map((c) => c.groups), ...(grouped ? [own] : [])];
  const results = useQueries({ queries: sets.map((g) => rowsQuery(source.datasetId, [...source.steps, ...shareSteps(target, numeric, g)], 1000, source.versionId)) });
  const total = results[0].data?.rows;
  const shareOf = (i: number) => {
    const rows = results[i].data?.rows;
    return rows && total ? share(numeric, rows, total) : null;
  };
  const best = list
    .map((c, i) => ({ ...c, share: shareOf(i + 1) ?? 0 }))
    .filter((c) => c.share >= 0.01)
    .sort((a, b) => b.share - a.share)
    .slice(0, 3);
  const current = grouped ? shareOf(sets.length - 1) : null;
  const uses = (name: string) => own.by?.includes(name) || own.bands?.some((b) => b.column === name);
  const add = ({ by = [], bands = [] }: Groups) => onChange({ ...step, by: [...(own.by ?? []), ...by], bands: [...(own.bands ?? []), ...bands] });

  return (
    <section aria-label={`Groups for ${target}`} className="flex flex-col gap-1">
      {current !== null && (
        <p>
          The groups by {names(own)} explain {percent(current)} of {target}.
        </p>
      )}
      {best.length > 0 && <p className="text-text-muted">Datara proposes these groups:</p>}
      <ul className="flex flex-col gap-1">
        {best.map((c) => (
          <li key={c.name} className="flex items-center gap-2">
            <span>
              {names(c.groups)} explains {percent(c.share)} of {target}
            </span>
            {!uses(c.name) && (
              <Button size="sm" variant="secondary" aria-label={`Group by ${names(c.groups)}`} onClick={() => add(c.groups)}>
                Use it
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The steps that change the cells of one column and keep the rows. */
const CELL_STEPS: Step["op"][] = ["fill_null", "trim", "change_case", "unify", "parse_date", "parse_number", "blank_values", "map_values", "replace", "replace_pattern", "cast", "mask", "remove_outliers"];
const SHOWN = 5;
/** The preview looks for changed cells in this number of rows. */
const SEARCHED = 500;

/** The cells before and after the step, or the number of rows for a step that removes rows. */
function Preview({ source, step, before }: { source: Source; step: Step; before: number }) {
  const column = columnOf(step);
  const cells = column !== null && CELL_STEPS.includes(step.op) && !(step.op === "remove_outliers" && (step.action ?? "remove") === "remove");
  const old = `${column} (before)`;
  const groups = step.op === "fill_null" ? [...(step.by ?? []), ...(step.bands ?? []).map((b) => b.column)] : [];
  const compare: Step[] = !cells
    ? [step]
    : [
        { op: "add_column", name: old, formula: columnRef(column) },
        step,
        // The filter comes after the step, so the groups use all the rows.
        ...(step.op === "fill_null" ? [{ op: "filter" as const, column: old, condition: "is_null" as const, value: null }] : []),
        { op: "select", columns: [old, column, ...new Set(groups.filter((g) => g !== column))] },
      ];
  const { data, error } = useRows(source.datasetId, [...source.steps, ...compare], SEARCHED, source.versionId);
  if (error) {
    return (
      <p role="alert" className="text-danger-text">
        {error.message}
      </p>
    );
  }
  if (!data) return <p role="status">Datara runs the step…</p>;
  if (!cells) {
    return (
      <p>
        {before.toLocaleString("en")} rows before, {data.total_rows.toLocaleString("en")} rows after. {data.columns.length} columns after.
      </p>
    );
  }
  const rows = data.rows.filter((row) => row[0] !== row[1]).slice(0, SHOWN);
  if (rows.length === 0) return <p>No cell changes in the first {SEARCHED} rows.</p>;
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table aria-label={`Preview of ${column}`} className="w-full text-left">
        <thead className="bg-surface-raised">
          <tr>
            {data.columns.map((c, i) => (
              <th key={c.name} className="px-3 py-1.5 font-medium">
                {i === 1 ? `${c.name} (after)` : c.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-border">
              {row.map((cell, j) => (
                <td key={j} className="px-3 py-1.5">
                  {cell ?? <span className="text-text-muted">blank</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
