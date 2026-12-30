import { CalendarClock, CircleAlert, CircleCheck, CircleDashed, CircleSlash, Database, Globe, FileSpreadsheet, LoaderCircle, RefreshCw, Table2, Upload, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "../../components/ui";
import { EmptyProject } from "../data/EmptyProject";
import { useRefreshDataset } from "../datasets/api";
import { isOpen, useJobs } from "../jobs/api";
import { useWorkspace } from "../workspace/context";
import { Ribbon } from "../workspace/Ribbon";
import { StatusBar } from "../workspace/StatusBar";
import { describeChange, useFlow, type RefreshRun } from "./api";
import { layout, NODE } from "./graph";
import { describeSchedule, ScheduleDialog } from "./ScheduleDialog";

const STATUS: Record<RefreshRun["status"], { text: string; icon: typeof CircleCheck; color: string }> = {
  completed: { text: "Refreshed", icon: CircleCheck, color: "text-success" },
  unchanged: { text: "No new data", icon: CircleCheck, color: "text-success" },
  failed: { text: "Failed", icon: CircleAlert, color: "text-danger-text" },
  skipped: { text: "Not refreshed", icon: CircleSlash, color: "text-danger-text" },
  cancelled: { text: "Cancelled", icon: CircleSlash, color: "text-text-muted" },
};
/** The runs that the pane shows. */
const MAX_RUNS = 50;

const day = (time: string) => new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function duration(run: RefreshRun): string {
  const seconds = (Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000;
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

/** The sources and the tables with their dependencies and their last refresh, and the schedule (stage 15). */
/** The other types of source are files. */
const SOURCES: Record<string, readonly [LucideIcon, string] | undefined> = { database: [Database, "Database"], web: [Globe, "Web"] };

export function FlowView() {
  const { project, datasets, getData, getDatabase, getWeb, refreshAll, notify } = useWorkspace();
  const flow = useFlow(project.id);
  const jobs = useJobs(project.id).data;
  const refresh = useRefreshDataset(project.id);
  const [selected, setSelected] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const inputs = flow.data?.inputs;
  const graph = useMemo(() => layout(datasets, inputs ?? {}), [datasets, inputs]);

  if (datasets.length === 0) return <EmptyProject projectId={project.id} />;
  const runs = flow.data?.runs ?? [];
  const schedule = flow.data?.schedule ?? null;
  const table = datasets.find((d) => d.id === selected);
  const nameOf = (id: string) => datasets.find((d) => d.id === id)?.name ?? "";
  const placeOf = new Map(graph.nodes.map((n) => [n.id, n]));
  const job = jobs?.find((j) => isOpen(j) && ["dataset.refresh", "project.refresh"].includes(j.operation));
  const working = job !== undefined;
  const reads = table ? (inputs?.[table.id] ?? []).map(nameOf).filter(Boolean) : [];
  const usedBy = table ? datasets.filter((d) => inputs?.[d.id]?.includes(table.id)).map((d) => d.name) : [];
  const shown = (table ? runs.filter((r) => r.dataset_id === table.id) : runs).slice(0, MAX_RUNS);

  return (
    <>
      <Ribbon
        tabs={[
          {
            name: "Home",
            groups: [
              {
                name: "Data",
                items: [
                  { label: "Get data", icon: Upload, onClick: getData },
                  { label: "Database", icon: Database, onClick: getDatabase },
                  { label: "Web", icon: Globe, onClick: getWeb },
                ],
              },
              {
                name: "Refresh",
                items: [
                  { label: "Refresh all", icon: RefreshCw, disabled: working, onClick: refreshAll, hint: "Read all the sources again, then calculate the tables that use them" },
                  {
                    label: "Refresh table",
                    icon: Table2,
                    disabled: working || !table,
                    hint: "Read the source of the selected table, then calculate the tables that use it",
                    onClick: () => table && refresh.mutate({ datasetId: table.id }, { onError: (error) => notify({ kind: "error", text: error.message }) }),
                  },
                  { label: "Schedule", icon: CalendarClock, active: schedule !== null, disabled: !flow.data, onClick: () => setScheduling(true) },
                ],
              },
            ],
          },
        ]}
      />
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 overflow-auto" onClick={(e) => e.target === e.currentTarget && setSelected(null)}>
          <svg className="pointer-events-none absolute top-0 left-0" style={{ width: graph.width, height: graph.height }} aria-hidden>
            <defs>
              <marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M 0 0 L 8 4 L 0 8 z" className="fill-text-muted" />
              </marker>
            </defs>
            {graph.edges.map(({ from, to }) => {
              const [a, b] = [placeOf.get(from), placeOf.get(to)];
              if (!a || !b) return null;
              const [x1, y1, x2, y2] = [a.x + NODE.width, a.y + NODE.height / 2, b.x, b.y + NODE.height / 2];
              const active = selected === from || selected === to;
              return (
                <path
                  key={`${from} ${to}`}
                  d={`M ${x1} ${y1} C ${x1 + 45} ${y1}, ${x2 - 45} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  markerEnd="url(#flow-arrow)"
                  className={active ? "stroke-accent" : "stroke-text-muted"}
                  strokeWidth={active ? 2.5 : 1.5}
                />
              );
            })}
          </svg>
          {graph.nodes.map((node) => {
            const place = { left: node.x, top: node.y, width: NODE.width, height: NODE.height };
            if (node.source) {
              const [Icon, kind] = SOURCES[node.source.type] ?? ([FileSpreadsheet, "File"] as const);
              return (
                <div key={node.id} title={node.source.name} className="absolute flex items-center gap-2.5 rounded-md border border-dashed border-border bg-surface-raised px-3" style={place}>
                  <Icon size={18} aria-hidden className="shrink-0 text-text-muted" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{node.source.name}</span>
                    <span className="block text-[11px] text-text-muted">{kind}</span>
                  </span>
                </div>
              );
            }
            const dataset = datasets.find((d) => d.id === node.id);
            if (!dataset) return null;
            return (
              <button
                key={node.id}
                type="button"
                aria-pressed={node.id === selected}
                onClick={() => setSelected(node.id === selected ? null : node.id)}
                className={cn(
                  "absolute flex flex-col justify-center gap-0.5 overflow-hidden rounded-md border bg-surface px-3 text-left shadow-sm hover:bg-surface-raised",
                  node.id === selected ? "border-accent ring-1 ring-accent" : "border-border",
                )}
                style={place}
              >
                <span className="flex items-center gap-2 font-semibold">
                  <Table2 size={14} aria-hidden className="shrink-0 text-accent-text" />
                  <span className="truncate">{dataset.name}</span>
                </span>{" "}
                <span className="text-[11px] text-text-muted">
                  {dataset.row_count?.toLocaleString("en") ?? "?"} rows · {dataset.column_count} columns
                </span>{" "}
                <LastRun run={runs.find((r) => r.dataset_id === node.id)} />
              </button>
            );
          })}
        </div>
        <aside aria-label="Refreshes" className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l border-border bg-surface p-3 text-xs">
          {table && (
            <>
              <h2 className="text-sm font-semibold">{table.name}</h2>
              <dl className="flex flex-col gap-1">
                <Fact name="Reads" value={reads.length ? reads.join(", ") : table.source.original_name} />
                <Fact name="Used by" value={usedBy.length ? usedBy.join(", ") : "No other table"} />
              </dl>
            </>
          )}
          {job && (
            <p role="status" className="flex items-start gap-2 rounded-md border border-border p-2">
              <LoaderCircle size={14} aria-hidden className="mt-px shrink-0 animate-spin text-accent-text" />
              <span className="min-w-0 break-words">{job.message ?? "The refresh starts soon."}</span>
            </p>
          )}
          <h2 className="text-sm font-semibold">Last refreshes</h2>
          {flow.error && (
            <p role="alert" className="text-danger-text">
              {flow.error.message}
            </p>
          )}
          {flow.data && shown.length === 0 && (
            <p className="text-text-muted">There are no refreshes yet. Use Refresh all to read the sources again, or Schedule to do it without your help.</p>
          )}
          <ul aria-label="Last refreshes" className="flex flex-col divide-y divide-border">
            {shown.map((run, i) => (
              <Run key={i} run={run} name={table ? null : nameOf(run.dataset_id)} />
            ))}
          </ul>
        </aside>
      </div>
      <StatusBar projectId={project.id}>
        <span>
          {schedule ? describeSchedule(schedule) : "No schedule"}
          {flow.data?.next_at && ` · Next refresh: ${day(flow.data.next_at)}`}
        </span>
      </StatusBar>
      {scheduling && <ScheduleDialog projectId={project.id} schedule={schedule} onClose={() => setScheduling(false)} />}
    </>
  );
}

function LastRun({ run }: { run: RefreshRun | undefined }) {
  const { text, icon: Icon, color } = run ? STATUS[run.status] : { text: "No refresh yet", icon: CircleDashed, color: "text-text-muted" };
  return (
    <span className={cn("flex items-center gap-1 text-[11px]", color)}>
      <Icon size={12} aria-hidden className="shrink-0" />
      <span className="truncate">
        {text}
        {run && ` · ${day(run.finished_at)}`}
        {run && run.changes.length > 0 && " · Columns changed"}
      </span>
    </span>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="w-14 shrink-0 text-text-muted">{name}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
}

function Run({ run, name }: { run: RefreshRun; name: string | null }) {
  const { text, icon: Icon, color } = STATUS[run.status];
  const facts = [
    run.status === "skipped" ? null : duration(run),
    run.row_count === null ? null : `${run.row_count.toLocaleString("en")} rows`,
    run.attempts > 1 ? `${run.attempts} attempts` : null,
    run.scheduled ? "Scheduled" : null,
  ].filter(Boolean);
  return (
    <li className="flex flex-col gap-0.5 py-2">
      <span className="flex items-center gap-1.5">
        <Icon size={13} aria-hidden className={cn("shrink-0", color)} />
        {name && <span className="truncate font-semibold">{name}</span>}
        <span className={cn("shrink-0", color)}>{text}</span>
      </span>
      <span className="text-text-muted">
        <time dateTime={run.finished_at}>{day(run.finished_at)}</time>
        {facts.map((fact) => ` · ${fact}`)}
      </span>
      {run.message && <span className="break-words text-danger-text">{run.message}</span>}
      {run.changes.map((change) => (
        <span key={`${change.change} ${change.column}`} className="break-words">
          {describeChange(change)}
        </span>
      ))}
    </li>
  );
}
