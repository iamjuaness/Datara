import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { invokeCommand, type IpcError } from "./ipc";

export type DocumentKind = "model" | "report" | "notebook" | "notebook_outputs" | "experiments" | "lab";

/** The states of a document that undo and redo use. */
type History<T> = { past: T[]; present: T; future: T[]; key: string | null };

const MAX_UNDO = 100;
/** The time without changes before a save. */
const SAVE_DELAY = 600;

export type DocumentState<T> = {
  /** `undefined` while the document loads. */
  doc: T | undefined;
  /**
   * Changes the document. Changes with the same `key`, one after the other, are one undo step. Use a key
   * for a drag or for text that the user types.
   */
  change: (update: (doc: T) => T, key?: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** `true` if the disk has the last change. */
  saved: boolean;
  error: IpcError | null;
};

/**
 * One JSON document of a project, with undo, redo and automatic save (spec 11.20). `initial` makes the
 * document for a project that has none.
 */
export function useDocument<T>(
  projectId: string,
  kind: DocumentKind,
  schema: z.ZodType<T>,
  initial: () => T | Promise<T>,
): DocumentState<T> {
  const client = useQueryClient();
  const queryKey = useMemo(() => ["projects", projectId, "document", kind] as const, [projectId, kind]);
  const query = useQuery({
    queryKey,
    queryFn: async () => (await invokeCommand("document_get", schema.nullable(), { projectId, kind })) ?? initial(),
    // This hook owns the document after the first read.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const [history, setHistory] = useState<History<T> | null>(null);
  const [error, setError] = useState<IpcError | null>(null);
  /** The last document that the disk has. `undefined` before the first save. */
  const [stored, setStored] = useState<T>();
  const current = history?.present ?? query.data;
  const latest = useRef<History<T> | null>(null);
  const pending = useRef<T | null>(null);

  const save = useCallback(async () => {
    const body = pending.current;
    if (body === null) return;
    pending.current = null;
    client.setQueryData(queryKey, body);
    try {
      await invokeCommand("document_save", z.null(), { projectId, kind, body });
      setError(null);
      setStored(() => body);
    } catch (e) {
      // Keep the change, so the next change or the unmount saves it again.
      pending.current ??= body;
      setError(e as IpcError);
    }
  }, [client, queryKey, projectId, kind]);

  useEffect(() => {
    if (history === null || pending.current === null) return;
    const timer = setTimeout(() => void save(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [history, save]);
  // Save at once when the user leaves the project or closes the window.
  useEffect(() => {
    const flush = () => void save();
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, [save]);

  const loaded = query.data;
  const update = useCallback(
    (next: (h: History<T>) => History<T>) => {
      if (loaded === undefined) return;
      // Not in a state updater: React can call an updater again, and a change with a random id then gives two documents.
      const before = latest.current ?? { past: [], present: loaded, future: [], key: null };
      const after = next(before);
      // A function that changes nothing gives the same history, so it must not start a save.
      if (after === before) return;
      if (after.present !== before.present) pending.current = after.present;
      latest.current = after;
      setHistory(after);
    },
    [loaded],
  );

  return {
    doc: current,
    change: useCallback(
      (fn, key) =>
        update((h) => {
          const present = fn(h.present);
          if (present === h.present) return h;
          const joins = key !== undefined && key === h.key;
          const past = joins ? h.past : [...h.past, h.present].slice(-MAX_UNDO);
          return { past, present, future: [], key: key ?? null };
        }),
      [update],
    ),
    undo: useCallback(
      () =>
        update((h) =>
          h.past.length === 0
            ? h
            : { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], key: null },
        ),
      [update],
    ),
    redo: useCallback(
      () =>
        update((h) =>
          h.future.length === 0
            ? h
            : { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), key: null },
        ),
      [update],
    ),
    canUndo: (history?.past.length ?? 0) > 0,
    canRedo: (history?.future.length ?? 0) > 0,
    saved: history === null || (stored === undefined ? history.past.length === 0 : history.present === stored),
    error: error ?? (query.error as IpcError | null),
  };
}
