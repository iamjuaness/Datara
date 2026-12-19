import { describe, expect, it } from "vitest";
import { dataUrlBytes } from "./api";
import { chartOption, chartRequest } from "./chart";

describe("chartRequest", () => {
  it("aggregates after the recipe and sorts by the measure", () => {
    const recipe = [{ op: "trim" as const, column: "producto" }];
    const request = chartRequest({ kind: "bar", x: "producto", y: "precio", aggregation: "sum" }, recipe, null);
    expect(request.steps).toEqual([
      recipe[0],
      { op: "aggregate", by: ["producto"], aggregations: [{ function: "sum", column: "precio" }] },
    ]);
    expect([request.sortColumn, request.sortDescending, request.limit]).toEqual(["precio_sum", true, 50]);
  });

  it("sorts a line chart by X and does not aggregate a scatter chart", () => {
    const line = chartRequest({ kind: "line", x: "fecha", y: null, aggregation: "count" }, [], "v1");
    expect([line.sortColumn, line.sortDescending, line.limit, line.versionId]).toEqual(["fecha", false, 1000, "v1"]);
    const scatter = chartRequest({ kind: "scatter", x: "a", y: "b", aggregation: "sum" }, [], null);
    expect(scatter.steps).toEqual([{ op: "select", columns: ["a", "b"] }]);
    expect(scatter.limit).toBe(5000);
  });
});

describe("chartOption", () => {
  it("makes categories and numbers from the rows", () => {
    const option = chartOption({ kind: "bar", x: "p", y: null, aggregation: "count" }, [["a", "2"], [null, "1"]], {
      text: "#fff",
      accent: "#00f",
    });
    expect((option as { xAxis: { data: string[] } }).xAxis.data).toEqual(["a", "(null)"]);
    expect(option.series[0]).toEqual({ type: "bar", data: [2, 1] });
  });
});

describe("dataUrlBytes", () => {
  it("decodes the base64 part of a data URL", () => {
    expect(dataUrlBytes("data:image/png;base64,iVBORw==")).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});
