import { useState } from "react";
import { useNavigate } from "react-router";
import { Button, Card, cn } from "../../components/ui";
import { useVersions, type DatasetDetail, type Step } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import { DATE_FORMATS, describe } from "../datasets/steps";
import { useRows } from "../report/engine";
import { useWorkspace } from "../workspace/context";
import { corrections, health, stepsOf, type Correction } from "./cleaning";
import type { TableProfile } from "./useProfiles";

const count = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
/** Rounds down, so 100% means that no cell has a problem. */
const percent = (part: number) => `${(Math.floor(part * 1000) / 10).toLocaleString("en")}%`;
const SEVERITY = { high: "bg-danger/20 text-danger-text", medium: "bg-accent/20", low: "bg-surface-raised text-text-muted" } as const;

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
  const { project, drafts, applyDraft, applying, selectTable } = useWorkspace();
  const navigate = useNavigate();
  const versions = useVersions(dataset.id);
  const line = versions.data && lineage(versions.data);
  const [changed, setChanged] = useState<Record<number, number | null>>({});
  const profile = state?.profile ?? null;
  const list = profile ? corrections(profile) : [];
  const choice = (i: number) => (i in changed ? changed[i] : list[i].recommended ? 0 : null);
  const added = stepsOf(list, choice);
  const steps = [...(drafts[dataset.id] ?? line?.steps ?? []), ...added];
  const busy = applying.includes(dataset.id);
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
      {profile && list.length === 0 && <p>Datara found nothing to correct.</p>}
      {list.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {list.map((c, i) => (
            <CorrectionRow key={`${c.issue.kind} ${c.issue.column}`} correction={c} choice={choice(i)} onChoose={(next) => setChanged((all) => ({ ...all, [i]: next }))} />
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {list.length > 0 && (
          <Button disabled={added.length === 0 || busy || !line} onClick={() => line && void applyDraft(dataset.id, line.base.id, steps)}>
            {busy ? "Datara corrects the table…" : `Apply ${count(added.length, "correction")}`}
          </Button>
        )}
        <Button variant="secondary" onClick={openData}>
          Correct it by hand
        </Button>
        {line && added.length > 0 && !busy && <Effect datasetId={dataset.id} baseId={line.base.id} steps={steps} before={dataset.row_count} />}
      </div>
      {drafts[dataset.id] && <p className="mt-2 text-xs text-text-muted">The table has steps that you did not apply. Datara applies them too.</p>}
    </Card>
  );
}

function CorrectionRow({ correction, choice, onChoose }: { correction: Correction; choice: number | null; onChoose: (next: number | null) => void }) {
  const { issue, steps, reason, recommended } = correction;
  // Only the user knows the order of the day and the month, so Datara selects none.
  const dates = steps[0].op === "parse_date";
  const name = `${issue.column ?? "All rows"}: ${describe(steps[0])}`;
  return (
    <li className="flex items-start gap-3 py-3">
      <input type="checkbox" className="mt-1" aria-label={name} checked={choice !== null} onChange={() => onChoose(choice === null ? 0 : null)} />
      <div className="min-w-0 flex-1">
        <p>
          <span className={cn("mr-2 rounded px-1.5 py-0.5 text-xs capitalize", SEVERITY[issue.severity])}>{issue.severity}</span>
          <span className="font-medium">{issue.column ?? "All rows"}</span>: {issue.message}
        </p>
        <p className="mt-1">
          {describe(steps[choice ?? 0])}
          {recommended && <span className="ml-2 text-xs font-medium text-accent-text">Recommended</span>}
          {!recommended && steps.length > 1 && !dates && (choice ?? 0) === 0 && <span className="ml-2 text-xs text-text-muted">Best option for these data</span>}
        </p>
        <p className="text-xs text-text-muted">{reason}</p>
      </div>
      {steps.length > 1 && (
        <select
          aria-label={dates ? `Order of the dates of ${issue.column}` : `Correction of ${issue.column}`}
          className="h-8 max-w-56 rounded-md border border-border bg-surface px-2"
          value={choice ?? ""}
          onChange={(e) => onChoose(e.target.value === "" ? null : Number(e.target.value))}
        >
          <option value="">{dates ? "Select the order" : "Do not change it"}</option>
          {steps.map((s, i) => (
            <option key={i} value={i}>
              {s.op === "parse_date" ? (DATE_FORMATS[s.format] ?? s.format) : describe(s)}
            </option>
          ))}
        </select>
      )}
    </li>
  );
}

/** The number of rows before and after the corrections. The engine runs the steps, but saves nothing. */
function Effect({ datasetId, baseId, steps, before }: { datasetId: string; baseId: string; steps: Step[]; before: number | null }) {
  const { data, error } = useRows(datasetId, steps, 1, baseId);
  if (error) {
    return (
      <span role="alert" className="text-danger-text">
        {error.message}
      </span>
    );
  }
  if (!data || before === null) return null;
  const removed = before - data.total_rows;
  return (
    <span className="text-text-muted">
      {removed === 0 ? `All ${count(before, "row")} stay.` : `${count(before, "row")} before, ${count(data.total_rows, "row")} after.`}
    </span>
  );
}
