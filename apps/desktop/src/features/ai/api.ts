import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import type { Step } from "../datasets/api";

const statusKey = ["ai", "status"] as const;

/** Tells if an API key is stored. The backend never returns the key. */
export function useAiStatus() {
  return useQuery({
    queryKey: statusKey,
    queryFn: () =>
      invokeCommand("ai_status", z.object({ has_key: z.boolean(), models: z.array(z.string()) }), {}),
  });
}

export function useSetKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => invokeCommand("ai_set_key", z.null(), { key }),
    onSuccess: () => client.invalidateQueries({ queryKey: statusKey }),
  });
}

export function useDeleteKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => invokeCommand("ai_delete_key", z.null(), {}),
    onSuccess: () => client.invalidateQueries({ queryKey: statusKey }),
  });
}

const answerSchema = z.object({ answer: z.string(), sql: z.string().nullable() });

export type AiAnswer = z.infer<typeof answerSchema>;

export function useAsk() {
  return useMutation({
    mutationFn: (args: { datasetId: string; versionId: string | null; steps: Step[]; model: string; question: string }) =>
      invokeCommand("ai_ask", answerSchema, args),
  });
}
