import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Table2 } from "lucide-react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Pane } from "../../components/ui";
import { findItems } from "../../lib/search";
import { dataset, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import { Ribbon } from "./Ribbon";
import { SHORTCUTS } from "./shortcuts";

afterEach(() => clearMocks());
const base = `#/projects/${project.id}`;

describe("the search of a project", () => {
  beforeEach(async () => {
    mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}`);
    await screen.findByRole("region", { name: "Journal" });
  });

  /** Opens the search, writes a text and presses the keys, without the mouse. */
  async function type(text: string, ...keys: string[]) {
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    const field = await screen.findByRole("combobox", { name: "Search views, tables and actions" });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: text } });
    for (const key of keys) fireEvent.keyDown(field, { key });
    return field;
  }

  it("opens a view, a table, a tool and an action only with the keyboard", async () => {
    await type("rélation", "Enter");
    await waitFor(() => expect(window.location.hash).toBe(`${base}/model`));
    await type("VENTAS", "Enter");
    await waitFor(() => expect(window.location.hash).toBe(`${base}/data`));
    expect(await screen.findByRole("list", { name: "Applied steps" })).toBeInTheDocument();
    await type("research", "Enter");
    await waitFor(() => expect(window.location.hash).toBe(`${base}/analyze?tool=research`));
    await type("keyboard", "Enter");
    const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    for (const { text } of SHORTCUTS) expect(within(list).getByText(text)).toBeInTheDocument();
  });

  it("tells a screen reader which result is active", async () => {
    const field = await type("");
    const active = () => document.getElementById(field.getAttribute("aria-activedescendant") ?? "");
    expect(active()).toHaveTextContent("Lab");
    expect(active()).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(active()).toHaveTextContent("Guide");
    fireEvent.keyDown(field, { key: "ArrowUp" });
    fireEvent.keyDown(field, { key: "ArrowUp" });
    expect(active()).toHaveTextContent("Start page");
    fireEvent.change(field, { target: { value: "xyzzy" } });
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Nothing has these words.");
  });

  it("does not use the shortcuts while the user types", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    const note = screen.getByLabelText("Note");
    fireEvent.keyDown(note, { key: "?", shiftKey: true });
    fireEvent.keyDown(note, { key: "3", ctrlKey: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(window.location.hash).toBe(base);
    fireEvent.keyDown(document.body, { key: "3", ctrlKey: true });
    await waitFor(() => expect(window.location.hash).toBe(`${base}/data`));
  });
});

it("finds a text without its accents, and puts the best results first", () => {
  const items = ["Open the región", "Región", "Date", "Sales by region"];
  expect(findItems(items, "REGION", (label) => ({ label }))).toEqual(["Región", "Open the región", "Sales by region"]);
  expect(findItems(items, "region open", (label) => ({ label }))).toEqual(["Open the región"]);
});

it("changes the tab of the ribbon with the arrow keys", () => {
  const tab = (name: string) => ({ name, groups: [{ name: `${name} group`, items: [] }] });
  render(<Ribbon tabs={[tab("Home"), tab("Insert"), tab("View")]} />);
  const home = screen.getByRole("tab", { name: "Home" });
  home.focus();
  fireEvent.keyDown(home, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Insert" })).toHaveFocus();
  expect(screen.getByRole("tabpanel", { name: "Insert" })).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Insert" }), { key: "End" });
  expect(screen.getByRole("tab", { name: "View" })).toHaveAttribute("aria-selected", "true");
});

describe("a side pane", () => {
  function Example() {
    const [open, setOpen] = useState(true);
    return (
      <Pane title="Fields" icon={Table2} width={200} min={180} max={230} open={open} onToggle={() => setOpen(!open)}>
        <p>Content</p>
      </Pane>
    );
  }

  it("changes its width with the keys, keeps it, and closes", () => {
    localStorage.removeItem("datara.pane.Fields");
    const first = render(<Example />);
    const handle = screen.getByRole("separator", { name: "Width of the pane Fields" });
    // The pane is at the right side, so the left arrow makes it larger.
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle).toHaveAttribute("aria-valuenow", "216");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle).toHaveAttribute("aria-valuenow", "230");
    first.unmount();
    render(<Example />);
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "230");
    fireEvent.click(screen.getByRole("button", { name: "Close the pane Fields" }));
    expect(screen.queryByText("Content")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open the pane Fields" }));
    expect(screen.getByText("Content")).toBeInTheDocument();
  });
});
