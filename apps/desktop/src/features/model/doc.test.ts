import { expect, it } from "vitest";
import { homeOf, namedTables } from "./doc";

it("puts a new measure in the table that its formula reads", () => {
  const table = (id: string, names: string[]) => ({ id, name: id, columns: names.map((name) => ({ name, data_type: "Float64" })) });
  const tables = [table("customers", ["id", "age"]), table("orders", ["id", "Sales"])];
  expect(homeOf("SUM(orders[Sales])", tables, "customers")).toBe("orders");
  expect(homeOf("SUM('Orders'[Sales])", tables, "customers")).toBe("orders");
  expect(homeOf("SUM([sales]) / [Total]", tables, "customers")).toBe("orders");
  expect(homeOf("MAX([id])", tables, "customers")).toBe("customers");
  expect(homeOf("[Total] * 2", tables, "customers")).toBe("customers");
  expect(homeOf("COUNTROWS(orders)", tables, "customers")).toBe("orders");
  // The column without a table name decides, because it is not in the other table.
  expect(homeOf("DIVIDE(SUM([Sales]), MAX(customers[age]))", tables, "orders")).toBe("orders");
});

it("finds the tables that a formula names", () => {
  const tables = ["Sales", "Sales (2)", "Goals"].map((name) => ({ id: name, name, columns: [] }));
  const names = (formula: string) => namedTables(formula, tables).map((t) => t.name);
  expect(names("COUNTROWS('Sales (2)') / SUM(Goals[x])")).toEqual(["Goals", "Sales (2)"]);
  expect(names('SUMX(sales, [x]) & "(Goals)"')).toEqual(["Sales"]);
  expect(names("SUM([Goals])")).toEqual([]);
});
