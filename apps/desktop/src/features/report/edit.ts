import type { Field, Filter, Page, ReportDoc, Visual } from "./doc";

/** Changes one page of the report. */
export function updatePage(doc: ReportDoc, pageId: string, update: (page: Page) => Page): ReportDoc {
  return { ...doc, pages: doc.pages.map((p) => (p.id === pageId ? update(p) : p)) };
}

/** Changes some visuals of a page. */
export function updateVisuals(doc: ReportDoc, pageId: string, ids: string[], update: (visual: Visual) => Visual): ReportDoc {
  return updatePage(doc, pageId, (page) => ({
    ...page,
    visuals: page.visuals.map((v) => (ids.includes(v.id) ? update(v) : v)),
  }));
}

/** Changes all fields of a report: the fields of the visuals, the filters and the slicers. */
function mapFields(doc: ReportDoc, change: (field: Field) => Field): ReportDoc {
  const filter = (f: Filter): Filter => ({ ...f, field: change(f.field) });
  return {
    ...doc,
    filters: doc.filters.map(filter),
    pages: doc.pages.map((page) => ({
      ...page,
      filters: page.filters.map(filter),
      visuals: page.visuals.map((v) => ({
        ...v,
        wells: Object.fromEntries(Object.entries(v.wells).map(([well, fields]) => [well, fields?.map(change)])),
        filters: v.filters.map(filter),
        selection: v.selection && filter(v.selection),
      })),
    })),
  };
}

/** Changes the name of a measure in the report. */
export function renameField(doc: ReportDoc, from: string, to: string): ReportDoc {
  return mapFields(doc, (f) => (f.measure && f.column === from ? { ...f, column: to } : f));
}
