import type { Profile, QualityIssue, Step } from "../datasets/api";
import { suggestSteps } from "../datasets/steps";
import { isKey } from "../report/fields";
import { suggestionKey } from "../suggestions/evidence";

export type Correction = {
  issue: QualityIssue;
  /** One step, or some alternatives. The first is the best for the data. */
  steps: Step[];
  /** `true` if the correction is safe. The user decides about the others. */
  recommended: boolean;
  reason: string;
};

/** The order of a correct recipe: texts, rows, types, columns, blanks, then the parts of a text. */
const ORDER: QualityIssue["kind"][] = [
  "placeholders",
  "whitespace",
  "variants",
  "typos",
  "totals",
  "text_number",
  "text_date",
  "duplicate_rows",
  "constant",
  "nulls",
  "outliers",
  "split",
];

/** The corrections of a table with their reasons, in the order in which the steps must run (spec 11.21). */
export function corrections(profile: Profile): Correction[] {
  const changes = new Set(profile.issues.filter((i) => i.kind === "text_number" || i.kind === "text_date").map((i) => i.column));
  return profile.issues
    // The best value for a blank depends on the type, so the type changes first. The next profile has the blanks.
    .filter((issue) => issue.kind !== "nulls" || issue.count === profile.row_count || !changes.has(issue.column))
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
    case "placeholders":
      return issue.severity === "low"
        ? { recommended: false, reason: "The text can also be a category. Make it blank only if it means that nobody knows the value." }
        : { recommended: true, reason: "Datara counts the text as a value. As a blank, it does not change a chart or a mean." };
    case "typos":
      return { recommended: false, reason: "The texts differ in one or two letters, and one of them is rare. Read the pairs first." };
    case "split":
      return { recommended: false, reason: splitReason(issue, profile) };
    case "text_number":
      if (issue.hint?.type === "number" && issue.hint.misfits) {
        return { recommended: false, reason: "The values that are not numbers become blank. Look at them first." };
      }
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
        : { recommended: false, reason: blankReason(issue, profile) };
    case "outliers":
      return { recommended: false, reason: "A value that is far from the others can be correct. Look at the rows first." };
  }
}

function splitReason(issue: QualityIssue, profile: Profile): string {
  const hint = profile.columns.find((c) => c.name === issue.column)?.split;
  return hint?.type === "rows"
    ? "Each part gets its own row, so a chart can count it. The other values of the row repeat: do not sum them after this step."
    : "With one fact in each column, you can group, filter and join by each part.";
}

/** Why the first alternative for the blanks is the best. */
function blankReason(issue: QualityIssue, profile: Profile): string {
  const [step] = suggestSteps(issue, profile);
  const keep = "The charts ignore blanks, so you can also keep them. A prediction model fills them itself.";
  if (step.op === "drop") return `Most of the column is blank, so a new value would be a guess. ${keep}`;
  if (step.op === "drop_nulls") return `Datara cannot calculate a good value for this column. ${keep}`;
  if (step.op !== "fill_null") return keep;
  switch (step.strategy) {
    case "median":
      return `Some values are far from the others, and they move the mean but not the median. ${keep}`;
    case "mean":
      return `The values are around the mean. ${keep}`;
    case "mode":
      return `One value is in most of the rows. ${keep}`;
    default:
      return `No value is in most of the rows, so a group of its own is more correct. ${keep}`;
  }
}

/** The part of the cells without a known problem, from 0 to 1. */
export function health(profile: Profile): number {
  const cells = profile.row_count * profile.columns.length;
  if (cells === 0) return 1;
  const bad = new Map<string, number>();
  let rows = 0;
  for (const issue of profile.issues) {
    // An outlier and a text with two facts can be correct.
    if (issue.kind === "outliers" || issue.kind === "split" || issue.severity === "low" && issue.kind === "placeholders") continue;
    if (issue.column === null || issue.kind === "totals") rows += issue.count;
    else bad.set(issue.column, (bad.get(issue.column) ?? 0) + issue.count);
  }
  const columns = [...bad.values()].reduce((sum, n) => sum + Math.min(n, profile.row_count), 0);
  return Math.max(0, 1 - Math.min(cells, columns + rows * profile.columns.length) / cells);
}

/** The steps of the selected corrections. `choice` gives the alternative of each correction. */
export function stepsOf(list: Correction[], choice: (index: number) => number | null): Step[] {
  return list.flatMap((c, i) => {
    const at = choice(i);
    return at === null || !c.steps[at] ? [] : [c.steps[at]];
  });
}

/** The corrections that the analyst did not dismiss for the same data. */
export function openCorrections(datasetId: string, profile: Profile, dismissed: string[]): Correction[] {
  return corrections(profile).filter((c) => !dismissed.includes(suggestionKey(datasetId, c.steps[0], profile)));
}
