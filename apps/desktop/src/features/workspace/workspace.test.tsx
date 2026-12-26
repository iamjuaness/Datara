import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dataset, job, layout, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import { parseRows, rowsQuery } from "./paste";

const status = "2 rows · 2 columns";

afterEach(() => clearMocks());

describe("the import", () => {
  it("shows the preview of the file and imports it as a table", async () => {
    const calls = mockBackend();
    renderApp(`/projects/${project.id}/data`);
    fireEvent.click(await screen.findByRole("button", { name: "Get data" }));
    const dialog = await screen.findByRole("dialog", { name: "Import file" });
    expect(await within(dialog).findByRole("columnheader", { name: "precio Decimal number" })).toBeInTheDocument();
    const preview = calls.find((c) => c.cmd === "import_preview");
    expect(preview?.args.options?.delimiter).toBeNull();

    fireEvent.change(within(dialog).getByLabelText("Delimiter"), { target: { value: ";" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await screen.findByText(status)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const imported = calls.find((c) => c.cmd === "import_dataset");
    expect(imported?.args).toMatchObject({ path: "C:\\data\\ventas.csv", options: { delimiter: ";" } });
  });

  it("imports the selected files of a ZIP file with one decision", async () => {
    const calls = mockBackend("C:\\data\\kaggle.zip");
    renderApp(`/projects/${project.id}/data`);
    fireEvent.click(await screen.findByRole("button", { name: "Get data" }));
    const zip = within(await screen.findByRole("dialog", { name: "Import a ZIP file" }));
    fireEvent.click(await zip.findByRole("checkbox", { name: /notes\.txt/ }));
    fireEvent.click(zip.getByRole("button", { name: "Continue with 2 files" }));

    const dialog = within(await screen.findByRole("dialog", { name: "Import file" }));
    const all = dialog.getByRole("button", { name: "Import all 2 files" });
    await waitFor(() => expect(all).toBeEnabled());
    fireEvent.click(all);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.cmd === "import_unzip")?.args.names).toEqual(["train/sales.csv", "test/sales.csv"]);
    expect(calls.filter((c) => c.cmd === "import_dataset").map((c) => c.args.path)).toEqual([
      "C:\\data\\files\\train_sales.csv",
      "C:\\data\\files\\test_sales.csv",
    ]);
  });

  it("selects a sheet of a workbook", async () => {
    const calls = mockBackend("C:\\data\\libro.xlsx");
    renderApp(`/projects/${project.id}/data`);
    fireEvent.click(await screen.findByRole("button", { name: "Get data" }));
    const dialog = await screen.findByRole("dialog", { name: "Import file" });
    const sheet = await within(dialog).findByRole("combobox", { name: "Sheet" });
    await waitFor(() => expect(sheet).toHaveValue("Notes"));
    expect(within(dialog).queryByLabelText("Delimiter")).not.toBeInTheDocument();
    fireEvent.change(sheet, { target: { value: "Sales" } });
    await waitFor(() => expect(calls.some((c) => c.cmd === "import_preview" && c.args.options?.sheetName === "Sales")).toBe(true));
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await screen.findByText(status)).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "import_dataset")?.args.options?.sheetName).toBe("Sales");
  });

  it("shows the tables of a file with titles and totals, and imports the selected tables", async () => {
    const clean = { ...layout };
    Object.assign(layout, {
      rows: [["Report", null], [null, null], ["producto", "precio"], ["Café", "1,5"], ["Total", "1,5"]],
      row_count: 5,
      tables: [
        { first_row: 3, last_row: 4, first_column: 1, last_column: null, header_rows: 1 },
        { first_row: 1, last_row: 1, first_column: 1, last_column: 1, header_rows: 0 },
      ],
      clean: false,
    });
    const calls = mockBackend();
    const lastArea = (cmd: string) => calls.filter((c) => c.cmd === cmd).pop()?.args.options?.area;
    try {
      renderApp(`/projects/${project.id}/data`);
      fireEvent.click(await screen.findByRole("button", { name: "Get data" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Import file" }));
      expect(await dialog.findByText(/Datara found 2 tables/)).toHaveTextContent("leaves out 3 rows");
      await waitFor(() => expect(lastArea("import_preview")).toMatchObject({ first_row: 3, last_row: 4 }));

      // The mouse and the fields change the limits.
      const file = within(dialog.getByRole("region", { name: "Tables in the file" }));
      const cell = file.getByRole("cell", { name: "Total" });
      fireEvent.mouseDown(file.getByRole("cell", { name: "Café" }));
      fireEvent.mouseEnter(cell);
      fireEvent.mouseUp(cell);
      await waitFor(() => expect(lastArea("import_preview")).toMatchObject({ first_row: 4, last_row: null, last_column: 1 }));
      fireEvent.change(dialog.getByLabelText("First row"), { target: { value: "3" } });
      fireEvent.change(dialog.getByLabelText("Last column"), { target: { value: "" } });

      fireEvent.click(dialog.getByRole("checkbox", { name: "Import table 2" }));
      await waitFor(() => expect(dialog.getByRole("button", { name: "Import 2 tables" })).toBeEnabled());
      fireEvent.click(dialog.getByRole("button", { name: "Import 2 tables" }));
      await waitFor(() => expect(calls.filter((c) => c.cmd === "import_dataset")).toHaveLength(2));
      const areas = calls.filter((c) => c.cmd === "import_dataset").map((c) => c.args.options?.area);
      expect(areas[0]).toEqual({ first_row: 3, last_row: null, first_column: 1, last_column: null, header_rows: 1 });
      expect(areas[1]).toMatchObject({ first_row: 1, header_rows: 0 });
    } finally {
      Object.assign(layout, clean);
    }
  });

  it("selects a table of a SQLite database and offers the file types of the plugins", async () => {
    const calls = mockBackend("C:\\data\\shop.db");
    renderApp(`/projects/${project.id}/data`);
    await waitFor(() => expect(calls.some((c) => c.cmd === "plugin_list")).toBe(true));
    fireEvent.click(await screen.findByRole("button", { name: "Get data" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Import file" }));
    const table = await dialog.findByLabelText("Table");
    await waitFor(() => expect(table).toBeEnabled());
    fireEvent.change(table, { target: { value: "Sales" } });
    expect(dialog.queryByLabelText("Delimiter")).not.toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.cmd === "import_preview").pop()?.args.options?.sheetName).toBe("Sales"));
    const open = calls.find((c) => c.cmd === "plugin:dialog|open")?.args.options as unknown as { filters: { extensions: string[] }[] };
    expect(open.filters[0].extensions).toEqual(expect.arrayContaining(["parquet", "db", "jsonl"]));
  });

  it("makes a typed table from a pasted text", () => {
    const rows = parseRows("city\tsales\tday\nCali\t10\t2026-01-31\nD'Or\t\t\n");
    expect(rows).toEqual([["city", "sales", "day"], ["Cali", "10", "2026-01-31"], ["D'Or", "", ""]]);
    expect(rowsQuery(rows).split("\nUNION ALL ")).toEqual([
      `SELECT 'Cali' AS "city", CAST(10 AS DOUBLE) AS "sales", CAST('2026-01-31' AS DATE) AS "day"`,
      `SELECT 'D''Or' AS "city", CAST(NULL AS DOUBLE) AS "sales", CAST(NULL AS DATE) AS "day"`,
    ]);
  });
});

describe("the status bar", () => {
  it("shows a running job with its progress and cancels it", async () => {
    const running = { ...job, status: "running", progress: 0.4, message: "Converting to Parquet" };
    const calls = mockBackend(undefined, [dataset], [running]);
    renderApp(`/projects/${project.id}/report`);
    fireEvent.click(await screen.findByRole("button", { name: "Import ventas.csv" }));
    const row = await screen.findByRole("listitem", { name: "Import ventas.csv" });
    expect(within(row).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "job_cancel" && c.args.jobId === job.id)).toBe(true));
  });
});
