import { Play, Plus, Table2, TableProperties, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button, cn, Dialog, DialogContent, TextField } from "../../components/ui";
import { TypeIcon, DataGrid } from "../data/DataGrid";
import { EmptyProject } from "../data/EmptyProject";
import { useDeriveDataset, type Step } from "../datasets/api";
import { sqlTables } from "../datasets/steps";
import { newId } from "../report/doc";
import { useRows } from "../report/engine";
import { useWorkspace } from "../workspace/context";
import { Ribbon } from "../workspace/Ribbon";
import { StatusBar } from "../workspace/StatusBar";

/** The number of rows that the result shows. A new table has all rows. */
const LIMIT = 1000;

const quoted = (name: string) => (/^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name}"`);

/** Runs SQL queries on all tables of the project (spec 11.20). */
export function SqlView() {
  const { project, datasets, tables, tableId, model, getData, notify, selectTable } = useWorkspace();
  const derive = useDeriveDataset(project.id);
  const queries = model.doc.queries;
  const [currentId, setCurrentId] = useState<string | null>(null);
  const current = queries.find((q) => q.id === currentId) ?? queries[0];
  const [run, setRun] = useState<{ base: string; step: Step } | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("Query result");
  const editor = useRef<HTMLTextAreaElement>(null);
  const result = useRows(run?.base ?? null, run ? [run.step] : [], LIMIT);
  const base = tables.find((t) => t.id === tableId);

  if (!base) return <EmptyProject projectId={project.id} />;
  const first = `SELECT *\nFROM ${quoted(base.name)}\nLIMIT 100`;
  const text = current?.sql ?? first;

  function write(sql: string) {
    if (current) {
      model.change((doc) => ({ ...doc, queries: doc.queries.map((q) => (q.id === current.id ? { ...q, sql } : q)) }), `sql ${current.id}`);
    } else {
      model.change((doc) => ({ ...doc, queries: [{ id: newId(), name: "Query 1", sql }] }));
    }
  }

  /** The query as a step. It reads the tables that it names. `data` is the first of them. */
  function toStep(): { base: string; step: Step } {
    const used = sqlTables(text, datasets);
    return { base: used[0]?.dataset_id ?? base?.id ?? "", step: { op: "sql", query: text, tables: used } };
  }

  function insert(value: string) {
    const box = editor.current;
    const [from, to] = [box?.selectionStart ?? text.length, box?.selectionEnd ?? text.length];
    write(text.slice(0, from) + value + text.slice(to));
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(from + value.length, from + value.length);
    });
  }

  function addQuery() {
    const id = newId();
    model.change((doc) => ({ ...doc, queries: [...doc.queries, { id, name: `Query ${doc.queries.length + 1}`, sql: first }] }));
    setCurrentId(id);
  }

  function saveTable() {
    const { base, step } = toStep();
    derive.mutate(
      { datasetId: base, name, steps: [step] },
      {
        onSuccess: () => {
          setNaming(false);
          notify({ kind: "info", text: `Datara makes the table ${name}. A refresh runs the query again.` });
        },
      },
    );
  }

  return (
    <>
      <Ribbon
        tabs={[
          {
            name: "Home",
            groups: [
              { name: "Data", items: [{ label: "Get data", icon: Upload, onClick: getData }] },
              {
                name: "Query",
                items: [
                  { label: "Run", icon: Play, onClick: () => setRun(toStep()), hint: "Run the query (Ctrl+Enter)" },
                  { label: "New query", icon: Plus, onClick: addQuery },
                ],
              },
              {
                name: "Result",
                items: [{ label: "Save as table", icon: TableProperties, onClick: () => setNaming(true), hint: "Use the result in the report" }],
              },
            ],
          },
        ]}
      />
      <div className="flex min-h-0 flex-1">
        <section aria-label="Tables" className="w-56 shrink-0 overflow-y-auto border-r border-border bg-surface p-1.5 text-xs">
          <h2 className="px-1.5 py-1 text-sm font-semibold">Tables</h2>
          {tables.map((t) => (
            <details key={t.id} open={t.id === tableId}>
              <summary className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-surface-raised" onClick={() => selectTable(t.id)}>
                <Table2 size={13} aria-hidden className="shrink-0 text-text-muted" />
                <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
              </summary>
              <ul className="pl-4">
                <li>
                  <button type="button" className="rounded px-1.5 py-0.5 text-accent hover:bg-surface-raised" onClick={() => insert(quoted(t.name))}>
                    Insert the table name
                  </button>
                </li>
                {t.columns.map((c) => (
                  <li key={c.name}>
                    <button
                      type="button"
                      title="Insert the name in the query"
                      className="flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-left hover:bg-surface-raised"
                      onClick={() => insert(quoted(c.name))}
                    >
                      <TypeIcon type={c.data_type} size={11} />
                      <span className="truncate">{c.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>
        <div className="flex min-w-0 flex-1 flex-col">
          <div role="tablist" aria-label="Queries" className="flex items-center gap-1 overflow-x-auto border-b border-border bg-surface px-2 pt-1">
            {(queries.length ? queries : [{ id: "", name: "Query 1" }]).map((q) => {
              const active = q.id === (current?.id ?? "");
              return (
                <div key={q.id} className={cn("flex items-center rounded-t-md border border-b-0 border-border text-xs", active ? "bg-bg font-semibold" : "text-text-muted")}>
                  <button type="button" role="tab" aria-selected={active} className="px-3 py-1.5" onClick={() => setCurrentId(q.id)}>
                    {q.name}
                  </button>
                  {queries.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Close ${q.name}`}
                      className="mr-1 rounded p-0.5 hover:bg-surface-raised"
                      onClick={() => model.change((doc) => ({ ...doc, queries: doc.queries.filter((x) => x.id !== q.id) }))}
                    >
                      <X size={11} aria-hidden />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <textarea
            ref={editor}
            aria-label="SQL query"
            spellCheck={false}
            value={text}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.ctrlKey) {
                e.preventDefault();
                setRun(toStep());
              }
            }}
            className="h-52 shrink-0 resize-y border-b border-border bg-surface p-3 font-mono text-[13px] outline-none"
          />
          {!run ? (
            <p className="p-4 text-text-muted">
              Write one SELECT query, then select Run. The query can read all tables of the project, with JOIN, GROUP BY, WITH and window functions.
            </p>
          ) : result.error ? (
            <p role="alert" className="p-4 text-danger-text">
              {result.error.message}
            </p>
          ) : result.data ? (
            <DataGrid label="Result of the query" page={result.data} />
          ) : (
            <p className="p-4 text-text-muted">Running the query…</p>
          )}
        </div>
      </div>
      <StatusBar projectId={project.id}>
        {run && result.data && (
          <span>
            {result.data.total_rows.toLocaleString("en")} rows
            {result.data.total_rows > LIMIT && `. The list shows the first ${LIMIT}.`}
          </span>
        )}
      </StatusBar>
      {naming && (
        <Dialog open onOpenChange={(open) => !open && setNaming(false)}>
          <DialogContent title="Save as table" description="The result becomes a table of the project. A refresh runs the query again.">
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                saveTable();
              }}
            >
              <TextField label="Table name" value={name} error={derive.error?.message} onChange={(e) => setName(e.target.value)} />
              <Button type="submit" className="self-end" disabled={derive.isPending || !name.trim()}>
                Save table
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
