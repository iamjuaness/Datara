import { describe, expect, it } from "vitest";
import { before, isComplete, moveBack, moveFilter, readPrior } from "./compare";
import type { DatePart, Field, Filter } from "./doc";
import { listFilter } from "./filters";
import type { Answer, Cell, Question } from "./query";

const date = (part?: DatePart): Field => ({ dataset: "t", column: "date", part });
const sales: Field = { dataset: "t", column: "sales", fn: "sum" };
const rule = (from: string, to: string): Filter => ({ ...listFilter(date(), []), mode: "rule", condition: "greater_or_equal", value: from, condition2: "less_or_equal", value2: to });

describe("the date of the period before", () => {
  it("moves a date one period or one year", () => {
    expect(moveBack("2024-03-01", "month", "previous")).toBe("2024-02-01");
    expect(moveBack("2024-01-01", "quarter", "previous")).toBe("2023-10-01");
    expect(moveBack("2024-05-17", "month", "year")).toBe("2023-05-17");
    expect(moveBack("2024-01-01", "week", "year")).toBe("2023-01-02");
    expect(moveBack("2024-02-29", "day", "year")).toBe("2023-02-28");
    expect(moveBack("2024-02-28", "day", "year")).toBe("2023-02-28");
  });

  it("keeps the end of a month, and the hours", () => {
    expect(moveBack("2024-02-29 23:59:59", "month", "previous")).toBe("2024-01-31 23:59:59");
    expect(moveBack("2024-03-31", "month", "previous")).toBe("2024-02-29");
    expect(moveBack("2025-02-28", "month", "year")).toBe("2024-02-29");
  });

  it("knows a complete period. A weekend without rows is not a missing part", () => {
    expect(isComplete("2024-03-29", "month")).toBe(true);
    expect(isComplete("2024-03-15", "month")).toBe(false);
    expect(isComplete("2024-12-30", "year")).toBe(true);
    expect(isComplete("2024-08-15", "year")).toBe(false);
    expect(isComplete("2024-03-08", "week")).toBe(true);
    expect(isComplete("2024-03-06", "week")).toBe(false);
  });
});

describe("the filters of the period before", () => {
  const month = { ...date("month"), part: "month" as const };
  it("moves the filters on the date and keeps the others", () => {
    expect(moveFilter(listFilter(date("year"), ["2024"]), month, "year")?.values).toEqual(["2023"]);
    expect(moveFilter(listFilter(date("quarter"), ["2024-04-01"]), month, "year")?.values).toEqual(["2023-04-01"]);
    expect(moveFilter(rule("2024-03-10", "2024-03-20 23:59:59"), month, "previous")).toMatchObject({ value: "2024-02-10", value2: "2024-02-20 23:59:59" });
    const other = listFilter({ dataset: "t", column: "region" }, ["North"]);
    expect(moveFilter(other, month, "year")).toBe(other);
  });

  it("drops a filter that the month before does not meet", () => {
    expect(moveFilter(listFilter(date("year"), ["2024"]), month, "previous")).toBeNull();
    expect(moveFilter(listFilter(date("monthName"), ["1"]), month, "previous")).toBeNull();
    expect(moveFilter(listFilter(date("monthName"), ["1"]), month, "year")?.values).toEqual(["1"]);
  });
});

describe("the values of the period before", () => {
  /** One sale of 1 for each day from the start of 2023 to the last day, so a sum is a number of days. */
  const engine = (last: string, asked: Question[] = []) => async (question: Question): Promise<Answer> => {
    asked.push(question);
    const cut = { year: 4, month: 7, day: 10 }[(question.groups[0].part ?? "day") as "year" | "month" | "day"];
    const group = (day: string): Cell => (cut === 4 ? Number(day.slice(0, 4)) : cut === 7 ? `${day.slice(0, 7)}-01` : day);
    const keep = (day: string) =>
      question.filters.every((f) => {
        if (f.mode === "list") return f.values.includes(f.field.part === "year" ? day.slice(0, 4) : `${day.slice(0, 7)}-01`);
        return f.condition === "less" ? day < f.value : day >= f.value && day <= f.value2;
      });
    const counts = new Map<Cell, number>();
    for (const d = new Date("2023-01-01T00:00:00Z"); d.toISOString().slice(0, 10) <= last; d.setUTCDate(d.getUTCDate() + 1)) {
      const day = d.toISOString().slice(0, 10);
      if (keep(day)) counts.set(group(day), (counts.get(group(day)) ?? 0) + 1);
    }
    return { rows: [...counts], types: ["Date", "Int64"], truncated: false };
  };

  it("finds the year before also with a filter on the year", async () => {
    const question = { groups: [date("month")], values: [sales], filters: [listFilter(date("year"), ["2024"])] };
    const prior = await readPrior(engine("2024-12-31"), question, "year");
    expect(prior?.until).toBeNull();
    expect(before(prior, ["2024-02-01"])).toEqual([28]);
    expect(before(prior, ["2024-12-01"])).toEqual([31]);
    expect(before(prior, ["2023-02-01"])).toBeUndefined();
  });

  it("compares the same days when the last period is not complete", async () => {
    const months = await readPrior(engine("2024-03-15"), { groups: [date("month")], values: [sales], filters: [] }, "year");
    expect(months?.until).toBe("2023-03-15");
    expect(before(months, ["2024-03-01"])).toEqual([15]);
    expect(before(months, ["2024-02-01"])).toEqual([28]);
    const previous = await readPrior(engine("2024-03-15"), { groups: [date("month")], values: [sales], filters: [listFilter(date("year"), ["2024"])] }, "previous");
    expect(before(previous, ["2024-03-01"])).toEqual([15]);
    const years = await readPrior(engine("2024-08-15"), { groups: [date("year")], values: [sales], filters: [] }, "year");
    expect(before(years, [2024])).toEqual([227]);
  });
});
