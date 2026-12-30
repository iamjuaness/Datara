import { CircleCheck, Info, TriangleAlert } from "lucide-react";
import { cn } from "../../components/ui";
import { formatMetric, plain } from "../report/format";
import type { ModelCheck } from "./api";

const LEVELS = {
  stable: { text: "Works as before", icon: CircleCheck, color: "text-success" },
  watch: { text: "Look at it again soon", icon: TriangleAlert, color: "text-warning" },
  changed: { text: "Train it again", icon: TriangleAlert, color: "text-danger-text" },
};

/** The comparisons of a model with later data. The newest one has its details. */
export function Checks({ checks, name }: { checks: ModelCheck[]; name: string }) {
  const [last, ...older] = checks;
  if (!last) return null;
  const changed = last.result.table.rows.filter((row) => row[1] !== "No change");
  return (
    <section aria-label={`Checks of ${name}`} className="flex flex-col gap-2 rounded-md bg-surface-raised p-3">
      <h4 className="font-medium">Check with later data</h4>
      <CheckLine check={last} />
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {last.result.metrics.map((metric) => (
          <div key={metric.name} className="flex gap-1.5">
            <dt className="text-text-muted">{metric.name}</dt>
            <dd className="font-mono">{metric.value === null ? "n/a" : formatMetric(metric.value)}</dd>
          </div>
        ))}
      </dl>
      {changed.length > 0 && (
        <table aria-label="Columns that changed" className="self-start text-sm">
          <thead>
            <tr>
              {last.result.table.columns.map((column) => (
                <th key={column} className="px-2 py-1 text-left font-medium">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {changed.map((row) => (
              <tr key={row[0]} className="border-t border-border">
                {row.map((cell, i) => (
                  <td key={i} className="px-2 py-1">
                    {plain(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {last.result.notes.map((note) => (
        <p key={note} className="flex gap-1.5 text-text-muted">
          <Info size={14} aria-hidden className="mt-0.5 shrink-0" />
          {plain(note)}
        </p>
      ))}
      {older.length > 0 && (
        <details>
          <summary className="cursor-pointer text-accent-text">Earlier checks ({older.length})</summary>
          <div className="mt-2 flex flex-col gap-2">
            {older.map((check) => (
              <CheckLine key={check.created_at} check={check} />
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

function CheckLine({ check: { created_at, dataset_name, version_number, result } }: { check: ModelCheck }) {
  const level = LEVELS[result.level];
  return (
    <p>
      <strong className={cn("mr-2 inline-flex items-center gap-1 align-bottom", level.color)}>
        <level.icon size={16} aria-hidden />
        {level.text}
      </strong>{" "}
      {plain(result.conclusion)}{" "}
      <span className="text-xs text-text-muted">
        {dataset_name} version {version_number}, {new Date(created_at).toLocaleString()}
      </span>
    </p>
  );
}
