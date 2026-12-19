import { useState } from "react";
import { Card } from "../../components/ui";
import { useDatasetPage, type DatasetDetail, type Step, type Version } from "../datasets/api";
import { FUNCTIONS, type AggregateFunction } from "../datasets/steps";
import { CHART_KINDS, chartOption, chartRequest, type ChartKind, type ChartSpec } from "./chart";
import { EChart } from "./EChart";

const SELECT = "h-8 rounded border border-border bg-surface px-2";

/** The theme colors that a canvas needs as values. */
function themeColors() {
  const style = getComputedStyle(document.documentElement);
  return {
    text: style.getPropertyValue("--color-text-muted").trim() || "#9aa3b2",
    accent: style.getPropertyValue("--color-accent").trim() || "#2f6fd0",
  };
}

/** Builds a chart from a version and its recipe, and shows the preview (spec 11.13). */
export function ChartBuilder({
  dataset,
  version,
  steps,
  columns,
}: {
  dataset: DatasetDetail;
  version: Version | null;
  steps: Step[];
  /** The column names after the recipe. */
  columns: string[];
}) {
  const [spec, setSpec] = useState<ChartSpec>({ kind: "bar", x: "", y: null, aggregation: "count" });
  const x = columns.includes(spec.x) ? spec.x : (columns[0] ?? "");
  const shown = { ...spec, x, y: spec.y && columns.includes(spec.y) ? spec.y : null };
  const scatter = shown.kind === "scatter";
  // A scatter chart needs a Y column. Other kinds count the rows without one.
  const ready = x !== "" && (!scatter || shown.y !== null);
  const page = useDatasetPage(dataset.id, chartRequest(shown, steps, version?.id ?? null));
  const rows = ready ? page.data?.rows : undefined;
  const option = rows && chartOption(shown, rows, themeColors());
  const set = (change: Partial<ChartSpec>) => setSpec({ ...shown, ...change });

  return (
    <Card title="Chart" description="A chart of this version and its recipe.">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          Type
          <select className={SELECT} value={shown.kind} onChange={(e) => set({ kind: e.target.value as ChartKind })}>
            {Object.entries(CHART_KINDS).map(([kind, name]) => (
              <option key={kind} value={kind}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          X
          <select className={SELECT} value={x} onChange={(e) => set({ x: e.target.value })}>
            {columns.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        {!scatter && (
          <label className="flex items-center gap-2">
            Measure
            <select
              className={SELECT}
              value={shown.aggregation}
              onChange={(e) => set({ aggregation: e.target.value as AggregateFunction })}
            >
              {Object.entries(FUNCTIONS).map(([fn, name]) => (
                <option key={fn} value={fn}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {(scatter || shown.aggregation !== "count") && (
          <label className="flex items-center gap-2">
            Y
            <select className={SELECT} value={shown.y ?? ""} onChange={(e) => set({ y: e.target.value || null })}>
              <option value="">Select a column</option>
              {columns.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {page.error && ready && (
        <p role="alert" className="mt-3 text-danger-text">
          {page.error.message}
        </p>
      )}
      {!ready && <p className="mt-3 text-text-muted">Select the columns of the chart.</p>}
      {option && <EChart option={option} label={`${CHART_KINDS[shown.kind]} chart of ${x}`} />}
    </Card>
  );
}
