import { describe, expect, it } from "vitest";
import type { Roles } from "../analyze/roles";
import { answersOf, FIELDS, testOf, type Field } from "./fields";
import { findQuestions, QUESTIONS, sampleSizeOfMeans, type Kind } from "./questions";

const roles: Roles = {
  rows: 100,
  all: ["order_id", "day", "sales", "units", "price", "city", "paid", "late"],
  numbers: ["sales", "units", "price"],
  groups: ["city", "paid", "late"],
  pairs: ["paid", "late"],
  dates: ["day"],
  period: "month",
  features: ["units", "price", "city", "paid", "late"],
  target: null,
};
const ask = (kind: Kind, own = {}) => {
  const fields = FIELDS[kind] as Field[];
  return testOf(kind, fields, answersOf(fields, own, roles), roles);
};

describe("the inputs of a question", () => {
  it("suggest a correct test for each question", () => {
    const tests = Object.fromEntries((Object.keys(FIELDS) as Kind[]).map((kind) => [kind, ask(kind)]));
    expect(Object.values(tests).filter((test) => typeof test === "string")).toEqual([]);
    expect(tests.forecast).toMatchObject({ date: "day", value: "sales", period: "month", horizon: 12, level: 95, season: null, models: [], group: null });
    expect(tests.two_factors).toEqual({ test: "two_factors", column: "sales", first: "city", second: "paid", method: "auto" });
    expect(tests.difference).toEqual({ test: "difference", value: "sales", treated: "paid", after: "late", unit: null, date: "day" });
    expect(tests.rules).toEqual({ test: "rules", order: "order_id", item: "city", support: 0.01 });
    // A column that explains is not the column to explain.
    expect(tests.counts).toMatchObject({ target: "sales", features: ["units", "price", "city", "paid", "late"] });
  });

  it("tell the problem of an answer", () => {
    expect(ask("two_factors", { second: "city", first: "city" })).toBe("Select a different column in each field.");
    expect(ask("repeated", { columns: ["sales"] })).toBe("Number columns of the same row: select from 3 to 20.");
    expect(ask("forecast", { horizon: "2.5" })).toBe("Periods to forecast: enter a whole number from 1 to 365.");
    expect(ask("quantiles", { quantile: "" })).toBe("Rows below the line (%): enter a number from 5 to 95.");
    expect(ask("quantiles", { quantile: "90" })).toMatchObject({ quantile: 0.9 });
  });
});

describe("the list of questions", () => {
  it("finds a question by its words, without accents or case", () => {
    const found = (text: string) => findQuestions(text).flatMap(([, questions]) => questions.map(([id]) => id));
    expect(found("COHORT")).toEqual(["cohorts"]);
    expect(found("customers products")).toEqual(["rules"]);
    expect(found("trénd season")).toEqual(["decomposition"]);
    expect(found("xyz")).toEqual([]);
    expect(found("")).toHaveLength(Object.values(QUESTIONS).flatMap((q) => Object.keys(q)).length);
  });
});

describe("sampleSizeOfMeans", () => {
  it("gives the rows of the two-sample t-test", () => {
    // The tables of Cohen: 64 rows for a medium effect, 26 for a large one and 86 with a power of 90%.
    expect(sampleSizeOfMeans(1, 0.5, "80")).toBe(64);
    expect(sampleSizeOfMeans(10, -8, "80")).toBe(26);
    expect(sampleSizeOfMeans(1, 0.5, "90")).toBe(86);
    expect(sampleSizeOfMeans(0, 1, "80")).toBeNull();
    expect(sampleSizeOfMeans(1, 0, "80")).toBeNull();
  });
});
