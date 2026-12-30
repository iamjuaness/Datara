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

export const previewSchema = z.object({
  columns: z.array(columnSchema),
  rows: z.array(z.array(z.string().nullable())),
});

/** One table inside a sheet or a text file. Rows and columns start at 1. `null` goes to the end of the file. */
const areaSchema = z.object({
  first_row: z.number(),
  last_row: z.number().nullable(),
  first_column: z.number(),
  last_column: z.number().nullable(),
  header_rows: z.number(),
});

const layoutSchema = z.object({
  rows: z.array(z.array(z.string().nullable())),
  row_count: z.number(),
  tables: z.array(areaSchema),
  clean: z.boolean(),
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
    /** `true` if a refresh reads only the new rows of a database. */
    incremental: z.boolean().default(false),
  }),
  columns: z.array(columnSchema),
});

export const pageSchema = z.object({
  columns: z.array(columnSchema),
  rows: z.array(z.array(z.string().nullable())),
  total_rows: z.number(),
});

export const conditionSchema = z.enum([
  "equals",
  "not_equals",
  "greater",
  "greater_or_equal",
  "less",
  "less_or_equal",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "in",
  "not_in",
  "is_null",
  "is_not_null",
]);

export const functionSchema = z.enum(["count", "distinct", "sum", "mean", "median", "min", "max", "std", "q1", "q3", "measure"]);

/** How a split step finds the parts. */
const splitModeSchema = z.enum(["first", "last", "one_surname", "two_surnames"]);

// Keep in sync with crates/domain/src/dataset/transform.rs.
/** A named formula that makes one value for a group of rows. */
export const measureSchema = z.object({ name: z.string(), formula: z.string() });

