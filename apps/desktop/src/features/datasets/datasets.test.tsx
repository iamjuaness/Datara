import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "../../test/render-app";
import { suggestSteps } from "./steps";

// jsdom has no canvas. The fake chart shows its option as text.
vi.mock("../charts/EChart", () => ({
  EChart: ({ option, label }: { option: object; label: string }) => (
    <pre role="img" aria-label={label}>
      {JSON.stringify(option)}
    </pre>
  ),
}));

const project = {
  id: "019b2c4e-0000-7000-8000-000000000001",
  name: "Sales",
  description: null,
  created_at: "2026-12-18T10:00:00Z",
  updated_at: "2026-12-18T10:00:00Z",
};

const dataset = {
  id: "019b2c4e-0000-7000-8000-0000000000d1",
  project_id: project.id,
  name: "ventas",
  row_count: 2,
  column_count: 2,
  created_at: "2026-12-18T10:00:00Z",
};

const detail = {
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

const job = {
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

type Job = Omit<typeof job, "status" | "progress" | "message" | "error_code" | "result_ref"> & {
  status: string;
  progress: number | null;
  message: string | null;
  error_code: string | null;
  result_ref: string | null;
};

const versions = [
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

const savedProfile = {
  row_count: 2,
  duplicate_rows: 0,
  correlations: [],
  issues: [
    { kind: "nulls", severity: "high", column: "precio", count: 1, message: "1 value is null (50.0%)." },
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

/** The last page that the Data card asked for. The Chart card sorts by `count`, so its requests do not count. */
function explorerPage(calls: { cmd: string; args: Args }[]) {
  return calls.filter((c) => c.cmd === "dataset_preview" && c.args.page?.sortColumn !== "count").pop()?.args.page;
}

type Args = {
  jobId?: string;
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
  input?: Record<string, unknown>;
  options?: { delimiter: string | null; nullValues: string[]; sheetName: string | null };
};

/** A fake backend. `calls` records the commands with their arguments. */
const analysis = {
  id: "019b2c4e-0000-7000-8000-0000000000a1",
  dataset_id: dataset.id,
  version_id: versions[0].id,
  title: "t-test of precio by producto",
  test: { test: "t_test", column: "precio", group: "producto" },
  steps: [],
  result: {
    metrics: [
      { name: "t", value: 3.5 },
      { name: "p-value", value: 0.012 },
      { name: "Degrees of freedom", value: null },
    ],
    table: { columns: ["Group", "Rows"], rows: [["Café", "3"], ["Té", "4"]] },
    conclusion: "p = 0.012 < 0.05: the means of Café and Té are different.",
  },
  created_at: "2026-12-19T10:00:00Z",
};

const plugin = { id: "json-lines", name: "JSON Lines", version: "1.0.0", extensions: ["jsonl"], content_hash: "sha256:aa" };

const model = {
  id: "019b2c4e-0000-7000-8000-0000000000b1",
  project_id: project.id,
  dataset_id: dataset.id,
  version_id: versions[0].id,
  name: "Price model",
  spec: { task: "regression", algorithm: "random_forest", target: "precio", features: ["producto"] },
  steps: [],
  result: {
    metrics: [{ name: "R² on the test rows", value: 0.91234 }],
    table: { columns: ["Feature", "Importance", "Standard deviation"], rows: [["producto", "0.5", "0.01"]] },
    conclusion: "The importance is the loss of the score.",
  },
  created_at: "2026-12-20T10:00:00Z",
};

function mockBackend(file = "C:\\data\\ventas.csv", initial: (typeof dataset)[] = [], initialJobs: Job[] = []) {
  const calls: { cmd: string; args: Args }[] = [];
  let datasets = [...initial];
  let jobs = [...initialJobs];
  let profile: typeof savedProfile | null = null;
  let charts: Record<string, unknown>[] = [];
  let analyses: Record<string, unknown>[] = [];
  let models: Record<string, unknown>[] = [];
  let hasKey = false;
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
        return { name: "Datara", version: "0.1.0", tauri_version: "2.13.1" };
      case "project_get":
        return project;
      case "dataset_list":
        return datasets;
      case "plugin:dialog|open":
        return file;
      case "plugin_list":
        return [plugin];
      case "import_list_sheets":
        return ["Notes", "Sales"];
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
        return { ...dataset, ...detail };
      case "dataset_preview":
        return {
          columns: detail.columns,
          rows: [
            ["Café", "1.5"],
            ["Té", null],
          ],
          total_rows: 120,
        };
      case "dataset_delete":
        datasets = [];
        return null;
      case "dataset_versions":
        return versions;
      case "chart_list":
        return charts;
      case "chart_save": {
        const input = (args as Args).input ?? {};
        const chart = {
          id: "019b2c4e-0000-7000-8000-0000000000c1",
          project_id: input.projectId,
          dataset_id: input.datasetId,
          version_id: input.versionId,
          name: String(input.name).trim(),
          spec: input.spec,
          created_at: "2026-12-18T10:00:00Z",
          updated_at: "2026-12-18T10:00:00Z",
        };
        charts = [chart];
        return chart;
      }
      case "plugin:dialog|save":
        return "C:\\data\\ventas.xlsx";
      case "dataset_export":
        jobs = [{ ...job, operation: "dataset.export", label: "Export ventas version 1 as XLSX", status: "running", progress: 0.1, message: "Writing the file" }];
        return jobs[0];
      case "dataset_profile":
        return profile;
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
        return { has_key: hasKey, models: ["claude-opus-5-5", "claude-sonnet-5-5"] };
      case "ai_set_key":
        hasKey = true;
        return null;
      case "ai_ask":
        return { answer: "North sells most.", sql: 'SELECT "producto", SUM("precio") AS total FROM data GROUP BY 1' };
      case "model_list":
        return models;
      case "model_delete":
        models = [];
        return null;
      case "model_predict":
        jobs = [{ ...job, operation: "model.predict", label: "Predict", status: "running", progress: 0.2, message: "Predicting" }];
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
          analyses = [analysis];
          const done = { ...jobs[0], status: "completed", progress: 1, result_ref: analysis.id };
          jobs = [done];
          void emit("job:completed", done);
        }, 0);
        return jobs[0];
      case "dataset_refresh":
        jobs = [{ ...job, operation: "dataset.refresh", label: "Refresh ventas from ventas.csv", status: "running", progress: 0.05, message: "Reading the source file" }];
        return jobs[0];
      case "dataset_apply_recipe":
        jobs = [{ ...job, operation: "dataset.transform", label: "Transform ventas", status: "running", progress: 0.1, message: "Applying the recipe" }];
        return jobs[0];
    }
    },
    { shouldMockEvents: true },
  );
  return calls;
}

