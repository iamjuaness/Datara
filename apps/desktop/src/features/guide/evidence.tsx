import { useQueries } from "@tanstack/react-query";
import { Card } from "../../components/ui";
import { describeRule } from "../data/RulesDialog";
import { useRuleResults, useRules, useVersions, type DatasetDetail } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import { describe } from "../datasets/steps";
import { measureClosure } from "../model/doc";
import type { Visual } from "../report/doc";
import { rowsQuery } from "../report/engine";
import { autoTitle, questionOf, VISUAL_NAMES } from "../report/fields";
import { filtersOf } from "../report/filters";
import { compile, QueryError } from "../report/query";
import { useWorkspace, type Workspace } from "../workspace/context";

const number = (n: number) => n.toLocaleString("en");

/** The steps of a table, the number of rows after each step and the result of its rules. */
export function useTableProcess(dataset: DatasetDetail) {
  const versions = useVersions(dataset.id);
  const line = versions.data && lineage(versions.data);
  const steps = line?.steps ?? [];
  const results = useQueries({
    queries: line ? steps.map((_, i) => rowsQuery(dataset.id, steps.slice(0, i + 1), 1, line.base.id)) : [],
  });
  const rules = useRules(dataset.id);
  const checked = useRuleResults(dataset.id);
  // The results belong to the rules that made them.
  const complete = rules.data?.length === checked.data?.length;
  const verdicts = complete ? (checked.data ?? []).flatMap((result, i) => (rules.data ? [{ rule: rules.data[i], result }] : [])) : [];
  const rows = [line?.base.row_count ?? null, ...results.map((r) => r.data?.total_rows ?? null)];
  const loading = [versions, rules, checked, ...results].some((q) => q.isLoading);
  return { steps, rows, errors: results.map((r) => r.error), verdicts, loading };
}

/** The charts of the report with their calculation. */
export function ChartList() {
  const { report } = useWorkspace();
  const charts = report.doc.pages.flatMap((page) => page.visuals.flatMap((visual) => (visual.kind === "text" || visual.kind === "slicer" ? [] : [{ page, visual }])));
  return (
    <Card title="Calculation of each chart" description="Datara runs these steps on the data of the current version. The same steps give the same numbers.">
      {charts.length === 0 && <p className="text-text-muted">The report has no charts yet.</p>}
      <ul className="flex flex-col divide-y divide-border">
        {charts.map(({ page, visual }) => (
          <li key={visual.id} className="py-3">
            <ChartProcess page={page.name} visual={visual} filters={filtersOf(report.doc, page, visual, null)} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The file of a table and the number of rows after each step. */
export function TableProcess({ dataset }: { dataset: DatasetDetail }) {
  const { datasets } = useWorkspace();
  const names = new Map(datasets.map((d) => [d.id, d.name]));
  const { steps, rows, errors, verdicts, loading } = useTableProcess(dataset);
  const { source } = dataset;
  const last = rows[rows.length - 1];
  const equal = last !== null && last === dataset.row_count;
  return (
    <Card data-busy={loading || undefined} title={dataset.name} description={`Source: ${source.original_name}, imported ${new Date(source.imported_at).toLocaleString("en")}.`}>
      {source.content_hash && <p className="mb-3 text-xs break-all text-text-muted">Content of the file: {source.content_hash}</p>}
      <table className="w-full text-left">
        <thead>
          <tr className="text-xs text-text-muted">
            <th className="py-1 font-medium">Step</th>
            <th className="py-1 text-right font-medium">Rows</th>
            <th className="py-1 text-right font-medium">Change</th>
          </tr>
        </thead>
        <tbody>
          {["Read the source", ...steps.map((s) => describe(s, names))].map((text, i) => {
            const [before, now] = [i === 0 ? null : rows[i - 1], rows[i]];
            const error = i > 0 ? errors[i - 1] : null;
            return (
              <tr key={i} className="border-t border-border">
                <td className="py-1.5 pr-4">
                  {i + 1}. {text}
                  {error && <span className="ml-2 text-danger-text">{error.message}</span>}
                </td>
                <td className="py-1.5 text-right tabular-nums">{now === null ? "…" : number(now)}</td>
                <td className="py-1.5 text-right text-text-muted tabular-nums">{before === null || now === null || before === now ? "" : `${now > before ? "+" : "−"}${number(Math.abs(now - before))}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {last !== null && (
        <p className={equal ? "mt-3" : "mt-3 text-danger-text"} role="status">
          {equal
            ? `Verified: the steps run again give the ${number(last)} rows of the table.`
            : `The steps give ${number(last)} rows, but the table has ${number(dataset.row_count ?? 0)}. Another table changed after the last step. Refresh the data.`}
        </p>
      )}
      {verdicts.length > 0 && (
        <ul aria-label={`Quality rules of ${dataset.name}`} className="mt-3 border-t border-border pt-3">
          {verdicts.map(({ rule, result }, i) => (
            <li key={i} className={result.passed ? undefined : "text-danger-text"}>
              {result.passed ? "Correct" : "Failed"}: {describeRule(rule)}. <span className="text-text-muted">{result.message}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ChartProcess({ page, visual, filters }: { page: string; visual: Visual; filters: Visual["filters"] }) {
  const workspace = useWorkspace();
  const lines = processOf(visual, filters, workspace);
  return (
    <>
      <p>
        <span className="font-medium">{visual.title || autoTitle(visual) || VISUAL_NAMES[visual.kind]}</span>
        <span className="text-text-muted">
          {" "}
          · {VISUAL_NAMES[visual.kind]} · {page}
        </span>
      </p>
      <ol className="mt-1 list-decimal pl-5 text-text-muted">
        {lines.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ol>
    </>
  );
}

/** The table, the measures and the steps of a chart. */
function processOf(visual: Visual, filters: Visual["filters"], { tables, model }: Workspace): string[] {
  const field = visual.kind === "histogram" ? visual.wells.field?.[0] : undefined;
  const names = new Map(tables.map((t) => [t.id, t.name]));
  const nameOf = (id: string) => names.get(id) ?? id;
  if (field) return [`Read ${field.column} of ${nameOf(field.dataset)}`, "Count the rows of each interval of equal width"];
  const question = questionOf(visual, filters);
  if (!question) return ["The chart has no data yet."];
  try {
    const measures = measureClosure(model.doc, question.values.flatMap((v) => (v.measure ? [v.column] : [])));
    return [
      ...compile(question, { tables, model: model.doc }).flatMap((q) => [`Read ${nameOf(q.dataset)}`, ...q.steps.filter((s) => s.op !== "select" && s.op !== "sort").map((s) => describe(s, names))]),
      ...measures.map((m) => `${m.name} = ${m.formula}`),
    ];
  } catch (error) {
    if (error instanceof QueryError) return [error.message];
    throw error;
  }
}
