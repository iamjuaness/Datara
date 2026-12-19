import type { Step } from "../datasets/api";
import type { Chart, DashboardFilter, Layout } from "./api";

/** The recipe of a chart in a dashboard: the filter of the dashboard applies to the charts of its dataset. */
export function dashboardSteps(chart: Chart, filter: DashboardFilter | null): Step[] {
  if (!filter || filter.dataset_id !== chart.dataset_id) return chart.spec.steps;
  const { column, condition, value } = filter;
  return [...chart.spec.steps, { op: "filter", column, condition, value }];
}

/** Moves the item at `index` one place up (-1) or down (+1). */
export function moveItem(layout: Layout, index: number, by: -1 | 1): Layout {
  const items = [...layout.items];
  const target = index + by;
  if (target < 0 || target >= items.length) return layout;
  [items[index], items[target]] = [items[target], items[index]];
  return { ...layout, items };
}
