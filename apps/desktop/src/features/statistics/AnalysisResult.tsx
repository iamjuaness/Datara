import { CircleCheck, CircleHelp, RotateCw, TriangleAlert, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, cn, Select } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { EChart } from "../report/EChart";
import { AUTO, formatMetric, formatNumber, plain } from "../report/format";
import { COLORS } from "../report/palette";
import type { Analysis, StatTable } from "./api";
import { chartOf, ONLY_CHART } from "./charts";
import { seriesOf, type ForecastModel } from "./forecast";
import { Leaderboard } from "./Leaderboard";

const DETAILS: Partial<Record<Analysis["test"]["test"], string>> = {
  compare: "Comparison of each pair",
  chi_square: "The combinations that are different",
  survival: "Groups",
  components: "The weight of each column, from -1 to 1",
  decomposition: "The season",
  two_factors: "Analysis of variance",
  ancova: "Analysis of variance",
  repeated: "Comparison of each pair",
  equal_variance: "Distribution of each group",
  quantiles: "The same coefficient for the low and the high values",
  mixed: "The level of each group",
  rfm: "The 20 customers with the largest amount",
};

type Effect = NonNullable<NonNullable<Analysis["result"]["study"]>["effect"]>;

/** For example `Mean of A minus mean of B: 2.1 (95% interval: 0.3 to 3.9), small`. */
function effectText({ name, value, low, high, size }: Effect): string {
  const interval = low !== null && high !== null ? ` (95% interval: ${formatMetric(low)} to ${formatMetric(high)})` : "";
  return plain(`${name}: ${value === null ? "n/a" : formatMetric(value)}${interval}, ${size}`);
}

/** The text of a result in the report, with what another person needs to check it. */
export function findingText({ test, result }: Analysis): string {
  const { study } = result;
  const method = study ? [`Method: ${study.method}.`, ...study.assumptions.filter((a) => a.ok === false).map((a) => `Caution: ${a.name.toLowerCase()} is not true. ${a.detail}`), `Limit: ${study.limits.at(-1)}`] : [];
  if (test.test === "forecast" && result.table && !test.group && ["sum", "count"].includes(test.aggregation)) {
    const sum = (rows: string[][]) => rows.reduce((total, row) => total + Number(row[2]), 0);
    const next = sum(result.table.rows.filter((row) => row[1] === "forecast"));
    const last = result.table.rows.filter((row) => row[1] === "history").slice(-test.horizon);
    const before = sum(last);
    const change = last.length === test.horizon && before > 0 ? ` The last ${test.horizon} periods have ${formatNumber(before, AUTO)}, so the change is ${formatNumber(next / before - 1, { ...AUTO, style: "percent" })}.` : "";
    return `• ${test.value} for the next ${test.horizon} periods: ${formatNumber(next, AUTO)}.${change}`;
  }
  const rows = test.test === "discover" ? (result.table?.rows ?? []) : [];
  if (rows.length > 0) {
    return rows
      .slice(0, 5)
      .map(([finding, detail]) => plain(`• ${finding}. ${detail}`))
      .join("\n");
  }
  return plain([result.conclusion, ...(study?.effect ? [`${effectText(study.effect)}.`] : []), ...method].join("\n"));
}

