import { X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Button, Card, cn, Select, TextField } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { ColumnChecks, ColumnSelect } from "../analyze/columns";
import type { Roles } from "../analyze/roles";
import { StartedJob, useStartedJob } from "../jobs/StartedJob";
import { columnRef } from "../model/doc";
import { DATE_PARTS } from "../report/doc";
import { EChart } from "../report/EChart";
import { AUTO, formatMetric, formatNumber } from "../report/format";
import { COLORS } from "../report/palette";
import { DATE_FORMULAS } from "../report/query";
import { forecastOption } from "./forecast";
import type { Step } from "../datasets/api";
import { useAnalyses, useDeleteAnalysis, useRunTest, useStatisticsStatus, type Analysis, type StatTest } from "./api";

type Kind = StatTest["test"];
type Period = "day" | "week" | "month";

const TESTS: Record<Kind, string> = {
  discover: "Find patterns in a measure",
  forecast: "Forecast a measure",
  t_test: "Compare the means of 2 groups (t-test)",
  anova: "Compare the means of 2 or more groups (ANOVA)",
  chi_square: "Relation between 2 categories (chi-square)",
  regression: "Linear regression",
  normality: "Normality of a column",
};

const HELP: Record<Kind, string> = {
  discover: "Datara looks for the groups and the months that explain the measure.",
  forecast: "Datara extends the past values of the measure.",
  t_test: "Is the mean of a measure different in the 2 groups?",
  anova: "Is the mean of a measure different in some of the groups?",
  chi_square: "Do the values of one category depend on the other category?",
  regression: "How much does the target change when a feature changes?",
  normality: "Do the values follow the normal distribution? Some tests need it.",
};

const MAX_FEATURES = 10;
const MAX_HORIZON = 365;

/**
 * Runs statistics tests on a version and its recipe in the Python Worker (spec 11.14).
 * The results stay in the list. A `null` version is the current version.
 */
