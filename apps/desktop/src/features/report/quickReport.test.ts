import { describe, expect, it } from "vitest";
import { EMPTY_MODEL, type Table } from "../model/doc";
import { reportSchema } from "./doc";
import { datesOf, fieldLabel, groupsOf, periodOf, quickReport, suggestGoal, valuesOf, withMeasures, type TableFacts } from "./quickReport";

type Column = [name: string, type: string, distinct: number, min: string | number, max: string | number];

function make(rows: number, columns: Column[]): { table: Table; facts: TableFacts } {
  return {
    table: { id: "t", name: "store", columns: columns.map(([name, data_type]) => ({ name, data_type })) },
    facts: { rows, columns: columns.map(([name, type, distinct, min, max]) => ({ dataset: "t", name, type, distinct, min, max })) },
  };
}

const store = make(12_000, [
  ["Order ID", "String", 12_000, "a", "z"],
  ["Order Date", "Date", 1000, "2023-01-01", "2025-12-30"],
  ["Region", "String", 4, "Coast", "West"],
  ["City", "String", 40, "Armenia", "Tunja"],
  ["Quantity", "Int64", 9, 1, 9],
  ["Unit price", "Int64", 8, 10, 90],
  ["Discount", "Float64", 5, 0, 0.4],
  ["Sales", "Float64", 9000, 1, 9600],
]);
const titanic = make(891, [
  ["PassengerId", "Int64", 891, 1, 891],
  ["Survived", "Int64", 2, 0, 1],
  ["Pclass", "Int64", 3, 1, 3],
  ["Sex", "String", 2, "female", "male"],
  ["Age", "Float64", 88, 0.4, 80],
]);

describe("the suggestions of the quick report", () => {
  it("finds the value, the date and the groups of a table", () => {
    expect(valuesOf(store.table, store.facts)).toEqual([
      { fn: "sum", column: "Sales" },
      { fn: "sum", column: "Quantity" },
      { fn: "mean", column: "Discount" },
      { fn: "mean", column: "Unit price" },
      { fn: "count", column: null },
    ]);
    expect(datesOf(store.table, store.facts)).toEqual(["Order Date"]);
    expect(groupsOf(store.facts, { fn: "sum", column: "Sales" }).map((c) => c.name)).toEqual(["Region", "Quantity"]);
    expect(periodOf(store.facts, "t", "Order Date")).toBe("month");
    expect(valuesOf(titanic.table, titanic.facts)[0]).toEqual({ fn: "share", column: "Survived" });
    expect(groupsOf(titanic.facts, { fn: "share", column: "Survived" }).map((c) => c.name)).toEqual(["Pclass", "Sex"]);
  });

  it("suggests a goal that is 10% better than the mean", () => {
    expect(suggestGoal([100, 300], false)).toBe(220);
    expect(suggestGoal([100, 300], true)).toBe(180);
    expect(suggestGoal([], false)).toBe(0);
  });
});

describe("the quick report", () => {
  it("makes a total with a goal for each month", () => {
    const choice = { table: store.table, value: { fn: "sum", column: "Sales" } as const, date: "Order Date", groups: [{ dataset: "t", column: "Region" }], goal: 270_000, lowerIsBetter: false };
    const { pages, measures } = quickReport(choice, store.facts, EMPTY_MODEL);
    expect(pages.map((p) => p.name)).toEqual(["Overview", "Goals", "Details"]);
    expect(measures.map((m) => [m.name, m.formula])).toEqual([
      ["Sales goal", "270000 * (DATEDIFF(MIN([Order Date]), MAX([Order Date]), MONTH) + 1)"],
      ["Sales progress", "DIVIDE(SUM([Sales]), [Sales goal])"],
    ]);
    expect(reportSchema.safeParse({ version: 1, pages }).success).toBe(true);
    for (const page of pages) {
      for (const [i, a] of page.visuals.entries()) {
        expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= page.width && a.y + a.h <= page.height).toBe(true);
        // No visual covers another one.
        for (const b of page.visuals.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
      }
    }

    // A second report with another goal does not change the first goal.
    const second = quickReport({ ...choice, goal: 300_000 }, store.facts, withMeasures(EMPTY_MODEL, measures));
    expect(second.measures.map((m) => m.name)).toEqual(["Sales goal 2", "Sales progress 2"]);
    expect(quickReport(choice, store.facts, withMeasures(EMPTY_MODEL, measures)).measures).toEqual(measures);
  });

  it("explains the part of the rows with an answer, without dates", () => {
    const value = { fn: "share", column: "Survived" } as const;
    const { pages, measures } = quickReport({ table: titanic.table, value, date: null, groups: [{ dataset: "t", column: "Sex" }], goal: 0.42, lowerIsBetter: false }, titanic.facts, EMPTY_MODEL);
    expect(pages.map((p) => p.name)).toEqual(["Overview", "Details"]);
    expect(measures.map((m) => m.formula)).toEqual(["AVERAGE([Survived])", "0.42", "DIVIDE(AVERAGE([Survived]), [Survived rate goal])"]);
    const churn = make(100, [["Churn", "String", 2, "No", "Yes"]]);
    const yes = quickReport({ table: churn.table, value: { fn: "share", column: "Churn" }, date: null, groups: [], goal: 0.2, lowerIsBetter: true }, churn.facts, EMPTY_MODEL);
    expect(yes.measures[0].formula).toBe('DIVIDE(CALCULATE(COUNTROWS(), [Churn] = "Yes"), COUNTROWS())');
  });
});

it("adds the table to a column name that two tables have", () => {
  const all = [{ dataset: "s", column: "segment" }, { dataset: "c", column: "segment" }, { dataset: "s", column: "region" }];
  const tables = [{ id: "s", name: "sales" }, { id: "c", name: "clients" }];
  expect(all.map((f) => fieldLabel(f, all, tables))).toEqual(["segment (sales)", "segment (clients)", "region"]);
});
