import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { IpcError, invokeCommand } from "./ipc";

afterEach(() => {
  clearMocks();
});

describe("invokeCommand", () => {
  it("returns the validated response", async () => {
    mockIPC(() => ({ value: 1 }));
    await expect(invokeCommand("cmd", z.object({ value: z.number() }))).resolves.toEqual({ value: 1 });
  });

  it("converts a backend error into an IpcError", async () => {
    mockIPC(() => {
      throw { code: "PROJECT_NOT_FOUND", message: "The project does not exist.", trace_id: "019a" };
    });
    const error = await invokeCommand("cmd", z.unknown()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IpcError);
    expect(error).toMatchObject({ code: "PROJECT_NOT_FOUND", traceId: "019a" });
  });

  it("converts an unknown error into INTERNAL_ERROR", async () => {
    mockIPC(() => {
      throw "plain text";
    });
    await expect(invokeCommand("cmd", z.unknown())).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("rejects a response that does not match the schema", async () => {
    mockIPC(() => ({ value: "text" }));
    await expect(invokeCommand("cmd", z.object({ value: z.number() }))).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
    });
  });
});
