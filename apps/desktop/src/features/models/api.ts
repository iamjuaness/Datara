import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { stepSchema, type Step } from "../datasets/api";
import { jobSchema, jobsKey } from "../jobs/api";
import { CATALOG, type AlgorithmName } from "./catalog";

// Keep in sync with crates/domain/src/model.rs.
const algorithmSchema = z.enum(["auto", ...(Object.keys(CATALOG) as AlgorithmName[])]);
/** The settings by hand: the values of each algorithm as texts. */
const settingsSchema = z.record(z.string(), z.record(z.string(), z.string()));
const metricSchema = z.enum(["r2", "mae", "rmse", "rmsle", "accuracy", "balanced_accuracy", "f1_macro", "roc_auc", "log_loss"]);

const specSchema = z.object({
  task: z.enum(["regression", "classification", "survival", "segments", "anomalies"]),
  algorithm: algorithmSchema,
  /** Empty for a task without a target. The time for a survival task. */
  target: z.string(),
  /** Tells if the event of a survival task happened. */
  event: z.string().optional(),
  features: z.array(z.string()),
  /** The newest rows of this date column are the test rows. */
  date: z.string().optional(),
  /** The rows with the same value are all in the training or all in the test. */
  group: z.string().optional(),
  /** Without it, Datara selects the score. */
  metric: metricSchema.optional(),
  /** Searches better settings of the algorithms. */
  tune: z.boolean().optional(),
  /** The algorithms to compare. Without them, Datara compares the usual ones. */
  algorithms: z.array(algorithmSchema).optional(),
  settings: settingsSchema.optional(),
  /** The parts of the cross-validation. */
  folds: z.number().optional(),
  /** The percent of the rows for the test. */
  test_share: z.number().optional(),
  /** Without a value, each algorithm uses its recommendation. */
  preparation: z
    .object({
      blanks: z.enum(["median", "mean", "neighbors", "iterative", "keep"]).optional(),
      blank_marks: z.boolean().optional(),
      scale: z.enum(["standard", "robust", "none"]).optional(),
      categories: z.enum(["one_hot", "ordinal"]).optional(),
      levels: z.number().optional(),
    })
    .optional(),
  /** The number of segments. */
  clusters: z.number().optional(),
  unusual_percent: z.string().optional(),
});

export type ModelSpec = z.infer<typeof specSchema>;
export type Preparation = NonNullable<ModelSpec["preparation"]>;
export type ModelMetric = z.infer<typeof metricSchema>;

const tableSchema = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) });
const metricsSchema = z.array(z.object({ name: z.string(), value: z.number().nullable() }));

const curveSchema = z.object({
  /** The test rows that have the value to find. */
  positives: z.number(),
  negatives: z.number(),
  /** The limit of the chance, the correct alarms and the false alarms. The highest limit is first. */
  points: z.array(z.tuple([z.number(), z.number(), z.number()])),
});

export type Curve = z.infer<typeof curveSchema>;

const chartSchema = z.object({
  kind: z.enum(["predicted", "residuals", "calibration", "learning", "effect"]),
  title: z.string(),
  /** The names of the axes. */
  x: z.string(),
  y: z.string(),
  /** The texts of the x axis, for a column with categories. The x of a point is then a position. */
  labels: z.array(z.string()),
  series: z.array(z.object({ name: z.string(), points: z.array(z.tuple([z.number(), z.number()])) })),
  conclusion: z.string(),
});

export type ModelChart = z.infer<typeof chartSchema>;

const candidateSchema = z.object({
  algorithm: z.string(),
  score: z.number(),
  spread: z.number().nullable(),
  train: z.number().nullish(),
  seconds: z.number().nullable(),
  chosen: z.boolean(),
  /** The algorithms of the candidate with their settings. A model before stage 31 has none. */
  settings: settingsSchema.optional(),
});

export type Candidate = z.infer<typeof candidateSchema>;

const checkSchema = z.object({
  created_at: z.string(),
  dataset_name: z.string(),
  version_number: z.number(),
  result: z.object({
    level: z.enum(["stable", "watch", "changed"]),
    metrics: metricsSchema,
    table: tableSchema,
    conclusion: z.string(),
    notes: z.array(z.string()),
  }),
});

export type ModelCheck = z.infer<typeof checkSchema>;

const reportSchema = z.object({
  algorithm: algorithmSchema.nullable(),
  level: z.enum(["good", "fair", "weak"]).nullable(),
  score_name: z.string(),
  candidates: z.array(candidateSchema),
  notes: z.array(z.string()),
  confusion: z.object({ labels: z.array(z.string()), counts: z.array(z.array(z.number())) }).nullable(),
  positive: z.string().nullable(),
  points: z.array(z.tuple([z.number(), z.number()])),
  inputs: z.array(z.object({ name: z.string(), kind: z.enum(["number", "category", "date"]), value: z.string(), options: z.array(z.string()) })),
  /** A model before stage 19 does not have the next values. */
  score: z.number().nullish(),
  /** The mark of the test rows. */
  test_rows: z.string().nullish(),
  curve: curveSchema.nullish(),
  settings: z.array(z.tuple([z.string(), z.string()])).optional(),
  /** The errors and the effect of the most important columns. */
  charts: z.array(chartSchema).optional(),
  /** What the analyst can say about the model, and what not. */
  findings: z.array(z.string()).optional(),
  /** The checks with later data, newest first. */
  checks: z.array(checkSchema).optional(),
});

export type ModelReport = z.infer<typeof reportSchema>;

const resultSchema = z.object({
  metrics: metricsSchema,
  table: tableSchema.nullable(),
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
    mutationFn: (args: { modelId: string; datasetId: string; versionId: string | null; steps: Step[]; options: { threshold: number | null; outOfFold: boolean } }) =>
      invokeCommand("model_predict", jobSchema, args),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

/** Starts a job that compares a version with the training data. The result is the first check of the model. */
export function useCheckModel(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { modelId: string; datasetId: string; versionId: string | null; steps: Step[] }) => invokeCommand("model_check", jobSchema, args),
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