export function AnalysisResult({
  analysis,
  corrected,
  tests,
  busy = false,
  onAgain,
  onUse,
  onSave,
  onDelete,
  onFinding,
}: {
  analysis: Analysis;
  /** The p-value after the correction for all the tests of the table. */
  corrected: number | undefined;
  /** The number of tests of the correction. */
  tests: number;
  /** A test runs now, so a new one must wait. */
  busy?: boolean;
  onAgain: () => void;
  /** Makes the forecast again with another model. `null` is the recommended one. */
  onUse?: (model: ForecastModel | null) => void;
  /** Saves the forecast as a table of the project. */
  onSave?: () => void;
  onDelete: () => void;
  onFinding: () => void;
}) {
  const { result, test } = analysis;
  const { study } = result;
  const theme = useTheme();
  const [series, setSeries] = useState<string>();
  const chart = useMemo(() => chartOf(test, result.table, COLORS[theme], series), [test, result.table, theme, series]);
  const names = test.test === "forecast" && result.table ? seriesOf(result.table) : [];
  // A forecast before stage 32 has no comparison.
  const models = test.test === "forecast" ? study?.details : null;
  const p = result.metrics.find((m) => m.name === "p-value")?.value ?? null;
  const broken = study?.assumptions.filter((a) => a.ok === false) ?? [];
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-medium">{analysis.title}</h3>
        <span className="text-xs text-text-muted">{new Date(analysis.created_at).toLocaleString()}</span>
        <Button variant="ghost" size="sm" aria-label={`Run ${analysis.title} again`} title="Run again on the current data" onClick={onAgain}>
          <RotateCw size={14} aria-hidden />
        </Button>
        {onSave && test.test === "forecast" && result.table && (
          <Button variant="secondary" size="sm" onClick={onSave}>
            Save as table
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={onFinding}>
          Add to report
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Delete ${analysis.title}`} onClick={onDelete}>
          <X size={14} aria-hidden />
        </Button>
      </div>
      {study?.expectation && (
        <p className="text-text-muted">
          <span className="font-medium">You expected: </span>
          {study.expectation}
        </p>
      )}
      <p className="font-medium">{plain(result.conclusion)}</p>
      {study?.effect && <p>{effectText(study.effect)}</p>}
      {broken.map((a) => (
        <p key={a.name} className="flex gap-2 text-warning">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            {a.name}: no. {plain(a.detail)}
          </span>
        </p>
      ))}
      {p !== null && p < 0.05 && corrected !== undefined && corrected >= 0.05 && (
        <p className="flex gap-2 text-warning">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            You made {tests} tests on this table. After the correction for all of them, the p-value is {formatMetric(corrected)}, so this result can be chance.
          </span>
        </p>
      )}
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {result.metrics.map((metric) => (
          <div key={metric.name} className="flex gap-1.5">
            <dt className="text-text-muted">{plain(metric.name)}</dt>
            <dd className="font-mono">{metric.value === null ? "n/a" : formatMetric(metric.value, metric.name)}</dd>
          </div>
        ))}
      </dl>
      {names.length > 1 && (
        <Select label="Series" value={series ?? names[0]} onChange={setSeries} className="max-w-60">
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
      )}
      {chart && (
        <div className="h-80">
          <EChart option={chart} label={analysis.title} />
        </div>
      )}
      {result.table && !ONLY_CHART.includes(test.test) && <ResultTable table={result.table} />}
      {test.test === "forecast" && models && <Leaderboard table={models} choice={test.choice} grouped={test.group !== null} busy={busy} onUse={onUse && ((model) => onUse(model as ForecastModel | null))} />}
      {study?.details && !models && (
        <section aria-label={DETAILS[test.test]} className="flex flex-col gap-1">
          <h4 className="font-medium">{DETAILS[test.test]}</h4>
          <ResultTable table={study.details} />
        </section>
      )}
      {study && (
        <details>
          <summary className="cursor-pointer text-accent-text">Method, assumptions and limits</summary>
          <div className="mt-2 flex flex-col gap-2 border-l-2 border-border pl-3">
            <p>
              <span className="font-medium">{study.method}. </span>
              {plain(study.reason)}
            </p>
            {study.hypothesis && (
              <p>
                <span className="font-medium">The test looks for data against this: </span>
                {plain(study.hypothesis)}
              </p>
            )}
            <ul aria-label="Assumptions" className="flex flex-col gap-1">
              {study.assumptions.map((a) => {
                const [Icon, color, text] = a.ok === null ? ([CircleHelp, "text-text-muted", "You must check it"] as const) : a.ok ? ([CircleCheck, "text-success", "True"] as const) : ([TriangleAlert, "text-warning", "Not true"] as const);
                return (
                  <li key={a.name} className="flex gap-2">
                    <Icon size={16} aria-label={text} className={cn("mt-0.5 shrink-0", color)} />
                    <span>
                      <span className="font-medium">{a.name}. </span>
                      {plain(a.detail)}
                    </span>
                  </li>
                );
              })}
            </ul>
            <ul aria-label="Limits" className="list-disc pl-5">
              {study.limits.map((limit) => (
                <li key={limit}>{plain(limit)}</li>
              ))}
            </ul>
          </div>
        </details>
      )}
    </li>
  );
}

function ResultTable({ table }: { table: StatTable }) {
  return (
    <div className="overflow-x-auto">
      <table className="text-sm">
        <thead>
          <tr>
            {table.columns.map((column) => (
              <th key={column} className="px-2 py-1 text-left font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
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
  );
}
