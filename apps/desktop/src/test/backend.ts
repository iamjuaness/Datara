import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { Catalog } from "../features/datasets/api";

export const project = {
  id: "019b2c4e-0000-7000-8000-000000000001",
  name: "Sales",
  description: null,
  private: false,
  created_at: "2026-12-18T10:00:00Z",
  updated_at: "2026-12-18T10:00:00Z",
};

export const dataset = {
  id: "019b2c4e-0000-7000-8000-0000000000d1",
  project_id: project.id,
  name: "ventas",
  row_count: 2,
  column_count: 2,
  created_at: "2026-12-18T10:00:00Z",
};

export const detail = {
  version_number: 1,
  content_hash: "sha256:bb",
  schema_hash: "sha256:cc",
  source: {
    source_type: "local.csv",
    original_name: "ventas.csv",
    original_path: "C:\\data\\ventas.csv",
    content_hash: "sha256:aa",
    imported_at: "2026-12-18T10:00:00Z",
  },
  columns: [
    { name: "producto", data_type: "String" },
    { name: "precio", data_type: "Float64" },
  ],
};

export const job = {
  id: "019b2c4e-0000-7000-8000-0000000000j1",
  project_id: project.id,
  operation: "dataset.import",
  label: "Import ventas.csv",
  status: "pending",
  progress: null,
  message: null,
  error_code: null,
  result_ref: null,
  created_at: "2026-12-18T10:00:00Z",
  started_at: null,
  finished_at: null,
};

/** The passwords go in with `connection_save` and never come out. */
export const connection = {
  id: "019b2c4e-0000-7000-8000-0000000000c1",
  name: "Shop",
  kind: "postgres",
  host: "db.local",
  port: null,
  database: "shop",
  user: "ana",
  security: "verify",
};

/** A clean file: one table with names and no other cells. A test can change it. */
export const layout = {
  rows: [
    ["producto", "precio"],
    ["Café", "1,5"],
    ["Té", null],
  ] as (string | null)[][],
  row_count: 3,
  tables: [{ first_row: 1, last_row: null as number | null, first_column: 1, last_column: null as number | null, header_rows: 1 }],
  clean: true,
};

type Job = Omit<typeof job, "status" | "progress" | "message" | "error_code" | "result_ref"> & {
  status: string;
  progress: number | null;
  message: string | null;
  error_code: string | null;
  result_ref: string | null;
};

export const versions = [
  {
    id: "019b2c4e-0000-7000-8000-0000000000v2",
    version_number: 2,
    row_count: 1,
    parent_version_id: "019b2c4e-0000-7000-8000-0000000000v1",
    steps: [
      { op: "filter", column: "precio", condition: "greater_or_equal", value: "1" },
      { op: "select", columns: ["producto"] },
    ],
    content_hash: "sha256:dd",
    created_at: "2026-12-18T11:00:00Z",
  },
  {
    id: "019b2c4e-0000-7000-8000-0000000000v1",
    version_number: 1,
    row_count: 2,
    parent_version_id: null,
    steps: [],
    content_hash: "sha256:bb",
    created_at: "2026-12-18T10:00:00Z",
  },
];

export const savedProfile = {
  row_count: 2,
  duplicate_rows: 0,
  correlations: [],
  issues: [
    { kind: "nulls", severity: "high", column: "precio", count: 1, message: "1 value is blank (50.0%)." },
    { kind: "whitespace", severity: "medium", column: "producto", count: 1, message: "1 text value starts or ends with white space." },
  ],
  columns: [
    {
      name: "producto",
      data_type: "String",
      null_count: 0,
      distinct_count: 2,
      whitespace_count: 1,
      outlier_count: 0,
      min: "Café",
      max: "Té",
      numeric: null,
      top_values: [
        { value: "Café", count: 1 },
        { value: "Té", count: 1 },
      ],
      histogram: [],
    },
    {
      name: "precio",
      data_type: "Float64",
      null_count: 1,
      distinct_count: 12,
      whitespace_count: 0,
      outlier_count: 0,
      min: "1.5",
      max: "9.0",
      numeric: { mean: 1.5, std: null, q1: 1.5, median: 1.5, q3: 1.5 },
      top_values: [{ value: "1.5", count: 1 }],
      histogram: [
        { start: 1.5, end: 5.25, count: 1 },
        { start: 5.25, end: 9, count: 0 },
      ],
    },
  ],
};

