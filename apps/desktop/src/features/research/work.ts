import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { requestIdeas, type AiIdea } from "../ai/api";
import { completeProfile, personalColumns, type Ask, type Conclusion, type Work } from "../ai/build";
import { resultsText } from "../ai/verify";
import type { Roles } from "../analyze/roles";
import { completed, jobSchema } from "../jobs/api";
import type { Table } from "../model/doc";
import { newId } from "../report/doc";
import { fetchRows } from "../report/engine";
import type { StatTest } from "../statistics/api";
import { evidenceOf, toCheck, type Answered, type BadIdea, type Idea } from "./ideas";

/** The research of one table. The workspace keeps it while the project is open, and the tests stay in the list of Statistics. */
export type Research = Work & {
  /** What the model says about its ideas. */
  summary: string;
  ideas: Idea[];
  bad: BadIdea[];
  /** The ideas that the user does not want to run. */
  skipped: string[];
  /** The analysis of each idea that ran, or its error. A query has none of them. */
  done: Record<string, { analysis?: string | null; error?: string }>;
  conclusions: { conclusions: Conclusion[]; nextSteps: string[] } | null;
};

export const newResearch = (): Research => ({ phase: null, error: null, run: null, summary: "", ideas: [], bad: [], skipped: [], done: {}, conclusions: null });

const MAX_HYPOTHESIS = 1000;
/** Tells a model what the results are, because its instructions are about charts. */
export const INTRO = "These results are statistical tests, not charts. Each title is the hypothesis before the test.\n\n";

/** Checks the ideas with the table, and leaves out the ones that `known` has. A query runs here, because only the engine finds its errors. */
export async function checkIdeas(client: QueryClient, list: AiIdea[], byModel: boolean, table: Table, roles: Roles, known: Idea[]): Promise<{ ideas: Idea[]; bad: BadIdea[] }> {
  const ideas: Idea[] = [];
  const bad: BadIdea[] = [];
  const keys = new Set(known.map((i) => JSON.stringify(i.check)));
  for (const idea of list) {
    const check = toCheck(idea, table, roles);
    if (typeof check === "string") {
      bad.push({ idea, problem: check });
      continue;
    }
    const key = JSON.stringify(check);
    if (keys.has(key)) continue;
    keys.add(key);
    try {
      if (check.kind === "sql") await fetchRows(client, table.id, [{ op: "sql", query: check.query }], 1);
      ideas.push({ id: newId(), hypothesis: idea.hypothesis.trim().slice(0, MAX_HYPOTHESIS), reason: idea.reason, check, byModel });
    } catch (error) {
      bad.push({ idea, problem: (error as { message?: string }).message ?? "The query does not work." });
    }
  }
  return { ideas, bad };
}

/** Asks a model for ideas. It gets the results of the tests and the errors of its earlier ideas. */
export async function askIdeas(client: QueryClient, ask: Ask, table: Table, answered: Answered[], bad: BadIdea[]): Promise<{ summary: string; ideas: AiIdea[] }> {
  // Only the profile finds personal data in the values.
  await completeProfile(client, table.id);
  const evidence = evidenceOf(answered, await personalColumns(client, [table]), table.id);
  const notes = [
    evidence.length > 0 ? `Results of the earlier tests.\n${INTRO}${resultsText(evidence)}` : "",
    bad.length > 0 ? `Earlier ideas with errors:\n${bad.map((b) => `${JSON.stringify(b.idea)}\nError: ${b.problem}`).join("\n")}` : "",
  ];
  return requestIdeas({ ...ask, datasetId: table.id, notes: notes.filter(Boolean).join("\n\n") });
}

/** Runs the test of an idea in a job and returns the id of the analysis. The analysis keeps the hypothesis. */
export async function runTest(datasetId: string, test: StatTest, hypothesis: string, signal: AbortSignal): Promise<string | null> {
  const job = await invokeCommand("statistics_run", jobSchema, { datasetId, versionId: null, steps: [], test, expectation: hypothesis });
  const cancel = () => void invokeCommand("job_cancel", z.null(), { jobId: job.id }).catch(() => undefined);
  signal.addEventListener("abort", cancel);
  if (signal.aborted) cancel();
  return (await completed(job, "The test stopped.")).result_ref;
}