export const stepSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("select"), columns: z.array(z.string()) }),
  z.object({ op: z.literal("drop"), columns: z.array(z.string()) }),
  z.object({ op: z.literal("rename"), from: z.string(), to: z.string() }),
  z.object({
    op: z.literal("cast"),
    column: z.string(),
    to: z.enum(["String", "Int64", "Float64", "Boolean", "Date", "Datetime"]),
  }),
  z.object({ op: z.literal("add_column"), name: z.string(), formula: z.string() }),
  z.object({ op: z.literal("parse_date"), column: z.string(), format: z.string() }),
  z.object({ op: z.literal("parse_number"), column: z.string(), decimal_comma: z.boolean(), unit: z.string().nullish() }),
  z.object({
    op: z.literal("filter"),
    column: z.string(),
    condition: conditionSchema,
    value: z.string().nullable().optional(),
    values: z.array(z.string().nullable()).optional(),
  }),
  z.object({
    op: z.literal("sort"),
    column: z.string(),
    descending: z.boolean(),
    /** The next columns, for the rows with equal values. */
    then: z.array(z.object({ column: z.string(), descending: z.boolean() })).optional(),
  }),
  z.object({ op: z.literal("dedupe"), columns: z.array(z.string()) }),
  z.object({
    op: z.literal("aggregate"),
    by: z.array(z.string()),
    aggregations: z.array(
      z.object({
        function: functionSchema,
        column: z.string().nullable().optional(),
      }),
    ),
    measures: z.array(measureSchema).optional(),
  }),
  z.object({
    op: z.literal("join"),
    dataset_id: z.string(),
    version_id: z.string().nullable().optional(),
    how: z.enum(["inner", "left", "full", "semi", "anti"]),
    on: z.array(z.object({ left: z.string(), right: z.string() })),
    prefix: z.string().nullable().optional(),
    /** The steps that change the other dataset before the join. */
    get steps(): z.ZodOptional<z.ZodArray<typeof stepSchema>> {
      return z.array(stepSchema).optional();
    },
  }),
  z.object({
    op: z.literal("union"),
    dataset_id: z.string(),
    version_id: z.string().nullable().optional(),
    /** A column that only one of the tables has is blank in the rows of the other. */
    fill: z.boolean().optional(),
    /** A text column with the origin of each row. */
    source: z.object({ name: z.string(), this: z.string(), other: z.string() }).nullish(),
  }),
  z.object({
    op: z.literal("fill_null"),
    column: z.string(),
    strategy: z.enum(["value", "mean", "median", "mode", "forward", "backward", "interpolate"]),
    /** A mean or a median of a whole-number column goes to the nearest whole number. */
    round: z.boolean().optional(),
    value: z.string().nullable().optional(),
    /** The rows with equal values in these columns are a group with its own value. */
    by: z.array(z.string()).optional(),
    /** More groups: number columns that the edges cut into ranges. An edge belongs to the upper range. */
    bands: z.array(z.object({ column: z.string(), edges: z.array(z.string()) })).optional(),
    /** What a group without a value gets. No value is `overall`. */
    fallback: z.enum(["overall", "blank"]).nullish(),
    /** A new True/False column that is true where Datara filled a cell. */
    flag: z.string().nullish(),
  }),
  z.object({ op: z.literal("drop_nulls"), columns: z.array(z.string()) }),
  z.object({ op: z.literal("trim"), column: z.string() }),
  z.object({ op: z.literal("change_case"), column: z.string(), case: z.enum(["lower", "upper"]) }),
  z.object({ op: z.literal("mask"), column: z.string(), how: z.enum(["code", "partial"]), key: z.string().nullable().optional() }),
  z.object({ op: z.literal("replace"), column: z.string(), from: z.string(), to: z.string().nullable().optional() }),
  z.object({
    op: z.literal("remove_outliers"),
    column: z.string(),
    /** No value is `iqr`. */
    method: z.enum(["iqr", "zscore", "mad", "percentile"]).nullish(),
    limit: z.string().nullish(),
    /** No value is `remove`. */
    action: z.enum(["remove", "cap", "blank", "flag"]).nullish(),
    by: z.array(z.string()).optional(),
    /** The new column of the action `flag`. */
    name: z.string().nullish(),
  }),
  z.object({
    op: z.literal("split"),
    column: z.string(),
    separator: z.string(),
    parts: z.number(),
    mode: splitModeSchema.optional(),
    names: z.array(z.string()).optional(),
    remove: z.boolean().optional(),
  }),
  z.object({ op: z.literal("split_rows"), column: z.string(), separator: z.string() }),
  z.object({ op: z.literal("blank_values"), column: z.string(), values: z.array(z.string()) }),
  z.object({ op: z.literal("map_values"), column: z.string(), pairs: z.array(z.object({ from: z.string(), to: z.string() })) }),
  z.object({ op: z.literal("unpivot"), columns: z.array(z.string()), name: z.string(), value: z.string() }),
  z.object({ op: z.literal("add_index"), name: z.string() }),
  z.object({ op: z.literal("limit"), rows: z.number() }),
  z.object({ op: z.literal("remove_rows"), rows: z.array(z.number()) }),
  z.object({ op: z.literal("skip_rows"), first: z.number(), last: z.number() }),
  z.object({ op: z.literal("promote_header") }),
  z.object({ op: z.literal("unify"), column: z.string() }),
  z.object({ op: z.literal("remove_totals"), column: z.string() }),
  z.object({ op: z.literal("sample"), rows: z.number(), seed: z.number().nullish(), by: z.array(z.string()).optional() }),
  /** A random part of the rows. Parts with the same seed and the same `by` never share a row. */
  z.object({ op: z.literal("partition"), from: z.number(), to: z.number(), seed: z.number(), by: z.array(z.string()).optional() }),
  z.object({
    op: z.literal("pivot"),
    rows: z.array(z.string()),
    column: z.string(),
    /** The values of `column` that become columns. */
    values: z.array(z.string()),
    value: z.string(),
    function: functionSchema,
  }),
  z.object({
    op: z.literal("window"),
    name: z.string(),
    function: z.enum([
      "rank",
      "dense_rank",
      "row_number",
      "lag",
      "lead",
      "difference",
      "percent_change",
      "running_total",
      "moving_average",
      "moving_sum",
      "share_of_total",
    ]),
    column: z.string().nullish(),
    by: z.array(z.string()).optional(),
    order_by: z.string().nullish(),
    descending: z.boolean().optional(),
    size: z.number().nullish(),
  }),
  z.object({
    op: z.literal("bin"),
    column: z.string(),
    name: z.string(),
    method: z.enum(["width", "quantile", "edges"]),
    count: z.number().nullish(),
    edges: z.array(z.string()).optional(),
    labels: z.array(z.string()).optional(),
  }),
  z.object({ op: z.literal("encode"), column: z.string(), how: z.enum(["one_hot", "ordinal"]), values: z.array(z.string()), remove: z.boolean().optional() }),
  z.object({ op: z.literal("scale"), column: z.string(), how: z.enum(["standard", "min_max", "robust", "log"]), name: z.string().nullish() }),
  z.object({ op: z.literal("extract"), column: z.string(), pattern: z.string(), name: z.string() }),
  z.object({ op: z.literal("replace_pattern"), column: z.string(), pattern: z.string(), to: z.string() }),
  z.object({
    op: z.literal("sql"),
    query: z.string(),
    /** The other tables that the query reads with their names. */
    tables: z
      .array(z.object({ name: z.string(), dataset_id: z.string(), version_id: z.string().nullable().optional() }))
      .optional(),
  }),
]);

