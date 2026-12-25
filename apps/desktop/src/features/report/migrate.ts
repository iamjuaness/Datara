import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { chartSchema, dashboardSchema, type Chart, type Dashboard } from "./api";
import { emptyReport, newId, newPage, type Field, type Filter, type Page, type ReportDoc, type Visual } from "./doc";

const KINDS = { bar: "column", line: "line", scatter: "scatter", pie: "pie" } as const;

function toVisual(chart: Chart, place: { x: number; y: number; w: number }): Visual {
  const { kind, x, y, aggregation } = chart.spec;
  const axis: Field = { dataset: chart.dataset_id, column: x };
  const value: Field = { dataset: chart.dataset_id, column: y ?? "", fn: y === null ? "count" : aggregation };
  return {
    id: newId(),
    kind: KINDS[kind],
    ...place,
    h: 320,
    title: chart.name,
    wells: kind === "scatter" ? { x: [axis], y: [value] } : { axis: [axis], values: [value] },
    filters: [],
    options: {},
    text: "",
    selection: null,
  };
}

/** Puts visuals in rows of two. A wide visual uses a full row. */
function layout(name: string, items: { chart: Chart; wide: boolean }[]): Page {
  const page = newPage(name);
  let [column, y] = [0, 20];
  for (const { chart, wide } of items) {
    if (wide && column === 1) [column, y] = [0, y + 340];
    page.visuals.push(toVisual(chart, { x: 20 + column * 630, y, w: wide ? 1240 : 610 }));
    if (wide || column === 1) [column, y] = [0, y + 340];
    else column = 1;
  }
  page.height = Math.max(720, y + (column === 1 ? 340 : 0));
  return page;
}

/** Makes report pages from the charts and the dashboards of version 1.0.0-beta.1 (spec 11.20). */
export function toReport(charts: Chart[], dashboards: Dashboard[]): ReportDoc {
  const pages = dashboards.map((dashboard) => {
    const items = dashboard.layout.items.flatMap((item) => {
      const chart = charts.find((c) => c.id === item.chart_id);
      return chart ? [{ chart, wide: item.wide }] : [];
    });
    const page = layout(dashboard.name, items);
    const old = dashboard.layout.filter;
    if (old) {
      const field: Field = { dataset: old.dataset_id, column: old.column };
      const filter: Filter = {
        id: newId(),
        field,
        mode: "rule",
        values: [],
        condition: old.condition,
        value: old.value ?? "",
        value2: "",
        count: 10,
      };
      page.filters.push(filter);
    }
    return page;
  });
  const used = new Set(dashboards.flatMap((d) => d.layout.items.map((i) => i.chart_id)));
  const others = charts.filter((c) => !used.has(c.id));
  if (others.length > 0) pages.push(layout("Charts", others.map((chart) => ({ chart, wide: false }))));
  return pages.length > 0 ? { ...emptyReport(), pages } : emptyReport();
}

/** The first report of a project. */
export async function initialReport(projectId: string): Promise<ReportDoc> {
  const [charts, dashboards] = await Promise.all([
    invokeCommand("chart_list", z.array(chartSchema), { projectId }),
    invokeCommand("dashboard_list", z.array(dashboardSchema), { projectId }),
  ]);
  return toReport(charts, dashboards);
}
