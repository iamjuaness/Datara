import type { Analysis, StatTest } from "./api";

export type Kind = StatTest["test"];

/** The questions in groups, by purpose. The user selects a question, and Datara selects the method. */
export const QUESTIONS: Record<string, Partial<Record<Kind, { label: string; help: string }>>> = {
  Compare: {
    compare: { label: "Is a number different between groups?", help: "For example, the price in each city. Datara compares the means, or the order of the values if they are very asymmetric." },
    two_factors: { label: "Do two groups change a number together? (two-factor ANOVA)", help: "For example, the price by city and by product. It also tells if the effect of one group depends on the other." },
    ancova: { label: "Are the groups different with equal conditions? (ANCOVA)", help: "It compares the groups as if they had the same value in other columns, for example the same age." },
    paired: { label: "Did a number change? (before and after)", help: "Two numbers of the same row, for example the weight before and after a treatment." },
    repeated: { label: "Did a number change in three or more moments? (repeated measures)", help: "Three or more numbers of the same row, for example the weight in each month." },
    equal_variance: { label: "Do the groups have the same variance and a normal distribution?", help: "Other tools need this check before a comparison. Datara checks it by itself in the other questions." },
    normality: { label: "Do the values follow the normal distribution?", help: "Some methods need it. Datara checks it by itself in the other questions." },
  },
  Relate: {
    correlation: { label: "Do two numbers go up together? (correlation)", help: "For example, the price and the quantity." },
    chi_square: { label: "Are two categories related?", help: "For example, the plan and the city of each client." },
    components: { label: "Which columns change together? (principal components)", help: "Datara changes many number columns into some components, and draws a map of the rows." },
  },
  Explain: {
    discover: { label: "What patterns does a measure have?", help: "Datara looks for the groups and the months that explain the measure." },
    regression: { label: "What changes a number? (linear regression)", help: "How much does the target change when a feature changes, and the others do not?" },
    logistic: { label: "What changes a yes or no? (logistic regression)", help: "For example, which clients leave. The target must have two values." },
    counts: { label: "What changes a number of events? (Poisson)", help: "For example, the visits or the errors: 0, 1, 2 and so on. Datara selects the method that accepts their variation." },
    quantiles: { label: "What changes the low, middle or high values? (quantile regression)", help: "For example, what makes the most expensive houses expensive. Extreme values do not change the result." },
    mixed: { label: "What changes a number if the rows are in groups? (mixed model)", help: "For example, students in schools. The rows of one school are similar, and the method counts it." },
  },
  Time: {
    forecast: { label: "What are the next values? (forecast)", help: "Datara tests some models with past periods, recommends one and lets you use another one." },
    simulation: { label: "What is the chance to get to a target? (simulation)", help: "Datara simulates thousands of futures from the past, and counts how many get to the target." },
    decomposition: { label: "What are the trend and the season? (decomposition)", help: "Datara divides the values into a trend, a season and the rest, and finds the unusual periods." },
    stationarity: { label: "Is a series stable, and does it depend on its past? (stationarity)", help: "Two tests look at the level of the series. A chart shows the relation with each earlier period." },
    survival: { label: "How long until something happens? (survival)", help: "For example, the months until a client leaves. The rows where it did not happen yet also count." },
  },
  Customers: {
    rfm: { label: "Which segments do the customers have? (RFM)", help: "It looks at the last order, the number of orders and the amount. One row must be one order." },
    cohorts: { label: "Do the new customers come back? (cohort retention)", help: "It groups the customers by their first order, and counts who buys again in each period." },
    rules: { label: "Which products go together? (association rules)", help: "One row for each product of an order. Datara finds the products that are together more than by chance." },
  },
  Cause: {
    ab_test: { label: "Which variant of an experiment is better? (A/B test)", help: "One row for each person: the variant that the person saw, and the result." },
    difference: { label: "Did an action work? (difference in differences)", help: "It compares the change of a group with the action with the change of a group without it." },
    treatment: { label: "What is the effect of an action that was not random? (propensity)", help: "It makes the two groups similar in the columns that you select. It cannot see a hidden cause." },
  },
};

const simple = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The questions that have all the words of a text in their label, their help or their group. */
export function findQuestions(text: string): [string, [Kind, string][]][] {
  const words = simple(text).split(/\s+/).filter(Boolean);
  return Object.entries(QUESTIONS).flatMap(([group, questions]) => {
    const found = Object.entries(questions).filter(([, { label, help }]) => {
      const all = simple(`${group} ${label} ${help}`);
      return words.every((word) => all.includes(word));
    });
    return found.length > 0 ? [[group, found.map(([id, { label }]): [Kind, string] => [id as Kind, label])] as [string, [Kind, string][]]] : [];
  });
}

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

/** The z value of the chance to find a real difference. */
export const POWERS = { "80": Z_POWER, "90": 1.281552, "95": 1.644854 };

/** The rows that each group needs to find a `difference` of two means, with 5% of false results. */
export function sampleSizeOfMeans(deviation: number, difference: number, power: keyof typeof POWERS): number | null {
  if (!(deviation > 0) || !difference || !Number.isFinite(difference)) return null;
  // The last part changes the normal distribution into the one of the t-test.
  return Math.ceil(2 * (((Z_ALPHA + POWERS[power]) * deviation) / difference) ** 2 + Z_ALPHA ** 2 / 4);
}

/** The tests that only check a condition. They are not findings. */
const CHECKS: Kind[] = ["normality", "equal_variance"];

/** The p-values after the correction of Holm for all the different tests of a table, by the id of the analysis. */
export function correctedPValues(analyses: Analysis[]): Map<string, number> {
  const seen = new Set<string>();
  const found = analyses.flatMap(({ id, test, steps, result }) => {
    const p = result.metrics.find((m) => m.name === "p-value")?.value;
    // The same test again is not one more try. A check of a condition is not a finding.
    const key = JSON.stringify([test, steps]);
    if (p === null || p === undefined || CHECKS.includes(test.test) || seen.has(key)) return [];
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
