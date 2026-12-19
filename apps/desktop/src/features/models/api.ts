import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { stepSchema, type Step } from "../datasets/api";
import { jobSchema, jobsKey } from "../jobs/api";

// Keep in sync with crates/domain/src/model.rs.
const specSchema = z.object({
  task: z.enum(["regression", "classification"]),
  algorithm: z.enum(["linear", "random_forest", "gradient_boosting"]),
  target: z.string(),
  features: z.array(z.string()),
});

export type ModelSpec = z.infer<typeof specSchema>;

const modelSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  dataset_id: z.string(),
  version_id: z.string(),
  name: z.string(),
  spec: specSchema,
  steps: z.array(stepSchema),
  result: z.object({
    metrics: z.array(z.object({ name: z.string(), value: z.number().nullable() })),
    table: z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) }).nullable(),
    conclusion: z.string(),
  }),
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

/** Starts a job that adds a `prediction` column and saves a new version. */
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
