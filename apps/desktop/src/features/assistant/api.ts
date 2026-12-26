import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";
import { outputSchema } from "../notebook/doc";
import { newId } from "../report/doc";

// Keep in sync with src-tauri/src/assistant/mod.rs.
const actionSchema = z.object({
  time: z.string(),
  project_id: z.string().nullable(),
  project: z.string().nullable(),
  text: z.string(),
  detail: z.string().nullable(),
  error: z.string().nullable(),
});
export type Action = z.infer<typeof actionSchema>;

const assistantSchema = z.object({ enabled: z.boolean(), python: z.boolean(), program: z.string(), actions: z.array(actionSchema) });

/** A cell of Python that the assistant ran. */
const cellSchema = z.object({ project_id: z.string(), source: z.string(), ok: z.boolean(), milliseconds: z.number(), outputs: z.array(outputSchema) });
export type AssistantCell = z.infer<typeof cellSchema> & { id: string };

const assistantKey = ["assistant"];

/** The options of the user, and what the assistant did since the start of the app. */
export function useAssistant() {
  return useQuery({ queryKey: assistantKey, queryFn: () => invokeCommand("assistant_get", assistantSchema) });
}

export function useSetAssistant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (options: { enabled: boolean; python: boolean }) => invokeCommand("assistant_set", z.null(), options),
    onSettled: () => client.invalidateQueries({ queryKey: assistantKey }),
  });
}

function useEvent<T>(name: string, schema: z.ZodType<T>, onEvent: (value: T) => void) {
  // A new function on each render must not start the listener again.
  const last = useRef(onEvent);
  useEffect(() => {
    last.current = onEvent;
  });
  useEffect(() => {
    const stop = listen<unknown>(name, (event) => {
      const value = schema.safeParse(event.payload);
      if (value.success) last.current(value.data);
    });
    // Without the listener, the window shows the change at the next load of its data.
    const done = stop.catch(() => () => undefined);
    // A listener can outlive the IPC bridge, for example when the window closes. Ignore that error.
    return () => void done.then((unlisten) => unlisten()).catch(() => undefined);
  }, [name, schema]);
}

/** Keeps the lists of the window correct while an assistant works. The jobs have their own events. */
export function useAssistantActions(onAction?: (action: Action) => void) {
  const client = useQueryClient();
  useEvent("assistant:action", actionSchema, (action) => {
    void client.invalidateQueries({ queryKey: assistantKey });
    // The list of projects only: the queries of a project start with the same key.
    void client.invalidateQueries({ queryKey: ["projects"], exact: true });
    onAction?.(action);
  });
}

export const useAssistantCells = (onCell: (cell: AssistantCell) => void) =>
  useEvent("assistant:cell", cellSchema, (cell) => onCell({ ...cell, id: newId() }));
