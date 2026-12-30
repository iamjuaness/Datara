import { ArrowRight, Bell, Check, Circle, CircleDashed, ListChecks, Pencil, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Button, Card, cn } from "../../components/ui";
import { useWorkspace } from "../workspace/context";
import { StatusBar } from "../workspace/StatusBar";
import { JournalCard } from "./JournalCard";
import { conclusionsOf, evidenceOf, findingsOn, nextActions, phases, useProgress, type Phase, type Progress } from "./progress";
import { Sources } from "./Sources";
import { useGo } from "./useGo";

/** The first view of a project: the question, the state, what to do now, what happened and what the data say (stage 29). */
export function LabView() {
  const { project, datasets } = useWorkspace();
  const { progress, results } = useProgress();
  const empty = datasets.length === 0;
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 p-6">
          <Question />
          <Phases list={phases(progress)} />
          {empty ? (
            <Card title="Start with your data" description="Select a source, or drop files on this window. Datara makes a table for each file and finds the relationships.">
              <Sources />
            </Card>
          ) : (
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
              <div className="flex flex-col gap-5">
                <NextActions progress={progress} />
                <JournalCard />
              </div>
              <div className="flex flex-col gap-5">
                <Problems progress={progress} />
                <Conclusions results={results} />
              </div>
            </div>
          )}
          {empty && <JournalCard />}
        </div>
      </div>
      <StatusBar projectId={project.id}>
        <span>{datasets.length === 1 ? "1 table" : `${datasets.length} tables`}</span>
      </StatusBar>
    </>
  );
}

/** The question of the project. A click changes it in its place. */
function Question() {
  const { model } = useWorkspace();
  const [search] = useSearchParams();
  const [editing, setEditing] = useState(search.get("edit") === "question");
  const { question } = model.doc;
  if (editing) {
    return (
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-text-muted">The question of the project</span>
        <textarea
          autoFocus
          rows={2}
          className="rounded-md border border-border bg-surface px-3 py-2 text-xl font-semibold"
          placeholder="For example: which products lose money, and since when?"
          value={question}
          onChange={(e) => model.change((d) => ({ ...d, question: e.target.value }), "question")}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
              e.preventDefault();
              setEditing(false);
            }
          }}
        />
      </label>
    );
  }
  return (
    <div>
      <p className="text-xs font-medium text-text-muted">The question of the project</p>
      <h2>
        <button type="button" title="Change the question" onClick={() => setEditing(true)} className="group -mx-1.5 flex max-w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-xl font-semibold hover:bg-surface-raised">
          <span className={cn("min-w-0 break-words", !question.trim() && "font-normal text-text-muted")}>{question.trim() || "What do you want to know?"}</span>
          <Pencil size={14} aria-hidden className="mt-2 shrink-0 text-text-muted" />
        </button>
      </h2>
    </div>
  );
}

const STATES: Record<Phase["state"], { label: string; icon: typeof Check; className: string }> = {
  done: { label: "Complete", icon: Check, className: "bg-accent text-white" },
  attention: { label: "It has a problem", icon: TriangleAlert, className: "bg-danger/15 text-danger-text" },
  open: { label: "Not complete", icon: Circle, className: "text-text-muted" },
  optional: { label: "Optional", icon: CircleDashed, className: "text-text-muted" },
};

