import { useMemo } from "react";
import { useTheme } from "../../lib/theme";
import { EChart } from "../report/EChart";
import { plain } from "../report/format";
import { COLORS } from "../report/palette";
import type { ModelChart } from "./api";
import { modelChartOption, predictionOption } from "./chart";
import { Part } from "./Part";

/** The charts of a model, each one with its meaning. */
export const ModelCharts = ({ charts, name }: { charts: ModelChart[]; name: string }) => charts.map((chart) => <OneChart key={chart.title} chart={chart} name={name} />);

function OneChart({ chart, name }: { chart: ModelChart; name: string }) {
  const theme = useTheme();
  const option = useMemo(() => (chart.kind === "predicted" ? predictionOption(chart.series[0].points, chart.x.replace(/^Real /, ""), COLORS[theme]) : modelChartOption(chart, COLORS[theme])), [chart, theme]);
  return (
    <Part title={chart.title}>
      <p>{plain(chart.conclusion)}</p>
      <div className="h-64">
        <EChart option={option} label={`${chart.title} of ${name}`} />
      </div>
    </Part>
  );
}
