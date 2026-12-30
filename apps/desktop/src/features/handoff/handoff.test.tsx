import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dataset, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";

afterEach(() => clearMocks());

type Request = { tool: string; name: string; path: string | null; tables: string[]; format: string; measures: unknown[]; texts: Record<string, string[]> };

async function openDialog() {
  const calls = mockBackend("C:\\exports", [dataset]);
  renderApp(`/projects/${project.id}/data`);
  fireEvent.click(await screen.findByRole("button", { name: "Take the project to another tool" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Take the project to another tool" }));
  const requests = () =>
    calls.filter((c) => c.cmd === "project_handoff").map((c) => c.args as unknown as { request: Request; start: boolean });
  return { dialog, requests };
}

describe("the export to another tool", () => {
  it("shows what has no translation before the export, and then writes it", async () => {
    const { dialog, requests } = await openDialog();
    expect(await dialog.findByRole("heading", { name: "Not translated (1)" })).toBeInTheDocument();
    expect(dialog.getByText("RANKX has no exact translation.")).toBeInTheDocument();
    expect(requests()[0]).toMatchObject({ start: false, request: { tool: "power_bi", path: null, tables: [dataset.id] } });

    fireEvent.change(dialog.getByLabelText("Name of the export"), { target: { value: " Ventas 2026 " } });
    fireEvent.click(dialog.getByRole("button", { name: "Choose folder and export" }));
    expect(await dialog.findByText("The export is in C:\\exports\\Sales")).toBeInTheDocument();
    const last = requests().at(-1);
    expect(last).toMatchObject({ start: true, request: { name: "Ventas 2026", path: "C:\\exports" } });
    // The scripts and the documents use the sentences of the steps.
    expect(Object.values(last?.request.texts ?? {})).toContainEqual(['Keep the rows where precio is greater than or equal to "1"', "Keep the columns producto"]);
  });

  it("selects the format and the tables", async () => {
    const { dialog, requests } = await openDialog();
    fireEvent.click(dialog.getByRole("radio", { name: "Data files" }));
    fireEvent.change(dialog.getByLabelText("Format"), { target: { value: "jsonl" } });
    await waitFor(() => expect(requests().at(-1)).toMatchObject({ request: { tool: "files", format: "jsonl" } }));

    fireEvent.click(dialog.getByRole("radio", { name: "Excel" }));
    expect(dialog.getByRole("button", { name: "Choose file and export" })).toBeEnabled();
    fireEvent.click(dialog.getByRole("checkbox", { name: dataset.name }));
    expect(dialog.getByRole("button", { name: "Choose file and export" })).toBeDisabled();
  });
});
