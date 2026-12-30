import { describeRule } from "../data/RulesDialog";
import type { PersonalKind, Profile, QualityRule, RuleResult, Step } from "../datasets/api";

/** The steps that make other rows, so the number of rows before and after does not compare. */
const RESHAPE: Step["op"][] = ["aggregate", "join", "union", "pivot", "unpivot", "split_rows", "sql"];

const number = (n: number) => n.toLocaleString("en");
const percent = (part: number, all: number) => `${((part / all) * 100).toFixed(1)}%`;

export type TableFacts = {
  name: string;
  file: string;
  importedAt: string;
  steps: Step[];
  /** The rows of the source and the rows after each step. */
  rows: (number | null)[];
  verdicts: { rule: QualityRule; result: RuleResult }[];
  personal: { column: string; kind: PersonalKind }[];
  profile: Profile | null;
  /** The columns that a chart or a measure uses. */
  used: string[];
};

/** What the reader of a report must know about the data of a table. Each text comes from a check of Datara. */
export function limitsOf(table: TableFacts): string[] {
  const { name, steps, rows, used } = table;
  const found = [`The data of ${name} is from ${new Date(table.importedAt).toLocaleString("en")}. Later changes of ${table.file} are not in this report.`];
  const [first, last] = [rows[0], rows[rows.length - 1]];
  if (first && last !== null && last < first && !steps.some((s) => RESHAPE.includes(s.op))) {
    found.push(`The steps removed ${number(first - last)} of the ${number(first)} rows of ${name} (${percent(first - last, first)}).`);
  }
  for (const { rule, result } of table.verdicts) {
    if (!result.passed) found.push(`${name} does not meet this rule: ${describeRule(rule)}. ${result.message}`);
  }
  for (const column of table.profile?.columns ?? []) {
    const total = table.profile?.row_count ?? 0;
    if (column.null_count > 0 && used.includes(column.name)) {
      found.push(`${column.name} of ${name} has no value in ${number(column.null_count)} of ${number(total)} rows (${percent(column.null_count, total)}). A sum or an average leaves out these rows.`);
    }
  }
  const personal = table.personal.filter((p) => used.includes(p.column)).map((p) => p.column);
  if (personal.length > 0) found.push(`The report uses personal data of ${name}: ${personal.join(", ")}. Give it only to persons who can see these data.`);
  return found;
}
