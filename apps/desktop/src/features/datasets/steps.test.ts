import { describe, expect, it } from "vitest";
import { describe as describeStep, parseRowsText, rowsText, suggestSteps } from "./steps";

describe("suggestSteps", () => {
  const issue = { severity: "high", column: "day", count: 3, message: "" } as const;

  it("gives the two orders of an ambiguous date as alternatives", () => {
    const hint = { type: "date", format: "%d/%m/%Y", other: "%m/%d/%Y" } as const;
    expect(suggestSteps({ ...issue, kind: "text_date", hint }, false)).toEqual([
      { op: "parse_date", column: "day", format: "%d/%m/%Y" },
      { op: "parse_date", column: "day", format: "%m/%d/%Y" },
    ]);
  });

  it("writes and reads row numbers with ranges", () => {
    expect(rowsText([9, 3, 5, 4])).toBe("3-5, 9");
    expect(parseRowsText(" 3-5, 9,4 ")).toEqual([3, 4, 5, 9]);
    for (const bad of ["", "0", "5-3", "a", "1-99999"]) expect(parseRowsText(bad)).toBeNull();
    expect(describeStep({ op: "skip_rows", first: 2, last: 1 })).toBe("Remove the first 2 rows and the last row");
  });

  it("removes a constant column by name, so that a refresh keeps new columns", () => {
    expect(suggestSteps({ ...issue, kind: "constant" }, false)).toEqual([{ op: "drop", columns: ["day"] }]);
  });
});
