import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp } from "../../test/render-app";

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

type Args = {
  path?: string;
  options?: { delimiter: string | null; nullValues: string[]; sheetName: string | null };
};

/** A fake backend. `calls` records the commands with their arguments. */
function mockBackend(file = "C:\\data\\ventas.csv", initial: (typeof dataset)[] = []) {
  const calls: { cmd: string; args: Args }[] = [];
  let datasets = [...initial];
  mockIPC((cmd, args) => {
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
        datasets = [dataset];
        return dataset;
      case "dataset_get":
        if (!datasets.length) throw { code: "DATASET_NOT_FOUND", message: "The dataset does not exist.", trace_id: "t" };
        return { ...dataset, ...detail };
      case "dataset_delete":
        datasets = [];
        return null;
    }
  });
  return calls;
}

afterEach(() => {
  clearMocks();
});

describe("datasets", () => {
  it("selects a file, shows the preview and imports it", async () => {
    const calls = mockBackend();
    renderApp(`/projects/${project.id}`);
    expect(await screen.findByText("No datasets yet. Import a CSV or Excel file to start.")).toBeInTheDocument();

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

  it("opens a dataset with its schema and deletes it", async () => {
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}`);
    fireEvent.click(await screen.findByRole("link", { name: /ventas/ }));

    expect(await screen.findByRole("heading", { name: "ventas" })).toBeInTheDocument();
    expect(screen.getByText("C:\\data\\ventas.csv")).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "2 precio Float64" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete dataset" }));
    expect(await screen.findByText("No datasets yet. Import a CSV or Excel file to start.")).toBeInTheDocument();
    expect(window.location.hash).toBe(`#/projects/${project.id}`);
  });

  it("warns about dependent datasets before a project delete (PR-009)", async () => {
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}`);
    await screen.findByText("1 in total");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete project" });
    expect(dialog).toHaveTextContent("Its 1 dataset is deleted too.");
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
