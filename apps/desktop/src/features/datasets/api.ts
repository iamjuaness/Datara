import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";

// Keep in sync with src-tauri/src/commands/imports.rs.
const datasetSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  name: z.string(),
  row_count: z.number().nullable(),
  column_count: z.number(),
  created_at: z.string(),
});

const previewSchema = z.object({
  columns: z.array(z.object({ name: z.string(), data_type: z.string() })),
  rows: z.array(z.array(z.string().nullable())),
});

export type Dataset = z.infer<typeof datasetSchema>;
export type Preview = z.infer<typeof previewSchema>;

export type ImportOptions = {
  /** CSV: one character. An empty value uses a comma for CSV files and a tab for TSV files. */
  delimiter: string;
  hasHeader: boolean;
  /** CSV only. */
  decimalComma: boolean;
  /** CSV only. */
  nullValues: string[];
  /** Excel only. `null` reads the first sheet. */
  sheetName: string | null;
};

/** `true` for XLSX and XLS files. */
export function isWorkbook(path: string): boolean {
  return /\.(xlsx|xls)$/i.test(path);
}

const datasetsKey = (projectId: string) => ["projects", projectId, "datasets"] as const;

export function useDatasets(projectId: string) {
  return useQuery({
    queryKey: datasetsKey(projectId),
    queryFn: () => invokeCommand("dataset_list", z.array(datasetSchema), { projectId }),
  });
}

export function useSheets(path: string) {
  return useQuery({
    queryKey: ["import-sheets", path],
    queryFn: () => invokeCommand("import_list_sheets", z.array(z.string()), { path }),
    enabled: isWorkbook(path),
    retry: false,
  });
}

export function usePreview(path: string, options: ImportOptions) {
  return useQuery({
    queryKey: ["import-preview", path, options],
    queryFn: () => invokeCommand("import_preview", previewSchema, { path, options: toArgs(options) }),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useImportDataset(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, options }: { path: string; options: ImportOptions }) =>
      invokeCommand("import_dataset", datasetSchema, { projectId, path, options: toArgs(options) }),
    onSuccess: () => client.invalidateQueries({ queryKey: datasetsKey(projectId) }),
  });
}

function toArgs(options: ImportOptions) {
  return { ...options, delimiter: options.delimiter === "" ? null : options.delimiter };
}