const versionSchema = z.object({
  id: z.string(),
  version_number: z.number(),
  row_count: z.number().nullable(),
  parent_version_id: z.string().nullable(),
  steps: z.array(stepSchema),
  /** `true` if the steps cannot make this version again. */
  opaque: z.boolean().default(false),
  content_hash: z.string(),
  created_at: z.string(),
});

/** How to read the text values of a column that holds dates or numbers. */
const hintSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("date"), format: z.string(), other: z.string().nullish() }),
  z.object({ type: z.literal("number"), decimal_comma: z.boolean(), unit: z.string().nullish(), misfits: z.number().optional() }),
]);

/** How to divide the values of a text column that holds more than one fact. */
const splitHintSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("columns"), separator: z.string(), mode: splitModeSchema, names: z.array(z.string()) }),
  z.object({ type: z.literal("rows"), separator: z.string() }),
]);
const valueCountSchema = z.object({ value: z.string(), count: z.number() });

// Keep in sync with crates/domain/src/dataset/profile.rs.
const columnProfileSchema = z.object({
  name: z.string(),
  data_type: z.string(),
  null_count: z.number(),
  distinct_count: z.number(),
  whitespace_count: z.number(),
  outlier_count: z.number(),
  min: z.string().nullable(),
  max: z.string().nullable(),
  numeric: z
    .object({
      mean: z.number().nullable(),
      std: z.number().nullable(),
      q1: z.number().nullable(),
      median: z.number().nullable(),
      q3: z.number().nullable(),
    })
    .nullable(),
  top_values: z.array(valueCountSchema),
  histogram: z.array(z.object({ start: z.number(), end: z.number(), count: z.number() })),
  hint: hintSchema.nullish(),
  placeholders: z.array(valueCountSchema).optional(),
  typos: z.array(z.object({ from: z.string(), to: z.string(), count: z.number() })).optional(),
  split: splitHintSchema.nullish(),
});

// Keep in sync with crates/domain/src/dataset/quality.rs.
const issueSchema = z.object({
  kind: z.enum(["nulls", "duplicate_rows", "whitespace", "constant", "outliers", "variants", "totals", "text_date", "text_number", "placeholders", "typos", "split"]),
  severity: z.enum(["low", "medium", "high"]),
  column: z.string().nullable(),
  count: z.number(),
  message: z.string(),
  hint: hintSchema.nullish(),
});

const profileSchema = z.object({
  row_count: z.number(),
  duplicate_rows: z.number(),
  columns: z.array(columnProfileSchema),
  correlations: z.array(z.object({ left: z.string(), right: z.string(), value: z.number().nullable() })),
  issues: z.array(issueSchema),
});

