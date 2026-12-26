import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useDocument } from "../../lib/document";
import { datasetsQuery } from "../datasets/api";
import { sqlStep } from "../datasets/steps";
import { addLogged } from "../models/logged";
import { useWorkspace } from "../workspace/context";
import { interrupt, publish, runCell, stateKey, stop, type NotebookState, type Work } from "./api";
import { addOutput, EMPTY_OUTPUTS, outputsSchema, sourceOf, type Cell, type Output, type OutputsDoc, type Run } from "./doc";

/**
 * Runs the cells of a project one after the other, and keeps their outputs.
 * shortcut: the outputs of a cell that runs are lost if the user leaves the project. Keep the runner out
 * of the workspace if this becomes a problem.
 */
export function useRunner(cells: Cell[]) {
  const { project, tableId } = useWorkspace();
  const client = useQueryClient();
  const saved = useDocument<OutputsDoc>(project.id, "notebook_outputs", outputsSchema, () => EMPTY_OUTPUTS);
  /** The cell that runs, with its outputs until now. */
  const [live, setLive] = useState<{ id: string; outputs: Output[] } | null>(null);
  const [waiting, setWaiting] = useState<string[]>([]);
  // A cell can run some minutes after the click. It uses the code of that moment.
  const last = useRef({ cells, tableId });
  useEffect(() => {
    last.current = { cells, tableId };
  });
  const turn = useRef(Promise.resolve());
  /** A stop changes this number, and the cells that wait do not run. */
  const generation = useRef(0);
  const count = useRef(0);

  const setState = (part: Partial<NotebookState>) =>
    client.setQueryData<NotebookState>(stateKey(project.id), (state) => state && { ...state, ...part });

  async function one(id: string): Promise<boolean> {
    const cell = last.current.cells.find((c) => c.id === id);
    if (!cell || cell.kind === "text" || !cell.source.trim()) return true;
    let outputs: Output[] = [];
    const add = (output: Output) => {
      outputs = addOutput(outputs, output);
      setLive({ id, outputs });
    };
    setLive({ id, outputs });
    const run: Run = { ok: false, number: 0, milliseconds: 0, source: sourceOf(cell), outputs };
    try {
      let work: Work = { kind: "python", code: cell.source };
      if (cell.kind === "sql") {
        // The cell before this one can have made a table.
        const datasets = await client.fetchQuery({ ...datasetsQuery(project.id), staleTime: 0 });
        const { base, step } = sqlStep(cell.source, datasets, last.current.tableId);
        work = { kind: "sql", datasetId: base, steps: [step], variable: cell.variable };
      }
      const result = await runCell(project.id, work, add);
      setState({ started: true, variables: result.variables });
      for (const table of result.saved) {
        await publish(client, project.id, table);
        add({ type: "text", stream: "stdout", text: `The table ${table.name} is in the project.\n` });
      }
      if (result.logged.length > 0) await addLogged(client, project.id, result.logged);
      run.ok = result.ok;
      run.milliseconds = result.milliseconds;
    } catch (error) {
      add({ type: "error", name: "Error", message: (error as Error).message, line: null, trace: "" });
      void client.invalidateQueries({ queryKey: stateKey(project.id) });
    }
    count.current += 1;
    const known = new Set(last.current.cells.map((c) => c.id));
    saved.change(
      (doc) => ({
        ...doc,
        // The outputs of a cell that the user deleted go too.
        runs: { ...Object.fromEntries(Object.entries(doc.runs).filter(([key]) => known.has(key))), [id]: { ...run, number: count.current, outputs } },
      }),
      // One key for all the runs: without it, the history keeps the old images in the memory.
      "run",
    );
    setLive(null);
    return run.ok;
  }

  /** Runs cells in order. An error stops the cells that come after it. */
  function run(ids: string[]) {
    const mine = generation.current;
    setWaiting((all) => [...all, ...ids]);
    turn.current = turn.current.then(async () => {
      let ok = true;
      for (const id of ids) {
        setWaiting((all) => all.toSpliced(all.indexOf(id), 1));
        if (ok && generation.current === mine) ok = await one(id);
      }
    });
  }

  return {
    runs: saved.doc?.runs,
    error: saved.error,
    live,
    waiting,
    run,
    /** Stops the cell that runs. The variables stay. */
    async stop() {
      generation.current += 1;
      await interrupt(project.id);
    },
    /** Starts Python again without variables. */
    async restart() {
      generation.current += 1;
      await stop(project.id);
      count.current = 0;
      setState({ started: false, running: false, variables: [] });
    },
    /** Adds the outputs of cells that another part of Datara ran. */
    record: (added: Record<string, Run>) => saved.change((doc) => ({ ...doc, runs: { ...doc.runs, ...added } }), "run"),
    clear: (ids: string[]) =>
      saved.change((doc) => ({ ...doc, runs: Object.fromEntries(Object.entries(doc.runs).filter(([key]) => !ids.includes(key))) }), "run"),
    /** Saves a variable as a table of the project. */
    async saveTable(variable: string, name: string) {
      let failure = "";
      const result = await runCell(project.id, { kind: "save", variable, name }, (output) => {
        if (output.type === "error") failure = output.message;
      });
      if (failure) throw new Error(failure);
      for (const table of result.saved) await publish(client, project.id, table);
    },
  };
}

export type Runner = ReturnType<typeof useRunner>;
