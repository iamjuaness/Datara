import { expect, it } from "vitest";
import { detect, type Facts } from "./detect";
import { EMPTY_MODEL, type Table } from "./doc";

const table = (id: string, name: string, columns: Record<string, string>): Table => ({
  id,
  name,
  columns: Object.entries(columns).map(([column, data_type]) => ({ name: column, data_type })),
});
const orders = table("o", "orders", { order_id: "Int64", customer_id: "Int64", region: "String", amount: "Float64" });
const customers = table("c", "customers", { id: "Int64", name: "String" });
const goals = table("g", "goals", { Region: "String", amount: "Float64" });
const unique = ["o.order_id", "c.id", "g.Region"];
const facts: Facts = {
  isUnique: async (dataset, column) => unique.includes(`${dataset}.${column}`),
  matches: async () => 1,
};

it("finds the key columns and puts the many side first", async () => {
  expect(await detect([customers, goals, orders], EMPTY_MODEL, facts)).toEqual([
    { from: "o", fromColumn: "customer_id", to: "c", toColumn: "id" },
    { from: "o", fromColumn: "region", to: "g", toColumn: "Region" },
  ]);
});

it("skips the tables with a relationship and the columns without equal values", async () => {
  const relationships = [{ id: "1", from: "o", fromColumn: "customer_id", to: "c", toColumn: "id" }];
  const model = { ...EMPTY_MODEL, relationships };
  expect(await detect([customers, orders], model, facts)).toEqual([]);
  expect(await detect([customers, orders], EMPTY_MODEL, { ...facts, matches: async () => 0.1 })).toEqual([]);
});
