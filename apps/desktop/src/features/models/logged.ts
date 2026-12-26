import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { newId } from "../report/doc";

// Keep in sync with `LoggedModel` in crates/domain/src/notebook.rs.
export const loggedSchema = z.object({
  name: z.string(),
  metric: z.string(),
  score: z.number(),
  train: z.number().nullable(),
  test: z.number().nullable(),
  lower_is_better: z.boolean(),
  target: z.string(),
  columns: z.number().nullable(),
  settings: z.array(z.tuple([z.string(), z.string()])),
});

const documentSchema = z.object({ version: z.literal(1), results: z.array(loggedSchema.extend({ id: z.string(), at: z.string() })) });
/** The result of a model that a notebook logged with `log_model` (stage 25). */
export type LoggedResult = z.infer<typeof documentSchema>["results"][number];

const MAX_RESULTS = 500;

const loggedQuery = (projectId: string) => ({
  queryKey: ["projects", projectId, "experiments"] as const,
  queryFn: async () => (await invokeCommand("document_get", documentSchema.nullable(), { projectId, kind: "experiments" }))?.results ?? [],
});

export const useLogged = (projectId: string) => useQuery(loggedQuery(projectId));

/** Reads the saved results, changes them and saves them. */
async function change(client: QueryClient, projectId: string, update: (results: LoggedResult[]) => LoggedResult[]) {
  const query = loggedQuery(projectId);
  const results = update(await client.fetchQuery({ ...query, staleTime: 0 })).slice(-MAX_RESULTS);
  await invokeCommand("document_save", z.null(), { projectId, kind: "experiments", body: { version: 1, results } });
  client.setQueryData(query.queryKey, results);
}

export function addLogged(client: QueryClient, projectId: string, results: z.infer<typeof loggedSchema>[]) {
  const at = new Date().toISOString();
  return change(client, projectId, (all) => [...all, ...results.map((r) => ({ ...r, id: newId(), at }))]);
}

export function useRemoveLogged(projectId: string) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (id: string) => change(client, projectId, (all) => all.filter((r) => r.id !== id)) });
}

/** The same column and the same score come together, with the best result first. */
export const ranked = (results: LoggedResult[]) =>
  results.toSorted(
    (a, b) => a.target.localeCompare(b.target) || a.metric.localeCompare(b.metric) || (a.lower_is_better ? a.score - b.score : b.score - a.score),
  );