type Args = {
  password?: string | null;
  schedule?: unknown;
  catalog?: Catalog;
  html?: string;
  rules?: { check: string }[];
  jobId?: string;
  kind?: string;
  body?: unknown;
  page?: {
    offset: number;
    limit: number;
    sortColumn: string | null;
    sortDescending: boolean;
    search: string | null;
    versionId: string | null;
    steps?: unknown[];
  };
  steps?: unknown[];
  path?: string;
  names?: string[];
  input?: Record<string, unknown>;
  spec?: unknown;
  package?: string;
  options?: { delimiter: string | null; nullValues: string[]; sheetName: string | null; area?: object | null };
};

export const analysis = {
  id: "019b2c4e-0000-7000-8000-0000000000a1",
  dataset_id: dataset.id,
  version_id: versions[0].id,
  title: "precio by producto",
  test: { test: "compare", column: "precio", group: "producto", method: "auto" },
  steps: [],
  result: {
    metrics: [
      { name: "t", value: 3.5 },
      { name: "p-value", value: 0.012 },
      { name: "Degrees of freedom", value: null },
    ],
    table: { columns: ["Group", "Rows"], rows: [["Café", "3"], ["Té", "4"]] },
    conclusion: "p = 0.012 < 0.05: the means of Café and Té are different.",
    study: {
      expectation: "Café costs more",
      method: "Welch t-test",
      reason: "The means are a good summary of the 2 groups.",
      hypothesis: "The mean of `precio` is the same in the 2 groups.",
      assumptions: [
        { name: "Independent rows", ok: null, detail: "Each row must be a different case." },
        { name: "Sufficient rows", ok: false, detail: "The smallest group has 3 rows." },
      ],
      effect: { name: "Mean of Café minus mean of Té", value: 2.1, low: 0.3, high: 3.9, size: "large" },
      limits: ["The test used 7 of 7 rows.", "The result does not show a cause."],
      details: null,
    },
  },
  created_at: "2026-12-19T10:00:00Z",
};

/** A forecast that compared three models. The mock gives it for each forecast, with the test of the user. */
const forecastResult = {
  metrics: [{ name: "MASE", value: 0.8 }],
  table: {
    columns: ["Date", "Kind", "Value", "Lower 95%", "Upper 95%", "Series", "Model"],
    rows: [["2026-01-01", "history", "10", "", "", "", ""], ["2026-02-01", "history", "12", "", "", "", ""], ["2026-02-01", "backtest", "11", "", "", "", "theta"], ["2026-03-01", "forecast", "13", "9", "17", "", "theta"]],
  },
  conclusion: "The total of precio in the next 1 months is approximately 13.",
  study: {
    ...analysis.result.study,
    method: "Forecast with Theta",
    details: {
      columns: ["Model", "MAE", "RMSE", "MAPE (%)", "sMAPE (%)", "MASE", "Inside the interval (%)", "Choice", "Note"],
      rows: [
        ["arima", "0.9", "1.1", "8", "8", "0.78", "93", "", ""],
        ["theta", "1", "1.2", "9", "9", "0.8", "95", "recommended", ""],
        ["naive", "2", "2.4", "18", "18", "1.6", "95", "", ""],
        ["croston", "", "", "", "", "", "", "left out", "It is for series with many zeros."],
      ],
    },
  },
};

const plugin = { id: "json-lines", name: "JSON Lines", version: "1.0.0", extensions: ["jsonl"], content_hash: "sha256:aa" };

export const model = {
  id: "019b2c4e-0000-7000-8000-0000000000b1",
  project_id: project.id,
  dataset_id: dataset.id,
  version_id: versions[0].id,
  name: "Price model",
  spec: { task: "regression", algorithm: "random_forest", target: "precio", features: ["producto"] },
  steps: [],
  result: {
    metrics: [{ name: "R² on the test rows", value: 0.91234 }],
    table: { columns: ["Column", "Importance", "Effect on the prediction"], rows: [["producto", "0.5", "Highest with `pan`, lowest with `leche`"]] },
    conclusion: "The prediction of `precio` differs by 2 on average. You can use the model.",
    report: {
      algorithm: "linear",
      level: "good",
      score_name: "R²",
      candidates: [
        { algorithm: "baseline", score: -0.01, spread: 0.01, seconds: 0.02, chosen: false },
        { algorithm: "linear", score: 0.91, spread: 0.02, train: 0.93, seconds: 0.1, chosen: true },
        { algorithm: "random_forest", score: 0.92, spread: 0.02, seconds: 1.4, chosen: false },
      ],
      notes: ["The model does not use `id`, because it is the number of the row."],
      confusion: null,
      positive: null,
      points: [[10, 11]],
      inputs: [{ name: "producto", kind: "category", value: "pan", options: ["pan", "leche"] }],
    },
  },
  created_at: "2026-12-20T10:00:00Z",
};

