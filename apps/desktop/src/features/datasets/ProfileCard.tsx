import { useEffect, useRef } from "react";
import { Button, Card } from "../../components/ui";
import { isOpen, useJobs } from "../jobs/api";
import {
  useProfile,
  useRunProfile,
  type ColumnProfile,
  type DatasetDetail,
  type Profile,
  type QualityIssue,
  type Version,
  type Step,
} from "./api";
import { Correlations, Distribution } from "./Eda";
import { DATE_FORMATS, describe, suggestSteps, typeName } from "./steps";

/** The number of frequent values in a profile. A column with this many values or fewer shows no histogram. */
const TOP_VALUES = 10;

/**
 * Shows the saved profile of a version and starts the profile job (spec 11.12).
 * `onSuggest` adds a step to the table. It is absent for an old version, because the steps apply to the current version.
 */
export function ProfileCard({
  dataset,
  version,
  onSuggest,
}: {
  dataset: DatasetDetail;
  version: Version | null;
  onSuggest?: (step: Step) => void;
}) {
  const versionId = version?.id ?? null;
  const number = version?.version_number ?? dataset.version_number;
  const profile = useProfile(dataset.id, versionId);
  const run = useRunProfile(dataset.project_id);
  const jobs = useJobs(dataset.project_id);
  // The user can leave the tool and come back during a job.
  const label = `Profile ${dataset.name} version ${number}`;
  const open = jobs.data?.find((j) => j.operation === "dataset.profile" && j.label === label && isOpen(j));
  const job = open ?? (run.data && jobs.data?.find((j) => j.id === run.data.id));
  const running = run.isPending || open !== undefined;

  // The first visit computes the profile, so the user sees the quality of the data without a click.
  const asked = useRef(false);
  const missing = profile.data === null && jobs.isSuccess && !open;
  const { mutate } = run;
  useEffect(() => {
    if (!missing || asked.current) return;
    asked.current = true;
    mutate({ datasetId: dataset.id, versionId });
  }, [missing, mutate, dataset.id, versionId]);

  return (
    <Card title="Profile and quality" description="The faults of the data and the statistics of each column.">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          disabled={running}
          onClick={() => run.mutate({ datasetId: dataset.id, versionId })}
        >
          {profile.data ? "Compute again" : "Compute profile"}
        </Button>
        {running && (
          <p className="text-text-muted" role="status">
            Computing the profile{job?.progress != null && ` (${Math.round(job.progress * 100)}%)`}…
          </p>
        )}
        {job?.status === "failed" && (
          <p role="alert" className="text-danger-text">
            {job.message}
          </p>
        )}
        {(run.error ?? profile.error) && (
          <p role="alert" className="text-danger-text">
            {(run.error ?? profile.error)?.message}
          </p>
        )}
      </div>
      {profile.data === null && !running && <p className="mt-3 text-text-muted">This version has no profile yet.</p>}
      {profile.data && (
        <>
          <p className="mt-3 text-text-muted">
            {profile.data.row_count.toLocaleString()} {profile.data.row_count === 1 ? "row" : "rows"} ·{" "}
            {profile.data.columns.length} {profile.data.columns.length === 1 ? "column" : "columns"}
          </p>
          <Issues
            issues={profile.data.issues}
            profile={profile.data}
            onSuggest={onSuggest}
          />
          <h3 className="mt-4 text-sm font-semibold">Correlations</h3>
          <Correlations correlations={profile.data.correlations} />
          <h3 className="mt-4 text-sm font-semibold">Distribution by category</h3>
          <Distribution datasetId={dataset.id} versionId={versionId} columns={profile.data.columns} />
          <h3 className="mt-4 text-sm font-semibold">Columns</h3>
          <ul className="mt-2 flex flex-col">
            {profile.data.columns.map((column) => (
              <li key={column.name} className="border-t border-border first:border-t-0">
                <ColumnDetails column={column} rows={profile.data?.row_count ?? 0} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

const SEVERITY_STYLE = {
  high: "bg-danger/20 text-danger-text",
  medium: "bg-accent/20 text-text",
  low: "bg-surface-raised text-text-muted",
} as const;

/** The quality issues of a version, high severity first (spec 11.12). */
function Issues({
  issues,
  profile,
  onSuggest,
}: {
  issues: QualityIssue[];
  profile: Profile;
  onSuggest?: (step: Step) => void;
}) {
  return (
    <section aria-label="Quality issues" className="mt-4">
      <h3 className="text-sm font-semibold">Quality issues</h3>
      {issues.length === 0 ? (
        <p className="mt-2 text-text-muted">The rules found no issues.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-1.5">
          {issues.map((issue) => {
            const all = onSuggest ? suggestSteps(issue, profile) : [];
            // Only the user knows the order of a date. For the other issues, the first step is the best.
            const steps = all[0]?.op === "parse_date" ? all : all.slice(0, 1);
            return (
            <li key={`${issue.kind}-${issue.column ?? ""}`} className="flex items-baseline gap-3">
              <span className={`w-16 shrink-0 rounded px-1.5 py-0.5 text-center text-xs capitalize ${SEVERITY_STYLE[issue.severity]}`}>
                {issue.severity}
              </span>
              <span className="min-w-0">
                <span className="font-medium">{issue.column ?? "All rows"}</span>
                <span className="text-text-muted">: {issue.message}</span>
              </span>
              {steps.map((step, index) => (
                <Button
                  key={index}
                  variant="secondary"
                  size="sm"
                  className="shrink-0 first-of-type:ml-auto"
                  title={describe(step)}
                  aria-label={`Add step: ${describe(step)}`}
                  onClick={() => onSuggest?.(step)}
                >
                  {steps.length > 1 && step.op === "parse_date"
                    ? `Use ${DATE_FORMATS[step.format] ?? step.format}`
                    : "Add step"}
                </Button>
              ))}
            </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ColumnDetails({ column, rows }: { column: ColumnProfile; rows: number }) {
  const stats = column.numeric;
  const facts: [string, string][] = [
    ["Min", formatBound(column.min, stats !== null)],
    ["Max", formatBound(column.max, stats !== null)],
    ...(stats
      ? ([
          ["Mean", formatNumber(stats.mean)],
          ["Std. deviation", formatNumber(stats.std)],
          ["Q1", formatNumber(stats.q1)],
          ["Median", formatNumber(stats.median)],
          ["Q3", formatNumber(stats.q3)],
        ] as [string, string][])
      : []),
  ];
  // With few values, the frequent values show all of them. A histogram adds nothing.
  const histogram = column.distinct_count > TOP_VALUES && column.histogram.length > 0;

  return (
    <details className="group py-2">
      <summary className="flex cursor-pointer items-baseline gap-3">
        <span className="min-w-0 truncate font-medium">{column.name}</span>
        <span className="text-xs text-text-muted">{typeName(column.data_type)}</span>
        <span className="ml-auto text-xs text-text-muted">
          Blanks {column.null_count.toLocaleString()} ({percent(column.null_count, rows)}) · Distinct{" "}
          {column.distinct_count.toLocaleString()}
        </span>
      </summary>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <dl className="grid grid-cols-[max-content_1fr] content-start gap-x-4 gap-y-1">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-text-muted">{label}</dt>
              <dd className="min-w-0 break-all">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-col gap-4">
          {histogram && <Histogram column={column} />}
          {column.top_values[0]?.count === 1 ? (
            <p className="text-xs text-text-muted">Each value occurs one time.</p>
          ) : (
            column.top_values.length > 0 && <TopValues column={column} rows={rows} />
          )}
        </div>
      </div>
    </details>
  );
}

function Histogram({ column }: { column: ColumnProfile }) {
  const bins = column.histogram;
  const highest = Math.max(...bins.map((b) => b.count), 1);
  const first = bins[0];
  const last = bins[bins.length - 1];
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-xs text-text-muted">Histogram</figcaption>
      <svg
        viewBox={`0 0 ${bins.length * 10} 60`}
        preserveAspectRatio="none"
        className="h-16 w-full"
        role="img"
        aria-label={`Histogram of ${column.name} in ${bins.length} bins from ${formatNumber(first?.start ?? null)} to ${formatNumber(last?.end ?? null)}`}
      >
        {bins.map((bin, i) => {
          const height = (bin.count / highest) * 60;
          return (
            <rect key={i} x={i * 10 + 0.5} y={60 - height} width={9} height={height} className="fill-accent">
              <title>{`${formatNumber(bin.start)} to ${formatNumber(bin.end)}: ${bin.count.toLocaleString()}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="flex justify-between text-xs text-text-muted">
        <span>{formatNumber(first?.start ?? null)}</span>
        <span>{formatNumber(last?.end ?? null)}</span>
      </div>
    </figure>
  );
}

function TopValues({ column, rows }: { column: ColumnProfile; rows: number }) {
  const highest = Math.max(...column.top_values.map((v) => v.count), 1);
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-xs text-text-muted">Frequent values</figcaption>
      <ol className="flex flex-col gap-1">
        {column.top_values.map((v) => (
          <li key={v.value} className="grid grid-cols-[minmax(0,1fr)_max-content] items-center gap-x-3 text-xs">
            <span className="truncate" title={v.value}>
              {v.value === "" ? "(empty text)" : v.value}
            </span>
            <span className="text-text-muted">
              {v.count.toLocaleString()} ({percent(v.count, rows)})
            </span>
            <span className="col-span-2 h-1 rounded bg-surface-raised">
              <span className="block h-1 rounded bg-accent" style={{ width: `${(v.count / highest) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function formatNumber(value: number | null): string {
  return value === null ? "—" : value.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

/** A min or max as text. A number column gets the same format as its other statistics. */
function formatBound(value: string | null, numeric: boolean): string {
  if (value === null) return "—";
  return numeric && Number.isFinite(Number(value)) ? formatNumber(Number(value)) : value;
}

function percent(part: number, whole: number): string {
  return whole === 0 ? "0%" : `${((part / whole) * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
}
