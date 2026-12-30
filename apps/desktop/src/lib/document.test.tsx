import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { useDocument } from "./document";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const schema = z.object({ n: z.number() });
const saves = () => invoke.mock.calls.filter(([command]) => command === "document_save").map(([, args]) => args.body);

function render() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useDocument("p", "report", schema, () => ({ n: 0 })), { wrapper });
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
});

it("undoes a group of changes in one step and saves the last state", async () => {
  const { result } = render();
  await waitFor(() => expect(result.current.doc).toEqual({ n: 0 }));
  act(() => result.current.change(() => ({ n: 1 })));
  act(() => result.current.change(() => ({ n: 2 }), "drag"));
  act(() => result.current.change(() => ({ n: 3 }), "drag"));
  expect(result.current.saved).toBe(false);
  act(() => result.current.undo());
  expect(result.current.doc).toEqual({ n: 1 });
  act(() => result.current.redo());
  expect(result.current.doc).toEqual({ n: 3 });
  await waitFor(() => expect(result.current.saved).toBe(true), { timeout: 2000 });
  expect(saves()).toEqual([{ n: 3 }]);
});

it("saves a change when the user leaves before the delay", async () => {
  const { result, unmount } = render();
  await waitFor(() => expect(result.current.doc).toEqual({ n: 0 }));
  act(() => result.current.change(() => ({ n: 5 })));
  unmount();
  expect(saves()).toEqual([{ n: 5 }]);
});

it("saves the document that it shows when a change makes a random id, also in strict mode", async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StrictMode>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </StrictMode>
  );
  const { result } = renderHook(() => useDocument("p", "report", schema, () => ({ n: 0 })), { wrapper });
  await waitFor(() => expect(result.current.doc).toEqual({ n: 0 }));
  // React computes an update early only when no other update waits, so make more than one change.
  for (let i = 0; i < 3; i++) {
    act(() => result.current.change(() => ({ n: Math.random() })));
    await waitFor(() => expect(result.current.saved).toBe(true), { timeout: 2000 });
  }
  expect(saves().at(-1)).toEqual(result.current.doc);
});
