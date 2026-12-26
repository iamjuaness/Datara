import { describe, expect, it } from "vitest";
import { EMPTY_MODEL, references, renameMeasure, renameTable, type ModelDoc } from "../model/doc";
import type { Field, Filter } from "./doc";
import { compile, merge, QueryError, type Model } from "./query";

const orders = {
  id: "o",
  name: "Orders",
  columns: [
    { name: "date", data_type: "Date" },
    { name: "customer", data_type: "Int64" },
    { name: "sales", data_type: "Float64" },
  ],
};
const customers = {
  id: "c",
  name: "Customers",
  columns: [
    { name: "id", data_type: "Int64" },
    { name: "region", data_type: "String" },
  ],
};
const goals = { id: "g", name: "Goals", columns: [{ name: "region", data_type: "String" }] };
const doc: ModelDoc = {
  ...EMPTY_MODEL,
  relationships: [{ id: "1", from: "o", fromColumn: "customer", to: "c", toColumn: "id" }],
  measures: [
    { name: "Total", formula: "SUM([sales])", dataset: "o" },
    { name: "Per customer", formula: "DIVIDE([Total], DISTINCTCOUNT(Customers[id]))", dataset: "o" },
    { name: "Regions", formula: "DISTINCTCOUNT([region])", dataset: "c" },
  ],
};
const model: Model = { tables: [orders, customers, goals], model: doc };

const region: Field = { dataset: "c", column: "region" };
const sales: Field = { dataset: "o", column: "sales", fn: "sum" };
const filter = (field: Field, values: string[]): Filter => ({
  id: "f",
  field,
  mode: "list",
  values,
  condition: "equals",
  value: "",
  value2: "",
  count: 10,
});
const join = {
  op: "join",
  dataset_id: "c",
  version_id: null,
  how: "left",
  on: [{ left: "customer", right: "id" }],
  prefix: "Customers.",
};

describe("compile", () => {
  it("joins the related table of a group and filters before the aggregate", () => {
    const [query] = compile({ groups: [region], values: [sales], filters: [filter(region, ["EU"])] }, model);
    expect(query.dataset).toBe("o");
    expect(query.steps).toEqual([
      join,
      { op: "filter", column: "Customers.region", condition: "in", values: ["EU"] },
      { op: "aggregate", by: ["Customers.region"], aggregations: [{ function: "sum", column: "sales" }] },
      { op: "select", columns: ["Customers.region", "sales_sum"] },
    ]);
  });

  it("groups by a part of a date", () => {
    const month: Field = { dataset: "o", column: "date", part: "month" };
    const [query] = compile({ groups: [month], values: [sales], filters: [] }, model);
    expect(query.steps[0]).toEqual({ op: "add_column", name: "date (Month)", formula: "STARTOFMONTH([date])" });
  });

  it("sends a measure with the measures and the tables that it uses", () => {
    const value: Field = { dataset: "o", column: "Per customer", measure: true };
    const [query] = compile({ groups: [], values: [value], filters: [] }, model);
    expect(query.steps[0]).toEqual(join);
    expect(query.steps[1]).toMatchObject({
      aggregations: [{ function: "measure", column: "Per customer" }],
      measures: [{ name: "Per customer" }, { name: "Total", formula: "SUM([sales])" }],
    });
  });

  it("reads the column of a table and not a measure of a table without a relationship with the same name", () => {
    const measures = [...doc.measures, { name: "Sales", formula: "SUM('Goals'[goal])", dataset: "g" }, { name: "Twice", formula: "SUM([sales]) * 2", dataset: "o" }];
    const value: Field = { dataset: "o", column: "Twice", measure: true };
    const [query] = compile({ groups: [], values: [value], filters: [] }, { ...model, model: { ...doc, measures } });
    expect(query.steps[0]).toMatchObject({ op: "aggregate", measures: [{ name: "Twice" }] });
    // A related table can have the measure, and the engine reads the right one from its place in the formula.
    const total = { name: "Region", formula: "COUNTROWS()", dataset: "c" };
    const each: Field = { dataset: "c", column: "Each", measure: true };
    const [related] = compile({ groups: [], values: [each], filters: [] }, { ...model, model: { ...doc, measures: [total, { name: "Each", formula: "DISTINCTCOUNT([region]) / [Region]", dataset: "c" }] } });
    expect(related.steps[0]).toMatchObject({ op: "aggregate", measures: [{ name: "Each" }, { name: "Region" }] });
  });

  it("makes one query for each table with values and merges the rows by group", () => {
    const question = {
      groups: [region],
      values: [sales, { dataset: "c", column: "Regions", measure: true }],
      filters: [],
    };
    const queries = compile(question, model);
    expect(queries.map((q) => [q.dataset, q.values])).toEqual([
      ["o", [0]],
      ["c", [1]],
    ]);
    const answer = merge(question, queries, [
      {
        columns: [
          { name: "Customers.region", data_type: "String" },
          { name: "sales_sum", data_type: "Float64" },
        ],
        rows: [["EU", "10.5"]],
        total_rows: 1,
      },
      {
        columns: [
          { name: "region", data_type: "String" },
          { name: "Regions", data_type: "Int64" },
        ],
        rows: [
          ["US", "1"],
          ["EU", "1"],
        ],
        total_rows: 2,
      },
    ]);
    expect(answer.rows).toEqual([
      ["EU", 10.5, 1],
      ["US", null, 1],
    ]);
  });

  it("skips a filter without a relationship and refuses such a group", () => {
    const other: Field = { dataset: "g", column: "region" };
    const [query] = compile({ groups: [], values: [sales], filters: [filter(other, ["EU"])] }, model);
    expect(query.steps).toHaveLength(2);
    expect(() => compile({ groups: [other], values: [sales], filters: [] }, model)).toThrow(QueryError);
  });
});

describe("the names in formulas", () => {
  it("are found outside texts and comments", () => {
    expect(references(`SUM('My table'[a]) + [b]]c] & "[no]" // [no]`).map((r) => [r.table, r.name])).toEqual([
      ["My table", "a"],
      [null, "b]c"],
    ]);
  });

  it("change with the measure and with the table", () => {
    expect(renameMeasure(doc, "Total", "All sales").measures[1].formula).toContain("DIVIDE([All sales],");
    expect(renameTable(doc, "Customers", "Clients").measures[1].formula).toContain("DISTINCTCOUNT('Clients'[id])");
  });
});