export type ColumnProfile = z.infer<typeof columnProfileSchema>;
export type Profile = z.infer<typeof profileSchema>;
export type QualityIssue = z.infer<typeof issueSchema>;
export type Step = z.infer<typeof stepSchema>;
export type Area = z.infer<typeof areaSchema>;
export type Layout = z.infer<typeof layoutSchema>;
export type Version = z.infer<typeof versionSchema>;
export type Dataset = z.infer<typeof datasetSchema>;
export type DatasetPageData = z.infer<typeof pageSchema>;

/** The page that the Data Explorer asks for. `sortColumn: null` keeps the file order. */
export type PageRequest = {
  offset: number;
  limit: number;
  sortColumn: string | null;
  sortDescending: boolean;
  search: string | null;
  /** `null` reads the current version. */
  versionId: string | null;
  /** A recipe to preview. The stored file does not change. */
  steps?: Step[];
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
  /** An Excel sheet, a SQLite table or a list of a JSON file. `null` reads the first one. */
  sheetName: string | null;
  /** CSV and Excel: the table to read. `null` reads the whole sheet or file. */
  area: Area | null;
  /** The web address of the file. A refresh reads it again. */
  address?: string;
};

/** `true` for XLSX and XLS files. */
export function isWorkbook(path: string): boolean {
  return /\.(xlsx|xls)$/i.test(path);
}

/** `true` for SQLite databases. The sheets of a database are its tables and views. */
export function isDatabase(path: string): boolean {
  return /\.(sqlite|sqlite3|db)$/i.test(path);
}

/** `true` for JSON files. The sheets of a JSON file are its lists of records. */
export function isJson(path: string): boolean {
  return /\.(json|jsonl|ndjson|geojson)$/i.test(path);
}

/** `true` for CSV, TSV and TXT files. */
export function isText(path: string): boolean {
  return /\.(csv|tsv|txt|data|dat|test)$/i.test(path);
}

export function isZip(path: string): boolean {
  return /\.zip$/i.test(path);
}

const datasetsKey = (projectId: string) => ["projects", projectId, "datasets"] as const;

export function datasetsQuery(projectId: string) {
  return {
    queryKey: datasetsKey(projectId),
    queryFn: () => invokeCommand("dataset_list", z.array(datasetSchema), { projectId }),
  };
}

export function useDatasets(projectId: string) {
  return useQuery(datasetsQuery(projectId));
}

export function datasetQuery(datasetId: string) {
  return {
    queryKey: ["datasets", datasetId],
    queryFn: () => invokeCommand("dataset_get", datasetDetailSchema, { datasetId }),
    retry: false,
  };
}

export function useDataset(datasetId: string) {
  return useQuery({ ...datasetQuery(datasetId), enabled: datasetId !== "" });
}

export function useDatasetPage(datasetId: string, page: PageRequest) {
  return useQuery({
    queryKey: ["datasets", datasetId, "page", page],
    queryFn: () => invokeCommand("dataset_preview", pageSchema, { datasetId, page }),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function versionsQuery(datasetId: string) {
  return {
    queryKey: ["datasets", datasetId, "versions"],
    queryFn: () => invokeCommand("dataset_versions", z.array(versionSchema), { datasetId }),
    retry: false,
  };
}

/** The versions of a dataset, newest first. The first version is the current version. */
export function useVersions(datasetId: string, enabled = true) {
  return useQuery({ ...versionsQuery(datasetId), enabled });
}

/**
 * Starts a job that reads the source again and applies the recipe again (spec 11.18). With `complete`, an
 * incremental source also reads its old rows.
 */
export function useRefreshDataset(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; complete?: boolean }) => invokeCommand("dataset_refresh", jobSchema, args),
    // The job events refresh the dataset when the job completes.
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

/** Starts a job that makes a new table from another table and a recipe. */
export function useDeriveDataset(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; name: string; steps: Step[] }) =>
      invokeCommand("dataset_derive", jobSchema, args),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

export function useRenameDataset(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; name: string }) => invokeCommand("dataset_rename", z.null(), args),
    onSuccess: async (_data, { datasetId }) => {
      await client.invalidateQueries({ queryKey: datasetsKey(projectId) });
      await client.invalidateQueries({ queryKey: ["datasets", datasetId] });
    },
  });
}

