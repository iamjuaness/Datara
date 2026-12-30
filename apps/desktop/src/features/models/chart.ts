import type { Colors } from "../report/palette";
import type { Curve, ModelChart } from "./api";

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

/** A chart of the errors, of the chances, of the rows or of one column. */
export function modelChartOption({ kind, x, y, labels, series }: ModelChart, colors: Colors) {
  const all = series.flatMap((s) => s.points);
  const [left, right] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
  // The line of a perfect answer: no error, or a chance that is equal to the real share.
  const base = kind === "residuals" ? [[left, 0], [right, 0]] : kind === "calibration" ? [[0, 0], [1, 1]] : null;
  const axis = { nameLocation: "middle", nameTextStyle: { color: colors.muted }, axisLabel: { color: colors.muted }, splitLine: { lineStyle: { color: colors.grid } } };
  const limits = kind === "calibration" ? { min: 0, max: 1 } : { scale: true };
  const bars = labels.length > 0;
  return {
    animation: false,
    textStyle: { color: colors.text },
    grid: { left: 64, right: 16, top: series.length > 1 ? 32 : 12, bottom: 44 },
    tooltip: { trigger: "item" },
    ...(series.length > 1 ? { legend: { top: 0, textStyle: { color: colors.text } } } : {}),
    xAxis: bars ? { ...axis, type: "category", data: labels, name: x, nameGap: 28 } : { ...axis, ...limits, type: "value", name: x, nameGap: 28 },
    // The length of a bar needs a start at 0.
    yAxis: { ...axis, ...(bars ? {} : limits), type: "value", name: y, nameGap: 48 },
    series: [
      ...(base ? [{ name: "Perfect", type: "line", silent: true, showSymbol: false, tooltip: { show: false }, lineStyle: { color: colors.axis, width: 2, type: "dashed" }, data: base }] : []),
      ...series.map((s, i) => ({
        name: s.name,
        type: kind === "residuals" ? "scatter" : bars ? "bar" : "line",
        symbolSize: 8,
        lineStyle: { color: colors.series[i], width: 2 },
        itemStyle: { color: colors.series[i], opacity: kind === "residuals" ? 0.55 : 1 },
        data: bars ? s.points.map((p) => p[1]) : s.points,
      })),
    ],
  };
}

/** The ROC curve and the precision-recall curve in one option, with the point of the selected limit. */
export function curveOption(curve: Curve, selected: number, colors: Colors) {
  const { positives, negatives, points } = curve;
  const share = (tp: number, fp: number) => ({ found: tp / positives, alarms: fp / negatives, correct: tp / (tp + fp) });
  const shares = points.map(([, tp, fp]) => share(tp, fp));
  const chance = positives / (positives + negatives);
  const axis = (name: string, gridIndex: number, gap: number) => ({
    type: "value",
    min: 0,
    max: 1,
    gridIndex,
    name,
    nameLocation: "middle",
    nameGap: gap,
    nameTextStyle: { color: colors.muted },
    axisLabel: { color: colors.muted },
    splitLine: { lineStyle: { color: colors.grid } },
  });
  const series = (index: number, data: number[][], base: number[][], name: string) => [
    { name: "Without a model", type: "line", xAxisIndex: index, yAxisIndex: index, silent: true, showSymbol: false, tooltip: { show: false }, lineStyle: { color: colors.axis, width: 2, type: "dashed" }, data: base },
    { name, type: "line", xAxisIndex: index, yAxisIndex: index, showSymbol: false, lineStyle: { color: colors.series[0], width: 2 }, itemStyle: { color: colors.series[0] }, data },
    { name: "Your limit", type: "scatter", xAxisIndex: index, yAxisIndex: index, symbolSize: 12, itemStyle: { color: colors.series[1], borderColor: colors.surface, borderWidth: 2 }, data: [index === 0 ? data[selected + 1] : data[selected]] },
  ];
  return {
    animation: false,
    textStyle: { color: colors.text },
    tooltip: { trigger: "item" },
    title: [
      { text: "ROC", left: "4%", top: 0, textStyle: { color: colors.text, fontSize: 13 } },
      { text: "Precision and recall", left: "54%", top: 0, textStyle: { color: colors.text, fontSize: 13 } },
    ],
    grid: [{ left: 56, right: "54%", top: 28, bottom: 44 }, { left: "56%", right: 16, top: 28, bottom: 44 }],
    xAxis: [axis("False alarms (part of the others)", 0, 28), axis("Found (recall)", 1, 28)],
    yAxis: [axis("Found (recall)", 0, 36), axis("Correct alarms (precision)", 1, 36)],
    series: [
      ...series(0, [[0, 0], ...shares.map((s) => [s.alarms, s.found])], [[0, 0], [1, 1]], "ROC"),
      ...series(1, shares.map((s) => [s.found, s.correct]), [[0, chance], [1, chance]], "Precision and recall"),
    ],
  };
}
