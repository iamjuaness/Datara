import { expect, it } from "vitest";
import { homeOf } from "./doc";

it("puts a new measure in the table that its formula reads", () => {
  const table = (id: string, names: string[]) => ({ id, name: id, columns: names.map((name) => ({ name, data_type: "Float64" })) });
  const tables = [table("customers", ["id", "age"]), table("orders", ["id", "Sales"])];
  expect(homeOf("SUM(orders[Sales])", tables, "customers")).toBe("orders");
  expect(homeOf("SUM('Orders'[Sales])", tables, "customers")).toBe("orders");
  expect(homeOf("SUM([sales]) / [Total]", tables, "customers")).toBe("orders");
  expect(homeOf("MAX([id])", tables, "customers")).toBe("customers");
  expect(homeOf("[Total] * 2", tables, "customers")).toBe("customers");
});
