import { describe, expect, it } from "vitest";
import type { ColumnProfile } from "./api";
import { describe as describeStep, parseRowsText, rowsText, suggestSteps } from "./steps";

describe("suggestSteps", () => {
  const issue = { severity: "high", column: "day", count: 3, message: "" } as const;
  const profile = { row_count: 10, columns: [] };

  it("gives the two orders of an ambiguous date as alternatives", () => {
    const hint = { type: "date", format: "%d/%m/%Y", other: "%m/%d/%Y" } as const;
    expect(suggestSteps({ ...issue, kind: "text_date", hint }, profile)).toEqual([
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
    expect(suggestSteps({ ...issue, kind: "constant" }, profile)).toEqual([{ op: "drop", columns: ["day"] }]);
  });

  it("removes a column without values and fills other blanks", () => {
    expect(suggestSteps({ ...issue, kind: "nulls", count: 10 }, profile)).toEqual([{ op: "drop", columns: ["day"] }]);
    expect(suggestSteps({ ...issue, kind: "nulls" }, profile)[0]).toMatchObject({ op: "fill_null", column: "day", strategy: "mode" });
  });

  const column = (parts: Partial<ColumnProfile>): ColumnProfile => ({
    name: "day",
    data_type: "String",
    null_count: 3,
    distinct_count: 5,
    whitespace_count: 0,
    outlier_count: 0,
    min: null,
    max: null,
    numeric: null,
    top_values: [],
    histogram: [],
    ...parts,
  });
  const best = (parts: Partial<ColumnProfile>, count = 3) => suggestSteps({ ...issue, kind: "nulls", count }, { row_count: 10, columns: [column(parts)] })[0];

  it("selects the correction of the blanks from the data", () => {
    const numeric = { q1: 1, q3: 9, std: 10, mean: 5, median: 5 };
    expect(best({ numeric })).toMatchObject({ strategy: "mean" });
    // A few large values move the mean.
    expect(best({ numeric: { ...numeric, median: 1 } })).toMatchObject({ strategy: "median" });
    expect(best({ top_values: [{ value: "a", count: 6 }] })).toMatchObject({ strategy: "mode" });
    expect(best({ top_values: [{ value: "a", count: 2 }] })).toMatchObject({ strategy: "value", value: "Unknown" });
    expect(best({ data_type: "Date" })).toEqual({ op: "drop_nulls", columns: ["day"] });
    expect(best({ numeric }, 7)).toEqual({ op: "drop", columns: ["day"] });
  });

  it("splits a full name into columns with free names", () => {
    const split = { type: "columns", separator: "", mode: "two_surnames", names: ["Nombre", "Apellido"] } satisfies ColumnProfile["split"];
    const columns = [column({ name: "Nombre", split }), column({ name: "Apellido" })];
    const [step, other] = suggestSteps({ ...issue, kind: "split", column: "Nombre" }, { row_count: 10, columns });
    // The step removes the column, so the name `Nombre` is free. `Apellido` is not.
    expect(step).toEqual({ op: "split", column: "Nombre", separator: "", mode: "two_surnames", parts: 2, names: ["Nombre", "Apellido 2"], remove: true });
    expect(other).toMatchObject({ mode: "one_surname" });
    expect(describeStep(step)).toBe("Split the names of Nombre into Nombre, Apellido 2 with two surnames");
  });

  it("makes the texts for a blank empty and corrects the spelling mistakes", () => {
    const columns = [column({ placeholders: [{ value: "N/A", count: 2 }], typos: [{ from: "Calli", to: "Cali", count: 1 }] })];
    const steps = (["placeholders", "typos"] as const).flatMap((kind) => suggestSteps({ ...issue, kind }, { row_count: 10, columns }));
    expect(steps.map((s) => describeStep(s))).toEqual(['Make "N/A" blank in day', 'Change "Calli" to "Cali" in day']);
  });
});

it("rounds a new fill of a whole-number column only", () => {
  const numeric = { mean: 4, median: 4, std: 1, q1: 3, q3: 5 };
  const best = (data_type: string) =>
    suggestSteps({ kind: "nulls", column: "n", count: 1, severity: "low" } as never, { row_count: 10, columns: [{ name: "n", data_type, numeric } as never] })[0];
  expect(best("Int64")).toMatchObject({ strategy: "mean", round: true });
  expect(best("Float64")).not.toHaveProperty("round");
});