afterEach(() => {
  clearMocks();
});

describe("datasets", () => {
  it("selects a file, shows the preview and imports it", async () => {
    const calls = mockBackend();
    renderApp(`/projects/${project.id}`);
    expect(await screen.findByText("No datasets yet. Import a file to start, for example CSV, Excel, Parquet or SQLite.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Import file" }));
    const dialog = await screen.findByRole("dialog", { name: "Import file" });
    expect(await within(dialog).findByRole("columnheader", { name: "precio Float64" })).toBeInTheDocument();
    expect(within(dialog).getByText("null")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("Delimiter"), { target: { value: ";" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    expect(await screen.findByText("2 rows · 2 columns")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const imported = calls.find((c) => c.cmd === "import_dataset");
    expect(imported?.args.path).toBe("C:\\data\\ventas.csv");
    expect(imported?.args.options?.delimiter).toBe(";");
  });

  it("selects a sheet of a workbook and imports it", async () => {
    const calls = mockBackend("C:\\data\\libro.xlsx");
    renderApp(`/projects/${project.id}`);
    fireEvent.click(await screen.findByRole("button", { name: "Import file" }));
    const dialog = await screen.findByRole("dialog", { name: "Import file" });
    const sheet = await within(dialog).findByRole("combobox", { name: "Sheet" });
    await waitFor(() => expect(sheet).toHaveValue("Notes"));
    expect(within(dialog).queryByLabelText("Delimiter")).not.toBeInTheDocument();

    fireEvent.change(sheet, { target: { value: "Sales" } });
    await waitFor(() =>
      expect(calls.some((c) => c.cmd === "import_preview" && c.args.options?.sheetName === "Sales")).toBe(true),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await screen.findByText("2 rows · 2 columns")).toBeInTheDocument();
    const imported = calls.find((c) => c.cmd === "import_dataset");
    expect(imported?.args.options?.sheetName).toBe("Sales");
  });

  it("selects a table of a SQLite database and offers the file types of the plugins", async () => {
    const calls = mockBackend("C:\\data\\shop.db");
    renderApp(`/projects/${project.id}`);
    await waitFor(() => expect(calls.some((c) => c.cmd === "plugin_list")).toBe(true));
    fireEvent.click(await screen.findByRole("button", { name: "Import file" }));
    const table = await screen.findByLabelText("Table");
    await waitFor(() => expect(table).toBeEnabled());
    fireEvent.change(table, { target: { value: "Sales" } });
    expect(screen.queryByLabelText("Delimiter")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("First row is the header")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(calls.filter((c) => c.cmd === "import_preview").pop()?.args.options?.sheetName).toBe("Sales"),
    );
    const dialog = calls.find((c) => c.cmd === "plugin:dialog|open")?.args.options as unknown as {
      filters: { extensions: string[] }[];
    };
    expect(dialog.filters[0].extensions).toEqual(expect.arrayContaining(["parquet", "db", "jsonl"]));
  });

  it("opens a dataset with its schema and deletes it", async () => {
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}`);
    fireEvent.click(await screen.findByRole("link", { name: /ventas/ }));

    expect(await screen.findByRole("heading", { name: "ventas" })).toBeInTheDocument();
    expect(screen.getByText("C:\\data\\ventas.csv")).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "2 precio Float64" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete dataset" }));
    expect(await screen.findByText("No datasets yet. Import a file to start, for example CSV, Excel, Parquet or SQLite.")).toBeInTheDocument();
    expect(window.location.hash).toBe(`#/projects/${project.id}`);
  });

  it("draws a chart of the current version from an aggregate", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const chart = await screen.findByRole("img", { name: "Bar chart of producto" });
    const request = calls.filter((c) => c.cmd === "dataset_preview").pop()?.args.page;
    expect(request?.steps).toEqual([{ op: "aggregate", by: ["producto"], aggregations: [{ function: "count" }] }]);
    expect(chart).toHaveTextContent('"data":["Café","Té"]');

    // A saved chart keeps the current version and the recipe, and the project lists it.
    fireEvent.change(screen.getByLabelText("Chart name"), { target: { value: " Rows by product " } });
    fireEvent.click(screen.getByRole("button", { name: "Save chart" }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "chart_save")?.args.input).toEqual({
      id: null,
      projectId: project.id,
      datasetId: dataset.id,
      versionId: versions[0].id,
      name: " Rows by product ",
      spec: { kind: "bar", x: "producto", y: null, aggregation: "count", steps: [] },
    });
    fireEvent.click(screen.getByRole("link", { name: "Back to project" }));
    const list = await screen.findByRole("list", { name: "Charts" });
    fireEvent.click(within(list).getByRole("link", { name: /Rows by product/ }));
    expect(await screen.findByRole("heading", { name: "Rows by product" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Save changes" })).toBeInTheDocument();
  });

  it("explores rows with paging, sort and search", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const lastPage = () => explorerPage(calls);

    expect(await screen.findByText("Rows 1–50 of 120")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Rows of ventas" })).toHaveTextContent("null");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Rows 51–100 of 120")).toBeInTheDocument();
    expect(lastPage()?.offset).toBe(50);

    fireEvent.click(screen.getByRole("button", { name: /^precio/ }));
    await waitFor(() => expect(lastPage()).toMatchObject({ offset: 0, sortColumn: "precio", sortDescending: false }));
    expect(screen.getByRole("columnheader", { name: /^precio/ })).toHaveAttribute("aria-sort", "ascending");
    fireEvent.click(screen.getByRole("button", { name: /^precio/ }));
    await waitFor(() => expect(lastPage()?.sortDescending).toBe(true));

    fireEvent.change(screen.getByLabelText("Search"), { target: { value: " caf " } });
    fireEvent.submit(screen.getByRole("search"));
    await waitFor(() => expect(lastPage()?.search).toBe("caf"));
  });

  it("lists the versions with their recipe and opens an older version", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const lastPage = () => explorerPage(calls);

    const card = within((await screen.findByText("Versions")).closest("section") ?? document.body);
    expect(await card.findByText("Version 2")).toBeInTheDocument();
    expect(card.getByText("Current")).toBeInTheDocument();
    expect(card.getByText('Keep the rows where precio is greater than or equal to "1"')).toBeInTheDocument();
    expect(card.getByText("Keep the columns producto")).toBeInTheDocument();
    expect(card.getByText(/Made from version 1 with 2 steps/)).toBeInTheDocument();
    expect(card.getByText("Imported from the source file.")).toBeInTheDocument();
    await waitFor(() => expect(lastPage()?.versionId).toBeNull());

    fireEvent.click(card.getByRole("button", { name: "Open version 1" }));
    await waitFor(() => expect(lastPage()).toMatchObject({ offset: 0, versionId: versions[1].id }));
    expect(card.getByRole("button", { name: "Open version 1" })).toBeDisabled();
    expect(screen.getByText(/^Version 1 · 2 rows/)).toBeInTheDocument();
  });

  it("refreshes a dataset from its source file as a job", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    fireEvent.click(await screen.findByRole("button", { name: "Refresh from the source file" }));
    expect(await screen.findByText(/Refresh started/)).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "dataset_refresh")?.args).toEqual({ datasetId: dataset.id });
  });

  it("builds a recipe with a live preview and applies it as a job", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const lastPage = () => explorerPage(calls);
    const form = within(await screen.findByRole("form", { name: "Add a step" }));
    await waitFor(() => expect(form.getByLabelText("Column")).toHaveValue("producto"));

    // A filter without a value is not added.
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Enter a value.");

    fireEvent.change(form.getByLabelText("Column"), { target: { value: "precio" } });
    fireEvent.change(form.getByLabelText("Condition"), { target: { value: "greater" } });
    fireEvent.change(form.getByLabelText("Value"), { target: { value: "1" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    const filter = { op: "filter", column: "precio", condition: "greater", value: "1" };
    await waitFor(() => expect(lastPage()?.steps).toEqual([filter]));
    expect(screen.getByText('Keep the rows where precio is greater than "1"')).toBeInTheDocument();
    expect(screen.getByText("Preview of version 1 with 1 recipe step")).toBeInTheDocument();

    fireEvent.change(form.getByLabelText("Step"), { target: { value: "sort" } });
    fireEvent.click(form.getByLabelText("Descending"));
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    const sort = { op: "sort", column: "precio", descending: true };
    await waitFor(() => expect(lastPage()?.steps).toEqual([filter, sort]));

    fireEvent.change(form.getByLabelText("Step"), { target: { value: "aggregate" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Add one or more summaries.");
    fireEvent.click(form.getByRole("button", { name: "Add summary" }));
    fireEvent.change(form.getByLabelText("Summary"), { target: { value: "sum" } });
    fireEvent.change(form.getByLabelText("Column"), { target: { value: "precio" } });
    fireEvent.click(form.getByRole("button", { name: "Add summary" }));
    fireEvent.click(form.getByRole("button", { name: "Add summary" }));
    expect(await form.findByRole("alert")).toHaveTextContent("The summary precio_sum is already in the list.");
    fireEvent.click(form.getByLabelText("producto"));
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    const aggregate = {
      op: "aggregate",
      by: ["producto"],
      aggregations: [
        { function: "count", column: null },
        { function: "sum", column: "precio" },
      ],
    };
    await waitFor(() => expect(lastPage()?.steps).toEqual([filter, sort, aggregate]));
    expect(screen.getByText("Group by producto with count, precio_sum")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove step 3" }));

    fireEvent.change(form.getByLabelText("Step"), { target: { value: "join" } });
    expect(form.getByLabelText("Dataset")).toHaveDisplayValue("ventas (this dataset)");
    await waitFor(() => expect(form.getByLabelText("Other column")).toHaveValue("producto"));
    fireEvent.change(form.getByLabelText("Column"), { target: { value: "producto" } });
    fireEvent.change(form.getByLabelText("Keep"), { target: { value: "inner" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    const join = {
      op: "join",
      dataset_id: dataset.id,
      version_id: null,
      how: "inner",
      on: [{ left: "producto", right: "producto" }],
    };
    await waitFor(() => expect(lastPage()?.steps).toEqual([filter, sort, join]));
    expect(screen.getByText("Join ventas on producto = producto (only rows with a match)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove step 3" }));

    fireEvent.change(form.getByLabelText("Step"), { target: { value: "union" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    await waitFor(() =>
      expect(lastPage()?.steps).toEqual([filter, sort, { op: "union", dataset_id: dataset.id, version_id: null }]),
    );
    expect(screen.getByText("Add the rows of ventas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove step 3" }));

    fireEvent.click(screen.getByRole("button", { name: "Remove step 1" }));
    await waitFor(() => expect(lastPage()?.steps).toEqual([sort]));

    fireEvent.click(screen.getByRole("button", { name: "Apply as new version" }));
    await waitFor(() => expect(calls.find((c) => c.cmd === "dataset_apply_recipe")?.args.steps).toEqual([sort]));
    expect(await screen.findByRole("status")).toHaveTextContent("The recipe runs in a job.");
    expect(await screen.findByText("Transform ventas")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Recipe steps" })).not.toBeInTheDocument();
  });

  it("runs a statistics test as a job and shows the saved result", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const form = within(await screen.findByRole("form", { name: "Run a test" }));
    await waitFor(() => expect(form.getByLabelText("Value column")).toHaveValue("producto"));
    fireEvent.change(form.getByLabelText("Group column"), { target: { value: "producto" } });
    fireEvent.click(form.getByRole("button", { name: "Run test" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Select a group column that is not the value column.");

    fireEvent.change(form.getByLabelText("Value column"), { target: { value: "precio" } });
    fireEvent.click(form.getByRole("button", { name: "Run test" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "statistics_run")).toBe(true));
    expect(calls.find((c) => c.cmd === "statistics_run")?.args).toEqual({
      datasetId: dataset.id,
      versionId: null,
      steps: [],
      test: { test: "t_test", column: "precio", group: "producto" },
    });
    const list = within(await screen.findByRole("list", { name: "Analyses" }));
    expect(list.getByText("t-test of precio by producto")).toBeInTheDocument();
    expect(list.getByText("0.01200")).toBeInTheDocument();
    expect(list.getByText("n/a")).toBeInTheDocument();
    expect(list.getByText(/the means of Café and Té are different/)).toBeInTheDocument();
    fireEvent.click(list.getByRole("button", { name: "Delete t-test of precio by producto" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Analyses" })).not.toBeInTheDocument());
  });

  it("runs an opportunity discovery with dimensions", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const form = within(await screen.findByRole("form", { name: "Run a test" }));
    await waitFor(() => expect(form.getByLabelText("Test")).toBeInTheDocument());
    fireEvent.change(form.getByLabelText("Test"), { target: { value: "discover" } });
    fireEvent.change(form.getByLabelText("Measure"), { target: { value: "precio" } });
    fireEvent.click(form.getByRole("button", { name: "Run test" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Select from 1 to 10 dimensions.");

    fireEvent.click(form.getByLabelText("producto"));
    fireEvent.click(form.getByRole("button", { name: "Run test" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "statistics_run")?.args).toEqual({
        datasetId: dataset.id,
        versionId: null,
        steps: [],
        test: { test: "discover", measure: "precio", dimensions: ["producto"], date: null },
      }),
    );
  });

  it("asks the AI Analyst and adds its SQL to the recipe", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const keyForm = within(await screen.findByRole("form", { name: "Add an API key" }));
    fireEvent.change(keyForm.getByLabelText("Anthropic API key"), { target: { value: "sk-ant-x" } });
    fireEvent.click(keyForm.getByRole("button", { name: "Save key" }));
    const form = within(await screen.findByRole("form", { name: "Ask the AI Analyst" }));
    expect(calls.find((c) => c.cmd === "ai_set_key")?.args).toEqual({ key: "sk-ant-x" });
    await waitFor(() => expect(form.getByLabelText("Model")).toHaveValue("claude-opus-5-5"));

    fireEvent.change(form.getByLabelText("Question"), { target: { value: "Which product sells most?" } });
    fireEvent.click(form.getByRole("button", { name: "Ask" }));
    const answer = within(await screen.findByRole("region", { name: "Answer" }));
    expect(answer.getByText("North sells most.")).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "ai_ask")?.args).toEqual({
      datasetId: dataset.id,
      versionId: null,
      steps: [],
      model: "claude-opus-5-5",
      question: "Which product sells most?",
    });
    fireEvent.click(answer.getByRole("button", { name: "Add to recipe" }));
    expect(await screen.findByText(/SQL: SELECT "producto"/)).toBeInTheDocument();
  });

  it("trains a model, predicts with it and deletes it", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const form = within(await screen.findByRole("form", { name: "Train a model" }));
    await waitFor(() => expect(form.getByLabelText("Target")).toHaveValue("producto"));
    fireEvent.click(form.getByRole("button", { name: "Train model" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Enter a name.");

    fireEvent.change(form.getByLabelText("Name"), { target: { value: " Price model " } });
    fireEvent.change(form.getByLabelText("Target"), { target: { value: "precio" } });
    fireEvent.click(form.getByLabelText("producto"));
    fireEvent.click(form.getByRole("button", { name: "Train model" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "model_train")).toBe(true));
    expect(calls.find((c) => c.cmd === "model_train")?.args).toEqual({
      datasetId: dataset.id,
      versionId: null,
      steps: [],
      name: "Price model",
      spec: { task: "regression", algorithm: "random_forest", target: "precio", features: ["producto"] },
    });
    const list = within(await screen.findByRole("list", { name: "Models" }));
    expect(list.getByText("0.9123")).toBeInTheDocument();
    expect(list.getByRole("table", { name: "Feature importance of Price model" })).toBeInTheDocument();

    fireEvent.click(list.getByRole("button", { name: "Predict here" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "model_predict")?.args).toEqual({
        modelId: model.id,
        datasetId: dataset.id,
        versionId: null,
        steps: [],
      }),
    );
    fireEvent.click(list.getByRole("button", { name: "Delete Price model" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Models" })).not.toBeInTheDocument());
  });

  it("adds cleaning steps to the recipe", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const lastPage = () => explorerPage(calls);
    const form = within(await screen.findByRole("form", { name: "Add a step" }));
    await waitFor(() => expect(form.getByLabelText("Column")).toHaveValue("producto"));

    fireEvent.change(form.getByLabelText("Step"), { target: { value: "fill_null" } });
    fireEvent.change(form.getByLabelText("Column"), { target: { value: "precio" } });
    fireEvent.change(form.getByLabelText("Fill with"), { target: { value: "median" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    const fill = { op: "fill_null", column: "precio", strategy: "median", value: null };
    await waitFor(() => expect(lastPage()?.steps).toEqual([fill]));
    expect(screen.getByText("Fill the nulls of precio with the median")).toBeInTheDocument();

    fireEvent.change(form.getByLabelText("Step"), { target: { value: "replace" } });
    fireEvent.change(form.getByLabelText("Column"), { target: { value: "producto" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Enter the value to replace.");
    fireEvent.change(form.getByLabelText("Value"), { target: { value: "n/a" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    const replace = { op: "replace", column: "producto", from: "n/a", to: null };
    await waitFor(() => expect(lastPage()?.steps).toEqual([fill, replace]));
    expect(screen.getByText('Replace "n/a" with null in producto')).toBeInTheDocument();

    fireEvent.change(form.getByLabelText("Step"), { target: { value: "change_case" } });
    fireEvent.change(form.getByLabelText("Case"), { target: { value: "upper" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    const upper = { op: "change_case", column: "producto", case: "upper" };
    await waitFor(() => expect(lastPage()?.steps).toEqual([fill, replace, upper]));
    expect(screen.getByText("Change producto to UPPERCASE")).toBeInTheDocument();
  });

  it("adds a SQL step to the recipe", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    const form = within(await screen.findByRole("form", { name: "Add a step" }));
    await waitFor(() => expect(form.getByLabelText("Column")).toHaveValue("producto"));

    fireEvent.change(form.getByLabelText("Step"), { target: { value: "sql" } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Enter a SQL query.");
    fireEvent.change(form.getByLabelText("Query"), { target: { value: "SELECT producto\n  FROM data " } });
    fireEvent.click(form.getByRole("button", { name: "Add step" }));
    const sql = { op: "sql", query: "SELECT producto\n  FROM data" };
    await waitFor(() => expect(explorerPage(calls)?.steps).toEqual([sql]));
    expect(screen.getByText("SQL: SELECT producto FROM data")).toBeInTheDocument();
  });

  it("exports the shown version as a job", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    fireEvent.click(await screen.findByRole("button", { name: "Export" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByLabelText("Excel (XLSX)"));
    expect(dialog.getByText("An XLSX sheet holds a maximum of 1,048,575 rows.")).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Choose file and export" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "dataset_export")?.args).toEqual({
        datasetId: dataset.id,
        versionId: null,
        format: "xlsx",
        path: "C:\\data\\ventas.xlsx",
      }),
    );
    expect(calls.find((c) => c.cmd === "plugin:dialog|save")?.args).toMatchObject({
      options: { defaultPath: "ventas.xlsx" },
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Export ventas version 1 as XLSX")).toBeInTheDocument();
  });

  it("computes the profile of a version as a job and shows it", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/datasets/${dataset.id}`);
    expect(await screen.findByText("This version has no profile yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Compute profile" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "dataset_profile_run")?.args).toEqual({ datasetId: dataset.id, versionId: null }),
    );
    expect(await screen.findByText("Nulls 1 (50%) · Distinct 12")).toBeInTheDocument();
    expect(screen.getByText("2 rows · 2 columns")).toBeInTheDocument();
    const issues = within(screen.getByRole("region", { name: "Quality issues" }));
    expect(issues.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "highprecio: 1 value is null (50.0%).Add to recipe",
      "mediumproducto: 1 text value starts or ends with white space.Add to recipe",
    ]);
    // A suggestion adds a step to the recipe. It does not change the data (spec 11.12).
    fireEvent.click(issues.getByRole("button", { name: "Add to recipe: Fill the nulls of precio with the median" }));
    fireEvent.click(issues.getByRole("button", { name: "Add to recipe: Remove the white space at the start and end of producto" }));
    const recipe = within(screen.getByRole("list", { name: "Recipe steps" }));
    expect(recipe.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("img", { name: "Histogram of precio in 2 bins from 1.5 to 9" })).toBeInTheDocument();
    // A column with few values shows its frequent values and no histogram.
    expect(screen.queryByRole("img", { name: /Histogram of producto/ })).not.toBeInTheDocument();
    // A column where each value occurs one time shows no frequent values.
    expect(screen.getAllByText("Each value occurs one time.")).toHaveLength(2);
    // Max "9.0" shows as "9", like the end of the histogram.
    expect(screen.getAllByText("9")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Compute again" })).toBeEnabled();
    // One number column has no correlation. The distribution counts the rows of each category.
    expect(screen.getByText("A correlation needs two number columns.")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.cmd === "dataset_preview" &&
            JSON.stringify(c.args.page?.steps) === JSON.stringify([{ op: "aggregate", by: ["producto"], aggregations: [{ function: "count" }] }]),
        ),
      ).toBe(true),
    );
  });

  it("warns about dependent datasets before a project delete (PR-009)", async () => {
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}`);
    await screen.findByText("1 in total");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete project" });
    expect(dialog).toHaveTextContent("Its 1 dataset is deleted too.");
  });

  it("shows a running job with its progress and cancels it", async () => {
    const running = { ...job, status: "running", progress: 0.4, message: "Converting to Parquet" };
    const calls = mockBackend(undefined, [], [running]);
    renderApp(`/projects/${project.id}`);

    const row = await screen.findByRole("listitem", { name: "Import ventas.csv" });
    expect(within(row).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
    expect(within(row).getByText("Converting to Parquet")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "job_cancel" && c.args.jobId === job.id)).toBe(true));
  });

  it("sends an empty delimiter as null", async () => {
    const calls = mockBackend();
    renderApp(`/projects/${project.id}`);
    fireEvent.click(await screen.findByRole("button", { name: "Import file" }));
    await screen.findByRole("dialog", { name: "Import file" });
    const previewCall = calls.find((c) => c.cmd === "import_preview");
    expect(previewCall?.args.options?.delimiter).toBeNull();
  });
});

describe("suggestSteps", () => {
  const issue = { severity: "high", column: "day", count: 3, message: "" } as const;

  it("gives the two orders of an ambiguous date as alternatives", () => {
    const hint = { type: "date", format: "%d/%m/%Y", other: "%m/%d/%Y" } as const;
    expect(suggestSteps({ ...issue, kind: "text_date", hint }, false)).toEqual([
      { op: "parse_date", column: "day", format: "%d/%m/%Y" },
      { op: "parse_date", column: "day", format: "%m/%d/%Y" },
    ]);
  });

  it("removes a constant column by name, so that a refresh keeps new columns", () => {
    expect(suggestSteps({ ...issue, kind: "constant" }, false)).toEqual([{ op: "drop", columns: ["day"] }]);
  });
});
