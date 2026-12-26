import { describe, expect, it } from "vitest";
import type { Table } from "../model/doc";
import { emptyReport } from "../report/doc";
import { addFinding, FINDINGS } from "../report/edit";
import type { ColumnFacts, TableFacts } from "../report/quickReport";
import { rolesOf, taskOf } from "./roles";

const column = (name: string, type: string, distinct: number, min: string | number = 0, max: string | number = 9): ColumnFacts => ({ dataset: "t", name, type, distinct, min, max });

function table(facts: TableFacts): Table {
  return { id: "t", name: "t", columns: facts.columns.map((c) => ({ name: c.name, data_type: c.type })) } as Table;
}

describe("the columns that the tools suggest", () => {
  it("finds the target, the groups and the features of a table with people", () => {
    const facts = {
      rows: 891,
      columns: [
        column("PassengerId", "Int64", 891),
        column("Survived", "Int64", 2, 0, 1),
        column("Pclass", "Int64", 3),
        column("Name", "String", 891),
        column("Sex", "String", 2),
        column("Age", "Float64", 88),
        column("Fare", "Float64", 248),
      ],
    };
    const roles = rolesOf(table(facts), facts);
    expect(roles.target).toEqual({ column: "Survived", task: "classification" });
    expect(roles.numbers).toContain("Fare");
    expect(roles.numbers).not.toContain("PassengerId");
    expect(roles.pairs).toEqual(expect.arrayContaining(["Survived", "Sex"]));
    // A key and a text that is different in each row explain nothing.
    expect(roles.features).toEqual(["Survived", "Pclass", "Sex", "Age", "Fare"]);
    expect(taskOf(roles, "Fare")).toBe("regression");
    expect(taskOf(roles, "Sex")).toBe("classification");
  });

  it("does not learn from the answers of an old model, and puts the names of persons last", () => {
    const facts = {
      rows: 900,
      columns: [
        column("Nombre", "String", 12),
        column("Plan", "String", 3),
        column("Edad", "Float64", 60),
        column("Gasto mensual", "Float64", 700),
        column("prediction", "String", 2),
        column("prediction_confidence", "Float64", 800),
      ],
    };
    const roles = rolesOf(table(facts), facts);
    expect(roles.features).toEqual(["Nombre", "Plan", "Edad", "Gasto mensual"]);
    expect(roles.numbers).toEqual(["Gasto mensual", "Edad"]);
    expect(roles.target).toEqual({ column: "Gasto mensual", task: "regression" });
    expect(roles.groups[0]).toBe("Plan");
  });

  it("suggests no columns without facts", () => {
    const facts = { rows: 0, columns: [column("a", "String", 0)] };
    expect(rolesOf(table(facts), null)).toMatchObject({ all: ["a"], numbers: [], target: null });
  });
});

describe("the findings of the report", () => {
  it("adds each result to one page, without an overlap", () => {
    const doc = addFinding(addFinding(emptyReport(), "A", "One."), "B", "Two.");
    expect(doc.pages.map((p) => p.name)).toEqual(["Page 1", FINDINGS]);
    const [a, b] = doc.pages[1].visuals;
    expect([a.title, b.title, b.text]).toEqual(["A", "B", "Two."]);
    expect(a.x + a.w <= b.x || a.y + a.h <= b.y).toBe(true);
  });
});
