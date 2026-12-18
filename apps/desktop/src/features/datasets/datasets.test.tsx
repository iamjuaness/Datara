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

type Args = { path?: string; options?: { delimiter: string | null; nullValues: string[] } };

/** A fake backend. `calls` records the commands with their arguments. */
function mockBackend() {
  const calls: { cmd: string; args: Args }[] = [];
  let datasets: (typeof dataset)[] = [];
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
        return "C:\\data\\ventas.csv";
      case "import_preview_csv":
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
      case "import_csv":
        datasets = [dataset];
        return dataset;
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
    expect(await screen.findByText("No datasets yet. Import a CSV file to start.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Import CSV" }));
    const dialog = await screen.findByRole("dialog", { name: "Import CSV" });
    expect(await within(dialog).findByRole("columnheader", { name: "precio Float64" })).toBeInTheDocument();
    expect(within(dialog).getByText("null")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("Delimiter"), { target: { value: ";" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    expect(await screen.findByText("2 rows · 2 columns")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const imported = calls.find((c) => c.cmd === "import_csv");
    expect(imported?.args.path).toBe("C:\\data\\ventas.csv");
    expect(imported?.args.options?.delimiter).toBe(";");
  });

  it("sends an empty delimiter as null", async () => {
    const calls = mockBackend();
    renderApp(`/projects/${project.id}`);
    fireEvent.click(await screen.findByRole("button", { name: "Import CSV" }));
    await screen.findByRole("dialog", { name: "Import CSV" });
    const previewCall = calls.find((c) => c.cmd === "import_preview_csv");
    expect(previewCall?.args.options?.delimiter).toBeNull();
  });
});
