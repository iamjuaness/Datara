import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { renderApp } from "../../test/render-app";

const plugin = {
  id: "json-lines",
  name: "JSON Lines",
  version: "1.0.0",
  extensions: ["jsonl", "ndjson"],
  content_hash: "sha256:aa",
};

afterEach(() => clearMocks());

it("installs and removes a plugin", async () => {
  let installed: (typeof plugin)[] = [];
  const paths: unknown[] = [];
  mockIPC((cmd, args) => {
    switch (cmd) {
      case "project_list":
        return [];
      case "plugin_list":
        return installed;
      case "plugin:dialog|open":
        return "C:\\plugins\\json-lines.wasm";
      case "plugin_install":
        paths.push((args as { path: string }).path);
        installed = [plugin];
        return plugin;
      case "plugin_remove":
        installed = [];
        return null;
    }
  });
  renderApp();
  fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
  expect(await screen.findByText("No plugins.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
  expect(await screen.findByText(/\.jsonl, \.ndjson/)).toBeInTheDocument();
  expect(paths).toEqual(["C:\\plugins\\json-lines.wasm"]);
  fireEvent.click(screen.getByRole("button", { name: "Remove JSON Lines" }));
  expect(await screen.findByText("No plugins.")).toBeInTheDocument();
});
