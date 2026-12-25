import { Select } from "../../components/ui";

/** A select with the columns that fit first. The other columns stay available. */
export function ColumnSelect({
  label,
  value,
  onChange,
  best,
  all,
  optional,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  best: string[];
  all: string[];
  /** Adds the choice "None". */
  optional?: boolean;
}) {
  const others = all.filter((c) => !best.includes(c));
  const options = (names: string[]) =>
    names.map((name) => (
      <option key={name} value={name}>
        {name}
      </option>
    ));
  return (
    <Select label={label} value={value} onChange={onChange} className="max-w-60">
      {optional && <option value="">None</option>}
      {best.length > 0 && others.length > 0 ? (
        <>
          <optgroup label="Suggested">{options(best)}</optgroup>
          <optgroup label="Other columns">{options(others)}</optgroup>
        </>
      ) : (
        options(all)
      )}
    </Select>
  );
}

/** One check box for each column. */
export function ColumnChecks({ legend, columns, checked, onChange }: { legend: string; columns: string[]; checked: string[]; onChange: (checked: string[]) => void }) {
  return (
    <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
      <legend className="mb-1 font-medium">{legend}</legend>
      {columns.map((c) => (
        <label key={c} className="flex items-center gap-1.5">
          <input type="checkbox" checked={checked.includes(c)} onChange={(e) => onChange(e.target.checked ? [...checked, c] : checked.filter((f) => f !== c))} />
          {c}
        </label>
      ))}
    </fieldset>
  );
}
