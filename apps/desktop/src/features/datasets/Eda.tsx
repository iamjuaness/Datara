import { useState } from "react";
import { useDatasetPage, type Profile, type Step } from "./api";

/** The number of categories in a distribution. */
const CATEGORIES = 20;

/** The correlation matrix of the number columns. Blue is a positive correlation, red is a negative correlation. */
export function Correlations({ correlations }: { correlations: Profile["correlations"] }) {
  const names = [...new Set(correlations.flatMap((c) => [c.left, c.right]))];
  if (names.length < 2) {
    return <p className="mt-2 text-text-muted">A correlation needs two number columns.</p>;
  }
  const value = (a: string, b: string) =>
    a === b ? 1 : (correlations.find((c) => (c.left === a && c.right === b) || (c.left === b && c.right === a))?.value ?? null);

  return (
    <table className="mt-2 border-collapse text-xs" aria-label="Correlation matrix">
      <thead>
        <tr>
          <td />
          {names.map((name) => (
            <th key={name} scope="col" className="max-w-20 truncate px-1 py-1 font-medium" title={name}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {names.map((row) => (
          <tr key={row}>
            <th scope="row" className="max-w-32 truncate pr-2 text-left font-medium" title={row}>
              {row}
            </th>
            {names.map((column) => {
              const r = value(row, column);
              const color = r === null ? "transparent" : r >= 0 ? "var(--color-accent)" : "var(--color-danger)";
              return (
                <td
                  key={column}
                  className="h-8 w-14 border border-border text-center tabular-nums"
                  style={{ background: `color-mix(in oklab, ${color} ${Math.round(Math.abs(r ?? 0) * 80)}%, transparent)` }}
                >
                  {r === null ? "–" : r.toFixed(2)}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The row count or the mean of a number column for each value of a category column. */
export function Distribution({
  datasetId,
  versionId,
  columns,
}: {
  datasetId: string;
  versionId: string | null;
  columns: Profile["columns"];
}) {
  const categories = columns.filter((c) => c.numeric === null);
  const numbers = columns.filter((c) => c.numeric !== null);
  const [category, setCategory] = useState((categories.find((c) => c.distinct_count > 1 && c.distinct_count <= CATEGORIES) ?? categories[0])?.name ?? "");
  // An empty number shows the row count.
  const [number, setNumber] = useState("");
  const measure = number ? `${number}_mean` : "count";
  const steps: Step[] = [
    {
      op: "aggregate",
      by: [category],
      aggregations: number ? [{ function: "mean", column: number }] : [{ function: "count" }],
    },
  ];
  const page = useDatasetPage(datasetId, {
    offset: 0,
    limit: CATEGORIES,
    sortColumn: measure,
    sortDescending: true,
    search: null,
    versionId,
    steps,
  });

  if (categories.length === 0) {
    return <p className="mt-2 text-text-muted">A distribution needs a column that is not a number column.</p>;
  }
  const rows = (page.data?.rows ?? []).map(([label, value]) => ({ label: label ?? "(Blank)", value: Number(value ?? 0) }));
  const largest = Math.max(...rows.map((r) => Math.abs(r.value)), 0);
  const select = "h-8 rounded border border-border bg-surface px-2";

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          Category
          <select className={select} value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          Value
          <select className={select} value={number} onChange={(e) => setNumber(e.target.value)}>
            <option value="">Row count</option>
            {numbers.map((c) => (
              <option key={c.name} value={c.name}>
                Mean of {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {page.error && (
        <p role="alert" className="text-danger-text">
          {page.error.message}
        </p>
      )}
      <ul aria-label="Distribution" className="flex flex-col gap-1">
        {rows.map((row) => (
          <li key={row.label} className="grid grid-cols-[minmax(0,10rem)_1fr_5rem] items-center gap-2">
            <span className="truncate" title={row.label}>
              {row.label}
            </span>
            <span className="h-3 rounded bg-accent/60" style={{ width: `${largest ? (Math.abs(row.value) / largest) * 100 : 0}%` }} />
            <span className="text-right tabular-nums">{row.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
          </li>
        ))}
      </ul>
      {page.data && page.data.total_rows > CATEGORIES && (
        <p className="text-text-muted">
          The {CATEGORIES} largest of {page.data.total_rows.toLocaleString()} categories.
        </p>
      )}
    </div>
  );
}
