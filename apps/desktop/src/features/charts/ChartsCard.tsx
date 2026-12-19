import { BarChart3 } from "lucide-react";
import { Link } from "react-router";
import { Card } from "../../components/ui";
import { useCharts } from "./api";
import { CHART_KINDS } from "./chart";

/** The saved charts of a project. */
export function ChartsCard({ projectId }: { projectId: string }) {
  const charts = useCharts(projectId);
  return (
    <Card title="Charts" description={charts.isSuccess ? `${charts.data.length} in total` : undefined}>
      {charts.isError && (
        <p role="alert" className="text-danger-text">
          {charts.error.message}
        </p>
      )}
      {charts.isSuccess && charts.data.length === 0 && (
        <p className="text-text-muted">No charts yet. Open a dataset to make a chart.</p>
      )}
      {charts.isSuccess && charts.data.length > 0 && (
        <ul className="-mx-2 flex flex-col" aria-label="Charts">
          {charts.data.map((chart) => (
            <li key={chart.id}>
              <Link
                to={`/projects/${projectId}/charts/${chart.id}`}
                className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-raised"
              >
                <BarChart3 size={16} aria-hidden className="shrink-0 text-text-muted" />
                <span className="truncate font-medium">{chart.name}</span>
                <span className="text-text-muted">
                  {CHART_KINDS[chart.spec.kind]} of {chart.spec.x}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
