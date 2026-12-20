import { ArrowLeft, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button, Card, Dialog, DialogClose, DialogContent, DialogTrigger } from "../../components/ui";
import { ChartBuilder } from "../charts/ChartBuilder";
import { AiAnalystCard } from "../ai/AiAnalystCard";
import { ModelsCard } from "../models/ModelsCard";
import { StatisticsCard } from "../statistics/StatisticsCard";
import { JobsCard } from "../jobs/JobsCard";
import { useDataset, useDeleteDataset, type DatasetDetail, type Step, type Version } from "./api";
import { DataExplorer } from "./DataExplorer";
import { ExportDialog } from "./ExportDialog";
import { ProfileCard } from "./ProfileCard";
import { RecipeEditor } from "./RecipeEditor";
import { VersionsCard } from "./VersionsCard";

export function DatasetPage() {
  const { projectId = "", datasetId = "" } = useParams();
  const dataset = useDataset(datasetId);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Link
        to={`/projects/${projectId}`}
        className="inline-flex w-fit items-center gap-1.5 text-text-muted hover:text-text"
      >
        <ArrowLeft size={14} aria-hidden />
        Back to project
      </Link>
      {dataset.isPending && <p className="text-text-muted">Loading dataset…</p>}
      {dataset.isError && (
        <p role="alert" className="text-danger-text">
          {dataset.error.message}
        </p>
      )}
      {dataset.isSuccess && <DatasetView dataset={dataset.data} />}
    </div>
  );
}

function DatasetView({ dataset }: { dataset: DatasetDetail }) {
  // The version that the Data card shows. `null` is the current version.
  const [shown, setShown] = useState<Version | null>(null);
  // The recipe applies to the current version. The Data card shows its result.
  const [steps, setSteps] = useState<Step[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const facts: [string, string][] = [
    ["Rows", dataset.row_count?.toLocaleString() ?? "Unknown"],
    ["Columns", dataset.column_count.toLocaleString()],
    ["Current version", String(dataset.version_number)],
    ["Imported", formatDate(dataset.source.imported_at)],
    ["Source file", dataset.source.original_path ?? dataset.source.original_name],
    ["Source type", dataset.source.source_type],
  ];

  return (
    <>
      <header className="flex items-start justify-between gap-4">
        <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">{dataset.name}</h1>
        <div className="flex gap-2">
          <ExportDialog dataset={dataset} version={shown} />
          <DeleteDatasetDialog dataset={dataset} />
        </div>
      </header>

      <Card title="Overview">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-text-muted">{label}</dt>
              <dd className="min-w-0 break-all">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <DataExplorer
        key={`${shown?.id ?? "current"}-${dataset.version_number}-${steps.length}`}
        dataset={dataset}
        version={shown ?? undefined}
        steps={shown ? [] : steps}
        onColumns={setColumns}
      />

      {shown ? (
        <Card title="Recipe">
          <p className="text-text-muted">A recipe applies to the current version. Open the current version to edit a recipe.</p>
        </Card>
      ) : (
        <RecipeEditor
          datasetId={dataset.id}
          projectId={dataset.project_id}
          steps={steps}
          columns={columns}
          onChange={setSteps}
        />
      )}

      <ChartBuilder
        key={shown?.id ?? "current"}
        projectId={dataset.project_id}
        datasetId={dataset.id}
        versionId={shown?.id ?? null}
        steps={shown ? [] : steps}
        columns={columns}
      />

      <AiAnalystCard
        datasetId={dataset.id}
        versionId={shown?.id ?? null}
        steps={shown ? [] : steps}
        onUseSql={shown ? undefined : (query) => setSteps((current) => [...current, { op: "sql", query }])}
      />

      <StatisticsCard
        key={`stats-${shown?.id ?? "current"}`}
        projectId={dataset.project_id}
        datasetId={dataset.id}
        versionId={shown?.id ?? null}
        steps={shown ? [] : steps}
        columns={columns}
      />

      <ModelsCard
        key={`models-${shown?.id ?? "current"}`}
        projectId={dataset.project_id}
        datasetId={dataset.id}
        versionId={shown?.id ?? null}
        steps={shown ? [] : steps}
        columns={columns}
      />

      <VersionsCard datasetId={dataset.id} projectId={dataset.project_id} shown={shown?.id ?? null} onOpen={setShown} />

      <ProfileCard
        key={shown?.id ?? `current-${dataset.version_number}`}
        dataset={dataset}
        version={shown}
        onSuggest={shown ? undefined : (step) => setSteps((current) => [...current, step])}
      />

      <JobsCard projectId={dataset.project_id} />

      <Card title="Schema" description={`${dataset.columns.length} columns in the current version`}>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="text-text-muted">
              <th scope="col" className="w-12 py-1.5 font-medium">
                #
              </th>
              <th scope="col" className="py-1.5 font-medium">
                Column
              </th>
              <th scope="col" className="py-1.5 font-medium">
                Type
              </th>
            </tr>
          </thead>
          <tbody>
            {dataset.columns.map((column, index) => (
              <tr key={index} className="border-t border-border">
                <td className="py-1.5 text-text-muted">{index + 1}</td>
                <td className="py-1.5">{column.name}</td>
                <td className="py-1.5 font-mono text-xs">{column.data_type}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function DeleteDatasetDialog({ dataset }: { dataset: DatasetDetail }) {
  const remove = useDeleteDataset(dataset.project_id);
  const navigate = useNavigate();

  return (
    <Dialog onOpenChange={(open) => !open && remove.reset()}>
      <DialogTrigger asChild>
        <Button variant="secondary">
          <Trash2 size={14} aria-hidden />
          Delete
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Delete dataset"
        description={`Delete "${dataset.name}" and its Parquet files? The original file is not changed. You cannot undo this action.`}
      >
        {remove.error && (
          <p role="alert" className="mb-4 text-xs text-danger-text">
            {remove.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(dataset.id, { onSuccess: () => void navigate(`/projects/${dataset.project_id}`) })
            }
          >
            Delete dataset
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
