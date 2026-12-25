import type { Profile, QualityIssue, Step } from "../datasets/api";
import { suggestSteps } from "../datasets/steps";
import { isKey } from "../report/fields";

export type Correction = {
  issue: QualityIssue;
  /** One step, or two alternatives for a date with two possible orders. */
  steps: Step[];
  /** `true` if the correction is safe. The user decides about the others. */
  recommended: boolean;
  reason: string;
};

/** The order of a correct recipe: texts, rows, types, columns, then blanks. */
const ORDER: QualityIssue["kind"][] = ["whitespace", "variants", "totals", "text_number", "text_date", "duplicate_rows", "constant", "nulls", "outliers"];

/** The corrections of a table with their reasons, in the order in which the steps must run (spec 11.21). */
export function corrections(profile: Profile): Correction[] {
  return profile.issues
    .map((issue) => ({ issue, steps: suggestSteps(issue, profile), ...advice(issue, profile) }))
    .filter((c) => c.steps.length > 0)
    .sort((a, b) => ORDER.indexOf(a.issue.kind) - ORDER.indexOf(b.issue.kind));
}

function advice(issue: QualityIssue, profile: Profile): { recommended: boolean; reason: string } {
  switch (issue.kind) {
    case "whitespace":
      return { recommended: true, reason: "The spaces are not visible, but they make different groups." };
    case "variants":
      return { recommended: true, reason: "Each spelling makes its own bar in a chart. The most frequent spelling stays." };
    case "totals":
      return { recommended: true, reason: "Datara calculates the totals. The rows with totals make each sum too large." };
    case "text_number":
      return { recommended: true, reason: "Datara can add and compare the values only if they are numbers." };
    case "text_date":
      return issue.hint?.type === "date" && issue.hint.other
        ? { recommended: false, reason: "The day and the month can change places. Select the correct order." }
        : { recommended: true, reason: "A chart can show the change in time only if the values are dates." };
    case "duplicate_rows": {
      const key = profile.columns.find((c) => isKey(c.name));
      return key
        ? { recommended: true, reason: `The rows also have the same ${key.name}, so they are copies.` }
        : { recommended: false, reason: "The table has no key. Equal rows can be correct, for example two equal sales." };
    }
    case "constant":
      return { recommended: false, reason: "The column does not explain a difference. You can remove it." };
    case "nulls":
      return issue.count === profile.row_count
        ? { recommended: true, reason: "The column has no data." }
        : { recommended: false, reason: "The charts ignore blanks. Fill them only if you know that the new value is correct." };
    case "outliers":
      return { recommended: false, reason: "A value that is far from the others can be correct. Look at the rows first." };
  }
}

/** The steps of the selected corrections. `choice` gives the alternative of each correction. */
export function stepsOf(list: Correction[], choice: (index: number) => number | null): Step[] {
  return list.flatMap((c, i) => {
    const at = choice(i);
    return at === null || !c.steps[at] ? [] : [c.steps[at]];
  });
}
