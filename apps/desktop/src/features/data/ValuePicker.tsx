import { useState } from "react";
import { useRows } from "../report/engine";
import type { Step } from "../datasets/api";

/** The largest number of values in a list. */
const MAX_VALUES = 1000;

/** The different values of a column with their number of rows, the most frequent value first. */
export function useValues(datasetId: string | null, column: string, steps: Step[] = [], versionId: string | null = null) {
  const query = useRows(
    datasetId,
    [
      ...steps,
      { op: "aggregate", by: [column], aggregations: [{ function: "count", column: null }] },
      { op: "sort", column: "count", descending: true },
    ],
    MAX_VALUES,
    versionId,
  );
  return {
    values: query.data?.rows.map(([value, count]) => ({ value, count: Number(count) })) ?? [],
    more: (query.data?.total_rows ?? 0) > MAX_VALUES,
    error: query.error?.message ?? null,
    loading: query.isPending,
  };
}

/** A list of values with check marks and a search, like the filter of Excel. */
export function ValuePicker({
  values,
  selected,
  onChange,
  single = false,
  more = false,
  className = "max-h-64",
}: {
  /** `label` is the text of a value, if it is not the value itself. */
  values: { value: string | null; label?: string; count?: number }[];
  selected: (string | null)[];
  onChange: (selected: (string | null)[]) => void;
  /** `true` lets the user select only one value. */
  single?: boolean;
  /** `true` if the column has more values than the list. */
  more?: boolean;
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const text = search.trim().toLowerCase();
  const shown = text ? values.filter(({ value, label }) => (label ?? value ?? "(Blank)").toLowerCase().includes(text)) : values;
  const set = new Set(selected);
  const all = shown.length > 0 && shown.every(({ value }) => set.has(value));

  function toggle(value: string | null) {
    if (single) onChange(set.has(value) ? [] : [value]);
    else onChange(set.has(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  }

  return (
    <div className="flex min-h-0 flex-col gap-1.5">
      {values.length > 8 && (
        <input
          type="search"
          aria-label="Search the values"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-7 rounded-md border border-border bg-surface px-2 text-xs"
        />
      )}
      <ul className={`flex flex-col overflow-y-auto text-xs ${className}`}>
        {!single && shown.length > 1 && (
          <li>
            <label className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-surface-raised">
              <input
                type="checkbox"
                className="accent-accent"
                checked={all}
                onChange={() => {
                  const names = new Set(shown.map((v) => v.value));
                  const others = selected.filter((v) => !names.has(v));
                  onChange(all ? others : [...others, ...names]);
                }}
              />
              Select all
            </label>
          </li>
        )}
        {shown.map(({ value, label, count }) => (
          <li key={value ?? "\0"}>
            <label className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-surface-raised">
              <input
                type={single ? "radio" : "checkbox"}
                className="accent-accent"
                checked={set.has(value)}
                onChange={() => toggle(value)}
                // A radio button does not change when the user clicks it again.
                onClick={() => single && set.has(value) && toggle(value)}
              />
              <span className="min-w-0 flex-1 truncate">{value === null ? <i>(Blank)</i> : value === "" ? <i>(Empty text)</i> : (label ?? value)}</span>
              {count !== undefined && <span className="text-text-muted">{count.toLocaleString("en")}</span>}
            </label>
          </li>
        ))}
      </ul>
      {more && <p className="text-xs text-text-muted">The list has the {MAX_VALUES} most frequent values.</p>}
    </div>
  );
}
