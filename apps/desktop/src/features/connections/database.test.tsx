import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { connection, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";

afterEach(() => clearMocks());

describe("the database dialog", () => {
  it("connects to a server, shows the first rows of a table and imports it with its new rows", async () => {
    const calls = mockBackend();
    const last = (cmd: string) => calls.filter((c) => c.cmd === cmd).pop()?.args as Record<string, unknown> | undefined;
    renderApp(`/projects/${project.id}/data`);
    fireEvent.click(await screen.findByRole("button", { name: "Connect to a database" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Get data from a database" }));

    // A server on this computer needs no encryption. Another server does.
    const type = (label: string, value: string) => fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    expect(await dialog.findByLabelText("Security")).toHaveValue("off");
    type("Server", "db.local");
    expect(dialog.getByLabelText("Security")).toHaveValue("verify");
    type("Database", "shop");
    type("User", "ana");
    type("Password", "bad");
    fireEvent.click(dialog.getByRole("button", { name: "Connect" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("PostgreSQL: the password is not correct.");
    type("Password", "test-1");
    fireEvent.click(dialog.getByRole("button", { name: "Connect" }));
    expect(await dialog.findByLabelText("Connection")).toHaveValue(connection.id);
    expect(last("connection_save")).toEqual({
      connectionId: null,
      name: "shop",
      password: "test-1",
      server: { kind: "postgres", host: "db.local", port: null, database: "shop", user: "ana", security: "verify" },
    });

    fireEvent.change(dialog.getByRole("searchbox"), { target: { value: "ORD" } });
    fireEvent.click(await dialog.findByRole("button", { name: "orders public" }));
    expect(await dialog.findByRole("columnheader", { name: "id Whole number" })).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: "customers public" })).not.toBeInTheDocument();
    expect(dialog.getByLabelText("Table name")).toHaveValue("orders");

    // An update of the changed rows needs its two columns.
    fireEvent.change(dialog.getByLabelText("On each refresh"), { target: { value: "changed" } });
    expect(dialog.getByRole("button", { name: "Import" })).toBeDisabled();
    type("Column that grows in each change", "changed");
    type("Column that identifies a row", "id");
    // The preview must belong to the query.
    const query = `SELECT * FROM "public"."orders"`;
    type("Query", `${query} WHERE id > 5`);
    expect(dialog.getByRole("button", { name: "Import" })).toBeDisabled();
    type("Query", query);
    fireEvent.click(dialog.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(last("connection_import")).toEqual({
      projectId: project.id,
      connectionId: connection.id,
      name: "orders",
      query,
      incremental: { column: "changed", key: "id" },
    });
  });

  it("changes a connection without its password and deletes it after a question", async () => {
    const calls = mockBackend();
    renderApp(`/projects/${project.id}/data`);
    fireEvent.click(await screen.findByRole("button", { name: "Connect to a database" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Get data from a database" }));
    fireEvent.change(await dialog.findByLabelText("Database"), { target: { value: "shop" } });
    fireEvent.change(dialog.getByLabelText("User"), { target: { value: "ana" } });
    fireEvent.click(dialog.getByRole("button", { name: "Connect" }));

    fireEvent.click(await dialog.findByRole("button", { name: "Change Shop" }));
    expect(dialog.getByLabelText("Password")).toHaveValue("");
    fireEvent.click(dialog.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(calls.filter((c) => c.cmd === "connection_save")).toHaveLength(2));
    expect(calls.filter((c) => c.cmd === "connection_save").pop()?.args).toMatchObject({ connectionId: connection.id, password: null });

    fireEvent.click(await dialog.findByRole("button", { name: "Delete Shop" }));
    expect(calls.some((c) => c.cmd === "connection_delete")).toBe(false);
    fireEvent.click(dialog.getByRole("button", { name: "Delete connection" }));
    // Without a connection, the dialog shows the form again.
    expect(await dialog.findByRole("button", { name: "Connect" })).toBeInTheDocument();
  });
});

it("reads a web address and imports one of its lists", async () => {
  const calls = mockBackend();
  renderApp(`/projects/${project.id}/data`);
  fireEvent.click(await screen.findByRole("button", { name: "Read a web address" }));
  const field = await screen.findByLabelText("Address");
  fireEvent.change(field, { target: { value: "sales.json" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Enter a full address.");

  const address = "https://example.com/api/sales?year=2024";
  fireEvent.change(field, { target: { value: ` ${address} ` } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Import file" }));
  expect(dialog.getByText(address)).toBeInTheDocument();
  await dialog.findByRole("option", { name: "Sales" });
  fireEvent.change(dialog.getByLabelText("List of records"), { target: { value: "Sales" } });
  await waitFor(() => expect(dialog.getByRole("button", { name: "Import" })).toBeEnabled());
  fireEvent.click(dialog.getByRole("button", { name: "Import" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  const sent = calls.find((c) => c.cmd === "import_dataset")?.args;
  expect(sent).toMatchObject({ path: "C:\\data\\tmp\\sales.json", options: { address, sheetName: "Sales" } });
});