/** A plan with one correction that works and one column that does not exist. */
export const aiPlan = {
  summary: "Compare the products.",
  cleaning: [
    { table: "ventas", action: "trim", column: "producto", value: "", reason: "The spaces make other groups." },
    { table: "ventas", action: "trim", column: "tienda", value: "", reason: "Same." },
  ],
  measures: [],
  pages: [
    {
      name: "Products",
      filters: ["producto"],
      charts: [{ kind: "bar", title: "Price by product", table: "ventas", group: "producto", period: "none", second_group: "", value: "precio", summary: "sum", goal: "", reason: "Which product sells most?" }],
    },
  ],
};

/** Ideas of a model: a test, a query, a program, a column that does not exist and a query that does not work. */
export const aiIdeas = {
  ideas: [
    { hypothesis: "Café costs more.", reason: "It is the most expensive.", method: "compare", columns: ["PRODUCTO", "precio"], code: "" },
    { hypothesis: "One product has most of the sales.", reason: "The ranking shows it.", method: "sql", columns: [], code: 'SELECT "producto", SUM("precio") AS total FROM data GROUP BY 1;' },
    { hypothesis: "The prices have two peaks.", reason: "A figure shows it.", method: "python", columns: [], code: 'df = table("ventas")\ndf["precio"].hist()' },
    { hypothesis: "The shop changes the price.", reason: "Each shop is different.", method: "compare", columns: ["precio", "tienda"], code: "" },
    { hypothesis: "The price grows.", reason: "Look at the months.", method: "sql", columns: [], code: "SELECT broken FROM data" },
  ],
};

function hasStep(args: Args, op: string): boolean {
  return (args.page?.steps ?? []).some((s) => (s as { op: string }).op === op);
}

/** The table has 120 rows. A merge finds 90 of them in the other table, and repeats some of them. */
function rowCount(args: Args): number {
  const last = args.page?.steps?.at(-1) as { op: string; how?: string } | undefined;
  return last?.op !== "join" ? 120 : last.how === "semi" ? 90 : 150;
}

/** The result of the last summary: "Café" and "Té" for a group and 1.5 for each value. */
function summary(args: Args) {
  const steps = (args.page?.steps ?? []) as { op: string; by?: string[]; aggregations?: { function: string; column: string | null }[] }[];
  const last = steps.filter((s) => s.op === "aggregate").pop();
  const by = last?.by ?? [];
  const names = (last?.aggregations ?? []).map((a) => (a.function === "count" ? "count" : `${a.column}_${a.function}`));
  const rows = (by.length ? ["Café", "Té"] : [""]).map((group) => [...by.map(() => group), ...names.map(() => "1.5")]);
  return {
    columns: [...by.map((name) => ({ name, data_type: "String" })), ...names.map((name) => ({ name, data_type: "Float64" }))],
    rows,
    total_rows: rows.length,
  };
}

