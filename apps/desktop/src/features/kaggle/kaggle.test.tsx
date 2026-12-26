import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dataset, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import { isDataset } from "./address";

const ADDRESS = "https://www.kaggle.com/competitions/titanic";
const sample = { ...dataset, id: "019b2c4e-0000-7000-8000-0000000000d2", name: "sample_submission" };
const other = { ...dataset, id: "019b2c4e-0000-7000-8000-0000000000d3", name: "clientes" };

type Dialog = ReturnType<typeof within>;

function type(dialog: Dialog, label: string, value: string) {
  fireEvent.change(dialog.getByLabelText(label), { target: { value } });
}

async function addKey(dialog: Dialog) {
  fireEvent.change(await dialog.findByLabelText("Kaggle key"), { target: { value: "KGAT_test" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save key" }));
  await dialog.findByText("This computer has your Kaggle key.");
}

afterEach(() => {
  clearMocks();
  localStorage.clear();
  project.private = false;
});

describe("Kaggle", () => {
  it("downloads the data of a competition with the key of the user, and opens the import", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/data`);
    fireEvent.click(await screen.findByRole("button", { name: "Kaggle" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Get data from Kaggle" }));
    const field = "Address of the competition or the dataset";
    const download = dialog.getByRole("button", { name: "Download" });
    type(dialog, field, ADDRESS);
    expect(download).toBeDisabled();
    // A public dataset needs no key.
    type(dialog, field, "uciml/iris");
    expect(download).toBeEnabled();
    type(dialog, field, ADDRESS);
    await addKey(dialog);
    fireEvent.click(download);
    expect(await screen.findByRole("dialog", { name: "Import a ZIP file" })).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "kaggle_download")?.args).toMatchObject({ projectId: project.id, address: ADDRESS });
  });

  it("sends a table only after a check without problems, and shows the scores", async () => {
    const calls = mockBackend(undefined, [dataset, sample, other]);
    renderApp(`/projects/${project.id}/data`);
    await screen.findByRole("list", { name: "Applied steps" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Actions for ventas" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Send to Kaggle" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Send to Kaggle" }));
    await addKey(dialog);
    type(dialog, "Address of the competition", ADDRESS);
    const send = dialog.getByRole("button", { name: "Send to Kaggle" });
    const check = dialog.getByRole("button", { name: "Check" });
    expect(dialog.getByLabelText("Sample file")).toHaveValue(sample.id);
    expect(send).toBeDisabled();

    type(dialog, "Sample file", other.id);
    fireEvent.click(check);
    expect(await dialog.findByText("1 row is repeated. `Id`: 1.")).toBeInTheDocument();
    expect(send).toBeDisabled();

    type(dialog, "Sample file", sample.id);
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(check);
    expect(await dialog.findByText(/The table is correct: 2 rows with the columns Id, Survived/)).toBeInTheDocument();
    expect(calls.some((c) => c.cmd === "kaggle_submit")).toBe(false);
    fireEvent.click(send);
    expect(await dialog.findByText("Successfully submitted")).toBeInTheDocument();
    // A second click must not use one more submission of the day.
    expect(send).toBeDisabled();
    expect(calls.find((c) => c.cmd === "kaggle_submit")?.args).toMatchObject({ datasetId: dataset.id, sampleId: sample.id, competition: ADDRESS });
    fireEvent.click(dialog.getByRole("button", { name: "Show my scores" }));
    expect(await dialog.findByText("0.775")).toBeInTheDocument();
  });

  it("sends a notebook without its outputs, and then its result to the competition", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/notebook`);
    fireEvent.click(await screen.findByRole("button", { name: "Kaggle" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Send the notebook to Kaggle" }));
    await addKey(dialog);
    type(dialog, "Address of the competition or the dataset", ADDRESS);
    fireEvent.click(dialog.getByRole("button", { name: "Send the notebook" }));
    expect(await dialog.findByText("Kaggle ran the notebook.")).toBeInTheDocument();
    const sent = calls.find((c) => c.cmd === "kaggle_push_notebook")?.args as unknown as { notebook: { title: string; text: string; internet: boolean } };
    expect(sent.notebook).toMatchObject({ title: "Sales Notebook 1", source: ADDRESS, internet: false });
    const cells = (JSON.parse(sent.notebook.text) as { cells: { outputs?: unknown[] }[] }).cells;
    expect(cells.flatMap((c) => c.outputs ?? [])).toEqual([]);
    fireEvent.click(dialog.getByRole("button", { name: "Send its result to the competition" }));
    expect(await dialog.findByText("Kaggle received the submission.")).toBeInTheDocument();
  });

  it("knows the address of a dataset", () => {
    expect(["uciml/iris", "https://www.kaggle.com/datasets/uciml/iris"].map(isDataset)).toEqual([true, true]);
    expect(["titanic", ADDRESS, "https://www.kaggle.com/c/titanic/data"].map(isDataset)).toEqual([false, false, false]);
  });
});

describe("a private project", () => {
  it("shows only the AI of the computer", async () => {
    project.private = true;
    localStorage.setItem("datara.ai.provider", "anthropic");
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/analyze`);
    fireEvent.click(await screen.findByRole("button", { name: /Ask AI/ }));
    expect((await screen.findAllByText(/This project is private/)).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getAllByRole("radio", { name: "Ollama" })[0]).toBeChecked());
    expect(screen.queryByRole("radio", { name: "Claude" })).not.toBeInTheDocument();
  });
});
