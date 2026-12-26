import { describe, expect, it } from "vitest";
import { EMPTY_MODEL, type ModelDoc, type Table } from "../model/doc";
import { emptyReport } from "../report/doc";
import { newVisual } from "../report/fields";
import type { Step } from "./api";
import { originOf, usesOf } from "./origin";

const steps: Step[] = [
  { op: "trim", column: "name" },
  { op: "rename", from: "amt", to: "amount" },
  { op: "filter", column: "amount", condition: "greater", value: "0" },
  { op: "fill_null", column: "amount", strategy: "mean", value: null },
  { op: "add_column", name: "total", formula: "[amount] * 'Rates'[rate]" },
  { op: "split", column: "name", separator: " ", parts: 2, names: ["first", "last"], remove: true },
];

describe("the origin of a column", () => {
  it("follows the names and the calculations back to the source", () => {
    const total = originOf(steps, "total");
    expect(total.columns).toEqual(["amt", "rate"]);
    // A filter changes the rows, not the values.
    expect(total.steps.map((s) => s.op)).toEqual(["rename", "fill_null", "add_column"]);
    expect(originOf(steps, "last")).toMatchObject({ columns: ["name"], steps: [{ op: "trim" }, { op: "split" }] });
    expect(originOf(steps, "date")).toEqual({ columns: ["date"], steps: [] });
  });

  it("starts at a query and at a summary without a column", () => {
    const query: Step = { op: "sql", query: "SELECT 1 AS total FROM data", tables: [] };
    expect(originOf([steps[0], query, { op: "trim", column: "total" }], "total")).toEqual({ columns: [], steps: [query, { op: "trim", column: "total" }] });
    const group: Step = { op: "aggregate", by: ["name"], aggregations: [{ function: "count", column: null }, { function: "sum", column: "amt" }] };
    expect(originOf([group], "amt_sum").columns).toEqual(["amt"]);
    expect(originOf([steps[0], group], "name").steps).toEqual([steps[0]]);
  });
});

describe("the uses of a column", () => {
  it("finds the measures, the charts and the relationships", () => {
    const table: Table = { id: "a", name: "Sales", columns: [{ name: "amount", data_type: "Float64" }] };
    const model: ModelDoc = {
      ...EMPTY_MODEL,
      measures: [
        { name: "Total", formula: "SUM([amount])", dataset: "a" },
        { name: "Tax", formula: "[Total] * 0.19", dataset: "a" },
        { name: "Other", formula: "SUM('Costs'[amount])", dataset: "a" },
      ],
      relationships: [{ id: "r", from: "a", fromColumn: "city", to: "b", toColumn: "id" }],
    };
    const report = emptyReport();
    const card = { ...newVisual("card", 0, 0), title: "Taxes", wells: { values: [{ dataset: "a", column: "Tax", measure: true }] } };
    const other = { ...newVisual("card", 0, 0), title: "Others", wells: { values: [{ dataset: "a", column: "Other", measure: true }] } };
    report.pages[0].visuals = [card, other];
    const uses = (column: string) => usesOf(table, column, model, report, () => "Cities");
    expect(uses("amount")).toEqual(["Measure Total", "Taxes (Page 1)"]);
    expect(uses("city")).toEqual(["Relationship with Cities"]);
    expect(uses("date")).toEqual([]);
  });
});
