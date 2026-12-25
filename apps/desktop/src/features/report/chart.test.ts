import { describe, expect, it } from "vitest";
import { fillPeriods, intervals, makeChart, roundUp, trend, whiskers } from "./chartOption";
import type { Field, Visual } from "./doc";
import { addField, convert, defaultWell, newVisual, questionOf } from "./fields";
import { AUTO, formatGroup, formatNumber } from "./format";
import type { Cell } from "./query";
import { calculate, shape } from "./shape";

const tables = [
  {
    id: "o",
    name: "Orders",
    columns: [
      { name: "date", data_type: "Date" },
      { name: "region", data_type: "String" },
      { name: "sales", data_type: "Float64" },
      { name: "order_id", data_type: "Int64" },
    ],
  },
];
const field = (column: string): Field => ({ dataset: "o", column });
const sales: Field = { ...field("sales"), fn: "sum" };

function chart(visual: Visual, rows: Cell[][], groups: Field[], values = [sales]) {
  return makeChart({ visual, rows, groups, values, formats: values.map(() => AUTO), theme: "light", selected: null });
}

describe("the fields of a visual", () => {
  it("go to the best well with a summary or a date part", () => {
    let visual = newVisual("line", 0, 0);
    for (const name of ["sales", "date", "region"]) {
      const well = defaultWell(visual, field(name), tables);
      if (well) visual = addField(visual, well, field(name), tables);
    }
    expect(visual.wells).toEqual({ values: [sales], axis: [{ ...field("date"), part: "month" }], legend: [field("region")] });
    // An identifier is not a number to add.
    expect(addField(newVisual("card", 0, 0), "values", field("order_id"), tables).wells.values?.[0].fn).toBe("distinct");
  });

  it("stay when the user changes the kind of the visual", () => {
    const line = { ...newVisual("line", 0, 0), wells: { axis: [{ ...field("date"), part: "year" as const }], values: [sales] } };
    expect(convert(line, "column", tables).wells).toEqual(line.wells);
    expect(convert(line, "card", tables).wells).toEqual({ values: [sales] });
    expect(questionOf(convert(line, "table", tables), [])?.values).toEqual([sales]);
  });
});

describe("shape", () => {
  const visual = newVisual("column", 0, 0);
  const answer = { rows: [["a", 1], ["b", 3], ["c", 2]] as Cell[][], types: ["String", "Float64"], truncated: false };
  it("sorts categories on the value and keeps the largest groups", () => {
    expect(shape(answer, visual, [field("region")], [sales]).map((r) => r[0])).toEqual(["b", "c", "a"]);
    const top = { id: "f", field: field("region"), mode: "top" as const, values: [], condition: "equals" as const, value: "", value2: "", count: 2 };
    expect(shape(answer, { ...visual, filters: [top] }, [field("region")], [sales])).toHaveLength(2);
  });

  it("does the quick calculations", () => {
    const rows: Cell[][] = [["a", 1], ["b", 3]];
    const values = (calc: NonNullable<Field["calc"]>) => calculate(rows, 1, calc, null).map((r) => r[1]);
    expect(values("percent")).toEqual([0.25, 0.75]);
    expect(values("running")).toEqual([1, 4]);
    expect(values("growth")).toEqual([null, 2]);
    expect(values("rank")).toEqual([2, 1]);
  });
});

describe("makeChart", () => {
  it("makes one series for each legend value and folds the small ones", () => {
    const visual = { ...newVisual("column", 0, 0), wells: { axis: [field("date")], legend: [field("region")], values: [sales] } };
    const rows: Cell[][] = Array.from({ length: 10 }, (_, i) => ["x", `r${i}`, 10 - i]);
    const { option, note, pick } = chart(visual, rows, [field("date"), field("region")]);
    const series = option.series as { name: string; data: number[] }[];
    expect(series).toHaveLength(8);
    expect(series[7]).toMatchObject({ name: "Other", data: [3 + 2 + 1] });
    expect(note).toBe("Other has 3 groups.");
    expect(pick(0, 0)).toEqual(["x", "r0"]);
    expect(pick(7, 0)).toBeNull();
  });

  it("gives a line with another scale its own plot", () => {
    const rate: Field = { ...field("sales"), fn: "mean" };
    const visual = { ...newVisual("combo", 0, 0), wells: { axis: [field("region")], values: [sales], line: [rate] } };
    const far = chart(visual, [["a", 1000, 0.5]], [field("region")], [sales, rate]).option;
    expect(far.yAxis).toHaveLength(2);
    expect((far.series as { yAxisIndex?: number }[])[1].yAxisIndex).toBe(1);
    expect(chart(visual, [["a", 10, 8]], [field("region")], [sales, rate]).option.yAxis).toMatchObject({ type: "value" });
  });

  it("shows the goal in the axis", () => {
    const visual = { ...newVisual("column", 0, 0), wells: { axis: [field("region")], values: [sales] }, options: { goal: 200 } };
    const { option } = chart(visual, [["a", 100]], [field("region")]);
    expect(option.yAxis).toMatchObject({ max: 250 });
  });
});

it("fills the months without rows", () => {
  expect(fillPeriods(["2026-01-01", "2026-04-01"], "month")).toEqual(["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"]);
  expect(fillPeriods(["a", "b"], "month")).toEqual(["a", "b"]);
});

it("finds a line and a round end of an axis", () => {
  expect(trend([[0, 1], [1, 3], [2, 5]])).toEqual({ slope: 2, start: 1 });
  expect([0.7, 101, 2600].map(roundUp)).toEqual([0.8, 120, 3000]);
  expect(intervals(1.5, 9600, 20)).toEqual({ start: 0, width: 500, count: 20 });
  expect(intervals(5, 5, 20)).toEqual({ start: 5, width: 1, count: 1 });
  expect(whiskers([-900, 10, 15, 20, 24])).toEqual([-5, 10, 15, 20, 24]);
});

it("writes numbers and groups for a reader", () => {
  const text = (value: number, format: Partial<typeof AUTO> = {}) => formatNumber(value, { ...AUTO, ...format });
  expect([text(1234567), text(0.123456), text(1234567, { short: true }), text(0.256, { style: "percent" })]).toEqual(["1,234,567", "0.12", "1.2M", "25.6%"]);
  expect(text(-1500, { style: "currency" })).toBe("-$1,500");
  expect([formatGroup("2026-05-01", "month"), formatGroup("2026-05-01", "quarter"), formatGroup(3, "weekday"), formatGroup(null)]).toEqual(["May 2026", "Q2 2026", "Wed", "(Blank)"]);
});
