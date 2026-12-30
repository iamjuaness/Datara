import type { Roles } from "../analyze/roles";
import { isKey } from "../report/fields";
import { testSchema, type StatTest } from "./api";
import { AUTOMATIC_MODELS } from "./forecast";
import type { Kind } from "./questions";

type Role = "numbers" | "groups" | "pairs" | "dates" | "features" | "keys";
type Common = { name: string; label: string; more?: true };
/** One input of a question. `more` puts it behind "More options". */
export type Field = Common &
  (
    | { kind: "column"; best: Role; /** The input can stay empty. `suggest` fills it at the start. */ optional?: true; suggest?: true }
    | { kind: "columns"; best: Role; min: number; max: number }
    | { kind: "choice"; options: Record<string, string>; start?: (roles: Roles) => string; number?: true }
    | { kind: "number"; min: number; max: number; start: string; whole?: true; percent?: true; optional?: true; placeholder?: string }
    | { kind: "models" }
  );
/** The answers of the user. A field without an answer has the suggestion of Datara. */
export type Answers = Record<string, string | string[]>;

const MAX_FEATURES = 10;
const AUTOMATIC = "Automatic (recommended)";
const PERIODS = { hour: "Hour", day: "Day", week: "Week", month: "Month", quarter: "Quarter", year: "Year" };

const column = (name: string, label: string, best: Role, more: { optional?: true; suggest?: true; more?: true } = {}): Field => ({ kind: "column", name, label, best, ...more });
const features = (name = "features", label = "Features"): Field => ({ kind: "columns", name, label, best: "features", min: 1, max: MAX_FEATURES });
const variances: Field = { kind: "choice", name: "method", label: "Method", options: { auto: AUTOMATIC, classic: "Usual F test (equal variances)", robust: "Robust errors (different variances)" } };
// A long history by day is easier to read by month.
const period: Field = { kind: "choice", name: "period", label: "Period", options: { auto: "Automatic (from the dates)", ...PERIODS }, start: (roles) => (roles.period === "month" ? "month" : "auto") };
const aggregation: Field = { kind: "choice", name: "aggregation", label: "Value of a period", options: { sum: "Sum", mean: "Mean", last: "Last value", count: "Number of rows" } };
const season = (more?: true): Field => ({ kind: "number", name: "season", label: "Season in periods (1 is none)", min: 1, max: 400, start: "", whole: true, optional: true, placeholder: "Automatic", more });

/** The inputs of each question of stage 32. The other questions have their form in the card. */
export const FIELDS: Partial<Record<Kind, Field[]>> = {
  forecast: [
    column("date", "Date column", "dates"),
    column("value", "Value column", "numbers"),
    period,
    { kind: "number", name: "horizon", label: "Periods to forecast", min: 1, max: 365, start: "12", whole: true },
    aggregation,
    { kind: "models", name: "models", label: `Models: ${AUTOMATIC_MODELS}` },
    column("group", "One forecast for each", "groups", { optional: true, more: true }),
    season(true),
    { kind: "choice", name: "level", label: "Interval", options: { "80": "80%", "90": "90%", "95": "95%" }, start: () => "95", number: true, more: true },
    { kind: "choice", name: "gaps", label: "Periods without rows", options: { auto: AUTOMATIC, zero: "They are 0", interpolate: "They are blanks (a line between the values)" }, more: true },
    { kind: "choice", name: "last_period", label: "Last period", options: { auto: "Leave it out if it is not complete", keep: "Use it", drop: "Leave it out" }, more: true },
  ],
  decomposition: [column("date", "Date column", "dates"), column("value", "Value column", "numbers"), period, aggregation, season()],
  stationarity: [column("date", "Date column", "dates"), column("value", "Value column", "numbers"), period, aggregation],
  two_factors: [column("column", "Value column", "numbers"), column("first", "First group column", "groups"), column("second", "Second group column", "groups"), variances],
  ancova: [
    column("column", "Value column", "numbers"),
    column("group", "Group column", "groups"),
    { kind: "columns", name: "covariates", label: "Columns to make equal", best: "numbers", min: 1, max: MAX_FEATURES },
    variances,
  ],
  repeated: [
    { kind: "columns", name: "columns", label: "Number columns of the same row", best: "numbers", min: 3, max: 20 },
    { kind: "choice", name: "method", label: "Method", options: { auto: AUTOMATIC, means: "Compare the means (ANOVA)", ranks: "Compare the order of the values (Friedman)" } },
  ],
  equal_variance: [column("column", "Value column", "numbers"), column("group", "Group column", "groups")],
  counts: [
    column("target", "Count to explain", "numbers"),
    { kind: "choice", name: "method", label: "Method", options: { auto: AUTOMATIC, poisson: "Poisson", negative_binomial: "Negative binomial (large variation)" } },
    features(),
  ],
  quantiles: [column("target", "Number to explain", "numbers"), { kind: "number", name: "quantile", label: "Rows below the line (%)", min: 5, max: 95, start: "50", percent: true }, features()],
  mixed: [column("target", "Number to explain", "numbers"), column("group", "The rows are in groups of", "groups"), features()],
  difference: [
    column("value", "Value column", "numbers"),
    column("treated", "Did the group get the action? (yes or no)", "pairs"),
    column("after", "Is the row from after it? (yes or no)", "pairs"),
    column("unit", "Object of each row, for example the shop", "keys", { optional: true }),
    column("date", "Date column, to check the trends", "dates", { optional: true, suggest: true }),
  ],
  treatment: [
    column("treated", "Action (yes or no)", "pairs"),
    column("outcome", "Result column", "numbers"),
    { kind: "choice", name: "method", label: "Method", options: { auto: AUTOMATIC, doubly_robust: "Weights and regression (AIPW)", weights: "Only weights (IPW)" } },
    features("features", "Columns that change the action and the result"),
  ],
  rfm: [column("customer", "Customer column", "keys"), column("date", "Date of the order", "dates"), column("amount", "Amount column", "numbers")],
  cohorts: [column("customer", "Customer column", "keys"), column("date", "Date of the order", "dates"), { kind: "choice", name: "period", label: "Period", options: { month: "Month", week: "Week", quarter: "Quarter" } }],
  rules: [
    column("order", "Order column", "keys"),
    column("item", "Product column", "groups"),
    { kind: "number", name: "support", label: "Minimum part of the orders (%)", min: 0.05, max: 50, start: "1", percent: true },
  ],
};

