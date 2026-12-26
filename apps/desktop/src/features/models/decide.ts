import type { Curve, Model } from "./api";
import { lowerIsBetter } from "./goals";

/** The four counts of the test rows with a limit of the curve. */
export function countsAt({ positives, negatives, points }: Curve, index: number) {
  const [limit, found, alarms] = points[index];
  return { limit, found, alarms, missed: positives - found, quiet: negatives - alarms };
}

/** The point of the curve where the model decides without a limit of the user: 50%. */
export function usualPoint({ points }: Curve): number {
  const first = points.findIndex(([limit]) => limit < 0.5);
  return first < 0 ? points.length - 1 : Math.max(0, first - 1);
}

/** The point with the lowest total cost of the missed rows and the false alarms. */
export function cheapestPoint(curve: Curve, miss: number, alarm: number): number {
  const costs = curve.points.map((_, i) => {
    const { missed, alarms } = countsAt(curve, i);
    return missed * miss + alarms * alarm;
  });
  return costs.indexOf(Math.min(...costs));
}

/** The score of the test rows. A model before stage 19 has it only in its metrics. */
export function scoreOf({ result }: Model): number | null {
  const { report, metrics } = result;
  return report?.score ?? metrics.find((m) => (report?.score_name === "F1 score" ? m.name.startsWith("F1") : /test rows/.test(m.name)))?.value ?? null;
}

/** The final settings of the algorithm, for the person who repeats the training. */
export const settingsText = ({ result }: Model) => (result.report?.settings ?? []).map(([name, value]) => `${name} ${value}`).join(", ");

/**
 * The models with a target, in groups with the same test rows. The best model of a group is first.
 * Scores of different test rows are not comparable.
 */
export function experiments(models: Model[]): Model[][] {
  const groups = new Map<string, Model[]>();
  for (const model of models) {
    const { dataset_id, version_id, steps, spec, result } = model;
    if (spec.target === "") continue;
    const { test_rows, score_name } = result.report ?? {};
    // The rows can be equal in two versions, for example after Datara adds the predictions.
    const rows = test_rows ?? [version_id, steps, spec.date];
    const key = JSON.stringify([dataset_id, spec.target, score_name, rows]);
    groups.set(key, [...(groups.get(key) ?? []), model]);
  }
  return [...groups.values()].map((group) => {
    const sign = lowerIsBetter(group[0].result.report?.score_name ?? "") ? -1 : 1;
    const value = (model: Model) => {
      const score = scoreOf(model);
      return score === null ? -Infinity : sign * score;
    };
    return group.toSorted((a, b) => value(b) - value(a));
  });
}
