import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { stepSchema, type Step } from "../datasets/api";
import { jobSchema, jobsKey } from "../jobs/api";

const comparison = z.enum(["auto", "means", "ranks"]);

// Keep in sync with crates/domain/src/statistics.rs.
export const testSchema = z.discriminatedUnion("test", [
  z.object({ test: z.literal("compare"), column: z.string(), group: z.string(), method: comparison }),
  z.object({ test: z.literal("paired"), before: z.string(), after: z.string(), method: comparison }),
  z.object({ test: z.literal("correlation"), left: z.string(), right: z.string(), method: z.enum(["auto", "pearson", "spearman", "kendall"]) }),
  z.object({ test: z.literal("logistic"), target: z.string(), features: z.array(z.string()), positive: z.string().nullable() }),
  z.object({ test: z.literal("ab_test"), variant: z.string(), outcome: z.string(), control: z.string().nullable() }),
  z.object({ test: z.literal("survival"), duration: z.string(), event: z.string().nullable(), group: z.string().nullable() }),
  z.object({ test: z.literal("simulation"), date: z.string(), value: z.string(), horizon: z.number().int(), target: z.number().nullable() }),
  z.object({ test: z.literal("components"), columns: z.array(z.string()) }),
  z.object({ test: z.literal("chi_square"), left: z.string(), right: z.string() }),
  z.object({ test: z.literal("normality"), column: z.string() }),
  z.object({ test: z.literal("regression"), target: z.string(), features: z.array(z.string()) }),
  z.object({ test: z.literal("forecast"), date: z.string(), value: z.string(), horizon: z.number().int() }),
  z.object({
    test: z.literal("discover"),
    measure: z.string(),
    dimensions: z.array(z.string()),
    date: z.string().nullable(),
  }),
]);

export type StatTest = z.infer<typeof testSchema>;

const tableSchema = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) });
export type StatTable = z.infer<typeof tableSchema>;

const studySchema = z.object({
  expectation: z.string().nullable(),
  method: z.string(),
  reason: z.string(),
  hypothesis: z.string().nullable(),
  assumptions: z.array(z.object({ name: z.string(), ok: z.boolean().nullable(), detail: z.string() })),
  effect: z.object({ name: z.string(), value: z.number().nullable(), low: z.number().nullable(), high: z.number().nullable(), size: z.string() }).nullable(),
  limits: z.array(z.string()),
  details: tableSchema.nullable(),
});

const analysisSchema = z.object({
  id: z.string(),
  dataset_id: z.string(),
  version_id: z.string(),
  title: z.string(),
  test: testSchema,
  steps: z.array(stepSchema),
  result: z.object({
    metrics: z.array(z.object({ name: z.string(), value: z.number().nullable() })),
    table: tableSchema.nullable(),
    conclusion: z.string(),
    /** The analyses before stage 18 have none. */
    study: studySchema.optional(),
  }),
  created_at: z.string(),
});

export type Analysis = z.infer<typeof analysisSchema>;

const statusSchema = z.object({
  available: z.boolean(),
  version: z.string().nullable(),
  message: z.string().nullable(),
});

/** Tells if the Python Worker can run. The check starts `uv --version`, so the app keeps the answer. */
export function useStatisticsStatus() {
  return useQuery({
    queryKey: ["statistics", "status"],
    queryFn: () => invokeCommand("statistics_status", statusSchema),
    staleTime: Infinity,
  });
}

/** The analyses of a dataset. The job events invalidate ["datasets"], so a completed test shows here. */
export function useAnalyses(datasetId: string) {
  return useQuery({
    queryKey: ["datasets", datasetId, "analyses"],
    queryFn: () => invokeCommand("analysis_list", z.array(analysisSchema), { datasetId }),
  });
}

/** Starts a job that runs a test on the recipe result of a version. A `null` version is the current version. */
export function useRunTest(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; versionId: string | null; steps: Step[]; test: StatTest; expectation: string | null }) =>
      invokeCommand("statistics_run", jobSchema, args),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

export function useDeleteAnalysis(datasetId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (analysisId: string) => invokeCommand("analysis_delete", z.null(), { analysisId }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["datasets", datasetId, "analyses"] }),
  });
}