export const bestOf = (field: { best: Role }, roles: Roles) => (field.best === "keys" ? roles.all.filter(isKey) : roles[field.best]);

/** The answer of each field: the one of the user, or the suggestion. Two fields get different columns. */
export function answersOf(fields: Field[], own: Answers, roles: Roles): Answers {
  const found: Answers = {};
  const used = new Set(fields.flatMap(({ name, kind }) => (kind === "column" && typeof own[name] === "string" ? [own[name]] : [])));
  for (const field of fields) {
    const { name } = field;
    if (field.kind === "column" && own[name] === undefined) {
      const best = bestOf(field, roles);
      const free = (field.optional ? (field.suggest ? best : []) : [...best, ...roles.all]).find((c) => !used.has(c)) ?? "";
      found[name] = free;
      used.add(free);
    } else if (field.kind === "choice") found[name] = own[name] ?? field.start?.(roles) ?? Object.keys(field.options)[0];
    else if (field.kind === "number") found[name] = own[name] ?? field.start;
    else found[name] = own[name] ?? [];
  }
  // The list of columns comes last, because it does not suggest a column of another field.
  for (const field of fields) if (field.kind === "columns" && own[field.name] === undefined) found[field.name] = bestOf(field, roles).filter((c) => !used.has(c)).slice(0, field.max);
  return found;
}

/** The test of the answers, or a text with the problem. */
export function testOf(kind: Kind, fields: Field[], answers: Answers, roles: Roles): StatTest | string {
  const test: Record<string, unknown> = { test: kind };
  const taken = fields.flatMap(({ name, kind: type }) => (type === "column" && answers[name] ? [answers[name] as string] : []));
  if (new Set(taken).size < taken.length) return "Select a different column in each field.";
  for (const field of fields) {
    const answer = answers[field.name];
    if (field.kind === "column") {
      if (!answer && !field.optional) return `Select a column for: ${field.label}.`;
      test[field.name] = answer || null;
    } else if (field.kind === "columns") {
      const chosen = roles.all.filter((c) => answer.includes(c) && !taken.includes(c));
      if (chosen.length < field.min || chosen.length > field.max) return `${field.label}: select from ${field.min} to ${field.max}.`;
      test[field.name] = chosen;
    } else if (field.kind === "number") {
      const text = String(answer).trim();
      const value = Number(text);
      if (text === "" && field.optional) test[field.name] = null;
      else if (text === "" || !(value >= field.min && value <= field.max) || (field.whole && !Number.isInteger(value))) return `${field.label}: enter ${field.whole ? "a whole number" : "a number"} from ${field.min} to ${field.max}.`;
      else test[field.name] = field.percent ? value / 100 : value;
    } else test[field.name] = field.kind === "choice" && field.number ? Number(answer) : answer;
  }
  return testSchema.parse(test);
}
