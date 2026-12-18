import { Button, Card } from "../../components/ui";
import { useVersions, type Step, type Version } from "./api";

/** Lists the versions of a dataset with their lineage (spec 11.11). The first version is the current version. */
export function VersionsCard({
  datasetId,
  shown,
  onOpen,
}: {
  datasetId: string;
  /** The version that the Data card shows. `null` is the current version. */
  shown: string | null;
  onOpen: (version: Version | null) => void;
}) {
  const versions = useVersions(datasetId);
  const list = versions.data ?? [];
  const numbers = new Map(list.map((v) => [v.id, v.version_number]));

  return (
    <Card title="Versions" description="Each recipe makes a new version. The files of older versions do not change.">
      {versions.isError && (
        <p role="alert" className="text-danger-text">
          {versions.error.message}
        </p>
      )}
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
                    {version.row_count?.toLocaleString() ?? "?"} rows · {formatDate(version.created_at)}
                  </span>
                </p>
                {version.steps.length === 0 ? (
                  <p className="text-xs text-text-muted">Imported from the source file.</p>
                ) : (
                  <>
                    <p className="text-xs text-text-muted">
                      Made from version {parent ?? "?"} with {version.steps.length}{" "}
                      {version.steps.length === 1 ? "step" : "steps"}:
                    </p>
                    <ol className="list-decimal pl-5 text-xs">
                      {version.steps.map((step, i) => (
                        <li key={i}>{describe(step)}</li>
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

const CONDITIONS: Record<string, string> = {
  equals: "is",
  not_equals: "is not",
  greater: "is greater than",
  greater_or_equal: "is greater than or equal to",
  less: "is less than",
  less_or_equal: "is less than or equal to",
  contains: "contains",
};

/** One line of text for a step. */
function describe(step: Step): string {
  switch (step.op) {
    case "select":
      return `Keep the columns ${step.columns.join(", ")}`;
    case "rename":
      return `Rename ${step.from} to ${step.to}`;
    case "cast":
      return `Change the type of ${step.column} to ${step.to}`;
    case "filter":
      if (step.condition === "is_null") return `Keep the rows where ${step.column} is null`;
      if (step.condition === "is_not_null") return `Keep the rows where ${step.column} is not null`;
      return `Keep the rows where ${step.column} ${CONDITIONS[step.condition]} "${step.value ?? ""}"`;
    case "sort":
      return `Sort by ${step.column}${step.descending ? ", descending" : ""}`;
    case "dedupe":
      return step.columns.length ? `Remove duplicate rows by ${step.columns.join(", ")}` : "Remove duplicate rows";
  }
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
