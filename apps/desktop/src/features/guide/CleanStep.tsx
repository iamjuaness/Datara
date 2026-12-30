import { useNavigate } from "react-router";
import { Button, Card } from "../../components/ui";
import type { DatasetDetail } from "../datasets/api";
import { TableSuggestions } from "../suggestions/TableSuggestions";
import { useWorkspace } from "../workspace/context";
import { health } from "./cleaning";
import type { TableProfile } from "./useProfiles";

const count = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
/** Rounds down, so 100% means that no cell has a problem. */
const percent = (part: number) => `${(Math.floor(part * 1000) / 10).toLocaleString("en")}%`;

/** Shows what is wrong in each table, and corrects it with one click. */
export function CleanStep({ profiles }: { profiles: Record<string, TableProfile> }) {
  const { datasets } = useWorkspace();
  return (
    <div className="flex flex-col gap-4">
      {datasets.map((dataset) => (
        // A new version has other corrections, so the selection starts again.
        <TableCleaning key={`${dataset.id} ${dataset.version_number}`} dataset={dataset} state={profiles[dataset.id]} />
      ))}
    </div>
  );
}

function TableCleaning({ dataset, state }: { dataset: DatasetDetail; state: TableProfile | undefined }) {
  const { project, drafts, selectTable } = useWorkspace();
  const navigate = useNavigate();
  const profile = state?.profile ?? null;
  const openData = () => {
    selectTable(dataset.id);
    void navigate(`/projects/${project.id}/data`);
  };

  return (
    <Card
      title={dataset.name}
      description={profile ? `${count(profile.row_count, "row")} · ${count(profile.columns.length, "column")} · ${percent(health(profile))} of the cells have no problem` : undefined}
    >
      {state?.error && (
        <p role="alert" className="text-danger-text">
          {state.error}
        </p>
      )}
      {!profile && !state?.error && (
        <p role="status" className="text-text-muted">
          Datara looks for problems…
        </p>
      )}
      {profile && (
        <TableSuggestions dataset={dataset} profile={profile} batch>
          <Button variant="secondary" onClick={openData}>
            Correct it by hand
          </Button>
        </TableSuggestions>
      )}
      {drafts[dataset.id] && <p className="mt-2 text-xs text-text-muted">The table has steps that you did not apply. Datara applies them too.</p>}
    </Card>
  );
}
