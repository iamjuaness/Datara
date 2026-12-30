import { useQueryClient } from "@tanstack/react-query";
import { save } from "@tauri-apps/plugin-dialog";
import { BrainCircuit, ChevronDown, CloudUpload, FileDown, FolderOpen, Package, Play, Plus, RotateCcw, Square, SquareTerminal, StepForward, TableProperties, Type } from "lucide-react";
import { Activity, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { quoted, type Insert, type Names } from "../../components/CodeEditor";
import { Button, cn, Dialog, DialogContent, Menu, TextField } from "../../components/ui";
import type { AssistantCell } from "../assistant/api";
import { EmptyProject } from "../data/EmptyProject";
import { TableTree } from "../data/TableTree";
import { PushDialog } from "../kaggle/PushDialog";
import { newId } from "../report/doc";
import { useSaveReport } from "../report/api";
import { useWorkspace } from "../workspace/context";
import { Ribbon } from "../workspace/Ribbon";
import { StatusBar } from "../workspace/StatusBar";
import { saveFile, stateKey, useNotebookState } from "./api";
import { CellCard, KIND } from "./CellCard";
import { addOutput, cellKinds, pythonText, starter, variableName, type Cell, type CellKind, type Notebook, type Output } from "./doc";
import { ExplainDialog } from "./ExplainDialog";
import { PackagesDialog } from "./PackagesDialog";
import { TemplateDialog } from "./TemplateDialog";
import { useRunner, type Runner } from "./useRunner";

const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** The notebook with the cells of the assistant. */
const ASSISTANT = "Assistant";

const FILES = {
  ipynb: { name: "Jupyter notebook", label: "Jupyter notebook (.ipynb)" },
  py: { name: "Python script", label: "Python script (.py)" },
  html: { name: "HTML file", label: "HTML file with the outputs" },
} as const;

/**
 * Python and SQL cells on the tables of the project (stage 17). A cell can run for minutes, so the view
 * continues its work while the user is in another view.
 */
export function NotebookView({ visible, added, onAdded }: { visible: boolean; added: AssistantCell[]; onAdded: () => void }) {
  const { project, tables, tableId, notebook } = useWorkspace();
  const client = useQueryClient();
  // A project without notebooks shows this one. The first change saves it.
  const [first] = useState<Notebook>(() => ({ id: newId(), name: "Notebook 1", cells: starter(tables.find((t) => t.id === tableId)?.name, newId) }));
  const saved = notebook.doc.notebooks;
  const notebooks = useMemo(() => (saved.length ? saved : [first]), [saved, first]);
  const runner = useRunner(useMemo(() => notebooks.flatMap((n) => n.cells), [notebooks]));
  const { change } = notebook;
  const { record, runs } = runner;
  // The cells of the assistant go to a notebook of their own, so they do not change the work of the user.
  useEffect(() => {
    if (added.length === 0 || !runs) return;
    const cells = added.map((a): Cell => ({ id: a.id, kind: "python", source: a.source, variable: "result" }));
    change((doc) => {
      const all = doc.notebooks.length ? doc.notebooks : [first];
      // React can run an effect two times.
      if (all.some((n) => n.cells.some((c) => c.id === cells[0].id))) return doc;
      return all.some((n) => n.name === ASSISTANT)
        ? { ...doc, notebooks: all.map((n) => (n.name === ASSISTANT ? { ...n, cells: [...n.cells, ...cells] } : n)) }
        : { ...doc, notebooks: [...all, { id: newId(), name: ASSISTANT, cells }] };
    });
    record(
      Object.fromEntries(
        added.map((a) => [
          a.id,
          { ok: a.ok, number: 0, milliseconds: a.milliseconds, source: a.source, outputs: a.outputs.reduce<Output[]>(addOutput, []) },
        ]),
      ),
    );
    void client.invalidateQueries({ queryKey: stateKey(project.id) });
    onAdded();
  }, [added, onAdded, runs, change, record, first, client, project.id]);
  return (
    <Activity mode={visible ? "visible" : "hidden"}>
      <ErrorBoundary>
        <Page notebooks={notebooks} runner={runner} />
      </ErrorBoundary>
    </Activity>
  );
}

function Page({ notebooks, runner }: { notebooks: Notebook[]; runner: Runner }) {
  const { project, datasets, tables, tableId, notebook, notify } = useWorkspace();
  const table = tables.find((t) => t.id === tableId);
  const [currentId, setCurrentId] = useState<string | null>(null);
  // The search of the project opens a notebook with the address.
  const location = useLocation();
  const target = new URLSearchParams(location.search).get("notebook");
  const [followed, setFollowed] = useState<string | null>(null);
  if (target && followed !== location.key) {
    setFollowed(location.key);
    setCurrentId(target);
  }
  const current = notebooks.find((n) => n.id === currentId) ?? notebooks[0];
  const { cells } = current;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = cells.find((c) => c.id === selectedId) ?? cells.at(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"packages" | "rename" | "template" | { variable: string } | { kaggle: string } | { explain: string } | null>(null);
  /** The function of each editor that puts a text in it. */
  const editors = useRef(new Map<string, Insert>());
  const insert = (text: string) => selected && editors.current.get(selected.id)?.(text);
  const file = useRef<HTMLInputElement>(null);
  const state = useNotebookState(project.id).data;
  const saveReport = useSaveReport();
  const variables = state?.variables ?? [];
  const names: Names = { tables: tables.map((t) => ({ name: t.name, columns: t.columns.map((c) => c.name) })), variables };

  if (!table) return <EmptyProject projectId={project.id} />;
  if (!runner.runs) return <p className="p-4 text-text-muted">{runner.error?.message ?? "Opening the notebook…"}</p>;
  const { runs } = runner;

  const setNotebooks = (update: (all: Notebook[]) => Notebook[], key?: string) =>
    notebook.change((doc) => ({ ...doc, notebooks: update(doc.notebooks.length ? doc.notebooks : notebooks) }), key);
  const setCells = (update: (cells: Cell[]) => Cell[], key?: string) =>
    setNotebooks((list) => list.map((n) => (n.id === current.id ? { ...n, cells: update(n.cells) } : n)), key);

  /** Adds an empty cell after another one and selects it. */
  function addCell(kind: CellKind, after = selected?.id) {
    const id = newId();
    const source = kind === "sql" && table ? `SELECT *\nFROM ${quoted(table.name)}\nLIMIT 100` : "";
    setCells((list) => list.toSpliced(after === undefined ? list.length : list.findIndex((c) => c.id === after) + 1, 0, { id, kind, source, variable: "result" }));
    setSelectedId(id);
    setEditing(id);
  }

  function runNext(cell: Cell) {
    if (cell.kind !== "text") runner.run([cell.id]);
    const next = cells.at(cells.indexOf(cell) + 1);
    if (!next || cells.at(-1) === cell) addCell("python", cell.id);
    else {
      setSelectedId(next.id);
      setEditing(next.kind === "text" ? null : next.id);
    }
  }

  function addNotebook(added: Notebook) {
    setNotebooks((list) => [...list, added]);
    setCurrentId(added.id);
  }

  async function open(opened: File) {
    try {
      if (opened.size > MAX_FILE_BYTES) throw new Error("The file has more than 50 MB.");
      const { fromJupyter } = await import("./files");
      addNotebook(fromJupyter(await opened.text(), opened.name.replace(/\.ipynb$/i, "")));
      notify({ kind: "info", text: "Datara did not run the notebook. Read its code first: it runs with your permissions. To read a table of the project, use table(\"name\")." });
    } catch (error) {
      notify({ kind: "error", text: (error as Error).message });
    }
  }

  async function exportFile(type: keyof typeof FILES) {
    try {
      const path = await save({ defaultPath: `${current.name}.${type}`, filters: [{ name: FILES[type].name, extensions: [type] }] });
      if (!path) return;
      const { toHtml, toJupyter, toScript } = await import("./files");
      if (type === "html") await saveReport.mutateAsync({ path, html: toHtml(current, runs) });
      else await saveFile(path, type === "ipynb" ? toJupyter(current, runs, datasets) : toScript(current, datasets));
      notify({ kind: "info", text: type === "html" ? "The notebook is saved." : "The notebook is saved. To run it out of Datara, export its tables to the same folder as Parquet files." });
    } catch (error) {
      notify({ kind: "error", text: (error as Error).message });
    }
  }

  /** Writes the notebook without its outputs, because an output can have rows of the data. */
  async function sendToKaggle() {
    const { toJupyter } = await import("./files");
    setDialog({ kaggle: toJupyter(current, {}, datasets) });
  }

  const act = (work: Promise<unknown>) => work.catch((error: unknown) => notify({ kind: "error", text: (error as Error).message }));
  const code = cells.filter((c) => c.kind !== "text").map((c) => c.id);
  const busy = runner.live !== null || (state?.running ?? false);
  const isSql = selected?.kind === "sql";

  return (
    <>
      <Ribbon
        tabs={[
          {
            name: "Home",
            groups: [
              {
                name: "Run",
                items: [
                  { label: "Run cell", icon: Play, disabled: !selected || selected.kind === "text", onClick: () => selected && runner.run([selected.id]), hint: "Run the selected cell (Ctrl+Enter)" },
                  { label: "Run all", icon: StepForward, disabled: !code.length, onClick: () => runner.run(code) },
                  { label: "Stop", icon: Square, disabled: !busy, onClick: () => void act(runner.stop()), hint: "Stop the cell. The variables stay." },
                  {
                    label: "Restart",
                    icon: RotateCcw,
                    menu: [
                      { label: "Restart Python", onSelect: () => void act(runner.restart()) },
                      { label: "Restart and run all", onSelect: () => void act(runner.restart().then(() => runner.run(code))) },
                    ],
                    hint: "Delete the variables and start again",
                  },
                ],
              },
              {
                name: "Add a cell",
                items: [
                  { label: KIND.python, icon: Plus, onClick: () => addCell("python") },
                  { label: KIND.sql, icon: SquareTerminal, onClick: () => addCell("sql") },
                  { label: KIND.text, icon: Type, onClick: () => addCell("text") },
                ],
              },
              {
                name: "Notebook",
                items: [
                  { label: "New", icon: Plus, onClick: () => addNotebook({ id: newId(), name: `Notebook ${notebooks.length + 1}`, cells: starter(table.name, newId) }) },
                  { label: "Template", icon: BrainCircuit, onClick: () => setDialog("template"), hint: "Make a notebook with the complete flow of machine learning" },
                  { label: "Open", icon: FolderOpen, onClick: () => file.current?.click(), hint: "Open a Jupyter notebook (.ipynb)" },
                  {
                    label: "Export",
                    icon: FileDown,
                    menu: (Object.keys(FILES) as (keyof typeof FILES)[]).map((type) => ({ label: FILES[type].label, onSelect: () => void exportFile(type) })),
                  },
                  { label: "Kaggle", icon: CloudUpload, onClick: () => void sendToKaggle(), hint: "Send this notebook to your Kaggle account" },
                  { label: "Packages", icon: Package, onClick: () => setDialog("packages") },
                ],
              },
            ],
          },
        ]}
      />
      <input
        ref={file}
        type="file"
        accept=".ipynb"
        aria-label="Jupyter notebook"
        className="hidden"
        onChange={(event) => {
          const opened = event.target.files?.[0];
          if (opened) void open(opened);
          // The user can select the same file again.
          event.target.value = "";
        }}
      />
      <div className="flex min-h-0 flex-1">
        <TableTree
          onTable={(name) => {
            if (isSql) insert(quoted(name));
            else insert(`${variableName(name)} = table(${pythonText(name)})\n`);
          }}
          onColumn={(name) => insert(isSql ? quoted(name) : pythonText(name))}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <div role="tablist" aria-label="Notebooks" className="flex items-center gap-1 overflow-x-auto border-b border-border bg-surface px-2 pt-1">
            {notebooks.map((n) => {
              const active = n === current;
              return (
                <div key={n.id} className={cn("flex items-center rounded-t-md border border-b-0 border-border text-xs", active ? "bg-bg font-semibold" : "text-text-muted")}>
                  <button type="button" role="tab" aria-selected={active} className="px-3 py-1.5" onClick={() => setCurrentId(n.id)}>
                    {n.name}
                  </button>
                  {active && (
                    <Menu
                      items={[
                        { label: "Rename…", onSelect: () => setDialog("rename") },
                        { label: "Delete", danger: true, disabled: notebooks.length < 2, onSelect: () => setNotebooks((list) => list.filter((x) => x.id !== n.id)) },
                      ]}
                    >
                      <button type="button" aria-label={`Actions for ${n.name}`} className="mr-1 rounded p-0.5 hover:bg-surface-raised">
                        <ChevronDown size={12} aria-hidden />
                      </button>
                    </Menu>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {cells.map((cell, i) => (
              <CellCard
                key={cell.id}
                cell={cell}
                number={i + 1}
                selected={cell === selected}
                editing={editing === cell.id}
                names={names}
                run={runs[cell.id]}
                live={runner.live?.id === cell.id ? runner.live.outputs : null}
                waiting={runner.waiting.includes(cell.id)}
                started={state?.started ?? false}
                onSelect={() => setSelectedId(cell.id)}
                onChange={(part, key) => setCells((list) => list.map((c) => (c.id === cell.id ? { ...c, ...part } : c)), key)}
                onRun={() => runner.run([cell.id])}
                onRunNext={() => runNext(cell)}
                onStop={() => void act(runner.stop())}
                onEdit={(edit) => setEditing(edit ? cell.id : null)}
                onInsert={(put) => {
                  editors.current.set(cell.id, put);
                }}
                onMove={(by) =>
                  setCells((list) => {
                    const from = list.findIndex((c) => c.id === cell.id);
                    const to = from + by;
                    return to < 0 || to >= list.length ? list : list.toSpliced(from, 1).toSpliced(to, 0, cell);
                  })
                }
                onClear={() => runner.clear([cell.id])}
                onExplain={() => setDialog({ explain: cell.id })}
                onDelete={() => setCells((list) => list.filter((c) => c.id !== cell.id))}
              />
            ))}
            <div className="flex items-center gap-2 text-xs text-text-muted">
              Add a cell:
              {cellKinds.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className="rounded border border-border bg-surface px-2 py-1 hover:bg-surface-raised hover:text-text"
                  onClick={() => addCell(kind, cells.at(-1)?.id)}
                >
                  {KIND[kind]}
                </button>
              ))}
            </div>
          </div>
        </div>
        <section aria-label="Variables" className="flex w-60 shrink-0 flex-col overflow-y-auto border-l border-border bg-surface p-2 text-xs">
          <h2 className="px-1 pb-1 text-sm font-semibold">Variables</h2>
          {variables.length === 0 ? (
            <p className="px-1 text-text-muted">Run a cell to see its variables here. They stay until you restart Python or close Datara.</p>
          ) : (
            <ul>
              {variables.map((v) => (
                <li key={v.name} className="flex items-center gap-1 rounded px-1 py-1 hover:bg-surface-raised">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono font-medium">{v.name}</span>
                    <span className="block truncate text-text-muted" title={v.detail}>
                      {v.kind} {v.detail && `· ${v.detail}`}
                    </span>
                  </span>
                  {v.table && (
                    <button
                      type="button"
                      aria-label={`Save ${v.name} as a table`}
                      title="Save as a table of the project"
                      className="rounded p-1 text-accent-text hover:bg-border"
                      disabled={busy}
                      onClick={() => setDialog({ variable: v.name })}
                    >
                      <TableProperties size={14} aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {state && (
            <p className="mt-auto px-1 pt-3 break-all text-text-muted">
              The files that the code writes go to <span className="select-text">{state.folder}</span>
            </p>
          )}
        </section>
      </div>
      <StatusBar projectId={project.id}>
        {runner.error ? <span className="text-danger-text">The outputs are not saved: {runner.error.message}</span> : <span>{state?.started ? "Python is ready" : "Python starts with the first cell"}</span>}
      </StatusBar>
      {dialog === "packages" && <PackagesDialog projectId={project.id} onClose={() => setDialog(null)} />}
      {dialog === "rename" && (
        <NameDialog
          title="Rename the notebook"
          label="Name"
          initial={current.name}
          action="Rename"
          onClose={() => setDialog(null)}
          onSave={(name) => {
            setNotebooks((list) => list.map((n) => (n.id === current.id ? { ...n, name } : n)));
            return Promise.resolve();
          }}
        />
      )}
      {dialog === "template" && (
        <TemplateDialog
          projectId={project.id}
          tables={tables}
          tableId={table.id}
          onClose={() => setDialog(null)}
          onCreate={(made) => {
            addNotebook(made);
            setDialog(null);
          }}
        />
      )}
      {dialog !== null && typeof dialog === "object" && "explain" in dialog && (
        <ExplainDialog
          outputs={runs[dialog.explain]?.outputs ?? []}
          onClose={() => setDialog(null)}
          onText={(source) => {
            setCells((list) => list.toSpliced(list.findIndex((c) => c.id === dialog.explain) + 1, 0, { id: newId(), kind: "text", source, variable: "result" }));
            setDialog(null);
          }}
        />
      )}
      {dialog !== null && typeof dialog === "object" && "kaggle" in dialog && (
        <PushDialog projectId={project.id} name={`${project.name} ${current.name}`} text={dialog.kaggle} onClose={() => setDialog(null)} />
      )}
      {dialog !== null && typeof dialog === "object" && "variable" in dialog && (
        <NameDialog
          title="Save as table"
          description="The table is for the report and the other views. Save it with the same name again to change its rows."
          label="Table name"
          initial={dialog.variable}
          action="Save table"
          onClose={() => setDialog(null)}
          onSave={(name) => runner.saveTable(dialog.variable, name)}
        />
      )}
    </>
  );
}

/** Asks for one name. It closes when the work is complete. */
function NameDialog({
  title,
  description,
  label,
  initial,
  action,
  onSave,
  onClose,
}: {
  title: string;
  description?: string;
  label: string;
  initial: string;
  action: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={title} description={description}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setBusy(true);
            onSave(name.trim())
              .then(onClose)
              .catch((e: unknown) => {
                setError((e as Error).message);
                setBusy(false);
              });
          }}
        >
          <TextField label={label} maxLength={100} value={name} error={error} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" className="self-end" disabled={busy || !name.trim()}>
            {action}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
