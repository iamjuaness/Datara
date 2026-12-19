import { useState, type FormEvent } from "react";
import { Button, Card, TextField } from "../../components/ui";
import { useVersions, type Step } from "../datasets/api";
import { FUNCTIONS, type AggregateFunction } from "../datasets/steps";
import { useSaveChart, type Chart } from "./api";
import { CHART_KINDS, type ChartKind, type ChartSpec } from "./chart";
import { ChartView } from "./ChartView";

const SELECT = "h-8 rounded border border-border bg-surface px-2";

/**
 * Builds a chart from a version and its recipe, shows the preview and saves it (spec 11.13).
 * With `saved`, it changes that chart. A `null` version is the current version.
 */
export function ChartBuilder({
  projectId,
  datasetId,
  versionId,
  steps,
  columns,
  saved,
}: {
  projectId: string;
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  /** The column names after the recipe. */
  columns: string[];
  saved?: Chart;
}) {
  const [spec, setSpec] = useState<ChartSpec>(saved?.spec ?? { kind: "bar", x: "", y: null, aggregation: "count" });
  const [name, setName] = useState(saved?.name ?? "");
  const save = useSaveChart(projectId);
  const versions = useVersions(datasetId);
  const x = columns.includes(spec.x) ? spec.x : (columns[0] ?? "");
  const shown = { ...spec, x, y: spec.y && columns.includes(spec.y) ? spec.y : null };
  const scatter = shown.kind === "scatter";
  // A scatter chart needs a Y column. Other kinds count the rows without one.
  const ready = x !== "" && (!scatter || shown.y !== null);
  const set = (change: Partial<ChartSpec>) => {
    save.reset();
    setSpec({ ...shown, ...change });
  };
  // A saved chart keeps its version. A new chart keeps the version that it shows.
  const pinned = versionId ?? versions.data?.[0]?.id;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!pinned) return;
    save.mutate({
      id: saved?.id ?? null,
      projectId,
      datasetId,
      versionId: pinned,
      name,
      spec: { kind: shown.kind, x: shown.x, y: shown.y, aggregation: shown.aggregation, steps },
    });
  }

  return (
    <Card title="Chart" description="A chart of this version and its recipe.">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          Type
          <select className={SELECT} value={shown.kind} onChange={(e) => set({ kind: e.target.value as ChartKind })}>
            {Object.entries(CHART_KINDS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          X
          <select className={SELECT} value={x} onChange={(e) => set({ x: e.target.value })}>
            {columns.map((column) => (
              <option key={column}>{column}</option>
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
              {Object.entries(FUNCTIONS).map(([fn, label]) => (
                <option key={fn} value={fn}>
                  {label}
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
              {columns.map((column) => (
                <option key={column}>{column}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {ready ? (
        <ChartView
          datasetId={datasetId}
          versionId={versionId}
          spec={shown}
          steps={steps}
          name={name.trim() || "chart"}
        />
      ) : (
        <p className="mt-3 text-text-muted">Select the columns of the chart.</p>
      )}
      {ready && (
        <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3">
          <TextField
            label="Chart name"
            value={name}
            onChange={(e) => {
              save.reset();
              setName(e.target.value);
            }}
            error={save.error?.message}
          />
          <Button type="submit" variant="secondary" disabled={save.isPending || !pinned}>
            {saved ? "Save changes" : "Save chart"}
          </Button>
          {save.isSuccess && (
            <p role="status" className="text-text-muted">
              Saved.
            </p>
          )}
        </form>
      )}
    </Card>
  );
}
