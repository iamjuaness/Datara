import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { stepSchema, type Step } from "../datasets/api";
import { jobSchema, jobsKey } from "../jobs/api";

// Keep in sync with crates/domain/src/model.rs.
const algorithmSchema = z.enum(["auto", "linear", "random_forest", "gradient_boosting"]);

const specSchema = z.object({
  task: z.enum(["regression", "classification", "segments", "anomalies"]),
  algorithm: algorithmSchema,
  /** Empty for a task without a target. */
  target: z.string(),
  features: z.array(z.string()),
  /** The newest rows of this date column are the test rows. */
  date: z.string().optional(),
});

export type ModelSpec = z.infer<typeof specSchema>;

const reportSchema = z.object({
  algorithm: algorithmSchema.nullable(),
  level: z.enum(["good", "fair", "weak"]).nullable(),
  score_name: z.string(),
  candidates: z.array(z.object({ algorithm: z.string(), score: z.number(), spread: z.number().nullable(), seconds: z.number().nullable(), chosen: z.boolean() })),
  notes: z.array(z.string()),
  confusion: z.object({ labels: z.array(z.string()), counts: z.array(z.array(z.number())) }).nullable(),
  positive: z.string().nullable(),
  points: z.array(z.tuple([z.number(), z.number()])),
  inputs: z.array(z.object({ name: z.string(), kind: z.enum(["number", "category", "date"]), value: z.string(), options: z.array(z.string()) })),
});

export type ModelReport = z.infer<typeof reportSchema>;

const resultSchema = z.object({
  metrics: z.array(z.object({ name: z.string(), value: z.number().nullable() })),
  table: z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) }).nullable(),
  conclusion: z.string(),
  /** A model of an older version of Datara has no report. */
  report: reportSchema.optional(),
});

const modelSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  dataset_id: z.string(),
  version_id: z.string(),
  name: z.string(),
  spec: specSchema,
  steps: z.array(stepSchema),
  result: resultSchema,
  created_at: z.string(),
});

export type Model = z.infer<typeof modelSchema>;

const modelsKey = (projectId: string) => ["projects", projectId, "models"] as const;

/** The models of a project. A completed training job invalidates ["projects", id, ...], so it shows here. */
export function useModels(projectId: string) {
  return useQuery({
    queryKey: modelsKey(projectId),
    queryFn: () => invokeCommand("model_list", z.array(modelSchema), { projectId }),
  });
}

/** Starts a job that trains a model on the recipe result of a version. */
export function useTrainModel(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; versionId: string | null; steps: Step[]; name: string; spec: ModelSpec }) =>
      invokeCommand("model_train", jobSchema, args),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

/** Uses a model with one row. The conclusion is the prediction. A feature without a value is blank. */
export function usePredictOne() {
  return useMutation({
    mutationFn: (args: { modelId: string; values: Record<string, string> }) => invokeCommand("model_predict_one", resultSchema, args),
  });
}

/** Starts a job that adds the columns of the model and saves a new version. */
export function usePredict(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { modelId: string; datasetId: string; versionId: string | null; steps: Step[] }) =>
      invokeCommand("model_predict", jobSchema, args),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

export function useDeleteModel(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (modelId: string) => invokeCommand("model_delete", z.null(), { modelId }),
    onSuccess: () => client.invalidateQueries({ queryKey: modelsKey(projectId) }),
  });
}
