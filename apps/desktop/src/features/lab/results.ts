import { useQueries, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";

const text = z.string();
const analysisSchema = z.object({
  id: text,
  title: text,
  created_at: text,
  result: z.object({ conclusion: text, study: z.object({ expectation: text.nullable() }).optional() }),
});
const modelSchema = z.object({ id: text, name: text, dataset_id: text, created_at: text, result: z.object({ conclusion: text }) });
const ruleResultSchema = z.object({ passed: z.boolean(), message: text, examples: z.array(text) });

/** The tests of a table with only the parts that the lab shows. A completed job reads them again. */
export function analysesQuery(datasetId: string) {
  return { queryKey: ["datasets", datasetId, "analyses", "lab"], queryFn: () => invokeCommand("analysis_list", z.array(analysisSchema), { datasetId }), retry: false };
}

/** The models of a project with only the parts that the lab shows. */
export function modelsQuery(projectId: string) {
  return { queryKey: ["projects", projectId, "models", "lab"], queryFn: () => invokeCommand("model_list", z.array(modelSchema), { projectId }), retry: false };
}

/** The tests, the models and the quality rules that fail, for all the tables. */
export function useResults(projectId: string, datasetIds: string[]) {
  const analyses = useQueries({ queries: datasetIds.map(analysesQuery) });
  const models = useQuery(modelsQuery(projectId)).data ?? [];
  const rules = useQueries({
    // The key and the form of `useRuleResults`, so the engine checks the rules one time.
    queries: datasetIds.map((datasetId) => ({
      queryKey: ["datasets", datasetId, "rules", "results"],
      queryFn: () => invokeCommand("dataset_check_rules", z.array(ruleResultSchema), { datasetId }),
      retry: false,
    })),
  });
  return {
    tests: analyses.flatMap((q) => q.data ?? []),
    models,
    failed: Object.fromEntries(datasetIds.map((id, i) => [id, (rules[i].data ?? []).filter((r) => !r.passed).map((r) => r.message)])),
  };
}
