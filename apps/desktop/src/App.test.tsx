import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "./App";

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  clearMocks();
});

describe("App", () => {
  it("shows the app version from the backend", async () => {
    mockIPC((cmd) =>
      cmd === "app_get_info" ? { name: "Datara", version: "0.1.0", tauri_version: "2.13.1" } : undefined,
    );
    renderApp();
    expect(screen.getByRole("heading", { name: "Datara" })).toBeInTheDocument();
    expect(await screen.findByText("Version 0.1.0 · Tauri 2.13.1")).toBeInTheDocument();
  });

  it("shows the error message when the backend fails", async () => {
    mockIPC(() => {
      throw { code: "INTERNAL_ERROR", message: "An internal error occurred.", trace_id: "019a" };
    });
    renderApp();
    expect(await screen.findByRole("alert")).toHaveTextContent("An internal error occurred.");
  });
});
