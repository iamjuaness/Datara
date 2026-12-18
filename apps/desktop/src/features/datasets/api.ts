import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { jobSchema, jobsKey } from "../jobs/api";

// Keep in sync with src-tauri/src/commands/imports.rs and datasets.rs.
const columnSchema = z.object({ name: z.string(), data_type: z.string() });

const datasetSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  name: z.string(),
  row_count: z.number().nullable(),
  column_count: z.number(),
  created_at: z.string(),
});

const previewSchema = z.object({
  columns: z.array(columnSchema),
  rows: z.array(z.array(z.string().nullable())),
});

const datasetDetailSchema = datasetSchema.extend({
  version_number: z.number(),
  content_hash: z.string(),
  schema_hash: z.string(),
  source: z.object({
    source_type: z.string(),
    original_name: z.string(),
    original_path: z.string().nullable(),
    content_hash: z.string().nullable(),
    imported_at: z.string(),
  }),
  columns: z.array(columnSchema),
});

const pageSchema = z.object({
  columns: z.array(columnSchema),
  rows: z.array(z.array(z.string().nullable())),
  total_rows: z.number(),
});

export type Dataset = z.infer<typeof datasetSchema>;
export type DatasetPageData = z.infer<typeof pageSchema>;

/** The page that the Data Explorer asks for. `sortColumn: null` keeps the file order. */
export type PageRequest = {
  offset: number;
  limit: number;
  sortColumn: string | null;
  sortDescending: boolean;
  search: string | null;
};
export type DatasetDetail = z.infer<typeof datasetDetailSchema>;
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

export function useDataset(datasetId: string) {
  return useQuery({
    queryKey: ["datasets", datasetId],
    queryFn: () => invokeCommand("dataset_get", datasetDetailSchema, { datasetId }),
    retry: false,
  });
}

export function useDatasetPage(datasetId: string, page: PageRequest) {
  return useQuery({
    queryKey: ["datasets", datasetId, "page", page],
    queryFn: () => invokeCommand("dataset_preview", pageSchema, { datasetId, page }),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useDeleteDataset(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (datasetId: string) => invokeCommand("dataset_delete", z.null(), { datasetId }),
    onSuccess: (_data, datasetId) => {
      client.removeQueries({ queryKey: ["datasets", datasetId] });
      return client.invalidateQueries({ queryKey: datasetsKey(projectId) });
    },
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
      invokeCommand("import_dataset", jobSchema, { projectId, path, options: toArgs(options) }),
    // The import runs in a job. The job events refresh the datasets when it completes.
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

function toArgs(options: ImportOptions) {
  return { ...options, delimiter: options.delimiter === "" ? null : options.delimiter };
}