/**
 * Starts a job that saves the result of a recipe as a new version. The recipe reads the version
 * `baseVersionId`, or the current version.
 */
export function useApplyRecipe(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; baseVersionId?: string; steps: Step[] }) =>
      invokeCommand("dataset_apply_recipe", jobSchema, args),
    // The job events refresh the dataset when the job completes.
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

/** The saved profile of a version, or `null` if no job made it. A `null` version is the current version. */
export function useProfile(datasetId: string, versionId: string | null) {
  return useQuery(profileQuery(datasetId, versionId));
}

export function profileQuery(datasetId: string, versionId: string | null) {
  return {
    // The job events invalidate ["datasets"], so a completed profile job shows here.
    queryKey: ["datasets", datasetId, "profile", versionId],
    queryFn: () => invokeCommand("dataset_profile", profileSchema.nullable(), { datasetId, versionId }),
    retry: false,
  };
}

const text = z.string();

// Keep in sync with crates/domain/src/dataset/rules.rs.
const ruleSchema = z.discriminatedUnion("check", [
  z.object({ check: z.literal("not_blank"), column: text, blocks: z.boolean() }),
  z.object({ check: z.literal("unique"), columns: z.array(text), blocks: z.boolean() }),
  z.object({ check: z.literal("range"), column: text, min: text.nullable(), max: text.nullable(), blocks: z.boolean() }),
  z.object({ check: z.literal("one_of"), column: text, values: z.array(text), blocks: z.boolean() }),
  z.object({ check: z.literal("pattern"), column: text, pattern: text, blocks: z.boolean() }),
  z.object({ check: z.literal("min_rows"), rows: z.number(), blocks: z.boolean() }),
  z.object({ check: z.literal("columns"), columns: z.array(text), blocks: z.boolean() }),
  z.object({ check: z.literal("recent"), column: text, days: z.number(), blocks: z.boolean() }),
]);
const ruleResultSchema = z.object({ passed: z.boolean(), message: text, examples: z.array(text) });

/** What the data of a table must meet. `blocks` stops a refresh that does not meet the rule. */
export type QualityRule = z.infer<typeof ruleSchema>;
export type RuleResult = z.infer<typeof ruleResultSchema>;

export function useRules(datasetId: string) {
  return useQuery({
    queryKey: ["datasets", datasetId, "rules"],
    queryFn: () => invokeCommand("dataset_rules", z.array(ruleSchema), { datasetId }),
  });
}

/** The result of each rule on the current data, in the order of the rules. */
export function useRuleResults(datasetId: string) {
  return useQuery({
    // A completed job and a change of the rules invalidate this key.
    queryKey: ["datasets", datasetId, "rules", "results"],
    queryFn: () => invokeCommand("dataset_check_rules", z.array(ruleResultSchema), { datasetId }),
    retry: false,
  });
}

export function useSaveRules(datasetId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (rules: QualityRule[]) => invokeCommand("dataset_save_rules", z.null(), { datasetId, rules }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["datasets", datasetId, "rules"] }),
  });
}

const personalSchema = z.enum(["email", "phone", "document", "card", "ip", "name", "address", "birth_date", "other"]);

// Keep in sync with crates/domain/src/dataset/catalog.rs.
const catalogSchema = z.object({
  description: z.string(),
  /** `personal` is `null` when Datara decides. */
  columns: z.array(z.object({ name: z.string(), description: z.string(), personal: z.boolean().nullable() })),
});
const dictionarySchema = z.object({
  catalog: catalogSchema,
  /** The columns with personal data. Datara needs the profile of the table to find them. */
  personal: z.array(z.object({ column: z.string(), kind: personalSchema })),
});
export type PersonalKind = z.infer<typeof personalSchema>;
export type Catalog = z.infer<typeof catalogSchema>;
export type Dictionary = z.infer<typeof dictionarySchema>;

