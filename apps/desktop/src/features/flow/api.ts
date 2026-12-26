import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { typeName } from "../datasets/steps";
import { jobSchema, jobsKey } from "../jobs/api";

// Keep in sync with crates/domain/src/flow.rs and src-tauri/src/commands/flow.rs.
const changeSchema = z.discriminatedUnion("change", [
  z.object({ change: z.literal("added"), column: z.string() }),
  z.object({ change: z.literal("removed"), column: z.string() }),
  z.object({ change: z.literal("type"), column: z.string(), from: z.string(), to: z.string() }),
]);

const runSchema = z.object({
  dataset_id: z.string(),
  scheduled: z.boolean(),
  status: z.enum(["completed", "unchanged", "failed", "skipped", "cancelled"]),
  attempts: z.number(),
  row_count: z.number().nullable(),
  message: z.string().nullable(),
  /** The columns that the source changed since the last read. */
  changes: z.array(changeSchema).transform((all) => all.filter((c) => c.change !== "type" || typeName(c.from) !== typeName(c.to))),
  started_at: z.string(),
  finished_at: z.string(),
});

export const scheduleSchema = z.discriminatedUnion("every", [
  z.object({ every: z.literal("minutes"), minutes: z.number() }),
  /** Monday is 1 and Sunday is 7. The time is local, for example `08:30`. */
  z.object({ every: z.literal("day"), time: z.string(), weekdays: z.array(z.number()) }),
]);

const flowSchema = z.object({
  /** For each table, the tables that it reads. */
  inputs: z.record(z.string(), z.array(z.string())),
  /** Newest first. */
  runs: z.array(runSchema),
  schedule: scheduleSchema.nullable(),
  next_at: z.string().nullable(),
});

export type ColumnChange = z.infer<typeof changeSchema>;
export type RefreshRun = z.infer<typeof runSchema>;
export type Schedule = z.infer<typeof scheduleSchema>;
export type Flow = z.infer<typeof flowSchema>;

/** The key starts with the key of the tables, so a change of the tables also reads the flow again. */
export function flowQuery(projectId: string) {
  return {
    queryKey: ["projects", projectId, "datasets", "flow"],
    queryFn: () => invokeCommand("flow_get", flowSchema, { projectId }),
  };
}

export function useFlow(projectId: string) {
  return useQuery(flowQuery(projectId));
}

/** Starts a job that refreshes all the tables in the order of their dependencies. */
export function useRefreshFlow(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => invokeCommand("flow_refresh", jobSchema, { projectId }),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

export function useSaveSchedule(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (schedule: Schedule | null) => invokeCommand("flow_save_schedule", z.null(), { projectId, schedule }),
    onSuccess: () => client.invalidateQueries({ queryKey: flowQuery(projectId).queryKey }),
  });
}

export function describeChange(change: ColumnChange): string {
  switch (change.change) {
    case "added":
      return `New column ${change.column}`;
    case "removed":
      return `The column ${change.column} is not there`;
    case "type":
      return `${change.column} changed from ${typeName(change.from)} to ${typeName(change.to)}`;
  }
}
