import { useState, type FormEvent } from "react";
import { Button, Select, TextField } from "../../components/ui";
import { useProfile, type ColumnProfile, type Step } from "../datasets/api";
import { freeNames, isNameMode, splitStep, type SplitMode } from "../datasets/steps";
import { columnRef } from "../model/doc";
import { useRows } from "../report/engine";

type SplitStep = Extract<Step, { op: "split" | "split_rows" }>;
type Kind = "names" | "columns" | "rows";

const KINDS: Record<Kind, string> = {
  names: "Names of persons: a name and a surname",
  columns: "Parts with a separator: new columns",
  rows: "A list: one row for each part",
};
const SEPARATORS: Record<string, string> = { " ": "Space", ",": "Comma ,", ";": "Semicolon ;", "-": "Hyphen -", "/": "Slash /", "|": "Bar |", "@": "At sign @", ":": "Colon :", _: "Underscore _" };
/** The new columns use the language of the table. */
const SPANISH = /nombre|cliente|empleado|vendedor|paciente|pasajero|alumno|estudiante|persona/i;
const OTHER = "other";
const PREVIEW_ROWS = 6;
const MAX_PARTS = 20;

/** The separator that is in most of the texts. A space comes last, because it is also in other texts. */
export function guessSeparator(texts: string[]): string {
  const share = (separator: string) => texts.filter((t) => t.trim().includes(separator)).length / Math.max(texts.length, 1);
  return [";", "|", ",", "@", "/", "-", "_", ":"].find((s) => share(s) >= 0.8) ?? " ";
}

/** The first values of the form: the step to edit, the hint of the profile, or a guess from the texts. */
function start(column: string, initial: Step | undefined, hint: ColumnProfile["split"], columns: string[], texts: string[]): SplitStep {
  if (initial?.op === "split" || initial?.op === "split_rows") {
    if (initial.column === column) return initial;
    // The names belong to the first column.
    return initial.op === "split" ? { ...initial, column, names: undefined } : { ...initial, column };
  }
  if (hint) return splitStep(column, hint, columns) as SplitStep;
  const separator = guessSeparator(texts);
  const parts = Math.min(MAX_PARTS, Math.max(2, ...texts.slice(0, 50).map((t) => t.trim().split(separator).length)));
  return { op: "split", column, separator, parts, mode: "first", remove: true };
}

/**
 * Splits a text column, with a preview of the first rows (spec 11.22). Datara suggests how, and the user
 * can change each part. `steps` are the steps before this one.
 */
