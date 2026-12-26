import { newId, type Field, type Filter, type Page, type ReportDoc, type Visual } from "./doc";
import { questionOf } from "./fields";
import type { Cell } from "./query";

/** The mark that the user selected in a visual. It filters the other visuals of the page. */
export type Cross = { visual: string; cells: Cell[]; filters: Filter[] };

/** A filter that keeps some values of a field. */
export function listFilter(field: Field, values: (string | null)[]): Filter {
  const { dataset, column, part } = field;
  return { id: newId(), field: { dataset, column, part }, mode: "list", values, condition: "equals", value: "", value2: "", count: 10 };
}

/** The cross filter of a mark. The same mark again removes the filter. */
export function crossOf(current: Cross | null, visual: Visual, cells: Cell[]): Cross | null {
  if (current?.visual === visual.id && JSON.stringify(current.cells) === JSON.stringify(cells)) return null;
  const question = questionOf(visual, []);
  const groups = question?.groups ?? [];
  // A mark of an open level is a part of the marks above it.
  const filters = [...(question?.filters ?? []), ...cells.flatMap((cell, i) => (groups[i] ? [listFilter(groups[i], [cell === null ? null : String(cell)])] : []))];
  return filters.length > 0 ? { visual: visual.id, cells, filters } : null;
}

/**
 * All filters that change a visual: the report, the page, the visual, the slicers of the page and the
 * cross filter. A slicer and the source of a cross filter do not filter themselves.
 */
export function filtersOf(report: ReportDoc, page: Page, visual: Visual, cross: Cross | null): Filter[] {
  return [
    ...report.filters,
    ...page.filters,
    ...visual.filters,
    ...page.visuals.flatMap((v) => (v.selection && v.kind === "slicer" && v.id !== visual.id ? [v.selection] : [])),
    ...(cross && cross.visual !== visual.id ? cross.filters : []),
  ];
}
