import { describe, expect, it } from "vitest";
import type { Roles } from "../analyze/roles";
import { featuresOf, goalsOf } from "./goals";

const roles: Roles = {
  rows: 891,
  all: ["PassengerId", "Survived", "Pclass", "Sex", "Age", "Fare", "Day"],
  numbers: ["Fare", "Age", "Survived"],
  groups: ["Sex", "Pclass", "Survived"],
  pairs: ["Sex", "Survived"],
  dates: ["Day"],
  period: "day",
  features: ["Survived", "Pclass", "Sex", "Age", "Fare"],
  target: { column: "Survived", task: "classification" },
};

describe("the goals of a table", () => {
  it("puts the answer of the table first, then an amount, the segments and the unusual rows", () => {
    expect(goalsOf(roles).map((g) => [g.task, g.target])).toEqual([
      ["classification", "Survived"],
      ["regression", "Fare"],
      ["segments", ""],
      ["anomalies", ""],
    ]);
  });

  it("gives a goal also without the facts of the columns", () => {
    const goals = goalsOf({ ...roles, numbers: [], groups: [], pairs: [], dates: [], features: [], target: null });
    expect(goals.map((g) => g.target)).toEqual(["PassengerId"]);
    expect(goalsOf({ ...roles, all: [], target: null, features: [], numbers: [], groups: [], pairs: [] })).toEqual([]);
  });

  it("learns from the dates only for a prediction, and never from the target", () => {
    expect(featuresOf(roles, "classification", "Survived", 50)).toEqual(["Pclass", "Sex", "Age", "Fare", "Day"]);
    expect(featuresOf(roles, "segments", "", 50)).toEqual(roles.features);
    expect(featuresOf(roles, "regression", "Fare", 2)).toEqual(["Survived", "Pclass"]);
  });
});
