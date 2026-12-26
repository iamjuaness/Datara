import type { Colors } from "../report/palette";

/** The real value (x) and the prediction (y) of the test rows. On the line, both are equal. */
export function predictionOption(points: [number, number][], target: string, colors: Colors) {
  const all = points.flat();
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const axis = {
    type: "value",
    scale: true,
    nameLocation: "middle",
    nameTextStyle: { color: colors.muted },
    axisLabel: { color: colors.muted },
    splitLine: { lineStyle: { color: colors.grid } },
  };
  return {
    animation: false,
    textStyle: { color: colors.text },
    grid: { left: 64, right: 16, top: 12, bottom: 44 },
    tooltip: { trigger: "item" },
    xAxis: { ...axis, name: `Real ${target}`, nameGap: 28 },
    yAxis: { ...axis, name: "Prediction", nameGap: 48 },
    series: [
      { name: "Equal", type: "line", silent: true, showSymbol: false, tooltip: { show: false }, lineStyle: { color: colors.axis, width: 2, type: "dashed" }, data: [[low, low], [high, high]] },
      { name: "Test rows (real, prediction)", type: "scatter", symbolSize: 8, itemStyle: { color: colors.series[0], opacity: 0.55 }, data: points },
    ],
  };
}
