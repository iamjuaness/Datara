import type { Analysis, StatTest } from "./api";

export type Kind = StatTest["test"];

/** The questions in groups. The user selects a question, and Datara selects the method. */
export const QUESTIONS: Record<string, Partial<Record<Kind, { label: string; help: string }>>> = {
  Explore: {
    discover: { label: "What patterns does a measure have?", help: "Datara looks for the groups and the months that explain the measure." },
    components: { label: "Which columns change together? (principal components)", help: "Datara changes many number columns into some components, and draws a map of the rows." },
    normality: { label: "Do the values follow the normal distribution?", help: "Some methods need it. Datara checks it by itself in the other questions." },
  },
  Compare: {
    compare: { label: "Is a number different between groups?", help: "For example, the price in each city. Datara compares the means, or the order of the values if they are very asymmetric." },
    paired: { label: "Did a number change? (before and after)", help: "Two numbers of the same row, for example the weight before and after a treatment." },
    ab_test: { label: "Which variant of an experiment is better? (A/B test)", help: "One row for each person: the variant that the person saw, and the result." },
    chi_square: { label: "Are two categories related?", help: "For example, the plan and the city of each client." },
  },
  Explain: {
    correlation: { label: "Do two numbers go up together? (correlation)", help: "For example, the price and the quantity." },
    regression: { label: "What changes a number? (linear regression)", help: "How much does the target change when a feature changes, and the others do not?" },
    logistic: { label: "What changes a yes or no? (logistic regression)", help: "For example, which clients leave. The target must have two values." },
  },
  "Look ahead": {
    forecast: { label: "What are the next values? (forecast)", help: "Datara extends the past values of the measure." },
    simulation: { label: "What is the chance to get to a target? (simulation)", help: "Datara simulates thousands of futures from the past, and counts how many get to the target." },
    survival: { label: "How long until something happens? (survival)", help: "For example, the months until a client leaves. The rows where it did not happen yet also count." },
  },
};

const Z_ALPHA = 1.959964;
const Z_POWER = 0.841621;

/** The rows that each variant needs to find a relative `change` of a rate, with 5% of false results and in 80% of the cases. */
export function sampleSize(rate: number, change: number): number | null {
  const other = rate * (1 + change);
  if (!(rate > 0 && rate < 1 && other > 0 && other < 1) || change === 0) return null;
  const mean = (rate + other) / 2;
  const spread = Z_ALPHA * Math.sqrt(2 * mean * (1 - mean)) + Z_POWER * Math.sqrt(rate * (1 - rate) + other * (1 - other));
  return Math.ceil((spread / (other - rate)) ** 2);
}

/** The p-values after the correction of Holm for all the different tests of a table, by the id of the analysis. */
export function correctedPValues(analyses: Analysis[]): Map<string, number> {
  const seen = new Set<string>();
  const found = analyses.flatMap(({ id, test, steps, result }) => {
    const p = result.metrics.find((m) => m.name === "p-value")?.value;
    // The same test again is not one more try. Normality is not a finding.
    const key = JSON.stringify([test, steps]);
    if (p === null || p === undefined || test.test === "normality" || seen.has(key)) return [];
    seen.add(key);
    return [{ id, p }];
  });
  found.sort((a, b) => a.p - b.p);
  let highest = 0;
  return new Map(
    found.map(({ id, p }, i) => {
      highest = Math.max(highest, Math.min(1, p * (found.length - i)));
      return [id, highest];
    }),
  );
}
