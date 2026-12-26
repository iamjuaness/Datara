import { describe, expect, it } from "vitest";
import { COLORS } from "../report/palette";
import { findingText } from "./AnalysisResult";
import type { Analysis } from "./api";
import { box, chartOf } from "./charts";
import { correctedPValues, sampleSize } from "./questions";
import { analysis } from "../../test/backend";

const saved = analysis as unknown as Analysis;

describe("sampleSize", () => {
  it("gives the rows of the two-proportion formula", () => {
    // The usual example: 10% to 12%, 5% of false results, 80% of power.
    expect(sampleSize(0.1, 0.2)).toBe(3841);
    // A smaller change needs more rows. The direction changes the number only a little.
    expect(sampleSize(0.1, 0.1)).toBeGreaterThan(14_000);
    expect(sampleSize(0.1, -0.2)).toBe(3213);
  });

  it("has no answer for a rate or a change that is not possible", () => {
    for (const [rate, change] of [[0, 0.1], [1, 0.1], [0.9, 0.2], [0.1, 0], [Number.NaN, 0.1]]) expect(sampleSize(rate, change)).toBeNull();
  });
});

describe("correctedPValues", () => {
  const test = (id: string, p: number | null, more: Partial<Analysis> = {}): Analysis => ({
    ...saved,
    id,
    test: { test: "compare", column: id, group: "g", method: "auto" },
    result: { ...saved.result, metrics: [{ name: "p-value", value: p }] },
    ...more,
  });

  it("uses the correction of Holm", () => {
    const corrected = correctedPValues([test("a", 0.04), test("b", 0.01), test("c", 0.03), test("d", null)]);
    expect([...corrected.keys()]).toEqual(["b", "c", "a"]);
    expect(corrected.get("b")).toBeCloseTo(0.03);
    expect(corrected.get("c")).toBeCloseTo(0.06);
    // A larger p-value never gets a smaller correction.
    expect(corrected.get("a")).toBeCloseTo(0.06);
  });

  it("does not count the same test two times, or a normality check", () => {
    const first = test("a", 0.03);
    expect(correctedPValues([first, { ...first, id: "again" }, test("n", 0.001, { test: { test: "normality", column: "x" } })])).toEqual(new Map([["a", 0.03]]));
  });
});

describe("the result of a question", () => {
  it("gives the report the method, the effect, the caution and the limit", () => {
    expect(findingText(saved)).toBe(
      [
        "p = 0.012 < 0.05: the means of Café and Té are different.",
        "Mean of Café minus mean of Té: 2.1 (95% interval: 0.3 to 3.9), large.",
        "Method: Welch t-test.",
        "Caution: sufficient rows is not true. The smallest group has 3 rows.",
        "Limit: The result does not show a cause.",
      ].join("\n"),
    );
    // An analysis before stage 18 has only its conclusion.
    expect(findingText({ ...saved, result: { ...saved.result, study: undefined } })).toBe(saved.result.conclusion);
  });

  it("keeps the whiskers of a box near the box", () => {
    expect(box([0, 1, 2, 3, 500])).toEqual([0, 1, 2, 3, 6]);
    expect(box([0, 10, 11, 12, 13])).toEqual([7, 10, 11, 12, 13]);
  });

  it("draws the curve of each group, and the bars that get to the target", () => {
    const curve = chartOf(
      { test: "survival", duration: "months", event: "left", group: "plan" },
      { columns: ["Group", "Time", "Rows at risk", "Without the event", "Lower 95%", "Upper 95%"], rows: [["a", "0", "2", "1", "1", "1"], ["b", "0", "2", "1", "1", "1"], ["a", "3", "1", "0.5", "0.1", "0.9"]] },
      COLORS.light,
    );
    expect((curve?.series as { name: string; data: unknown }[]).map(({ name, data }) => [name, data])).toEqual([["a", [[0, 1], [3, 0.5]]], ["b", [[0, 1]]]]);
    const bars = chartOf({ test: "simulation", date: "d", value: "v", horizon: 3, target: 10 }, { columns: ["From", "To", "Simulations"], rows: [["5", "10", "7"], ["10", "15", "3"]] }, COLORS.light);
    const [{ data }] = bars?.series as { data: { value: number; itemStyle: { color: string } }[] }[];
    expect(data.map((d) => d.itemStyle.color === COLORS.light.series[0])).toEqual([false, true]);
    // A table without the numbers of a box has no chart.
    expect(chartOf(saved.test, saved.result.table, COLORS.light)).toBeNull();
  });
});