export function dictionaryQuery(datasetId: string) {
  return {
    queryKey: ["datasets", datasetId, "catalog"],
    queryFn: () => invokeCommand("dataset_catalog", dictionarySchema, { datasetId }),
  };
}

/** The descriptions of a table and of its columns, and the columns with personal data. */
export function useDictionary(datasetId: string) {
  return useQuery(dictionaryQuery(datasetId));
}

export function useSaveCatalog(datasetId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (catalog: Catalog) => invokeCommand("dataset_save_catalog", z.null(), { datasetId, catalog }),
    onSuccess: () => client.invalidateQueries({ queryKey: dictionaryQuery(datasetId).queryKey }),
  });
}

/** Starts a job that computes and saves the profile of a version. */
export function useRunProfile(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; versionId: string | null }) =>
      invokeCommand("dataset_profile_run", jobSchema, args),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
  });
}

/** The formats of an exported file, with their names. The key is also the extension. */
export const EXPORT_FORMATS = {
  csv: "CSV",
  parquet: "Parquet",
  xlsx: "Excel (XLSX)",
  dta: "Stata (DTA)",
  json: "JSON",
  jsonl: "JSON Lines",
  feather: "Feather (Arrow)",
  sqlite: "SQLite",
} as const;
export type ExportFormat = keyof typeof EXPORT_FORMATS;

/** Starts a job that writes a version to a file. A `null` version is the current version. */
export function useExportDataset(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { datasetId: string; versionId: string | null; format: ExportFormat; path: string }) =>
      invokeCommand("dataset_export", jobSchema, args),
    onSuccess: () => client.invalidateQueries({ queryKey: jobsKey(projectId) }),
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
    enabled: isWorkbook(path) || isDatabase(path) || isJson(path),
    retry: false,
  });
}

/** Reads the file at a web address. Returns its path on this computer. */
export function useWebFile(projectId: string) {
  return useMutation({
    mutationFn: (address: string) => invokeCommand("import_web", z.string(), { projectId, address }),
  });
}

/** The first cells of a workbook or of a text file as they are, and the tables that Datara found (spec 11.21). */
const zipEntrySchema = z.object({ name: z.string(), size: z.number() });
export type ZipEntry = z.infer<typeof zipEntrySchema>;

/** The files of a ZIP file that Datara can import. */
export function useZipFiles(path: string) {
  return useQuery({
    queryKey: ["import-zip", path],
    queryFn: () => invokeCommand("import_zip_files", z.array(zipEntrySchema), { path }),
    retry: false,
  });
}

/** Extracts files of a ZIP file into the project. Returns their paths. */
export function useUnzip(projectId: string) {
  return useMutation({
    mutationFn: (args: { path: string; names: string[] }) => invokeCommand("import_unzip", z.array(z.string()), { projectId, ...args }),
  });
}

/** Imports a file with the table that Datara finds in it. */
export async function importFound(projectId: string, path: string, options: ImportOptions) {
  const own = { ...options, delimiter: "", sheetName: null, area: null };
  const layout = isWorkbook(path) || isText(path) ? await invokeCommand("import_layout", layoutSchema, { path, options: toArgs(own) }) : null;
  const area = layout && !layout.clean ? (layout.tables[0] ?? null) : null;
  return invokeCommand("import_dataset", jobSchema, { projectId, path, options: toArgs({ ...own, area }) });
}

export function useLayout(path: string, options: ImportOptions) {
  return useQuery({
    queryKey: ["import-layout", path, options],
    queryFn: () => invokeCommand("import_layout", layoutSchema, { path, options: toArgs(options) }),
    enabled: isWorkbook(path) || isText(path),
    retry: false,
  });
}

export function usePreview(path: string, options: ImportOptions, enabled: boolean) {
  return useQuery({
    enabled,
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
