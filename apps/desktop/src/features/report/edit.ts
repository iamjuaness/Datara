import { newId, newPage, type Field, type Filter, type Page, type ReportDoc, type Visual } from "./doc";
import { newVisual } from "./fields";
import { freePlace, freeSpot } from "./geometry";
import { withPages } from "./quickReport";

/** The page that receives the results of the analysis tools. */
export const FINDINGS = "Findings";

/** Adds a result of an analysis as a text to the page of findings. */
export function addFinding(doc: ReportDoc, title: string, text: string): ReportDoc {
  const page = doc.pages.find((p) => p.name === FINDINGS);
  if (!page) return addFinding({ ...doc, pages: [...doc.pages, newPage(FINDINGS)] }, title, text);
  const lines = text.split("\n").reduce((sum, line) => sum + Math.ceil((line.length || 1) / 80), 0);
  const [w, h] = [610, Math.min(60 + lines * 20, page.height - 40)];
  const note: Visual = { ...newVisual("text", 0, 0), ...freePlace(page, w, h), w, h, title, text, options: { fontSize: 14, background: true } };
  return updatePage(doc, page.id, (p) => ({ ...p, visuals: [...p.visuals, note] }));
}

/** The first page that receives the recommended charts. */
export const CHARTS = "Charts";

/** Adds charts to the pages `Charts`, `Charts 2` and so on. A full page starts the next one. */
export function addCharts(doc: ReportDoc, visuals: Visual[]): ReportDoc {
  return visuals.reduce((current, visual) => {
    for (let n = 1; ; n++) {
      const name = n === 1 ? CHARTS : `${CHARTS} ${n}`;
      const page = current.pages.find((p) => p.name === name);
      const spot = freeSpot(page ?? newPage(name), visual.w, visual.h) ?? (page ? null : { x: 20, y: 20 });
      if (!spot) continue;
      const next = { ...visual, ...spot, id: newId() };
      if (page) return updatePage(current, page.id, (p) => ({ ...p, visuals: [...p.visuals, next] }));
      return withPages(current, [{ ...newPage(name), visuals: [next] }]);
    }
  }, doc);
}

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
