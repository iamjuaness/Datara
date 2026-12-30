import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dataset, job, mockBackend, project, versions } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import { DataGrid } from "./DataGrid";

const saved = versions[0].steps;

/** Opens a Radix menu. It listens to the pointer and not to the click. */
function openMenu(button: HTMLElement) {
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false });
}

function setup() {
  const calls = mockBackend(undefined, [dataset]);
  renderApp(`/projects/${project.id}/data`);
  /** The last request of the grid. */
  const lastPage = () => calls.filter((c) => c.cmd === "dataset_preview").pop()?.args.page;
  return { calls, lastPage };
}

/** Selects a command from the menu of a column or of a table. */
async function command(name: string, command: string) {
  // The menus work after the versions of the table load.
  await screen.findByRole("list", { name: "Applied steps" });
  openMenu(await screen.findByRole("button", { name: `Actions for ${name}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: command }));
}

afterEach(() => clearMocks());

describe("the data dictionary", () => {
  it("saves what a column means and hides its personal data", async () => {
    const { calls } = setup();
    const saves = () => calls.filter((c) => c.cmd === "dataset_save_catalog").map((c) => c.args.catalog);
    const open = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Dictionary" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Data dictionary of ventas" }));
      await dialog.findByLabelText("Description of producto");
      return dialog;
    };
    let dialog = await open();
    fireEvent.change(dialog.getByLabelText("What is this table?"), { target: { value: "One row for each sale." } });
    fireEvent.change(dialog.getByLabelText("Description of precio"), { target: { value: "In dollars." } });
    fireEvent.change(dialog.getByLabelText("Personal data in producto"), { target: { value: "yes" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saves()).toEqual([
      {
        description: "One row for each sale.",
        columns: [
          { name: "precio", description: "In dollars.", personal: null },
          { name: "producto", description: "", personal: true },
        ],
      },
    ]);

    dialog = await open();
    expect(await dialog.findByDisplayValue("In dollars.")).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: "Hide precio" })).not.toBeInTheDocument();
    openMenu(dialog.getByRole("button", { name: "Hide producto" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Replace with codes" }));
    const steps = await screen.findByRole("list", { name: "Applied steps" });
    expect(await within(steps).findByText("Hide the values of producto with codes")).toBeInTheDocument();
  });
});

describe("the quality rules", () => {
  it("adds rules, shows which one fails, and can stop the refresh", async () => {
    const { calls } = setup();
    const saves = () => calls.filter((c) => c.cmd === "dataset_save_rules").map((c) => c.args.rules);
    fireEvent.click(await screen.findByRole("button", { name: "Quality rules" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Quality rules of ventas" }));
    const type = (label: string, value: string) => fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    const add = async () => {
      await waitFor(() => expect(dialog.getByRole("button", { name: "Add rule" })).toBeEnabled());
      fireEvent.click(dialog.getByRole("button", { name: "Add rule" }));
    };
    await dialog.findByText(/The table has no rules yet/);
    type("Column", "precio");
    await add();
    expect(await dialog.findByText("1 row has no value in `precio`.")).toBeInTheDocument();
    expect(dialog.getByText("For example: producto: Té")).toBeInTheDocument();

    type("Rule", "one_of");
    expect(dialog.getByRole("button", { name: "Add rule" })).toBeDisabled();
    type("Column", "producto");
    type("Correct values", "Café, Té,, Té");
    await add();
    expect(await dialog.findByText("producto is Café, Té")).toBeInTheDocument();
    type("Rule", "range");
    type("Column", "precio");
    type("Minimum", "0");
    await add();
    await dialog.findByText("precio is 0 or more");
    const blank = { check: "not_blank", column: "precio", blocks: false };
    const list = { check: "one_of", column: "producto", values: ["Café", "Té"], blocks: false };
    expect(saves().pop()).toEqual([blank, list, { check: "range", column: "precio", min: "0", max: null, blocks: false }]);

    fireEvent.click(dialog.getAllByLabelText("Stop the refresh")[0]);
    await waitFor(() => expect(saves().pop()?.[0]).toEqual({ ...blank, blocks: true }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Remove the rule: producto is Café, Té" })).toBeEnabled());
    fireEvent.click(dialog.getByRole("button", { name: "Remove the rule: producto is Café, Té" }));
    await waitFor(() => expect(saves().pop()).toHaveLength(2));
    // The list of the tables shows the problem without the dialog.
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    expect(await screen.findByText("1 quality rule fails")).toBeInTheDocument();
  });

  it("tells that a refresh failed", async () => {
    setup();
    await command("ventas", "Refresh");
    await emit("job:failed", {
      ...job,
      operation: "dataset.refresh",
      label: "Refresh ventas from Shop",
      status: "failed",
      message: "A quality rule stopped the refresh.",
      error_code: "VALIDATION_FAILED",
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Refresh ventas from Shop: A quality rule stopped the refresh.");
  });
});

describe("the Data view", () => {
  it("shows the rows of the current version with a search", async () => {
    const { lastPage } = setup();
    expect(await screen.findByText(/Rows 1–120 of 120/)).toBeInTheDocument();
    expect(lastPage()).toMatchObject({ versionId: null, steps: [], offset: 0 });
    fireEvent.change(screen.getByLabelText("Search the rows"), { target: { value: " caf " } });
    fireEvent.submit(screen.getByRole("search"));
    await waitFor(() => expect(lastPage()).toMatchObject({ search: "caf", offset: 0 }));
  });

  it("lists the steps of the current version and shows the data before a step", async () => {
    const { lastPage } = setup();
    const steps = within(await screen.findByRole("list", { name: "Applied steps" }));
    fireEvent.click(steps.getByRole("button", { name: 'Keep the rows where precio is greater than or equal to "1"' }));
    await waitFor(() => expect(lastPage()).toMatchObject({ versionId: versions[1].id, steps: saved.slice(0, 1) }));
    fireEvent.click(steps.getByRole("button", { name: "Source" }));
    await waitFor(() => expect(lastPage()).toMatchObject({ versionId: versions[1].id, steps: [] }));
  });

  it("adds steps from the column menu and a dialog, then applies them as a job", async () => {
    const { calls, lastPage } = setup();
    await command("precio", "Sort descending");
    const sort = { op: "sort", column: "precio", descending: true };
    await waitFor(() => expect(lastPage()?.steps).toEqual([...saved, sort]));

    await command("producto", "Filter with a condition…");
    const dialog = within(await screen.findByRole("dialog"));
    // The title follows the step that the user selects in the list.
    fireEvent.change(dialog.getByRole("listbox", { name: "Step" }), { target: { value: "sort" } });
    expect(dialog.getByRole("heading")).toHaveTextContent("Sort rows");
    fireEvent.change(dialog.getByRole("listbox", { name: "Step" }), { target: { value: "filter" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add step" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Enter a value.");
    fireEvent.change(dialog.getByLabelText("Value"), { target: { value: "Té" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add step" }));
    await waitFor(() => expect(lastPage()?.steps).toHaveLength(4));
    const filter = { op: "filter", column: "producto", condition: "equals", value: "Té" };
    expect(lastPage()?.steps?.[3]).toEqual(filter);

    // A step that the user removes does not go to the new version.
    const steps = within(screen.getByRole("list", { name: "Applied steps" }));
    fireEvent.click(steps.getByRole("button", { name: /^Remove: Sort/ }));
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "dataset_apply_recipe")?.args).toEqual({
        datasetId: dataset.id,
        baseVersionId: versions[1].id,
        steps: [...saved, filter],
      }),
    );
  });

  it("removes selected rows and columns with the Delete key", async () => {
    const { lastPage } = setup();
    await screen.findByRole("list", { name: "Applied steps" });
    fireEvent.click(await screen.findByRole("button", { name: "Select row 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Select row 2" }), { ctrlKey: true });
    fireEvent.keyDown(screen.getByRole("button", { name: "Select row 2" }), { key: "Delete" });
    const rows = { op: "remove_rows", rows: [1, 2] };
    await waitFor(() => expect(lastPage()?.steps).toEqual([...saved, rows]));
    expect(screen.getByRole("button", { name: "Remove the rows 1-2" })).toBeInTheDocument();
    // The selection belongs to the rows before the step.
    expect(screen.getByRole("button", { name: "Remove rows" })).toBeDisabled();

    const header = screen.getByRole("button", { name: "producto" });
    fireEvent.click(header);
    fireEvent.keyDown(header, { key: "Delete" });
    await waitFor(() => expect(lastPage()?.steps).toEqual([...saved, rows, { op: "drop", columns: ["producto"] }]));
    fireEvent.click(screen.getByRole("button", { name: "First row as names" }));
    await waitFor(() => expect(lastPage()?.steps?.pop()).toEqual({ op: "promote_header" }));
  });

  it("splits a column with a preview and joins two columns", async () => {
    const { calls, lastPage } = setup();
    await command("producto", "Split column…");
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(await dialog.findByLabelText("What it holds"), { target: { value: "names" } });
    // The table has no other column with these names, and the step removes the old column.
    expect(dialog.getByLabelText("Name of column 1")).toHaveValue("First name");
    fireEvent.change(dialog.getByLabelText("Name of column 2"), { target: { value: "precio" } });
    expect(dialog.getByRole("alert")).toHaveTextContent("The table already has a column with the name precio.");
    fireEvent.change(dialog.getByLabelText("Name of column 2"), { target: { value: "Surname" } });
    const split = { op: "split", column: "producto", separator: "", parts: 2, mode: "two_surnames", names: ["First name", "Surname"], remove: true };
    // The preview runs the same step on the engine.
    expect(await dialog.findByRole("table", { name: "Preview of the split" })).toBeInTheDocument();
    expect(calls.filter((c) => c.cmd === "dataset_preview").pop()?.args.page?.steps).toContainEqual(split);
    fireEvent.click(dialog.getByRole("button", { name: "Split column" }));
    await waitFor(() => expect(lastPage()?.steps).toEqual([...saved, split]));
  });

  it("adds a column with a formula", async () => {
    const { lastPage } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "New column" }));
    const form = within(screen.getByRole("form", { name: "Column formula" }));
    fireEvent.change(form.getByLabelText("Column name"), { target: { value: "doble" } });
    fireEvent.change(form.getByLabelText("Formula"), { target: { value: "[precio] * 2" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(lastPage()?.steps?.[2]).toEqual({ op: "add_column", name: "doble", formula: "[precio] * 2" }));
  });

  it("edits a step with the columns before it and keeps its other options", async () => {
    const { lastPage } = setup();
    const steps = within(await screen.findByRole("list", { name: "Applied steps" }));
    fireEvent.click(steps.getByRole("button", { name: /^Edit: Keep the rows/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit step 1" }));
    fireEvent.change(await dialog.findByLabelText("Value"), { target: { value: "2" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save step" }));
    await waitFor(() => expect(lastPage()?.steps?.[0]).toEqual({ ...saved[0], value: "2" }));
  });

  it("splits a table into train and test tables, and tries a failed table again", async () => {
    const { calls } = setup();
    const made = () => calls.filter((c) => c.cmd === "dataset_derive").map((c) => c.args);
    await command("ventas", "Split the table…");
    const dialog = within(await screen.findByRole("dialog", { name: "Split ventas" }));
    fireEvent.change(dialog.getByLabelText("Train (%)"), { target: { value: "70" } });
    fireEvent.change(dialog.getByLabelText("Keep the shares of"), { target: { value: "producto" } });
    expect(await dialog.findAllByText("120")).toHaveLength(2);
    fireEvent.change(dialog.getByLabelText("Name of table 2"), { target: { value: "broken" } });
    fireEvent.click(dialog.getByRole("button", { name: "Make 2 tables" }));

    expect(await dialog.findByText("The disk is full.")).toBeInTheDocument();
    expect(dialog.getByText("Ready")).toBeInTheDocument();
    const part = { op: "partition", seed: 42, by: ["producto"] };
    expect(made()).toEqual([
      expect.objectContaining({ datasetId: dataset.id, name: "ventas train", steps: [{ ...part, from: 0, to: 70 }] }),
      expect.objectContaining({ name: "broken", steps: [{ ...part, from: 70, to: 100 }] }),
    ]);
    fireEvent.change(dialog.getByLabelText("Name of table 2"), { target: { value: "ventas test" } });
    fireEvent.click(dialog.getByRole("button", { name: "Try the failed tables again" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The table that is ready is not made again.
    expect(made().map((args) => (args as { name?: string }).name)).toEqual(["ventas train", "broken", "ventas test"]);
  });

  it("splits a table by the values of a column or by a limit", async () => {
    const { calls } = setup();
    const made = () => calls.filter((c) => c.cmd === "dataset_derive").map((c) => (c.args as { steps?: unknown[] }).steps?.[0]);
    await command("ventas", "Split the table…");
    let dialog = within(await screen.findByRole("dialog", { name: "Split ventas" }));
    fireEvent.change(dialog.getByLabelText("Split into"), { target: { value: "values" } });
    expect(dialog.getByRole("button", { name: /^Make/ })).toBeDisabled();
    fireEvent.click(await dialog.findByLabelText("Select all"));
    expect(dialog.getByLabelText("Name of table 1")).toHaveValue("ventas Café");
    await waitFor(() => expect(dialog.getByRole("button", { name: "Make 2 tables" })).toBeEnabled());
    fireEvent.click(dialog.getByRole("button", { name: "Make 2 tables" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const value = { op: "filter", column: "producto", condition: "in", value: null };
    expect(made()).toEqual([{ ...value, values: ["Café"] }, { ...value, values: ["Té"] }]);

    await command("ventas", "Split the table…");
    dialog = within(await screen.findByRole("dialog", { name: "Split ventas" }));
    fireEvent.change(dialog.getByLabelText("Split into"), { target: { value: "limit" } });
    fireEvent.change(dialog.getByLabelText("Limit"), { target: { value: "1.5" } });
    await waitFor(() => expect(dialog.getByRole("button", { name: "Make 2 tables" })).toBeEnabled());
    fireEvent.click(dialog.getByRole("button", { name: "Make 2 tables" }));
    await waitFor(() => expect(made()).toHaveLength(4));
    const limit = { op: "filter", column: "precio", value: "1.5" };
    expect(made().slice(2)).toEqual([{ ...limit, condition: "less" }, { ...limit, condition: "greater_or_equal" }]);
  });

  it("exports a table as a job", async () => {
    const { calls } = setup();
    await command("ventas", "Export");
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
  });

  it("deletes a table after a confirmation", async () => {
    setup();
    await command("ventas", "Delete");
    fireEvent.click(await screen.findByRole("button", { name: "Delete table" }));
    expect(await screen.findByRole("heading", { name: "Add data to your report" })).toBeInTheDocument();
  });
});

it("writes decimals without a power of 10 and does not change a text", () => {
  const columns = ["Float64", "Float64", "Float64", "String"].map((data_type, i) => ({ name: `c${i}`, data_type }));
  render(<DataGrid label="Result" page={{ columns, rows: [["9.911107184054708e-5", "1e16", "2.123456789", "1e5"]], total_rows: 1 }} />);
  for (const text of ["0.0000991111", "10000000000000000", "2.123457", "1e5"]) expect(screen.getByRole("cell", { name: text })).toBeInTheDocument();
});
