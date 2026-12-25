import { X } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Button, Card, TextField } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { EChart } from "../report/EChart";
import { COLORS } from "../report/palette";
import { forecastOption } from "./forecast";
import type { Step } from "../datasets/api";
import { useAnalyses, useDeleteAnalysis, useRunTest, useStatisticsStatus, type Analysis, type StatTest } from "./api";

type Kind = StatTest["test"];

const TESTS: Record<Kind, string> = {
  t_test: "t-test: compare 2 group means",
  anova: "ANOVA: compare 2 or more group means",
  chi_square: "Chi-square: relation of 2 categories",
  normality: "Normality of a column",
  regression: "Linear regression",
  forecast: "Forecast of a time series",
  discover: "Opportunities: find patterns in a measure",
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
  columns,
}: {
  projectId: string;
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  /** The column names after the recipe. */
  columns: string[];
}) {
  const status = useStatisticsStatus();
  const analyses = useAnalyses(datasetId).data ?? [];
  const run = useRunTest(projectId);
  const remove = useDeleteAnalysis(datasetId);
  const [kind, setKind] = useState<Kind>("t_test");
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [horizon, setHorizon] = useState("12");
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A column that the recipe removed falls back to the first or the second column.
  const a = columns.includes(first) ? first : (columns[0] ?? "");
  const b = columns.includes(second) ? second : (columns[1] ?? columns[0] ?? "");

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
          return `Enter a horizon from 1 to ${MAX_HORIZON} periods.`;
        return { test: kind, date: a, value: b, horizon: periods };
      }
      case "discover": {
        const chosenDate = columns.includes(date) && date !== a ? date : null;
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
    run.mutate({ datasetId, versionId, steps, test });
  }

  const columnSelect = (label: string, value: string, onChange: (value: string) => void) => (
    <Select label={label} value={value} onChange={onChange}>
      {columns.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </Select>
  );

  return (
    <Card
      title="Statistics"
      description="Test the data of this version and its recipe. Python runs the tests in a job. The results stay below."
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
                onChange={(value) => {
                  setKind(value as Kind);
                  setError(null);
                }}
              >
                {Object.entries(TESTS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
              {(kind === "t_test" || kind === "anova") && (
                <>
                  {columnSelect("Value column", a, setFirst)}
                  {columnSelect("Group column", b, setSecond)}
                </>
              )}
              {kind === "chi_square" && (
                <>
                  {columnSelect("First column", a, setFirst)}
                  {columnSelect("Second column", b, setSecond)}
                </>
              )}
              {kind === "normality" && columnSelect("Column", a, setFirst)}
              {kind === "regression" && columnSelect("Target", a, setFirst)}
              {kind === "discover" && (
                <>
                  {columnSelect("Measure", a, setFirst)}
                  <Select label="Date column" value={date} onChange={setDate}>
                    <option value="">None</option>
                    {columns
                      .filter((c) => c !== a)
                      .map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                  </Select>
                </>
              )}
              {kind === "forecast" && (
                <>
                  {columnSelect("Date column", a, setFirst)}
                  {columnSelect("Value column", b, setSecond)}
                  <TextField
                    label="Horizon"
                    hint="Periods"
                    type="number"
                    min={1}
                    max={MAX_HORIZON}
                    value={horizon}
                    onChange={(e) => setHorizon(e.target.value)}
                    className="w-28"
                  />
                </>
              )}
              <Button type="submit" variant="secondary" disabled={columns.length === 0 || run.isPending}>
                Run test
              </Button>
            </div>
            {(kind === "regression" || kind === "discover") && (
              <fieldset className="flex flex-wrap gap-3">
                <legend className="mb-1 font-medium">{kind === "regression" ? "Features" : "Dimensions"}</legend>
                {columns
                  .filter((c) => c !== a && (kind !== "discover" || c !== date))
                  .map((c) => (
                    <label key={c} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={features.includes(c)}
                        onChange={(e) =>
                          setFeatures(e.target.checked ? [...features, c] : features.filter((f) => f !== c))
                        }
                      />
                      {c}
                    </label>
                  ))}
              </fieldset>
            )}
            {(error ?? run.error) && (
              <p role="alert" className="text-danger-text">
                {error ?? run.error?.message}
              </p>
            )}
            {run.isSuccess && (
              <p role="status" className="text-text-muted">
                The test runs in a job. The first test also installs the Python packages. The Jobs card shows its
                progress.
              </p>
            )}
          </form>
        )}

        {analyses.length > 0 && (
          <ul aria-label="Analyses" className="flex flex-col gap-3">
            {analyses.map((analysis) => (
              <AnalysisResult
                key={analysis.id}
                analysis={analysis}
                onDelete={() => remove.mutate(analysis.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function AnalysisResult({ analysis, onDelete }: { analysis: Analysis; onDelete: () => void }) {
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
        <Button variant="ghost" size="sm" aria-label={`Delete ${analysis.title}`} onClick={onDelete}>
          <X size={14} aria-hidden />
        </Button>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {result.metrics.map((metric) => (
          <div key={metric.name} className="flex gap-1.5">
            <dt className="text-text-muted">{metric.name}</dt>
            <dd className="font-mono">{metric.value === null ? "n/a" : format(metric.value)}</dd>
          </div>
        ))}
      </dl>
      <p>{result.conclusion}</p>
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
                    <td key={j} className="px-2 py-1 font-mono">
                      {cell}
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

function format(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toPrecision(4);
}

function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      <select
        className="h-9 rounded-md border border-border bg-bg px-2 text-text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </label>
  );
}
