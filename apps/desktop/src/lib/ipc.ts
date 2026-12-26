// Typed IPC client. Every call to the Rust backend goes through `invokeCommand`.
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";

// Keep in sync with `ErrorCode` in crates/domain/src/error.rs.
export const errorCodeSchema = z.enum([
  "PROJECT_NOT_FOUND",
  "DATASET_NOT_FOUND",
  "INVALID_FILE_FORMAT",
  "FILE_ACCESS_DENIED",
  "IMPORT_FAILED",
  "SCHEMA_INVALID",
  "STORAGE_ERROR",
  "JOB_NOT_FOUND",
  "JOB_CANCELLED",
  "VALIDATION_FAILED",
  "INTERNAL_ERROR",
  "WORKER_UNAVAILABLE",
  "AI_PROVIDER_ERROR",
  "SOURCE_UNAVAILABLE",
]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;

const ipcErrorSchema = z.object({
  code: errorCodeSchema,
  message: z.string(),
  trace_id: z.string(),
});

/** The normalized error of every failed IPC call. */
export class IpcError extends Error {
  readonly code: ErrorCode;
  readonly traceId: string | null;

  constructor(code: ErrorCode, message: string, traceId: string | null) {
    super(message);
    this.name = "IpcError";
    this.code = code;
    this.traceId = traceId;
  }
}

/** Converts any rejected value into an `IpcError`. Unknown values become `INTERNAL_ERROR`. */
export function toIpcError(error: unknown): IpcError {
  const parsed = ipcErrorSchema.safeParse(error);
  if (parsed.success) {
    return new IpcError(parsed.data.code, parsed.data.message, parsed.data.trace_id);
  }
  return new IpcError("INTERNAL_ERROR", "An internal error occurred.", null);
}

/** Calls a backend command and validates its response with `schema`. */
export async function invokeCommand<T>(
  command: string,
  schema: z.ZodType<T>,
  args?: Record<string, unknown>,
): Promise<T> {
  let response: unknown;
  try {
    response = await invoke(command, args);
  } catch (error) {
    throw toIpcError(error);
  }
  const parsed = schema.safeParse(response);
  if (!parsed.success) {
    throw new IpcError("INTERNAL_ERROR", "The backend returned an unexpected response.", null);
  }
  return parsed.data;
}
