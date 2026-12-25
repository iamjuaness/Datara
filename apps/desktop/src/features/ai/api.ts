import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import type { Step } from "../datasets/api";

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
