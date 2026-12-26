import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";

// Keep in sync with crates/domain/src/kaggle.rs.
const checkSchema = z.object({ rows: z.number(), columns: z.array(z.string()), ignored: z.array(z.string()), problems: z.array(z.string()) });
export type SubmissionCheck = z.infer<typeof checkSchema>;

const submissionSchema = z.object({
  date: z.string(),
  file: z.string(),
  note: z.string(),
  status: z.string(),
  public_score: z.string().nullable(),
  private_score: z.string().nullable(),
  error: z.string().nullable(),
});
export type Submission = z.infer<typeof submissionSchema>;

const pushedSchema = z.object({ name: z.string(), address: z.string(), version: z.number() });
export type PushedNotebook = z.infer<typeof pushedSchema>;

const runSchema = z.object({ status: z.string(), message: z.string().nullable() });

/** The time between two questions to Kaggle while it works. */
const WAIT = 15_000;

const keyQuery = ["kaggle", "key"];

/** Tells if the computer has a Kaggle key. The key itself never comes here. */
export function useHasKey() {
  return useQuery({ queryKey: keyQuery, queryFn: () => invokeCommand("kaggle_has_key", z.boolean()) });
}

export function useSetKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => invokeCommand("kaggle_set_key", z.null(), { key }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["kaggle"] }),
  });
}

export function useDeleteKey() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => invokeCommand("kaggle_delete_key", z.null()),
    onSuccess: () => client.invalidateQueries({ queryKey: ["kaggle"] }),
  });
}

/** Reads the files of a competition or of a dataset. Gives the path of the ZIP file. */
export function useDownload(projectId: string) {
  return useMutation({ mutationFn: (address: string) => invokeCommand("kaggle_download", z.string(), { projectId, address }) });
}

/** Compares a table with the sample file. With a path, it also writes the CSV file if there is no problem. */
export function useCheck() {
  return useMutation({
    mutationFn: (args: { datasetId: string; sampleId: string; path: string | null }) => invokeCommand("kaggle_check", checkSchema, args),
  });
}

export function useSubmit() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; sampleId: string; competition: string; note: string }) => invokeCommand("kaggle_submit", z.string(), args),
    onSuccess: () => client.invalidateQueries({ queryKey: ["kaggle", "submissions"] }),
  });
}

export function useSubmissions(competition: string | null) {
  return useQuery({
    queryKey: ["kaggle", "submissions", competition],
    queryFn: () => invokeCommand("kaggle_submissions", z.array(submissionSchema), { competition }),
    enabled: competition !== null,
    retry: false,
    refetchInterval: (query) => (query.state.data?.some((s) => s.status === "pending") ? WAIT : false),
  });
}

export function usePushNotebook() {
  return useMutation({
    mutationFn: (notebook: { title: string; text: string; source: string; internet: boolean }) => invokeCommand("kaggle_push_notebook", pushedSchema, { notebook }),
  });
}

/** Asks for the state of a notebook until Kaggle ends its work. */
export function useNotebookRun(notebook: PushedNotebook | undefined) {
  return useQuery({
    queryKey: ["kaggle", "run", notebook?.name, notebook?.version],
    queryFn: () => invokeCommand("kaggle_notebook_run", runSchema, { name: notebook?.name }),
    enabled: notebook !== undefined,
    retry: false,
    refetchInterval: (query) => (["complete", "error", "cancelled"].includes(query.state.data?.status ?? "") ? false : WAIT),
  });
}

export function useSubmitNotebook() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { competition: string; name: string; version: number; note: string }) => invokeCommand("kaggle_submit_notebook", z.string(), args),
    onSuccess: () => client.invalidateQueries({ queryKey: ["kaggle", "submissions"] }),
  });
}
