import { describe, expect, it } from "vitest";
import { forecastOption } from "./forecast";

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
});
