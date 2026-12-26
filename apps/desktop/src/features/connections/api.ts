import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { previewSchema } from "../datasets/api";
import { jobSchema, jobsKey } from "../jobs/api";

// Keep in sync with src-tauri/src/commands/connections.rs and crates/domain/src/connection.rs.
const serverSchema = z.object({
  kind: z.enum(["postgres", "mysql", "sqlserver", "oracle"]),
  host: z.string(),
  /** `null` uses the usual port of the server. */
  port: z.number().nullable(),
  database: z.string(),
  user: z.string(),
  security: z.enum(["verify", "encrypt", "off"]),
});

const connectionSchema = serverSchema.extend({ id: z.string(), name: z.string() });

const tableSchema = z.object({ schema: z.string(), name: z.string(), query: z.string() });

export type Server = z.infer<typeof serverSchema>;
export type Connection = z.infer<typeof connectionSchema>;
export type RemoteTable = z.infer<typeof tableSchema>;

/** How a refresh finds the new rows. Without a key, the table only gets new rows. */
export type Incremental = { column: string; key: string | null };

const KEY = ["connections"];

export function useConnections() {
  return useQuery({ queryKey: KEY, queryFn: () => invokeCommand("connection_list", z.array(connectionSchema)) });
}

/** Connects, and saves the connection if the server accepts it. A `null` password keeps the saved one. */
export function useSaveConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { connectionId: string | null; name: string; server: Server; password: string | null }) =>
      invokeCommand("connection_save", connectionSchema, args),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) => invokeCommand("connection_delete", z.null(), { connectionId }),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export function useRemoteTables(connectionId: string) {
  return useQuery({
    queryKey: [...KEY, connectionId, "tables"],
    queryFn: () => invokeCommand("connection_tables", z.array(tableSchema), { connectionId }),
    retry: false,
  });
}

export function usePreviewQuery(projectId: string, connectionId: string) {
  return useMutation({
    mutationFn: (query: string) => invokeCommand("connection_preview", previewSchema, { projectId, connectionId, query }),
  });
}

/** Starts a job that reads a query into a new table. */
export function useImportQuery(projectId: string, connectionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { name: string; query: string; incremental: Incremental | null }) =>
      invokeCommand("connection_import", jobSchema, { projectId, connectionId, ...args }),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}
