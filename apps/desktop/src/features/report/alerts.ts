import { useQueries, useQueryClient } from "@tanstack/react-query";
import type { Format } from "../model/doc";
import { useWorkspace } from "../workspace/context";
import type { Page, ReportDoc, Visual } from "./doc";
import { fetchAnswer } from "./engine";
import { autoTitle, fieldFormat, questionOf, VISUAL_NAMES } from "./fields";
import { filtersOf } from "./filters";
import { formatNumber } from "./format";

/** The visuals that can have an alert: they show one main value. */
export const ALERT_KINDS: Visual["kind"][] = ["card", "kpi", "gauge"];

/** `true` if the value of a visual is on the wrong side of its limit. */
export function isActive(visual: Visual, value: unknown): value is number {
  const { alert } = visual.options;
  if (!alert || typeof value !== "number") return false;
  return alert.when === "above" ? value > alert.value : value < alert.value;
}

export const alertText = (visual: Visual, format: Format) => (visual.options.alert ? `${visual.options.alert.when === "above" ? "Above" : "Below"} the limit of ${formatNumber(visual.options.alert.value, format)}` : "");

export type Alert = { id: string; page: Page; title: string; value: string; text: string; active: boolean; /** The limit and the question. */ key: string };

const watched = (doc: ReportDoc) => doc.pages.flatMap((page) => page.visuals.filter((v) => v.options.alert && ALERT_KINDS.includes(v.kind)).map((visual) => ({ page, visual })));

/** The values with a limit, for the current data. `ready` is `true` when Datara knows all of them. */
export function useAlerts(): { alerts: Alert[]; ready: boolean } {
  const { report, tables, model, recipes } = useWorkspace();
  const client = useQueryClient();
  const items = watched(report.doc).map((item) => ({ ...item, question: questionOf(item.visual, filtersOf(report.doc, item.page, item.visual, null)) }));
  const { measures, relationships } = model.doc;
  const results = useQueries({
    queries: items.map(({ question }) => ({
      queryKey: ["datasets", "alert", question, tables, measures, relationships, recipes],
      queryFn: async () => (question ? ((await fetchAnswer(client, question, { tables, model: model.doc }, recipes)).rows[0]?.[0] ?? null) : null),
      staleTime: Infinity,
      retry: false,
    })),
  });
  const alerts = items.flatMap(({ page, visual, question }, i): Alert[] => {
    const value = results[i].data;
    const field = visual.wells.values?.[0];
    if (!field) return [];
    const format = fieldFormat(field, model.doc, visual.options);
    return [
      {
        id: visual.id,
        page,
        title: visual.title || autoTitle(visual) || VISUAL_NAMES[visual.kind],
        value: typeof value === "number" ? formatNumber(value, format) : "",
        text: alertText(visual, format),
        active: isActive(visual, value),
        key: JSON.stringify([visual.options.alert, question]),
      },
    ];
  });
  return { alerts, ready: results.every((r) => !r.isFetching) };
}
