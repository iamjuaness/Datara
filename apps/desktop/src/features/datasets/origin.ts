import { findMeasure, measureClosure, references, type ModelDoc, type Table } from "../model/doc";
import type { ReportDoc } from "../report/doc";
import { autoTitle, VISUAL_NAMES } from "../report/fields";
import type { Step } from "./api";
import { hasOrder, outputName } from "./steps";

export type Origin = {
  /** The steps that change the values or the name of the column, in order. */
  steps: Step[];
  /** The columns that the first step reads. A name can come from the source or from a joined table. */
  columns: string[];
};

/** The columns that a step reads to make `name`. `null` if the step does not change this column. */
function inputsOf(step: Step, name: string): string[] | null {
  switch (step.op) {
    case "rename":
      return step.to === name ? [step.from] : null;
    case "add_column":
      return step.name === name ? references(step.formula).map((r) => r.name) : null;
    case "split": {
      const names = step.names?.length ? step.names : Array.from({ length: step.parts }, (_, i) => `${step.column}_${i + 1}`);
      return names.includes(name) ? [step.column] : null;
    }
    case "aggregate": {
      const made = step.aggregations.find((a) => outputName(a) === name);
      if (!made) return null;
      return made.column == null || made.function === "measure" ? [] : [made.column];
    }
    case "unpivot":
      return step.name === name || step.value === name ? step.columns : null;
    case "add_index":
      return step.name === name ? [] : null;
    case "pivot":
      return step.values.includes(name) ? [step.column, ...(step.function === "count" ? [] : [step.value])] : null;
    case "window":
      return step.name === name ? [...(step.column ? [step.column] : []), ...(step.by ?? []), ...(step.order_by && hasOrder(step.function) ? [step.order_by] : [])] : null;
    case "bin":
    case "extract":
      return step.name === name ? [step.column] : null;
    case "encode":
      return (step.how === "ordinal" ? name === `${step.column}_code` : step.values.some((v) => name === `${step.column}_${v}`)) ? [step.column] : null;
    case "scale":
      return (step.name ?? step.column) === name ? [step.column] : null;
    case "fill_null": {
      const groups = step.strategy === "value" ? [] : [...(step.by ?? []), ...(step.bands ?? []).map((b) => b.column)];
      return name === step.column || name === step.flag ? [...new Set([step.column, ...groups])] : null;
    }
    case "remove_outliers": {
      const changed = { remove: null, cap: step.column, blank: step.column, flag: step.name ?? `${step.column}_outlier` }[step.action ?? "remove"];
      return changed === name ? [step.column, ...(step.by ?? [])] : null;
    }
    case "union":
      return step.source?.name === name ? [] : null;
    case "sql":
    case "promote_header":
      // All the columns can be new, so nothing before this step is certain.
      return [];
    case "cast":
    case "parse_date":
    case "parse_number":
    case "trim":
    case "change_case":
    case "replace":
    case "replace_pattern":
    case "split_rows":
    case "blank_values":
    case "map_values":
    case "unify":
    case "mask":
      return step.column === name ? [name] : null;
    case "select":
    case "drop":
    case "filter":
    case "sort":
    case "dedupe":
    case "join":
    case "drop_nulls":
    case "limit":
    case "sample":
    case "partition":
    case "remove_rows":
    case "skip_rows":
    case "remove_totals":
      // These steps change the rows, not the values. A new kind of step must select a case.
      return null;
  }
}

/** Follows a column from the current version back to the source. */
export function originOf(steps: Step[], column: string): Origin {
  let columns = [column];
  const found: Step[] = [];
  for (const step of [...steps].reverse()) {
    const read = columns.map((name) => inputsOf(step, name));
    if (read.every((r) => r === null)) continue;
    found.unshift(step);
    columns = [...new Set(columns.flatMap((name, i) => read[i] ?? [name]))];
  }
  return { steps: found, columns };
}

/** `true` if a step calculated `column`, or a column that it uses, from `source`. */
function madeFrom(steps: Step[], column: string, source: string): boolean {
  let read = [column];
  // The name of `source` at the current position in the recipe.
  let name = source;
  for (const step of [...steps].reverse()) {
    const own = inputsOf(step, name);
    const before = own === null ? name : step.op === "rename" ? step.from : own.includes(name) ? name : null;
    // The source does not exist before this step, so no earlier step can use it.
    if (before === null) return false;
    const inputs = read.map((r) => inputsOf(step, r));
    // A change of the source itself is not a calculation from it.
    if (read.some((r, i) => r !== name && inputs[i]?.includes(before))) return true;
    read = [...new Set(read.flatMap((r, i) => inputs[i] ?? [r]))];
    name = before;
  }
  return false;
}

/**
 * The features that give the answer to a model (data leakage): a step calculated them from the target,
 * or calculated the target from them. A SQL step hides the origin of its columns.
 */
export function leaksOf(steps: Step[], target: string, features: string[]): { fromTarget: string[]; ofTarget: string[] } {
  return {
    fromTarget: features.filter((f) => f !== target && madeFrom(steps, f, target)),
    ofTarget: features.filter((f) => f !== target && madeFrom(steps, target, f)),
  };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The measures, the charts and the relationships that use a column of a table. */
export function usesOf(table: Table, column: string, model: ModelDoc, report: ReportDoc, nameOf: (id: string) => string): string[] {
  const direct = model.measures.filter((m) =>
    references(m.formula).some((r) => same(r.name, column) && (r.table === null ? m.dataset === table.id && !findMeasure(model, r.name) : same(r.table, table.name))),
  );
  const isUsed = (measure: string) => measureClosure(model, [measure]).some((m) => direct.includes(m));
  const charts = report.pages.flatMap((page) =>
    page.visuals
      .filter((visual) => {
        const filters = [...visual.filters, ...(visual.selection ? [visual.selection] : [])].map((f) => f.field);
        const fields = [...Object.values(visual.wells).flat(), ...filters];
        return fields.some((f) => (f.measure ? isUsed(f.column) : f.dataset === table.id && f.column === column));
      })
      .map((visual) => `${visual.title || autoTitle(visual) || VISUAL_NAMES[visual.kind]} (${page.name})`),
  );
  const links = model.relationships.flatMap((r) =>
    r.from === table.id && r.fromColumn === column ? [`Relationship with ${nameOf(r.to)}`] : r.to === table.id && r.toColumn === column ? [`Relationship with ${nameOf(r.from)}`] : [],
  );
  return [...direct.map((m) => `Measure ${m.name}`), ...charts, ...links];
}