/** A fake backend with one project. `calls` records the commands with their arguments. Two calls with the same `documents` are two sessions. */
export function mockBackend(file = "C:\\data\\ventas.csv", initial: (typeof dataset)[] = [], initialJobs: Job[] = [], runs: unknown[] = [], documents: Record<string, unknown> = {}) {
  const calls: { cmd: string; args: Args }[] = [];
  let datasets = [...initial];
  let jobs = [...initialJobs];
  let profile: typeof savedProfile | null = null;
  let analyses: Record<string, unknown>[] = [];
  let models: Record<string, unknown>[] = [];
  let hasKey = false;
  let packages: string[] = [];
  let python: string | null = null;
  let kaggleKey = false;
  let assistant = { enabled: false, python: false, actions: [] as unknown[] };
  let rules: { check: string }[] = [];
  let connections: (typeof connection)[] = [];
  let catalog: Catalog = { description: "", columns: [] };
  let flow: Record<string, unknown> = { inputs: {}, runs, schedule: null, next_at: null };
  // The import job completes after the command returns, like the real backend.
  async function completeImport() {
    datasets = [dataset];
    const done = { ...job, status: "completed", progress: 1, result_ref: dataset.id };
    jobs = [done];
    await emit("job:completed", done);
  }
  mockIPC(
    (cmd, args) => {
    calls.push({ cmd, args: args as Args });
    switch (cmd) {
      case "app_get_info":
        return { name: "Datara", version: "0.1.0", tauri_version: "2.13.1", restored: null };
      case "project_get":
        return project;
      case "project_list":
        return [project];
      case "dataset_list":
        return datasets;
      case "plugin:dialog|open":
        // A selection of a folder gives one path.
        return (args as { options?: { directory?: boolean } }).options?.directory ? file : [file];
      case "plugin_list":
        return [plugin];
      case "assistant_get":
        return { ...assistant, program: "C:\\Datara\\datara-desktop.exe" };
      case "assistant_set": {
        const { enabled, python: code } = args as Args & { enabled: boolean; python: boolean };
        assistant = { ...assistant, enabled, python: code };
        return null;
      }
      case "kaggle_has_key":
        return kaggleKey;
      case "kaggle_set_key":
        kaggleKey = true;
        return null;
      case "kaggle_download":
        return "C:\\data\\tmp\\titanic.zip";
      case "kaggle_check": {
        const id = (args as Args & { sampleId: string }).sampleId;
        return { rows: 2, columns: ["Id", "Survived"], ignored: ["age"], problems: id.endsWith("d3") ? ["1 row is repeated. `Id`: 1."] : [] };
      }
      case "kaggle_submit":
        return "Successfully submitted";
      case "kaggle_submissions":
        return [{ date: "2026-12-26T10:00:00Z", file: "submission.csv", note: "first", status: "complete", public_score: "0.775", private_score: null, error: null }];
      case "kaggle_push_notebook":
        return { name: "ana/sales-notebook-1", address: "https://www.kaggle.com/code/ana/sales-notebook-1", version: 1 };
      case "kaggle_notebook_run":
        return { status: "complete", message: null };
      case "kaggle_submit_notebook":
        return "Kaggle received the submission.";
      case "import_web":
        if (!(args as Args & { address: string }).address.startsWith("http")) throw { code: "VALIDATION_FAILED", message: "Enter a full address.", trace_id: "t" };
        return "C:\\data\\tmp\\sales.json";
      case "import_zip_files":
        return [
          { name: "train/sales.csv", size: 1_500_000 },
          { name: "test/sales.csv", size: 900 },
          { name: "notes.txt", size: 100 },
        ];
      case "import_unzip":
        return ((args as Args).names ?? []).map((name) => `C:\\data\\files\\${name.replace("/", "_")}`);
      case "import_list_sheets":
        return ["Notes", "Sales"];
      case "connection_list":
        return connections;
      case "connection_save":
        if ((args as Args).password === "bad") throw { code: "VALIDATION_FAILED", message: "PostgreSQL: the password is not correct.", trace_id: "t" };
        connections = [connection];
        return connection;
      case "connection_delete":
        connections = [];
        return null;
      case "connection_tables":
        return ["customers", "orders"].map((name) => ({ schema: "public", name, query: `SELECT * FROM "public"."${name}"` }));
      case "connection_preview":
        return { columns: [{ name: "id", data_type: "Int64" }, { name: "changed", data_type: "Datetime" }], rows: [["1", "2026-12-01 10:00:00"]] };
      case "connection_import":
        jobs = [job];
        setTimeout(() => void completeImport(), 0);
        return job;
      case "dataset_catalog":
        return { catalog, personal: catalog.columns.filter((c) => c.personal).map((c) => ({ column: c.name, kind: "name" })) };
      case "dataset_save_catalog":
        catalog = (args as Args).catalog ?? catalog;
        return null;
      case "dataset_rules":
        return rules;
      case "dataset_save_rules":
        rules = (args as Args).rules ?? [];
        return null;
      case "dataset_check_rules":
        // The rule of the blanks fails, and the other rules pass.
        return rules.map((r) =>
          r.check === "not_blank"
            ? { passed: false, message: "1 row has no value in `precio`.", examples: ["producto: Té"] }
            : { passed: true, message: "All the rows are correct.", examples: [] },
        );
      case "import_layout":
        return layout;
      case "import_preview":
        return {
          columns: [
            { name: "producto", data_type: "String" },
            { name: "precio", data_type: "Float64" },
          ],
          rows: [
            ["Café", "1.5"],
            ["Té", null],
          ],
        };
      case "import_dataset":
        jobs = [job];
        setTimeout(() => void completeImport(), 0);
        return job;
      case "job_list":
        return jobs;
      case "job_cancel":
        return null;
      case "dataset_get":
        if (!datasets.length) throw { code: "DATASET_NOT_FOUND", message: "The dataset does not exist.", trace_id: "t" };
        return { ...(datasets.find((d) => d.id === (args as Args & { datasetId?: string }).datasetId) ?? dataset), ...detail };
      case "dataset_preview":
        if (JSON.stringify((args as Args).page?.steps ?? []).includes("broken")) throw { code: "VALIDATION_FAILED", message: "The column `broken` does not exist.", trace_id: "t" };
        if (hasStep(args as Args, "aggregate")) return summary(args as Args);
        return {
          columns: detail.columns,
          rows: [
            ["Café", "1.5"],
            ["Té", null],
          ],
          total_rows: rowCount(args as Args),
        };
      case "dataset_delete":
        datasets = [];
        return null;
      case "dataset_versions":
        return versions;
      case "chart_list":
      case "dashboard_list":
        return [];
      case "document_get":
        return documents[(args as Args).kind ?? ""] ?? null;
      case "document_save":
        documents[(args as Args).kind ?? ""] = (args as Args).body;
        return null;
      case "plugin:dialog|save":
        return "C:\\data\\ventas.xlsx";
      case "dataset_export":
        jobs = [{ ...job, operation: "dataset.export", label: "Export ventas version 1 as XLSX", status: "running", progress: 0.1, message: "Writing the file" }];
        return jobs[0];
      case "project_handoff": {
        const start = (args as { start: boolean }).start;
        if (start) jobs = [{ ...job, operation: "project.handoff", label: "Export Sales to Power BI", status: "completed", progress: 1 }];
        return {
          job: start ? jobs[0] : null,
          path: start ? "C:\\exports\\Sales" : null,
          untranslated: [{ tool: "Power BI", item: "Measure Rank", reason: "RANKX has no exact translation." }],
          notes: ["An empty text becomes blank."],
        };
      }
      case "dataset_profile":
        return profile;
      case "job_get":
        return jobs[0];
      case "dataset_profile_run":
        jobs = [{ ...job, operation: "dataset.profile", label: "Profile ventas version 1", status: "running", progress: 0.1, message: "Computing the statistics" }];
        setTimeout(() => {
          profile = savedProfile;
          const done = { ...jobs[0], status: "completed", progress: 1, result_ref: versions[1].id };
          jobs = [done];
          void emit("job:completed", done);
        }, 0);
        return jobs[0];
      case "ai_status":
        return [
          { id: "openrouter", needs_key: true, has_key: hasKey },
          { id: "ollama", needs_key: false, has_key: false },
          { id: "anthropic", needs_key: true, has_key: false },
        ];
      case "ai_models":
        if ((args as Record<string, unknown>).provider === "ollama") return [{ id: "qwen3.5:latest", name: "qwen3.5:latest", free: true }];
        return [
          { id: "openrouter/free", name: "Free Models Router", free: true },
          { id: "z/paid", name: "Paid model", free: false },
        ];
      case "ai_set_key":
        hasKey = true;
        return null;
      case "ai_plan":
        return aiPlan;
      case "ai_research":
        return aiIdeas;
      case "ai_conclude":
        return {
          findings: [
            { title: "The two products are equal", text: "Each product has 1.5.", chart: 1 },
            { title: "A big change", text: "The sales grew 80%.", chart: 1 },
            { title: "A good year", text: "The sales are very good.", chart: 1 },
          ],
          next_steps: ["Compare the products each month."],
        };
      case "ai_ask":
        return { answer: "North sells most.", sql: 'SELECT "producto", SUM("precio") AS total FROM data GROUP BY 1' };
      case "model_list":
        return models;
      case "model_predict_one":
        return {
          metrics: [{ name: "Usual error", value: 2 }],
          table: { columns: ["Column", "Value", "Part"], rows: [["", "", "10"], ["producto", "leche", "2.5"]] },
          conclusion: "12.5",
        };
      case "model_delete":
        models = [];
        return null;
      case "model_predict":
        jobs = [{ ...job, operation: "model.predict", label: "Predict", status: "running", progress: 0.2, message: "Predicting" }];
        return jobs[0];
      case "model_check":
        jobs = [{ ...job, operation: "model.check", label: "Check", status: "running", progress: 0.3, message: "Comparing the rows" }];
        return jobs[0];
      case "model_train":
        jobs = [{ ...job, operation: "model.train", label: "Train", status: "running", progress: 0.2, message: "Training the model" }];
        setTimeout(() => {
          models = [model];
          const done = { ...jobs[0], status: "completed", progress: 1, result_ref: model.id };
          jobs = [done];
          void emit("job:completed", done);
        }, 0);
        return jobs[0];
      case "statistics_status":
        return { available: true, version: "uv 0.9.24", message: null };
      case "analysis_list":
        return analyses;
      case "analysis_delete":
        analyses = [];
        return null;
      case "statistics_run":
        jobs = [{ ...job, operation: "statistics.test", label: "t-test", status: "running", progress: 0.3, message: "Running the test" }];
        setTimeout(() => {
          const { test } = args as { test: { test: string } };
          analyses = [test.test === "forecast" ? { ...analysis, title: "Forecast of precio", test, result: forecastResult } : analysis];
          const done = { ...jobs[0], status: "completed", progress: 1, result_ref: analysis.id };
          jobs = [done];
          void emit("job:completed", done);
        }, 0);
        return jobs[0];
      case "notebook_state":
        return { started: false, running: false, variables: [], folder: "C:\\data\\notebook" };
      case "notebook_run": {
        const { cell, onOutput } = args as unknown as { cell: { kind: string; code?: string; variable?: string; name?: string }; onOutput: { onmessage: (output: unknown) => void } };
        const failed = cell.code?.includes("1 / 0") ?? false;
        const outputs = failed
          ? [{ type: "error", name: "ZeroDivisionError", message: "division by zero", line: 1, trace: "Traceback" }]
          : cell.kind === "sql"
            ? [{ type: "table", columns: detail.columns, rows: [["Café", "1.5"]], total_rows: 900, total_columns: 2 }]
            : cell.kind === "save"
              ? []
              : [{ type: "text", stream: "stdout", text: "ho" }, { type: "text", stream: "stdout", text: "la\n" }];
        const saved = cell.kind === "save" ? [{ name: cell.name, path: `C:\\data\\notebook\\tables\\${cell.name}.parquet` }] : [];
        // The outputs arrive after the answer, like the large outputs of the real backend.
        setTimeout(() => [...outputs, null].forEach((o) => onOutput.onmessage(o)), 0);
        const variables = [{ name: cell.variable ?? "ventas", kind: "DataFrame", detail: "2 rows × 2 columns", table: true, columns: ["producto"] }];
        const logged = cell.code?.includes("log_model(")
          ? [{ name: "Forest", metric: "F1 score", score: 0.81, train: 0.85, test: 0.79, lower_is_better: false, target: "producto", columns: 3, settings: [["depth", "4"]] }]
          : [];
        return { ok: !failed, milliseconds: 12, variables, saved, logged };
      }
      case "notebook_interrupt":
      case "notebook_stop":
      case "notebook_save_file":
        return null;
      case "notebook_packages":
        return { python, packages };
      case "notebook_set_python":
        python = (args as Args & { version: string | null }).version;
        return null;
      case "notebook_install":
        packages = ["xgboost 3.0"];
        return null;
      case "flow_get":
        return flow;
      case "flow_save_schedule":
        flow = { ...flow, schedule: (args as Args).schedule ?? null, next_at: (args as Args).schedule ? "2026-12-26T13:00:00Z" : null };
        return null;
      case "flow_refresh":
        jobs = [{ ...job, operation: "project.refresh", label: "Refresh all the tables", status: "running", progress: 0.05, message: "ventas: Reading the source file" }];
        return jobs[0];
      case "dataset_refresh":
        jobs = [{ ...job, operation: "dataset.refresh", label: "Refresh ventas from ventas.csv", status: "running", progress: 0.05, message: "Reading the source file" }];
        return jobs[0];
      case "dataset_derive":
        if ((args as { name?: string }).name?.includes("broken")) throw { code: "VALIDATION_FAILED", message: "The disk is full.", trace_id: "t" };
        return { ...job, operation: "dataset.derive", status: "completed", progress: 1, result_ref: dataset.id };
      case "dataset_apply_recipe":
        jobs = [{ ...job, operation: "dataset.transform", label: "Transform ventas", status: "running", progress: 0.1, message: "Applying the recipe" }];
        setTimeout(() => {
          const done = { ...jobs[0], status: "completed", progress: 1, result_ref: dataset.id };
          jobs = [done];
          void emit("job:completed", done);
        }, 0);
        return jobs[0];
    }
    },
    { shouldMockEvents: true },
  );
  return calls;
}
