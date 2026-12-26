import { describe, expect, it } from "vitest";
import { EMPTY_MODEL, type Table } from "../model/doc";
import { questionOf } from "./fields";
import type { ColumnFacts, TableFacts } from "./quickReport";
import { fromTemplate, missing, ROLES, suggest, type Area } from "./templates";

type Column = [name: string, type: string, distinct: number, min: string, max: string];
const make = (list: Column[]): { table: Table; facts: TableFacts } => ({
  table: { id: "t", name: "data", columns: list.map(([name, data_type]) => ({ name, data_type })) },
  facts: { rows: 1000, columns: list.map(([name, type, distinct, min, max]): ColumnFacts => ({ dataset: "t", name, type, distinct, min, max })) },
});
const DATE: Column = ["Order Date", "Date", 700, "2022-01-01", "2024-12-31"];

const TABLES: Record<Area, Column[]> = {
  sales: [["Order ID", "String", 900, "A", "Z"], DATE, ["Customer ID", "String", 300, "A", "Z"], ["Category", "String", 3, "A", "C"], ["Product Name", "String", 200, "A", "Z"], ["Country", "String", 12, "A", "Z"], ["Sales", "Float64", 900, "1", "900"], ["Profit", "Float64", 900, "-50", "300"], ["Quantity", "Int64", 9, "1", "9"]],
  finance: [["Fecha", "Date", 700, "2022-01-01", "2024-12-31"], ["Tipo", "String", 2, "Gasto", "Ingreso"], ["Categoría", "String", 9, "A", "Z"], ["Monto", "Float64", 900, "1", "9000"], ["Presupuesto", "Float64", 50, "1", "9000"]],
  marketing: [["date", "Date", 90, "2024-01-01", "2024-03-31"], ["channel", "String", 4, "A", "D"], ["campaign_name", "String", 20, "A", "Z"], ["spend", "Float64", 900, "1", "900"], ["impressions", "Int64", 900, "1", "90000"], ["clicks", "Int64", 500, "1", "900"], ["conversions", "Int64", 50, "0", "50"], ["revenue", "Float64", 900, "0", "9000"]],
  operations: [DATE, ["Promised Date", "Date", 700, "2022-01-05", "2025-01-09"], ["Delivery Date", "Date", 700, "2022-01-04", "2025-01-09"], ["Machine", "String", 5, "A", "E"], ["Units", "Int64", 90, "1", "100"], ["Defects", "Int64", 9, "0", "9"], ["Status", "String", 4, "A", "D"]],
  people: [["EmployeeNumber", "Int64", 1000, "1", "2000"], ["Attrition", "String", 2, "No", "Yes"], ["Department", "String", 3, "A", "C"], ["JobRole", "String", 9, "A", "Z"], ["MonthlyIncome", "Int64", 900, "1000", "20000"], ["Age", "Int64", 43, "18", "60"], ["Gender", "String", 2, "Female", "Male"], ["JobSatisfaction", "Int64", 4, "1", "4"]],
};
const areas = Object.keys(ROLES) as Area[];

describe("the templates", () => {
  it("finds the columns of each area", () => {
    const found = (area: Area) => {
      const { table, facts } = make(TABLES[area]);
      return Object.fromEntries(Object.entries(suggest(area, table, facts)).map(([key, c]) => [key, c?.name]));
    };
    expect(found("sales")).toEqual({ amount: "Sales", profit: "Profit", quantity: "Quantity", date: "Order Date", order: "Order ID", customer: "Customer ID", category: "Category", product: "Product Name", place: "Country" });
    expect(found("finance")).toEqual({ amount: "Monto", type: "Tipo", budget: "Presupuesto", date: "Fecha", category: "Categoría" });
    expect(found("marketing")).toMatchObject({ cost: "spend", impressions: "impressions", clicks: "clicks", conversions: "conversions", revenue: "revenue", channel: "channel", campaign: "campaign_name" });
    expect(found("operations")).toMatchObject({ quantity: "Units", defects: "Defects", due: "Promised Date", done: "Delivery Date", date: "Order Date", line: "Machine", status: "Status" });
    expect(found("people")).toMatchObject({ person: "EmployeeNumber", left: "Attrition", salary: "MonthlyIncome", age: "Age", score: "JobSatisfaction", unit: "Department", job: "JobRole", gender: "Gender" });
  });

  it.each(areas)("makes complete pages for %s: each visual has its fields, stays on the page and covers no other", (area) => {
    const { table, facts } = make(TABLES[area]);
    const roles = suggest(area, table, facts);
    expect(missing(area, roles)).toBeNull();
    const { pages, measures } = fromTemplate(area, roles, table, facts, EMPTY_MODEL, [table]);
    expect(pages).toHaveLength(2);
    const names = new Set(measures.map((m) => m.name));
    expect(names.size).toBe(measures.length);
    for (const page of pages) {
      for (const [i, v] of page.visuals.entries()) {
        expect(v.x >= 0 && v.y >= 0 && v.x + v.w <= page.width && v.y + v.h <= page.height, `${v.kind} at ${v.x}, ${v.y}`).toBe(true);
        for (const o of page.visuals.slice(i + 1)) expect(v.x + v.w <= o.x || o.x + o.w <= v.x || v.y + v.h <= o.y || o.y + o.h <= v.y, `${v.kind} covers ${o.kind}`).toBe(true);
        if (!["text", "slicer", "histogram"].includes(v.kind)) expect(questionOf(v, []), v.kind).not.toBeNull();
        for (const f of Object.values(v.wells).flatMap((l) => l ?? [])) expect(f.measure ? names.has(f.column) : table.columns.some((c) => c.name === f.column), f.column).toBe(true);
      }
    }
  });

  it("tells what a table does not have, and works with the minimum", () => {
    const { table, facts } = make([["name", "String", 900, "A", "Z"], ["price", "Float64", 900, "1", "9"]]);
    for (const area of areas) expect(missing(area, suggest(area, table, facts)), area).not.toBeNull();
    const { pages } = fromTemplate("sales", { amount: facts.columns[1] }, table, facts, EMPTY_MODEL, [table]);
    expect(pages[0].visuals.map((v) => v.kind)).toEqual(["text", "card", "card", "card"]);
  });

  it("knows which answer is an income, and which one is a person who left", () => {
    const formulas = (area: Area, columns: Column[]) => {
      const { table, facts } = make(columns);
      return Object.fromEntries(fromTemplate(area, suggest(area, table, facts), table, facts, EMPTY_MODEL, [table]).measures.map((m) => [m.name, m.formula]));
    };
    expect(formulas("finance", TABLES.finance)["Total income"]).toBe(`CALCULATE(SUM('data'[Monto]), 'data'[Tipo] = "Ingreso")`);
    expect(formulas("finance", TABLES.finance)["Total expenses"]).toBe(`ABS(CALCULATE(SUM('data'[Monto]), 'data'[Tipo] = "Gasto"))`);
    expect(formulas("people", TABLES.people)["People who left"]).toBe(`CALCULATE(COUNTROWS(), 'data'[Attrition] = "Yes")`);
    expect(formulas("people", [["Active", "Boolean", 2, "false", "true"], ["Department", "String", 3, "A", "C"]])["People who left"]).toBe("CALCULATE(COUNTROWS(), 'data'[Active] = FALSE())");
  });
});
