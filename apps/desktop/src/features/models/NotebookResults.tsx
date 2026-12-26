import { Trash2 } from "lucide-react";
import { Button } from "../../components/ui";
import { formatMetric } from "../report/format";
import { ranked, useLogged, useRemoveLogged } from "./logged";

/** The results that the code of the notebooks logged with `log_model` (stage 25). */
export function NotebookResults({ projectId }: { projectId: string }) {
  const results = ranked(useLogged(projectId).data ?? []);
  const remove = useRemoveLogged(projectId);
  if (results.length === 0) return null;
  const metric = (value: number | null) => (value === null ? "—" : formatMetric(value));
  return (
    <section aria-label="Results of the notebooks" className="flex flex-col gap-2">
      <h3 className="font-medium">Results of the notebooks</h3>
      <p className="text-xs text-text-muted">Compare two results only if their notebooks use the same rows for the validation. The score of the validation selects a model, not the one of the test.</p>
      <div className="overflow-x-auto">
        <table aria-label="Results of the notebooks" className="w-full text-sm">
          <thead>
            <tr>
              {["Model", "Predicts", "Score", "Validation", "Training", "Test", "Columns", "Settings", "Date", ""].map((column) => (
                <th key={column} className="px-2 py-1 text-left font-medium">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.id} className="border-t border-border">
                <td className="px-2 py-1">{r.name}</td>
                <td className="px-2 py-1">{r.target || "—"}</td>
                <td className="px-2 py-1">
                  {r.metric}
                  {r.lower_is_better && <span className="text-text-muted"> (lower is better)</span>}
                </td>
                <td className="px-2 py-1 font-mono">{metric(r.score)}</td>
                <td className="px-2 py-1 font-mono">{metric(r.train)}</td>
                <td className="px-2 py-1 font-mono">{metric(r.test)}</td>
                <td className="px-2 py-1">{r.columns ?? "—"}</td>
                <td className="px-2 py-1 text-xs text-text-muted">{r.settings.map(([key, value]) => `${key} ${value}`).join(", ") || "—"}</td>
                <td className="px-2 py-1 whitespace-nowrap">{new Date(r.at).toLocaleString()}</td>
                <td className="px-2 py-1">
                  <Button variant="ghost" size="sm" disabled={remove.isPending} aria-label={`Delete the result of ${r.name}`} onClick={() => remove.mutate(r.id)}>
                    <Trash2 size={14} aria-hidden />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {remove.error && (
        <p role="alert" className="text-danger-text">
          {remove.error.message}
        </p>
      )}
    </section>
  );
}
