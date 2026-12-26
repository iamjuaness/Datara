import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Channel } from "@tauri-apps/api/core";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { datasetQuery, datasetsQuery, type Step } from "../datasets/api";
import { completed, jobSchema } from "../jobs/api";
import { loggedSchema } from "../models/logged";
import { outputSchema, type Output } from "./doc";

// Keep in sync with crates/domain/src/notebook.rs.
const variableSchema = z.object({ name: z.string(), kind: z.string(), detail: z.string(), table: z.boolean(), columns: z.array(z.string()) });
export type Variable = z.infer<typeof variableSchema>;

const savedSchema = z.object({ name: z.string(), path: z.string() });
type Saved = z.infer<typeof savedSchema>;

const resultSchema = z.object({
  ok: z.boolean(),
  milliseconds: z.number(),
  variables: z.array(variableSchema),
  saved: z.array(savedSchema),
  /** The results of `log_model`. */
  logged: z.array(loggedSchema).default([]),
});

const stateSchema = z.object({ started: z.boolean(), running: z.boolean(), variables: z.array(variableSchema), folder: z.string() });
export type NotebookState = z.infer<typeof stateSchema>;

export type Work =
  | { kind: "python"; code: string }
  | { kind: "sql"; datasetId: string; steps: Step[]; variable: string }
  | { kind: "save"; variable: string; name: string };

/** Runs a cell. `onOutput` gets each output while the cell runs. */
export async function runCell(projectId: string, cell: Work, onOutput: (output: Output) => void) {
  const channel = new Channel<unknown>();
  // A large output can arrive after the answer of the command. The last message is `null`.
  const end = new Promise<void>((resolve) => {
    channel.onmessage = (message) => {
      if (message === null) return resolve();
      const output = outputSchema.safeParse(message);
      if (output.success) onOutput(output.data);
    };
  });
  try {
    return await invokeCommand("notebook_run", resultSchema, { projectId, cell, onOutput: channel });
  } finally {
    await end;
  }
}

export const stateKey = (projectId: string) => ["projects", projectId, "notebook"] as const;

/** The Python process of the project: its variables and its folder. */
export function useNotebookState(projectId: string) {
  return useQuery({
    queryKey: stateKey(projectId),
    queryFn: () => invokeCommand("notebook_state", stateSchema, { projectId }),
    staleTime: Infinity,
    // A cell of an earlier visit to the project can still run.
    refetchInterval: (query) => (query.state.data?.running ? 1000 : false),
  });
}

export const interrupt = (projectId: string) => invokeCommand("notebook_interrupt", z.null(), { projectId });
export const stop = (projectId: string) => invokeCommand("notebook_stop", z.null(), { projectId });

/**
 * Makes a table of the project from a file that the code saved. If the project has the table, a refresh
 * reads the file again, so the charts keep their table.
 */
export async function publish(client: QueryClient, projectId: string, saved: Saved) {
  const datasets = await client.fetchQuery({ ...datasetsQuery(projectId), staleTime: 0 });
  const details = await Promise.all(datasets.map((d) => client.fetchQuery(datasetQuery(d.id))));
  const known = details.find((d) => d.source.original_path === saved.path);
  const options = { delimiter: null, hasHeader: true, decimalComma: false, nullValues: [], sheetName: null, area: null };
  const job = known
    ? await invokeCommand("dataset_refresh", jobSchema, { datasetId: known.id })
    : await invokeCommand("import_dataset", jobSchema, { projectId, path: saved.path, options });
  await completed(job, `Datara did not make the table ${saved.name}.`);
}

const packagesKey = ["notebook", "packages"];

export function usePackages() {
  return useQuery({ queryKey: packagesKey, queryFn: () => invokeCommand("notebook_packages", z.array(z.string())) });
}

export function useInstallPackage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => invokeCommand("notebook_install", z.null(), { package: name }),
    onSuccess: () => client.invalidateQueries({ queryKey: packagesKey }),
  });
}

/** Writes a notebook to a file that the user selected. */
export const saveFile = (path: string, text: string) => invokeCommand("notebook_save_file", z.null(), { path, text });
