import { ArrowLeft, Trash2 } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../../components/ui";
import { useDatasetPage } from "../datasets/api";
import { useCharts, useDeleteChart, type Chart } from "./api";
import { ChartBuilder } from "./ChartBuilder";

/** Opens a saved chart to change or delete it. */
export function ChartPage() {
  const { projectId = "", chartId = "" } = useParams();
  const charts = useCharts(projectId);
  const chart = charts.data?.find((c) => c.id === chartId);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Link
        to={`/projects/${projectId}`}
        className="inline-flex w-fit items-center gap-1.5 text-text-muted hover:text-text"
      >
        <ArrowLeft size={14} aria-hidden />
        Back to project
      </Link>
      {charts.isError && (
        <p role="alert" className="text-danger-text">
          {charts.error.message}
        </p>
      )}
      {charts.isSuccess && !chart && <p className="text-text-muted">The chart does not exist.</p>}
      {chart && <SavedChart key={chart.id} chart={chart} />}
    </div>
  );
}

function SavedChart({ chart }: { chart: Chart }) {
  const navigate = useNavigate();
  const remove = useDeleteChart(chart.project_id);
  // One row gives the columns after the recipe.
  const page = useDatasetPage(chart.dataset_id, {
    offset: 0,
    limit: 1,
    sortColumn: null,
    sortDescending: false,
    search: null,
    versionId: chart.version_id,
    steps: chart.spec.steps,
  });

  return (
    <>
      <header className="flex items-start justify-between gap-4">
        <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">{chart.name}</h1>
        <Button
          variant="secondary"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(chart.id, { onSuccess: () => void navigate(`/projects/${chart.project_id}`) })
          }
        >
          <Trash2 size={14} aria-hidden />
          Delete
        </Button>
      </header>
      {page.error && (
        <p role="alert" className="text-danger-text">
          {page.error.message}
        </p>
      )}
      {page.data && (
        <ChartBuilder
          projectId={chart.project_id}
          datasetId={chart.dataset_id}
          versionId={chart.version_id}
          steps={chart.spec.steps}
          columns={page.data.columns.map((c) => c.name)}
          saved={chart}
        />
      )}
    </>
  );
}
