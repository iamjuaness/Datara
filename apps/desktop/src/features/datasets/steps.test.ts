import { describe, expect, it } from "vitest";
import { suggestSteps } from "./steps";

describe("suggestSteps", () => {
  const issue = { severity: "high", column: "day", count: 3, message: "" } as const;

  it("gives the two orders of an ambiguous date as alternatives", () => {
    const hint = { type: "date", format: "%d/%m/%Y", other: "%m/%d/%Y" } as const;
    expect(suggestSteps({ ...issue, kind: "text_date", hint }, false)).toEqual([
      { op: "parse_date", column: "day", format: "%d/%m/%Y" },
      { op: "parse_date", column: "day", format: "%m/%d/%Y" },
    ]);
  });

  it("removes a constant column by name, so that a refresh keeps new columns", () => {
    expect(suggestSteps({ ...issue, kind: "constant" }, false)).toEqual([{ op: "drop", columns: ["day"] }]);
  });
});
