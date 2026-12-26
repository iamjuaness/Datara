import { EditorView } from "@codemirror/view";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dataset, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";

afterEach(clearMocks);

const open = async () => {
  renderApp(`/projects/${project.id}/notebook`);
  await screen.findByLabelText("Code of cell 1");
};

/** Types in the code editor. jsdom does not send the text of the keys to it. */
function write(label: string, insert: string) {
  const view = EditorView.findFromDOM(screen.getByLabelText(label));
  act(() => view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert } }));
}

const output = (n: number) => screen.findByRole("region", { name: `Output of cell ${n}` });

describe("the notebook", () => {
  it("runs Python and SQL cells, and saves the cells and their outputs", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await open();
    expect(screen.getByLabelText("Code of cell 1")).toHaveTextContent('ventas = table("ventas")');
    // Datara runs no code before the user asks for it.
    expect(calls.some((c) => c.cmd === "notebook_run")).toBe(false);

    // A click on a table reads it in the selected cell.
    fireEvent.click(screen.getByRole("button", { name: "Insert the table name" }));
    expect(screen.getByLabelText("Code of cell 1").textContent.match(/table\("ventas"\)/g)).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Run Cell 1" }));
    expect(within(await output(1)).getByText("hola")).toBeInTheDocument();
    expect(await screen.findByText("Run 1 · 12 ms")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Variables" })).getByText("DataFrame · 2 rows × 2 columns")).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole("group", { name: "Add a cell" })).getByRole("button", { name: "SQL" }));
    write("Code of cell 2", "SELECT * FROM ventas");
    fireEvent.change(screen.getByLabelText("Rows in the variable"), { target: { value: "filas" } });
    fireEvent.click(screen.getByRole("button", { name: "Run cell" }));
    expect(within(await output(2)).getByText(/900 rows × 2 columns\. The table shows the first 1 rows/)).toBeInTheDocument();
    expect(calls.filter((c) => c.cmd === "notebook_run").at(-1)?.args).toMatchObject({
      cell: { kind: "sql", datasetId: dataset.id, variable: "filas", steps: [{ op: "sql", query: "SELECT * FROM ventas", tables: [{ name: "ventas", dataset_id: dataset.id }] }] },
    });

    // A change of the code marks its output as old.
    write("Code of cell 1", "print(2)");
    expect(await screen.findByText("The code changed after this output")).toBeInTheDocument();
    await waitFor(() => {
      const saved = calls.filter((c) => c.cmd === "document_save").map((c) => c.args);
      expect(saved.find((a) => a.kind === "notebook" && JSON.stringify(a.body).includes("print(2)"))).toBeDefined();
      expect(saved.find((a) => a.kind === "notebook_outputs" && JSON.stringify(a.body).includes("hola"))).toBeDefined();
    });
  });

  it("stops at the first error, and undo brings back a deleted cell", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await open();
    write("Code of cell 1", "1 / 0");
    fireEvent.click(within(screen.getByRole("group", { name: "Add a cell" })).getByRole("button", { name: "Python" }));
    write("Code of cell 2", "print(1)");
    fireEvent.click(screen.getByRole("button", { name: "Run all" }));
    expect(within(await output(1)).getByRole("alert")).toHaveTextContent("ZeroDivisionError in line 1: division by zero");
    expect(calls.filter((c) => c.cmd === "notebook_run")).toHaveLength(1);

    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Cell 2" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete the cell" }));
    await waitFor(() => expect(screen.queryByLabelText("Code of cell 2")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByLabelText("Code of cell 2")).toHaveTextContent("print(1)");
  });

  it("saves a variable as a table of the project", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Run Cell 1" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save ventas as a table" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Table name"), { target: { value: "resumen" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save table" }));
    await waitFor(() => expect(calls.find((c) => c.cmd === "import_dataset")?.args.path).toBe("C:\\data\\notebook\\tables\\resumen.parquet"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("opens a Jupyter notebook without a run, and shows its text", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await open();
    const file = { cells: [{ cell_type: "markdown", source: "# Titanic\n<img src=x onerror=alert(1)>" }, { cell_type: "code", source: "import pandas as pd" }] };
    fireEvent.change(screen.getByLabelText("Jupyter notebook"), { target: { files: [new File([JSON.stringify(file)], "titanic.ipynb")] } });
    expect(await screen.findByRole("tab", { name: "titanic" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Titanic" })).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(await screen.findByText(/Datara did not run the notebook/)).toBeInTheDocument();
    expect(calls.some((c) => c.cmd === "notebook_run")).toBe(false);
  });

  it("makes the notebook of a template, and shows the logged result with the models", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Template" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Make the notebook" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Select the column to predict.");
    fireEvent.change(dialog.getByLabelText("Column to predict"), { target: { value: "producto" } });
    fireEvent.change(dialog.getByLabelText("Score to improve"), { target: { value: "accuracy" } });
    fireEvent.click(await dialog.findByRole("button", { name: "Install them" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.cmd === "notebook_install").map((c) => c.args.package)).toEqual(["xgboost", "lightgbm", "catboost", "optuna", "imbalanced-learn", "shap"]),
    );
    fireEvent.click(dialog.getByRole("button", { name: "Make the notebook" }));
    expect(await screen.findByRole("tab", { name: "Predict producto" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Predict a column: the complete flow" })).toBeInTheDocument();
    // Datara runs no code before the user asks for it.
    expect(calls.some((c) => c.cmd === "notebook_run")).toBe(false);

    write("Code of cell 2", "log_model('Forest', 'F1 score', 0.81)");
    fireEvent.click(screen.getByRole("button", { name: "Run Cell 2" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "document_save" && c.args.kind === "experiments")).toBe(true));
    fireEvent.click(screen.getByRole("link", { name: "Analyze" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Machine learning/ }));
    const results = within(await screen.findByRole("table", { name: "Results of the notebooks" }));
    expect(results.getByText("0.81")).toBeInTheDocument();
    fireEvent.click(results.getByRole("button", { name: "Delete the result of Forest" }));
    await waitFor(() => expect(screen.queryByRole("table", { name: "Results of the notebooks" })).toBeNull());
  });

  it("explains an output, and leaves out a text with a number that is not in it", async () => {
    mockBackend(undefined, [dataset]);
    await open();
    fireEvent.click(within(screen.getByRole("group", { name: "Add a cell" })).getByRole("button", { name: "SQL" }));
    fireEvent.click(screen.getByRole("button", { name: "Run Cell 2" }));
    await output(2);
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Cell 2" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Explain with AI…" }));
    const dialog = within(await screen.findByRole("dialog"));
    // The user sees the text that goes to the provider.
    expect(dialog.getByText(/Café \| 1\.5/)).toBeInTheDocument();
    fireEvent.change(await dialog.findByLabelText("OpenRouter API key"), { target: { value: "k" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Explain" })).toBeEnabled());
    fireEvent.click(dialog.getByRole("button", { name: "Explain" }));
    expect(await screen.findByText("Each product has 1.5.", { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/80%/)).toBeNull();
    expect(screen.getByText(/left out 1 with a number/)).toBeInTheDocument();
  });

  it("installs a package and keeps the cells in another view", async () => {
    const calls = mockBackend(undefined, [dataset]);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Packages" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Package"), { target: { value: "xgboost" } });
    fireEvent.click(dialog.getByRole("button", { name: "Install" }));
    expect(await dialog.findByText("xgboost 3.0")).toBeInTheDocument();
    // The project gets its own Python only after a confirmation.
    fireEvent.change(dialog.getByLabelText("Python of this project"), { target: { value: "3.12" } });
    expect(calls.some((c) => c.cmd === "notebook_set_python")).toBe(false);
    fireEvent.click(dialog.getByRole("button", { name: "Change Python" }));
    await waitFor(() => expect(dialog.queryByRole("button", { name: /Chang/ })).not.toBeInTheDocument());
    expect(dialog.getByLabelText("Python of this project")).toHaveValue("3.12");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    // The cell ends while the user is in another view, and Datara saves its output.
    fireEvent.click(screen.getByRole("button", { name: "Run Cell 1" }));
    fireEvent.click(screen.getByRole("link", { name: "Data" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "document_save" && c.args.kind === "notebook_outputs" && JSON.stringify(c.args.body).includes("hola"))).toBe(true));
    fireEvent.click(await screen.findByRole("link", { name: "Notebook" }));
    expect(within(await output(1)).getByText("hola")).toBeInTheDocument();
  });
});
