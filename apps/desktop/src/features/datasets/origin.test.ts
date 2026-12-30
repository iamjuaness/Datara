import { describe, expect, it } from "vitest";
import { EMPTY_MODEL, type ModelDoc, type Table } from "../model/doc";
import { emptyReport } from "../report/doc";
import { newVisual } from "../report/fields";
import type { Step } from "./api";
import { leaksOf, originOf, usesOf } from "./origin";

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

describe("the origin of a column of the preparation steps", () => {
  it("includes the groups and the new columns", () => {
    const fill: Step = { op: "fill_null", column: "weight", strategy: "mean", by: ["sex"], bands: [{ column: "age", edges: ["18"] }], flag: "filled" };
    expect(originOf([fill], "weight").columns.sort()).toEqual(["age", "sex", "weight"]);
    expect(originOf([fill], "filled").steps).toEqual([fill]);
    const of = (step: Step, column: string) => originOf([step], column).columns.sort();
    expect(of({ op: "pivot", rows: ["city"], column: "month", values: ["Jan"], value: "sales", function: "sum" }, "Jan")).toEqual(["month", "sales"]);
    expect(of({ op: "window", name: "w", function: "lag", column: "n", by: ["g"], order_by: "day" }, "w")).toEqual(["day", "g", "n"]);
    expect(of({ op: "encode", column: "city", how: "one_hot", values: ["Cali"] }, "city_Cali")).toEqual(["city"]);
    expect(of({ op: "bin", column: "age", name: "ages", method: "width", count: 3 }, "ages")).toEqual(["age"]);
    expect(of({ op: "remove_outliers", column: "n", action: "flag" }, "n_outlier")).toEqual(["n"]);
    // A step that removes rows does not change the values.
    expect(originOf([{ op: "remove_outliers", column: "n" }], "n").steps).toEqual([]);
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

it("finds the columns that give the answer to a model", () => {
  const recipe: Step[] = [
    { op: "window", name: "running", function: "running_total", column: "ingreso" },
    { op: "rename", from: "ingreso", to: "income" },
    { op: "add_column", name: "double", formula: "[running] * 2" },
    { op: "fill_null", column: "income", strategy: "mean", value: null },
    { op: "add_column", name: "total", formula: "[price] * [quantity]" },
    { op: "split", column: "full", separator: " ", parts: 2 },
  ];
  const all = ["running", "double", "total", "price", "city", "full_1", "full_2"];
  expect(leaksOf(recipe, "income", all)).toEqual({ fromTarget: ["running", "double"], ofTarget: [] });
  expect(leaksOf(recipe, "total", all)).toEqual({ fromTarget: [], ofTarget: ["price"] });
  // Two parts of one text do not come from each other.
  expect(leaksOf(recipe, "full_1", all)).toEqual({ fromTarget: [], ofTarget: [] });
});
