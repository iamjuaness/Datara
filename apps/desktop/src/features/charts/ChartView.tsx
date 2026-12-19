import { useDatasetPage, type Step } from "../datasets/api";
import { CHART_KINDS, chartOption, chartRequest, type ChartSpec } from "./chart";
import { EChart } from "./EChart";

/** The theme colors that a canvas needs as values. */
function themeColors() {
  const style = getComputedStyle(document.documentElement);
  return {
    text: style.getPropertyValue("--color-text-muted").trim() || "#9aa3b2",
    accent: style.getPropertyValue("--color-accent").trim() || "#2f6fd0",
  };
}

/** Reads the data of a chart and draws it. A `null` version is the current version. */
export function ChartView({
  datasetId,
  versionId,
  spec,
  steps,
  name,
}: {
  datasetId: string;
  versionId: string | null;
  spec: ChartSpec;
  steps: Step[];
  /** The file name of the PNG image, without the extension. */
  name: string;
}) {
  const page = useDatasetPage(datasetId, chartRequest(spec, steps, versionId));
  if (page.error) {
    return (
      <p role="alert" className="mt-3 text-danger-text">
        {page.error.message}
      </p>
    );
  }
  if (!page.data) return <p className="mt-3 text-text-muted">Loading the chart…</p>;
  const option = chartOption(spec, page.data.rows, themeColors());
  return <EChart option={option} label={`${CHART_KINDS[spec.kind]} chart of ${spec.x}`} fileName={name} />;
}