export function SplitForm({
  datasetId,
  versionId,
  steps,
  columns,
  column: first,
  initial,
  onSubmit,
}: {
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  /** The text columns of the table, and the names of all its columns. */
  columns: { texts: string[]; all: string[] };
  column?: string;
  initial?: Step;
  onSubmit: (step: Step) => void;
}) {
  const [column, setColumn] = useState((initial && "column" in initial ? initial.column : first) ?? columns.texts[0] ?? "");
  const rows = useRows(datasetId, [...steps, { op: "select", columns: [column] }], 100, versionId);
  const profile = useProfile(datasetId, null);
  const columnSelect = (
    <Select label="Column" value={column} onChange={setColumn}>
      {column && !columns.texts.includes(column) && <option value={column}>{column} (not a text column)</option>}
      {columns.texts.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </Select>
  );
  if (columns.texts.length === 0) return <p>The table has no text columns.</p>;
  if (rows.error) return <p role="alert">{rows.error.message}</p>;
  // The suggestion needs the texts and the profile. A table without a profile gets a guess.
  if (!rows.data || profile.isPending) return <p role="status">Datara reads the column…</p>;
  const texts = rows.data.rows.flatMap((r) => (r[0] === null ? [] : [r[0]]));
  const hint = profile.data?.columns.find((c) => c.name === column)?.split;
  return (
    <Fields
      key={column}
      first={start(column, initial, hint, columns.all, texts)}
      editing={initial !== undefined}
      suggested={!initial && hint != null}
      columnSelect={columnSelect}
      columns={columns.all}
      preview={(step) => <Preview datasetId={datasetId} versionId={versionId} steps={steps} step={step} />}
      onSubmit={onSubmit}
    />
  );
}

function Fields({
  first,
  editing,
  suggested,
  columnSelect,
  columns,
  preview,
  onSubmit,
}: {
  first: SplitStep;
  /** `true` if `first` is a step of the recipe. */
  editing: boolean;
  suggested: boolean;
  columnSelect: React.ReactNode;
  columns: string[];
  preview: (step: Step) => React.ReactNode;
  onSubmit: (step: Step) => void;
}) {
  const split = first.op === "split" ? first : null;
  const [kind, setKind] = useState<Kind>(split ? (isNameMode(split.mode) ? "names" : "columns") : "rows");
  const [separator, setSeparator] = useState(first.separator || " ");
  const [other, setOther] = useState(!(first.separator in SEPARATORS) && first.separator !== "");
  const [mode, setMode] = useState<SplitMode>(split?.mode ?? "first");
  const [parts, setParts] = useState(split?.parts ?? 2);
  const [remove, setRemove] = useState(split?.remove ?? split === null);
  // `null` is the suggestion of Datara.
  const [names, setNames] = useState<string[] | null>(split?.names?.length ? split.names : null);
  const { column } = first;

  const surnames: SplitMode = mode === "one_surname" ? "one_surname" : "two_surnames";
  const count = kind === "names" ? Math.min(parts, 3) : parts;
  const people = SPANISH.test(column) ? ["Título", "Nombre", "Apellido"] : ["Title", "First name", "Last name"];
  const usual = kind === "names" ? people.slice(-count) : Array.from({ length: count }, (_, i) => `${column}_${i + 1}`);
  const shown = names?.length === count ? names : freeNames(usual, columns, remove ? column : null);
  const step: Step =
    kind === "rows"
      ? { op: "split_rows", column, separator }
      : { op: "split", column, separator: kind === "names" ? "" : separator, parts: count, mode: kind === "names" ? surnames : isNameMode(mode) ? "first" : mode, names: shown.map((n) => n.trim()), remove };
  const [opened] = useState(() => JSON.stringify(step));
  const taken = shown.find((name, i) => shown.indexOf(name) !== i || (columns.includes(name.trim()) && !(remove && name.trim() === column)));
  const error =
    kind !== "names" && separator === ""
      ? "Enter a separator."
      : kind !== "rows" && shown.some((n) => !n.trim())
        ? "Enter a name for each new column."
        : kind !== "rows" && taken !== undefined
          ? `The table already has a column with the name ${taken}.`
          : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    // An old step can have fewer options. It stays equal if the user changes nothing.
    if (!error) onSubmit(editing && JSON.stringify(step) === opened ? first : step);
  }

  return (
    <form onSubmit={submit} aria-label="Split a column" className="flex flex-col gap-4">
      {suggested && <p className="text-text-muted">Datara read the column and suggests this split. You can change it.</p>}
      <div className="flex flex-wrap items-end gap-3">
        {columnSelect}
        <Select label="What it holds" value={kind} onChange={(next) => (setKind(next), setNames(null))} options={KINDS} />
        {kind === "names" && (
          <>
            <Select label="Surnames" value={surnames} onChange={(next) => setMode(next)}>
              <option value="two_surnames">Two: Ana López Pérez</option>
              <option value="one_surname">One: Mary Ann Smith</option>
            </Select>
            <label className="flex h-9 items-center gap-2">
              <input type="checkbox" checked={count === 3} onChange={(e) => (setParts(e.target.checked ? 3 : 2), setNames(null))} />
              Column for the title (Dr., Mrs.)
            </label>
          </>
        )}
        {kind !== "names" && (
          <Select label="Separator" value={other ? OTHER : separator} onChange={(next) => (setOther(next === OTHER), setSeparator(next === OTHER ? "" : next))}>
            {Object.entries(SEPARATORS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            <option value={OTHER}>Other…</option>
          </Select>
        )}
        {kind !== "names" && other && <TextField label="Text" value={separator} onChange={(e) => setSeparator(e.target.value)} className="w-24" />}
        {kind === "columns" && (
          <>
            <TextField
              label="Columns"
              type="number"
              min={2}
              max={MAX_PARTS}
              value={parts}
              onChange={(e) => (setParts(Math.min(MAX_PARTS, Math.max(2, Math.floor(Number(e.target.value)) || 2))), setNames(null))}
              className="w-24"
            />
            <Select label="Extra text" value={mode === "last" ? "last" : "first"} onChange={(next) => setMode(next)}>
              <option value="first">Stays in the last column</option>
              <option value="last">Stays in the first column</option>
            </Select>
          </>
        )}
      </div>
      {kind !== "rows" && (
        <fieldset className="flex flex-wrap items-end gap-3">
          <legend className="mb-1.5 font-medium">New columns</legend>
          {shown.map((name, i) => (
            <input
              key={i}
              aria-label={`Name of column ${i + 1}`}
              value={name}
              onChange={(e) => setNames(shown.map((n, at) => (at === i ? e.target.value : n)))}
              className="h-9 w-40 rounded-md border border-border bg-bg px-3 text-text"
            />
          ))}
          <label className="flex h-9 items-center gap-2">
            <input type="checkbox" checked={remove} onChange={(e) => (setRemove(e.target.checked), setNames(null))} />
            Remove {column} after the split
          </label>
        </fieldset>
      )}
      {kind === "rows" && <p className="text-text-muted">The other values of the row repeat. Do not sum them after this step.</p>}
      {error ? (
        <p role="alert" className="text-danger-text">
          {error}
        </p>
      ) : (
        preview(step)
      )}
      <Button type="submit" className="self-start" disabled={error !== null}>
        {editing ? "Save step" : "Split column"}
      </Button>
    </form>
  );
}

/** The first rows of the split. The engine runs the step, but saves nothing. */
function Preview({ datasetId, versionId, steps, step }: { datasetId: string; versionId: string | null; steps: Step[]; step: Step }) {
  const column = (step as SplitStep).column;
  const result = step.op === "split" ? (step.names ?? []) : [column];
  // The preview also shows the text before the split, so the user can compare.
  const before = `${column} (before)`;
  const compare: Step[] = [
    { op: "filter", column, condition: "is_not_null", value: null },
    { op: "add_column", name: before, formula: columnRef(column) },
    step,
    { op: "select", columns: [before, ...result] },
  ];
  const { data, error } = useRows(datasetId, [...steps, ...compare], PREVIEW_ROWS, versionId);
  if (error) {
    return (
      <p role="alert" className="text-danger-text">
        {error.message}
      </p>
    );
  }
  if (!data) return <p role="status">Datara splits the first rows…</p>;
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table aria-label="Preview of the split" className="w-full text-left">
        <thead className="bg-surface-raised">
          <tr>
            {data.columns.map((c) => (
              <th key={c.name} className="px-3 py-1.5 font-medium">
                {c.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, i) => (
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
