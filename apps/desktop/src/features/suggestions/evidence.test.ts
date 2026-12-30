import { describe, expect, it } from "vitest";
import type { ColumnProfile, Profile } from "../datasets/api";
import { candidates, evidence, share, suggestionKey } from "./evidence";

const column = (parts: Partial<ColumnProfile>): ColumnProfile => ({
  name: "age",
  data_type: "Float64",
  null_count: 2,
  distinct_count: 40,
  whitespace_count: 0,
  outlier_count: 0,
  min: "1",
  max: "90",
  numeric: { mean: 30, std: 12, q1: 20, median: 28, q3: 40 },
  top_values: [],
  histogram: [],
  ...parts,
});
const sex = column({ name: "sex", data_type: "String", distinct_count: 2, null_count: 0, numeric: null });
const fare = column({ name: "fare", null_count: 0 });
const profile: Profile = { row_count: 10, duplicate_rows: 0, correlations: [], issues: [], columns: [column({}), sex, fare] };

describe("the evidence of a suggestion", () => {
  it("has the numbers of the column", () => {
    expect(evidence({ op: "fill_null", column: "age", strategy: "mean" }, profile)).toBe("age has 2 blank values in 10 rows (20%). Mean 30, median 28, standard deviation 12.");
  });

  it("uses the singular for one value", () => {
    const one = { ...profile, columns: [column({ distinct_count: 1 })] };
    expect(evidence({ op: "drop", columns: ["age"] }, one)).toContain("It has 1 different value.");
  });

  it("gives the part of a column that the groups explain", () => {
    // Values 1, 3 in one group and 5, 7 in the other: the mean is 4, the total sum of squares is 20 and
    // the part between the groups is 2·(2-4)² + 2·(6-4)² = 16.
    const total = [["4", "4", String(Math.sqrt(20 / 3))]];
    const groups = [["f", "2", "2"], ["m", "2", "6"]];
    expect(share(true, groups, total)).toBeCloseTo(0.8, 10);
    // Of 10 values, "a" alone is right 6 times. With the groups, the best value is right 9 times: 3 of 4 errors go.
    expect(share(false, [["x", "a", "6"], ["y", "b", "3"], ["y", "a", "0"], ["x", "b", "1"]], [["a", "6"], ["b", "4"]])).toBeCloseTo(0.75, 10);
    expect(share(true, groups, [["4", "4", "0"]])).toBeNull();
  });

  it("proposes columns with few values, and ranges of the numbers", () => {
    expect(candidates(profile, "age")).toEqual([
      { name: "sex", groups: { by: ["sex"] } },
      { name: "fare", groups: { bands: [{ column: "fare", edges: ["20", "28", "40"] }] } },
    ]);
  });

  it("has another key only if the data changed", () => {
    const step = { op: "fill_null", column: "age", strategy: "mean" } as const;
    const key = suggestionKey("d", step, profile);
    expect(suggestionKey("d", { ...step, strategy: "median" }, profile)).toBe(key);
    expect(suggestionKey("d", step, { ...profile, columns: [column({ null_count: 3 })] })).not.toBe(key);
  });
});
