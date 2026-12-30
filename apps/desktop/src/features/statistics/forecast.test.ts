import { describe, expect, it } from "vitest";
import { testSchema } from "./api";
import { FORECAST_MODELS, forecastOption, forecastSteps, seriesOf } from "./forecast";
import fixture from "./forecast-table.json";

const colors = { text: "#fff", accent: "#00f", test: "#0f0" };

describe("forecastOption", () => {
  it("splits the history, the forecast and the interval band", () => {
    const option = forecastOption(
      {
        columns: ["Date", "Kind", "Value", "Lower 95%", "Upper 95%"],
        rows: [
          ["2026-01-01", "history", "10", "", ""],
          ["2026-02-01", "forecast", "12", "8", "16"],
        ],
      },
      { text: "#fff", accent: "#00f" },
    );
    expect(option.xAxis.data).toEqual(["2026-01-01", "2026-02-01"]);
    expect(option.series.map((s) => s.data)).toEqual([
      [10, null],
      [null, 12],
      [null, 8],
      [null, 8],
    ]);
  });

  it("puts the tests of the model on the dates of the history, for one series", () => {
    expect(seriesOf(fixture.table)).toEqual(["O'Brien; Té", "007"]);
    const option = forecastOption(fixture.table, colors);
    expect(option.xAxis.data).toEqual(["2026-01-01", "2026-02-01", "2026-03-01"]);
    expect(option.series.map((s) => [s.name, s.data])).toEqual([
      ["History", [10.5, 12, null]],
      ["Forecast", [null, null, -13]],
      ["Lower 90%", [null, null, -20]],
      ["90% interval", [null, null, 36.25]],
      ["Tests in the past", [null, 11, null]],
    ]);
    expect(forecastOption(fixture.table, colors, "007").xAxis.data).toEqual(["2026-02-01"]);
  });
});

describe("forecastSteps", () => {
  // A Rust test makes the table with the same steps, and checks the types and the values.
  it("makes the steps of a table with dates and numbers, without the tests of the model", () => {
    expect(forecastSteps(fixture.table)).toEqual(fixture.steps);
  });

  it("divides a long forecast in queries that the engine accepts, and reads an old one", () => {
    const rows = Array.from({ length: 2000 }, (_, i) => ["2026-01-01 05:00", "forecast", String(i), "1", "2"]);
    const steps = forecastSteps({ columns: ["Date", "Kind", "Value", "Lower 95%", "Upper 95%"], rows });
    const queries = steps.flatMap((step) => (step.op === "sql" ? [step.query] : []));
    expect(queries.length).toBeGreaterThan(1);
    expect(Math.max(...queries.map((q) => q.length))).toBeLessThan(20_000);
    expect(queries.join("").match(/forecast/g)).toHaveLength(2000);
    expect(steps).toContainEqual({ op: "parse_date", column: "Date", format: "%Y-%m-%d %H:%M" });
    expect(steps.find((s) => s.op === "split")).toMatchObject({ names: ["Date", "Kind", "Value", "Lower 95%", "Upper 95%"] });
  });
});

describe("a forecast of an earlier version", () => {
  it("gets the usual settings", () => {
    const test = testSchema.parse({ test: "forecast", date: "d", value: "v", horizon: 12 });
    expect(test).toEqual({ test: "forecast", date: "d", value: "v", horizon: 12, models: [], choice: null, period: "auto", aggregation: "sum", season: null, level: 95, gaps: "auto", last_period: "auto", group: null });
  });

  it("knows each model of the list", () => {
    const models = Object.keys(FORECAST_MODELS);
    expect(testSchema.parse({ test: "forecast", date: "d", value: "v", horizon: 1, models })).toMatchObject({ models });
  });
});