function Phases({ list }: { list: Phase[] }) {
  const { project } = useWorkspace();
  return (
    <nav aria-label="Phases of the analysis">
      <ol className="grid grid-cols-5 divide-x divide-border overflow-hidden rounded-lg border border-border bg-surface">
        {list.map(({ id, label, state, text, to }) => {
          const { label: status, icon: Icon, className } = STATES[state];
          return (
            <li key={id}>
              <Link to={`/projects/${project.id}/${to}`} className="focus-inset flex h-full flex-col gap-1 p-3 hover:bg-surface-raised">
                <span className="flex items-center gap-2">
                  <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full", className)}>
                    <Icon size={state === "done" || state === "attention" ? 12 : 18} aria-label={status} />
                  </span>
                  <span className="font-semibold">{label}</span>
                </span>
                <span className="text-xs text-text-muted">{text}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function NextActions({ progress }: { progress: Progress }) {
  const { project } = useWorkspace();
  const go = useGo();
  const list = nextActions(progress);
  return (
    <Card aria-label="Next actions">
      <div className="mb-2 flex items-center gap-3">
        <h2 className="mr-auto text-base font-semibold">Next actions</h2>
        <Link to={`/projects/${project.id}/guide`} className="flex min-h-6 items-center gap-1.5 rounded text-xs text-accent-text hover:underline">
          <ListChecks size={14} aria-hidden />
          Go step by step with the Guide
        </Link>
      </div>
      {list.length === 0 && <p className="text-text-muted">Datara has nothing more to recommend.</p>}
      <ol>
        {list.map((action, i) => (
          <li key={action.id} className="flex items-center gap-4 border-t border-border py-3 first:border-t-0 last:pb-0">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{action.title}</p>
              <p className="text-xs text-text-muted">{action.reason}</p>
            </div>
            <Button size="sm" variant={i === 0 ? "primary" : "secondary"} className="shrink-0" onClick={() => go(action.to, action.table)}>
              {action.label}
              <ArrowRight size={14} aria-hidden />
            </Button>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** The quality rules that fail and the active alerts. */
function Problems({ progress }: { progress: Progress }) {
  const go = useGo();
  const failed = progress.tables.flatMap((t) => t.failed.map((message) => ({ table: t, message })));
  if (failed.length + progress.alerts.length === 0) return null;
  const row = "focus-inset flex w-full items-start gap-2 rounded-md p-1.5 text-left hover:bg-surface-raised";
  return (
    <Card aria-label="Problems">
      <h2 className="mb-2 text-base font-semibold">Problems</h2>
      <ul className="-mx-1.5 flex flex-col">
        {failed.map(({ table, message }, i) => (
          <li key={i}>
            <button type="button" className={row} onClick={() => go("data", table.id)}>
              <TriangleAlert size={14} aria-label="Quality rule" className="mt-0.5 shrink-0 text-danger-text" />
              <span>
                <span className="font-medium">{table.name}</span>: {message}
              </span>
            </button>
          </li>
        ))}
        {progress.alerts.map((alert, i) => (
          <li key={i}>
            <button type="button" className={row} onClick={() => go(`report?page=${alert.page.id}`)}>
              <Bell size={14} aria-label="Alert" className="mt-0.5 shrink-0 text-danger-text" />
              <span>
                <span className="font-medium">
                  {alert.title}: {alert.value}
                </span>
                . {alert.text}.
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The conclusions of the report and the findings with their evidence. */
function Conclusions({ results }: { results: ReturnType<typeof useProgress>["results"] }) {
  const { report } = useWorkspace();
  const go = useGo();
  const conclusions = conclusionsOf(report.doc);
  const findings = findingsOn(report.doc);
  const link = "min-h-6 rounded text-xs text-accent-text hover:underline";
  return (
    <Card aria-label="Conclusions">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-base font-semibold">Conclusions</h2>
        <button type="button" className={link} onClick={() => go("guide?step=report")}>
          Write the findings
        </button>
      </div>
      {conclusions.length + findings.length === 0 && <p className="mt-2 text-text-muted">There are no conclusions yet. Add the result of a chart, a test or a model to the report, and it shows here.</p>}
      {conclusions.length > 0 && (
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 font-medium">
          {conclusions.map((text, i) => (
            <li key={i}>{text}</li>
          ))}
        </ul>
      )}
      <ul className="mt-2 flex flex-col">
        {findings.map(({ page, visual }) => {
          const evidence = evidenceOf(visual.title ?? "", report.doc, results.tests, results.models);
          return (
            <li key={visual.id} className="border-t border-border py-2.5 first:border-t-0">
              {visual.title && <p className="font-medium">{visual.title}</p>}
              <p className="line-clamp-4 text-xs whitespace-pre-wrap text-text-muted">{visual.text}</p>
              <p className="mt-1 flex gap-3">
                <button type="button" className={link} aria-label={`Open the finding ${visual.title ?? ""}`} onClick={() => go(`report?page=${page.id}`)}>
                  Open
                </button>
                {evidence && (
                  <button type="button" className={link} aria-label={`Evidence of ${visual.title ?? ""}: ${evidence.label}`} onClick={() => go(evidence.to)}>
                    Evidence: {evidence.label}
                  </button>
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
