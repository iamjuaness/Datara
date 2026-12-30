import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import type { Step } from "../datasets/api";
import { invokeCommand } from "../../lib/ipc";

export const PROVIDERS = ["openrouter", "ollama", "anthropic"] as const;

export type Provider = (typeof PROVIDERS)[number];

const providerSchema = z.object({ id: z.enum(PROVIDERS), needs_key: z.boolean(), has_key: z.boolean() });

const modelSchema = z.object({ id: z.string(), name: z.string(), free: z.boolean() });

const statusKey = ["ai", "status"] as const;

/** Lists the providers and tells if each one has an API key. The backend never returns a key. */
export function useAiStatus() {
  return useQuery({
    queryKey: statusKey,
    queryFn: () => invokeCommand("ai_status", z.array(providerSchema), {}),
  });
}

/** Lists the models of a provider. The first one is the default. */
export function useAiModels(provider: Provider, enabled: boolean) {
  return useQuery({
    queryKey: ["ai", "models", provider],
    queryFn: () => invokeCommand("ai_models", z.array(modelSchema), { provider }),
    enabled,
    retry: false,
    staleTime: 10 * 60_000,
  });
}

export function useSetKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { provider: Provider; key: string }) => invokeCommand("ai_set_key", z.null(), args),
    onSuccess: () => client.invalidateQueries({ queryKey: statusKey }),
  });
}

export function useDeleteKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (provider: Provider) => invokeCommand("ai_delete_key", z.null(), { provider }),
    onSuccess: () => client.invalidateQueries({ queryKey: statusKey }),
  });
}

// Keep in sync with crates/domain/src/ai.rs.
const planStepSchema = z.object({
  table: z.string(),
  action: z.enum([
    "trim",
    "unify",
    "remove_totals",
    "parse_date",
    "parse_number",
    "remove_duplicates",
    "remove_column",
    "rename_column",
    "add_column",
    "fill_blanks",
    "remove_blank_rows",
    "keep_rows",
    "remove_rows",
    "remove_outliers",
    "split_column",
    "split_rows",
    "blank_values",
  ]),
  column: z.string(),
  value: z.string(),
  reason: z.string(),
});
const planMeasureSchema = z.object({ name: z.string(), table: z.string(), formula: z.string(), percent: z.boolean(), reason: z.string() });
const planChartSchema = z.object({
  kind: z.enum(["card", "kpi", "line", "area", "column", "bar", "donut", "heatmap", "scatter", "histogram", "boxplot", "table", "matrix"]),
  title: z.string(),
  table: z.string(),
  group: z.string(),
  period: z.enum(["none", "year", "quarter", "month", "week", "day", "month_of_year", "weekday"]),
  second_group: z.string(),
  value: z.string(),
  summary: z.enum(["sum", "mean", "median", "min", "max", "count", "distinct", "measure"]),
  goal: z.string(),
  reason: z.string(),
});
const planSchema = z.object({
  summary: z.string(),
  cleaning: z.array(planStepSchema),
  measures: z.array(planMeasureSchema),
  pages: z.array(z.object({ name: z.string(), filters: z.array(z.string()), charts: z.array(planChartSchema) })),
});
/** The plan of the model. Datara checks each item before it uses it. */
export type AiPlan = Omit<z.infer<typeof planSchema>, "cleaning"> & { cleaning: PlanStep[] };
/** `step` is the change of the analyst, and `proposed` is the step of the model before it. */
export type PlanStep = z.infer<typeof planStepSchema> & { step?: Step; proposed?: Step };
export type PlanChart = z.infer<typeof planChartSchema>;

const conclusionsSchema = z.object({
  findings: z.array(z.object({ title: z.string(), text: z.string(), chart: z.number() })),
  next_steps: z.array(z.string()),
});
export type AiConclusions = z.infer<typeof conclusionsSchema>;

type Request = { provider: Provider; model: string; goal: string };

/** Asks a model for a plan. The backend sends a summary of the tables and the notes, never the rows. */
export function requestPlan(args: Request & { datasetIds: string[]; notes: string }): Promise<AiPlan> {
  return invokeCommand("ai_plan", planSchema, args);
}

const ideaSchema = z.object({
  hypothesis: z.string(),
  reason: z.string(),
  method: z.enum(["compare", "paired", "correlation", "chi_square", "regression", "logistic", "ab_test", "sql", "python"]),
  columns: z.array(z.string()),
  code: z.string(),
});
const researchSchema = z.object({ ideas: z.array(ideaSchema) });
/** A hypothesis and the way to check it. Datara checks its columns and its code before it shows it. */
export type AiIdea = z.infer<typeof ideaSchema>;

/** Asks a model for ideas about a table. The backend sends a summary of the table and the notes, never the rows. */
export function requestIdeas(args: Request & { datasetId: string; notes: string }): Promise<z.infer<typeof researchSchema>> {
  return invokeCommand("ai_research", researchSchema, args);
}

/** Asks a model what the results of the charts say. */
export function requestConclusions(args: Request & { projectId: string; results: string }): Promise<AiConclusions> {
  return invokeCommand("ai_conclude", conclusionsSchema, args);
}

const answerSchema = z.object({ answer: z.string(), sql: z.string().nullable() });

export type AiAnswer = z.infer<typeof answerSchema>;

export function useAsk() {
  return useMutation({
    mutationFn: (args: {
      datasetId: string;
      versionId: string | null;
      steps: Step[];
      provider: Provider;
      model: string;
      question: string;
    }) => invokeCommand("ai_ask", answerSchema, args),
  });
}
