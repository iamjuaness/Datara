import { describe, expect, it } from "vitest";
import type { Chart } from "./api";
import { dashboardSteps, moveItem } from "./dashboard";

const chart = {
  dataset_id: "d1",
  spec: { kind: "bar", x: "region", y: null, aggregation: "count", steps: [{ op: "trim", column: "region" }] },
} as Chart;

describe("dashboard", () => {
  it("adds the filter after the recipe of the charts of its dataset only", () => {
    const filter = { dataset_id: "d1", column: "region", condition: "equals" as const, value: "EU" };
    expect(dashboardSteps(chart, filter)).toEqual([
      { op: "trim", column: "region" },
      { op: "filter", column: "region", condition: "equals", value: "EU" },
    ]);
    expect(dashboardSteps(chart, { ...filter, dataset_id: "d2" })).toEqual(chart.spec.steps);
  });

  it("moves an item and keeps the ends", () => {
    const layout = { items: [{ chart_id: "a", wide: false }, { chart_id: "b", wide: true }], filter: null };
    expect(moveItem(layout, 1, -1).items.map((i) => i.chart_id)).toEqual(["b", "a"]);
    expect(moveItem(layout, 0, -1)).toBe(layout);
  });
});
