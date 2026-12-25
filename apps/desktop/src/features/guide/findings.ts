import type { QueryClient } from "@tanstack/react-query";
import type { ModelDoc, Table } from "../model/doc";
import type { ReportDoc, Visual } from "../report/doc";
import { addFinding, FINDINGS } from "../report/edit";
import { fetchAnswer } from "../report/engine";
import { autoTitle, fieldFormat, questionOf } from "../report/fields";
import { filtersOf } from "../report/filters";
import { narrative } from "../report/narrative";
import { QueryError } from "../report/query";
import { isOrdered, shape } from "../report/shape";

export type Finding = { title: string; text: string };

/** The page of findings holds this number of texts. */
const MAX_FINDINGS = 6;

/** Sentences about the charts of a report, from their results and with rules (spec 11.21). */
export async function findingsOf(client: QueryClient, report: ReportDoc, tables: Table[], model: ModelDoc): Promise<Finding[]> {
  const found = new Map<string, Finding>();
  for (const page of report.pages.filter((p) => p.name !== FINDINGS)) {
    for (const visual of page.visuals) {
      const { axis, values } = visual.wells;
      if (!axis?.[0] || !values?.[0] || visual.kind === "insights") continue;
      const title = visual.title || autoTitle(visual);
      // Two charts with the same fields give the same sentences.
      const key = JSON.stringify([axis[0], values[0]]);
      if (found.has(key) || found.size >= MAX_FINDINGS) continue;
      const one: Visual = { ...visual, kind: "insights", wells: { axis: [axis[0]], values: [values[0]] }, options: {} };
      const question = questionOf(one, filtersOf(report, page, visual, null));
      if (!question) continue;
      try {
        const answer = await fetchAnswer(client, question, { tables, model });
        const ordered = isOrdered(axis[0], answer.types[0]);
        const lines = narrative(shape(answer, one, question.groups, question.values), axis[0], values[0], fieldFormat(values[0], model), ordered);
        found.set(key, { title, text: lines.map((line) => `• ${line}`).join("\n") });
      } catch (error) {
        // A chart with an error has no result to explain.
        if (!(error instanceof QueryError)) throw error;
      }
    }
  }
  return [...found.values()];
}

/** Writes the findings on their page. A finding with the same title changes. */
export function withFindings(doc: ReportDoc, findings: Finding[]): ReportDoc {
  const titles = findings.map((f) => f.title);
  const pages = doc.pages.map((p) => (p.name === FINDINGS ? { ...p, visuals: p.visuals.filter((v) => v.kind !== "text" || !titles.includes(v.title ?? "")) } : p));
  return findings.reduce((current, f) => addFinding(current, f.title, f.text), { ...doc, pages });
}
