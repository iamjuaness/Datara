import { useState, type ReactNode } from "react";
import { Button, cn } from "../../components/ui";
import { useVersions, type DatasetDetail, type Profile, type QualityIssue, type Step } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import { describe } from "../datasets/steps";
import { corrections, openCorrections, type Correction } from "../guide/cleaning";
import { useRows } from "../report/engine";
import { useWorkspace } from "../workspace/context";
import { journalLines, suggestionKey, whyOf, type Suggestion } from "./evidence";
import { SuggestionCard } from "./SuggestionCard";
import { useDismiss } from "./useDismiss";

const count = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
const SEVERITY = { high: "bg-danger/20 text-danger-text", medium: "bg-accent/20", low: "bg-surface-raised text-text-muted" } as const;

type Edit = { step?: Step; selected?: boolean };

/**
 * The suggestions of Datara for the current version of a table. With `batch`, the analyst selects some and
 * applies them together. Without it, the list also has the issues that have no suggestion.
 */
export function TableSuggestions({ dataset, profile, batch, children }: { dataset: DatasetDetail; profile: Profile; batch?: boolean; children?: ReactNode }) {
  const { drafts, applyDraft, applying } = useWorkspace();
  const versions = useVersions(dataset.id);
  const line = versions.data && lineage(versions.data);
  const current = versions.data?.[0];
  const { dismissed, dismiss } = useDismiss();
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const busy = applying.includes(dataset.id);
  const list = openCorrections(dataset.id, profile, dismissed);
  const before = drafts[dataset.id] ?? line?.steps ?? [];

  const key = (c: Correction) => suggestionKey(dataset.id, c.steps[0], profile);
  const suggestionOf = (c: Correction): Suggestion => ({ by: "datara", proposed: c.steps[0], reason: c.reason, step: edits[key(c)]?.step ?? c.steps[0] });
  const selected = (c: Correction) => edits[key(c)]?.selected ?? (c.recommended || edits[key(c)]?.step !== undefined);
  const edit = (c: Correction, next: Edit) => setEdits((all) => ({ ...all, [key(c)]: { ...all[key(c)], ...next } }));
  const chosen = list.filter(selected).map(suggestionOf);

  function apply(suggestions: Suggestion[]) {
    if (!line) return;
    const one = suggestions.length === 1;
    void applyDraft(dataset.id, line.base.id, [...before, ...suggestions.map((s) => s.step)], {
      title: one ? `Applied to ${dataset.name}: ${describe(suggestions[0].step)}` : `Applied ${suggestions.length} suggestions to ${dataset.name}`,
      why: suggestions.map((s) => whyOf(s, profile)).join("\n"),
      detail: suggestions.flatMap((s) => journalLines(s, profile)).join("\n"),
    });
  }

  const card = (c: Correction, heading: ReactNode) => (
    <SuggestionCard
      heading={heading}
      suggestion={suggestionOf(c)}
      source={{ datasetId: dataset.id, versionId: current?.id ?? null, steps: drafts[dataset.id] ? replay(drafts[dataset.id], line?.steps ?? []) : [], name: dataset.name }}
      profile={profile}
      alternatives={c.steps}
      busy={busy}
      onChange={(step) => edit(c, { step, selected: true })}
      onApply={() => apply([suggestionOf(c)])}
      onDismiss={(reason) => dismiss(dataset.id, suggestionOf(c), profile, reason)}
    />
  );
  const heading = (issue: QualityIssue) => (
    <p>
      <span className={cn("mr-2 rounded px-1.5 py-0.5 text-xs capitalize", SEVERITY[issue.severity])}>{issue.severity}</span>
      <span className="font-medium">{issue.column ?? "All rows"}</span>
      <span className="text-text-muted">: {issue.message}</span>
    </p>
  );

  if (!batch) {
    const open = new Map(list.map((c) => [`${c.issue.kind} ${c.issue.column}`, c]));
    return (
      <ul className="mt-2 flex flex-col divide-y divide-border">
        {profile.issues.map((issue) => {
          const c = open.get(`${issue.kind} ${issue.column}`);
          return (
            <li key={`${issue.kind} ${issue.column}`} className="flex py-2">
              {c ? card(c, heading(issue)) : heading(issue)}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <>
      {corrections(profile).length === 0 && <p>Datara found nothing to correct.</p>}
      <ul className="flex flex-col divide-y divide-border">
        {list.map((c) => (
          <li key={key(c)} className="flex items-start gap-3 py-3">
            <input type="checkbox" className="mt-1" aria-label={`${c.issue.column ?? "All rows"}: ${describe(suggestionOf(c).step)}`} checked={selected(c)} onChange={() => edit(c, { selected: !selected(c) })} />
            {card(c, heading(c.issue))}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {list.length > 0 && (
          <Button disabled={chosen.length === 0 || busy || !line} onClick={() => apply(chosen)}>
            {busy ? "Datara corrects the table…" : `Apply ${count(chosen.length, "correction")}`}
          </Button>
        )}
        {children}
        {line && current && chosen.length > 0 && !busy && <Effect datasetId={dataset.id} baseId={line.base.id} steps={[...before, ...chosen.map((s) => s.step)]} before={dataset.row_count} />}
      </div>
    </>
  );
}

/** The steps of a draft that are after the saved steps. The preview runs them on the current version. */
const replay = (draft: Step[], saved: Step[]) => (saved.every((s, i) => JSON.stringify(s) === JSON.stringify(draft[i])) ? draft.slice(saved.length) : []);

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
  return <span className="text-text-muted">{removed === 0 ? `All ${count(before, "row")} stay.` : `${count(before, "row")} before, ${count(data.total_rows, "row")} after.`}</span>;
}
