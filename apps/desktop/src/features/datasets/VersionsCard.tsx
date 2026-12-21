import { Button, Card } from "../../components/ui";
import { useDatasets, useRefreshDataset, useVersions, type Version } from "./api";
import { describe } from "./steps";

/** Lists the versions of a dataset with their lineage (spec 11.11). The first version is the current version. */
export function VersionsCard({
  datasetId,
  projectId,
  shown,
  onOpen,
}: {
  datasetId: string;
  projectId: string;
  /** The version that the Data card shows. `null` is the current version. */
  shown: string | null;
  onOpen: (version: Version | null) => void;
}) {
  const versions = useVersions(datasetId);
  const refresh = useRefreshDataset(projectId);
  const list = versions.data ?? [];
  const numbers = new Map(list.map((v) => [v.id, v.version_number]));
  const names = new Map((useDatasets(projectId).data ?? []).map((d) => [d.id, d.name]));

  return (
    <Card title="Versions" description="Each recipe makes a new version. The files of older versions do not change.">
      {versions.isError && (
        <p role="alert" className="text-danger-text">
          {versions.error.message}
        </p>
      )}
      <div className="flex flex-col items-start gap-1">
        <Button variant="secondary" size="sm" disabled={refresh.isPending} onClick={() => refresh.mutate(datasetId)}>
          Refresh from the source file
        </Button>
        <p className="text-xs text-text-muted">
          Reads the file again and applies the recipe of the current version. The result is a new version.
        </p>
        {refresh.isSuccess && <p role="status">Refresh started. See the jobs of the project.</p>}
        {refresh.isError && (
          <p role="alert" className="text-danger-text">
            {refresh.error.message}
          </p>
        )}
      </div>
      <ol className="flex flex-col">
        {list.map((version, index) => {
          const current = index === 0;
          const isShown = current ? shown === null : shown === version.id;
          const parent = version.parent_version_id && numbers.get(version.parent_version_id);
          return (
            <li key={version.id} className="flex items-start gap-4 border-t border-border py-2 first:border-t-0">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p>
                  <span className="font-medium">Version {version.version_number}</span>
                  {current && <span className="ml-2 text-xs text-success">Current</span>}
                  <span className="ml-2 text-text-muted">
                    {version.row_count?.toLocaleString() ?? "?"} {version.row_count === 1 ? "row" : "rows"} · {formatDate(version.created_at)}
                  </span>
                </p>
                {version.steps.length === 0 ? (
                  <p className="text-xs text-text-muted">Imported from the source file.</p>
                ) : (
                  <>
                    <p className="text-xs text-text-muted">
                      Made from {parent ? `version ${parent}` : "the source file"} with {version.steps.length}{" "}
                      {version.steps.length === 1 ? "step" : "steps"}:
                    </p>
                    <ol className="list-decimal pl-5 text-xs">
                      {version.steps.map((step, i) => (
                        <li key={i}>{describe(step, names)}</li>
                      ))}
                    </ol>
                  </>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={isShown}
                aria-label={`Open version ${version.version_number}`}
                onClick={() => onOpen(current ? null : version)}
              >
                {isShown ? "Shown" : "Open"}
              </Button>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