export function StatisticsCard({
  projectId,
  datasetId,
  versionId,
  steps,
  roles,
  onFinding,
}: {
  projectId: string;
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  roles: Roles;
  /** Adds a result to the report. */
  onFinding: (title: string, text: string) => void;
}) {
  const columns = roles.all;
  const status = useStatisticsStatus();
  const analyses = useAnalyses(datasetId).data ?? [];
  const run = useRunTest(projectId);
  const { running, job } = useStartedJob(projectId, run.data);
  const remove = useDeleteAnalysis(datasetId);
  const [kind, setKind] = useState<Kind>("discover");
  // `null` is the suggestion of Datara for the test.
  const [first, setFirst] = useState<string | null>(null);
  const [second, setSecond] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[] | null>(null);
  const [horizon, setHorizon] = useState("12");
  const [date, setDate] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>(roles.period);
  const [error, setError] = useState<string | null>(null);
  const { numbers, groups, pairs, dates } = roles;
  const best: [string[], string[]] =
    kind === "forecast" ? [dates, numbers] : kind === "chi_square" ? [groups, groups] : [numbers, kind === "t_test" ? [...pairs, ...groups.filter((g) => !pairs.includes(g))] : groups];
  const pick = (names: string[], not?: string) => [...names, ...columns].find((c) => c !== not) ?? columns[0] ?? "";
  const a = first ?? pick(best[0]);
  const b = second ?? pick(best[1], a);
  const day = date ?? dates[0] ?? "";
  const features = checked ?? (kind === "regression" ? numbers : groups).filter((c) => c !== a && c !== day).slice(0, MAX_FEATURES);

  // The Python Worker adds the values with the same date, so the start of each period is sufficient.
  const grouped = kind === "forecast" && period !== "day" && dates.includes(a);
  const monthName = `${a} (${DATE_PARTS[period]})`;

  function build(): StatTest | string {
    switch (kind) {
      case "t_test":
      case "anova":
        return a === b ? "Select a group column that is not the value column." : { test: kind, column: a, group: b };
      case "chi_square":
        return a === b ? "Select two different columns." : { test: kind, left: a, right: b };
      case "normality":
        return { test: kind, column: a };
      case "regression": {
        const chosen = columns.filter((c) => features.includes(c) && c !== a);
        if (chosen.length === 0 || chosen.length > MAX_FEATURES) return `Select from 1 to ${MAX_FEATURES} features.`;
        return { test: kind, target: a, features: chosen };
      }
      case "forecast": {
        const periods = Number(horizon);
        if (a === b) return "Select a value column that is not the date column.";
        if (!Number.isInteger(periods) || periods < 1 || periods > MAX_HORIZON)
          return `Enter from 1 to ${MAX_HORIZON} periods.`;
        return { test: kind, date: grouped ? monthName : a, value: b, horizon: periods };
      }
      case "discover": {
        const chosenDate = day && day !== a ? day : null;
        const chosen = columns.filter((c) => features.includes(c) && c !== a && c !== chosenDate);
        if (chosen.length === 0 || chosen.length > MAX_FEATURES) return `Select from 1 to ${MAX_FEATURES} dimensions.`;
        return { test: kind, measure: a, dimensions: chosen, date: chosenDate };
      }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const test = build();
    if (typeof test === "string") {
      setError(test);
      return;
    }
    setError(null);
    const all: Step[] = grouped ? [...steps, { op: "add_column", name: monthName, formula: DATE_FORMULAS[period](columnRef(a)) }] : steps;
    run.mutate({ datasetId, versionId, steps: all, test });
  }

  const columnSelect = (label: string, value: string, onChange: (value: string) => void, suggested: string[]) => (
    <ColumnSelect label={label} value={value} onChange={onChange} best={suggested} all={columns} />
  );

  return (
    <Card
      title="Statistics"
      description="Find patterns, make a forecast or test an idea. The work runs on this computer and the results stay below."
    >
      <div className="flex flex-col gap-4">
        {status.data && !status.data.available ? (
          <p role="status" className="text-text-muted">
            {status.data.message}
          </p>
        ) : (
          <form onSubmit={submit} aria-label="Run a test" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <Select
                label="Test"
                value={kind}
                options={TESTS}
                onChange={(value) => {
                  setKind(value);
                  setFirst(null);
                  setSecond(null);
                  setChecked(null);
                  setError(null);
                }}
              />
              {(kind === "t_test" || kind === "anova") && (
                <>
                  {columnSelect("Value column", a, setFirst, best[0])}
                  {columnSelect("Group column", b, setSecond, best[1])}
                </>
              )}
              {kind === "chi_square" && (
                <>
                  {columnSelect("First column", a, setFirst, best[0])}
                  {columnSelect("Second column", b, setSecond, best[1])}
                </>
              )}
              {kind === "normality" && columnSelect("Column", a, setFirst, best[0])}
              {kind === "regression" && columnSelect("Target", a, setFirst, best[0])}
              {kind === "discover" && (
                <>
                  {columnSelect("Measure", a, setFirst, best[0])}
                  <ColumnSelect label="Date column" value={day} onChange={setDate} best={dates} all={columns.filter((c) => c !== a)} optional />
                </>
              )}
              {kind === "forecast" && (
                <>
                  {columnSelect("Date column", a, setFirst, best[0])}
                  {columnSelect("Value column", b, setSecond, best[1])}
                  {dates.includes(a) && <Select label="Period" value={period} options={{ day: "Day", week: "Week", month: "Month" }} onChange={setPeriod} />}
                  <TextField
                    label="Periods to forecast"
                    type="number"
                    min={1}
                    max={MAX_HORIZON}
                    value={horizon}
                    onChange={(e) => setHorizon(e.target.value)}
                    className="w-40"
                  />
                </>
              )}
              <Button type="submit" variant="primary" disabled={columns.length === 0 || run.isPending || running}>
                Run test
              </Button>
            </div>
            <p className="text-text-muted">{HELP[kind]}</p>
            {(kind === "regression" || kind === "discover") && (
              <ColumnChecks
                legend={kind === "regression" ? "Features" : "Dimensions"}
                columns={columns.filter((c) => c !== a && (kind !== "discover" || c !== day))}
                checked={features}
                onChange={setChecked}
              />
            )}
            {(error ?? run.error) && (
              <p role="alert" className="text-danger-text">
                {error ?? run.error?.message}
              </p>
            )}
            <StartedJob job={job} />
            {running && analyses.length === 0 && <p className="text-xs text-text-muted">The first test can also install the Python packages. That needs some minutes, one time.</p>}
          </form>
        )}

        {analyses.length > 0 && (
          <ul aria-label="Analyses" className="flex flex-col gap-3">
            {analyses.map((analysis) => (
              <AnalysisResult
                key={analysis.id}
                analysis={analysis}
                onDelete={() => remove.mutate(analysis.id)}
                onFinding={() => onFinding(analysis.title, findingText(analysis))}
              />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/** The worker marks the names with a code mark. */
const plain = (text: string) => text.replace(/`/g, "");

/** The text of a result in the report. The patterns are the result of a discovery. */
function findingText({ test, result }: Analysis): string {
  if (test.test === "forecast" && result.table) {
    const sum = (rows: string[][]) => rows.reduce((total, row) => total + Number(row[2]), 0);
    const next = sum(result.table.rows.filter((row) => row[1] === "forecast"));
    const last = result.table.rows.filter((row) => row[1] === "history").slice(-test.horizon);
    const before = sum(last);
    const change = last.length === test.horizon && before > 0 ? ` The last ${test.horizon} periods have ${formatNumber(before, AUTO)}, so the change is ${formatNumber(next / before - 1, { ...AUTO, style: "percent" })}.` : "";
    return `• ${test.value} for the next ${test.horizon} periods: ${formatNumber(next, AUTO)}.${change}`;
  }
  const rows = test.test === "discover" ? (result.table?.rows ?? []) : [];
  return rows.length > 0
    ? rows
        .slice(0, 5)
        .map(([finding, detail]) => plain(`• ${finding}. ${detail}`))
        .join("\n")
    : plain(result.conclusion);
}

function AnalysisResult({ analysis, onDelete, onFinding }: { analysis: Analysis; onDelete: () => void; onFinding: () => void }) {
  const { result } = analysis;
  const theme = useTheme();
  const forecast = useMemo(
    () => (analysis.test.test === "forecast" && result.table ? forecastOption(result.table, { text: COLORS[theme].muted, accent: COLORS[theme].series[0] }) : null),
    [analysis.test.test, result.table, theme],
  );
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-medium">{analysis.title}</h3>
        <span className="text-xs text-text-muted">{new Date(analysis.created_at).toLocaleString()}</span>
        <Button variant="secondary" size="sm" onClick={onFinding}>
          Add to report
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Delete ${analysis.title}`} onClick={onDelete}>
          <X size={14} aria-hidden />
        </Button>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {result.metrics.map((metric) => (
          <div key={metric.name} className="flex gap-1.5">
            <dt className="text-text-muted">{metric.name}</dt>
            <dd className="font-mono">{metric.value === null ? "n/a" : formatMetric(metric.value, metric.name)}</dd>
          </div>
        ))}
      </dl>
      <p>{plain(result.conclusion)}</p>
      {forecast && (
        <div className="h-80">
          <EChart option={forecast} label={analysis.title} />
        </div>
      )}
      {analysis.test.test !== "forecast" && result.table && (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                {result.table.columns.map((column) => (
                  <th key={column} className="px-2 py-1 text-left font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.table.rows.map((row, i) => (
                <tr key={i} className="border-t border-border">
                  {row.map((cell, j) => (
                    <td key={j} className={cn("px-2 py-1", cell !== "" && !Number.isNaN(Number(cell)) && "font-mono")}>
                      {plain(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </li>
  );
}
