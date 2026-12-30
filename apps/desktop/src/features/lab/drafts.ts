import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { DocumentState } from "../../lib/document";
import { versionsQuery, type Step } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import type { LabDoc } from "./doc";

/** The steps of a table at a moment. `null` is the saved table, without a draft. */
type State = Step[] | null;
export type DraftHistory = { past: State[]; future: State[] };

const MAX_UNDO = 100;
const NONE: DraftHistory = { past: [], future: [] };
const equal = (a: State, b: State) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The history after the steps `applied` became the saved table. `saved` has the steps of the table before
 * that. The undo then gives these steps as a draft, so the user can go back.
 */
export function afterApply({ past }: DraftHistory, draft: State, applied: Step[], saved: Step[]): DraftHistory {
  const now = draft ?? saved;
  const states = [...past.map((s) => s ?? saved), ...(equal(now, applied) ? [] : [now])];
  return { past: states.slice(-MAX_UNDO), future: [] };
}

/** The steps that the user did not apply, with undo and redo for each table. The project keeps the steps, and the window keeps the history. */
export function useDrafts(doc: LabDoc, change: DocumentState<LabDoc>["change"], versionOf: (id: string) => number | undefined) {
  const client = useQueryClient();
  const [histories, setHistories] = useState<Record<string, DraftHistory>>({});
  const { drafts } = doc;

  const write = (id: string, steps: State) =>
    change((d) => {
      if (equal(d.drafts[id] ?? null, steps)) return d;
      const rest = { ...d.drafts };
      delete rest[id];
      const bases = { ...d.draftBases };
      delete bases[id];
      // A change of a draft keeps its version, so a draft on an old version stays old.
      const base = d.drafts[id] ? d.draftBases[id] : versionOf(id);
      if (steps && base !== undefined) bases[id] = base;
      return { ...d, drafts: steps ? { ...rest, [id]: steps } : rest, draftBases: bases };
    });
  const setHistory = (id: string, history: DraftHistory) => setHistories((all) => ({ ...all, [id]: history }));

  return {
    drafts,
    /** `true` if the table has a newer version than the one of its draft. */
    isStale: (id: string) => Boolean(drafts[id]) && doc.draftBases[id] !== versionOf(id),
    /** The analyst decided that the draft replaces the newer steps. */
    keep: (id: string) => change((d) => ({ ...d, draftBases: { ...d.draftBases, [id]: versionOf(id) ?? 0 } })),
    setDraft: (id: string, steps: State) => {
      const before = drafts[id] ?? null;
      if (equal(before, steps)) return;
      setHistories((all) => ({ ...all, [id]: { past: [...(all[id] ?? NONE).past, before].slice(-MAX_UNDO), future: [] } }));
      write(id, steps);
    },
    /** The saved steps of a table that read the version `baseId`, if the window knows them. */
    savedSteps: (id: string, baseId: string): Step[] | null => {
      const line = lineage(client.getQueryData(versionsQuery(id).queryKey) ?? []);
      return line?.base.id === baseId ? line.steps : null;
    },
    /** The table has the steps now. `started` is the draft when the job started. */
    applied: (id: string, steps: Step[], started: State, saved: Step[] | null, version: number) => {
      setHistories((all) => ({ ...all, [id]: saved ? afterApply(all[id] ?? NONE, started, steps, saved) : NONE }));
      // The user can change the steps while the job runs. These changes stay.
      if (equal(drafts[id] ?? null, started)) write(id, null);
      else change((d) => ({ ...d, draftBases: { ...d.draftBases, [id]: version + 1 } }));
    },
    historyOf: (id: string | null) => {
      if (id === null) return null;
      const { past, future } = histories[id] ?? NONE;
      const now = drafts[id] ?? null;
      return {
        canUndo: past.length > 0,
        canRedo: future.length > 0,
        undo: () => {
          if (past.length === 0) return;
          setHistory(id, { past: past.slice(0, -1), future: [now, ...future] });
          write(id, past[past.length - 1]);
        },
        redo: () => {
          if (future.length === 0) return;
          setHistory(id, { past: [...past, now], future: future.slice(1) });
          write(id, future[0]);
        },
      };
    },
  };
}
