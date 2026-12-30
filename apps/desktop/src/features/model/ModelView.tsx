import { useQueryClient } from "@tanstack/react-query";
import { Link2, RefreshCw, Sigma, Table2, Trash2, Upload, Wand2 } from "lucide-react";
import { useMemo, useRef, useState, type PointerEvent } from "react";
import { Button, cn, Dialog, DialogContent, Select } from "../../components/ui";
import { EmptyProject } from "../data/EmptyProject";
import { TypeIcon } from "../data/DataGrid";
import { newId } from "../report/doc";
import { useWorkspace } from "../workspace/context";
import { Ribbon } from "../workspace/Ribbon";
import { StatusBar } from "../workspace/StatusBar";
import { detect, direct } from "./detect";
import type { ModelDoc, Relationship, Table } from "./doc";
import { engineFacts } from "./facts";
import { MeasureBar, type MeasureDraft } from "./MeasureBar";

const WIDTH = 210;
const HEADER = 34;
const ROW = 24;
/** The columns that a table shows before its list scrolls. */
const MAX_ROWS = 10;

type Point = { x: number; y: number };
type End = { dataset: string; column: string };

const heightOf = (table: Table) => HEADER + Math.min(table.columns.length, MAX_ROWS) * ROW + 4;

/** The place of each table. A table without a saved place goes on a grid. */
function layout(tables: Table[], positions: ModelDoc["positions"]): Record<string, Point> {
  return Object.fromEntries(
    tables.map((t, i) => [t.id, positions[t.id] ?? { x: 40 + (i % 4) * (WIDTH + 90), y: 40 + Math.floor(i / 4) * 330 }]),
  );
}

/** The diagram of the tables and their relationships, like the Model view of Power BI (spec 11.20). */
export function ModelView() {
  const { project, tables, model, getData, notify } = useWorkspace();
  const client = useQueryClient();
  const facts = useMemo(() => engineFacts(client), [client]);
  const canvas = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [link, setLink] = useState<{ from: End; to: Point } | null>(null);
  const [scroll, setScroll] = useState<Record<string, number>>({});
  const [dialog, setDialog] = useState(false);
  const [measure, setMeasure] = useState<MeasureDraft | null>(null);
  const [working, setWorking] = useState(false);
  const places = layout(tables, model.doc.positions);
  const relationship = model.doc.relationships.find((r) => r.id === selected);
  const nameOf = (id: string) => tables.find((t) => t.id === id)?.name ?? "";

  /** Adds a relationship if one of its columns has unique values. */
  async function connect(from: End, to: End): Promise<string | null> {
    if (from.dataset === to.dataset) return "Select the columns of two tables.";
    setWorking(true);
    try {
      const pair = await direct({ from: from.dataset, fromColumn: from.column, to: to.dataset, toColumn: to.column }, facts);
      if (!pair) {
        return `${nameOf(from.dataset)}[${from.column}] and ${nameOf(to.dataset)}[${to.column}] both have repeated values. One side must have one row for each value. Remove the duplicates of one table first.`;
      }
      model.change((doc) => ({
        ...doc,
        relationships: [
          // Two tables have one relationship.
          ...doc.relationships.filter((r) => ![r.from, r.to].every((id) => id === pair.from || id === pair.to)),
          { id: newId(), ...pair },
        ],
      }));
      return null;
    } catch (error) {
      return (error as Error).message;
    } finally {
      setWorking(false);
    }
  }

  async function autodetect() {
    setWorking(true);
    try {
      const found = await detect(tables, model.doc, facts);
      model.change((doc) => ({ ...doc, relationships: [...doc.relationships, ...found.map((r) => ({ id: newId(), ...r }))] }));
      notify({
        kind: "info",
        text: found.length ? `Datara made ${found.length} ${found.length === 1 ? "relationship" : "relationships"}.` : "Datara found no new relationship.",
      });
    } catch (error) {
      notify({ kind: "error", text: (error as Error).message });
    } finally {
      setWorking(false);
    }
  }

  function remove(id: string) {
    model.change((doc) => ({ ...doc, relationships: doc.relationships.filter((r) => r.id !== id) }));
    setSelected(null);
  }

  function pointIn(event: PointerEvent): Point {
    const box = canvas.current?.getBoundingClientRect();
    const [left, top] = [canvas.current?.scrollLeft ?? 0, canvas.current?.scrollTop ?? 0];
    return { x: event.clientX - (box?.left ?? 0) + left, y: event.clientY - (box?.top ?? 0) + top };
  }

  function startMove(event: PointerEvent<HTMLElement>, id: string) {
    if (event.button !== 0) return;
    const start = pointIn(event);
    const place = places[id];
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => {
      const now = pointIn(e as unknown as PointerEvent);
      const next = { x: Math.max(0, place.x + now.x - start.x), y: Math.max(0, place.y + now.y - start.y) };
      model.change((doc) => ({ ...doc, positions: { ...doc.positions, [id]: next } }), `move ${id} ${event.timeStamp}`);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", () => target.removeEventListener("pointermove", move), { once: true });
  }

  function startLink(event: PointerEvent<HTMLElement>, from: End) {
    if (event.button !== 0) return;
    event.preventDefault();
    const move = (e: globalThis.PointerEvent) => setLink({ from, to: pointIn(e as unknown as PointerEvent) });
    const up = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      setLink(null);
      const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-column]");
      const to = row && { dataset: row.dataset.table ?? "", column: row.dataset.column ?? "" };
      if (!to || to.dataset === from.dataset) return;
      void connect(from, to).then((problem) => problem && notify({ kind: "error", text: problem }));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  /** The place of a column at the left or the right edge of its table. */
  function anchor({ dataset, column }: End, side: "left" | "right"): Point {
    const table = tables.find((t) => t.id === dataset);
    const place = places[dataset] ?? { x: 0, y: 0 };
    const index = table?.columns.findIndex((c) => c.name === column) ?? 0;
    const y = HEADER + (index + 0.5) * ROW - (scroll[dataset] ?? 0);
    const max = table ? heightOf(table) - 6 : HEADER;
    return { x: place.x + (side === "right" ? WIDTH : 0), y: place.y + Math.min(max, Math.max(HEADER - 4, y)) };
  }

  function path(r: Relationship) {
    const right = places[r.from].x + WIDTH / 2 <= places[r.to].x + WIDTH / 2;
    const a = anchor({ dataset: r.from, column: r.fromColumn }, right ? "right" : "left");
    const b = anchor({ dataset: r.to, column: r.toColumn }, right ? "left" : "right");
    const bend = Math.max(40, Math.abs(b.x - a.x) / 2) * (right ? 1 : -1);
    return { a, b, right, d: `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}` };
  }

  if (tables.length === 0) return <EmptyProject projectId={project.id} />;
  const drawn = model.doc.relationships.filter((r) => places[r.from] && places[r.to]);
  const size = {
    width: Math.max(...tables.map((t) => places[t.id].x + WIDTH + 60)),
    height: Math.max(...tables.map((t) => places[t.id].y + heightOf(t) + 60)),
  };
  const start = link && anchor(link.from, link.to.x > places[link.from.dataset].x + WIDTH / 2 ? "right" : "left");

  return (
    <>
      <Ribbon
        tabs={[
          {
            name: "Home",
            groups: [
              { name: "Data", items: [{ label: "Get data", icon: Upload, onClick: getData }] },
              {
                name: "Relationships",
                items: [
                  { label: "Autodetect", icon: Wand2, disabled: working || tables.length < 2, onClick: () => void autodetect() },
                  { label: "New relationship", icon: Link2, disabled: tables.length < 2, onClick: () => setDialog(true) },
                  { label: "Delete", icon: Trash2, disabled: !relationship, onClick: () => relationship && remove(relationship.id) },
                ],
              },
              { name: "Calculations", items: [{ label: "New measure", icon: Sigma, onClick: () => setMeasure({ name: null, dataset: tables[0].id }) }] },
              {
                name: "Diagram",
                items: [{ label: "Reset layout", icon: RefreshCw, onClick: () => model.change((doc) => ({ ...doc, positions: {} })) }],
              },
            ],
          },
        ]}
      />
      {measure && <MeasureBar key={measure.name} draft={measure} onClose={() => setMeasure(null)} />}
      <div className="flex min-h-0 flex-1">
        <div ref={canvas} className="relative min-w-0 flex-1 overflow-auto" onPointerDown={(e) => e.target === e.currentTarget && setSelected(null)}>
          <svg className="absolute top-0 left-0" style={size} aria-hidden onPointerDown={() => setSelected(null)}>
            {drawn.map((r) => {
              const { a, b, right, d } = path(r);
              const active = r.id === selected;
              return (
                <g key={r.id} onPointerDown={(e) => (e.stopPropagation(), setSelected(r.id))} className="cursor-pointer">
                  <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
                  <path d={d} fill="none" className={active ? "stroke-accent" : "stroke-text-muted"} strokeWidth={active ? 2.5 : 1.5} />
                  <text x={a.x + (right ? 8 : -14)} y={a.y - 6} className="fill-text text-sm font-bold">
                    *
                  </text>
                  <text x={b.x + (right ? -14 : 8)} y={b.y - 6} className="fill-text text-xs font-bold">
                    1
                  </text>
                </g>
              );
            })}
            {link && start && (
              <line x1={start.x} y1={start.y} x2={link.to.x} y2={link.to.y} className="stroke-accent" strokeWidth={2} strokeDasharray="5 4" />
            )}
          </svg>
          {tables.map((t) => (
            <section
              key={t.id}
              aria-label={t.name}
              className="absolute overflow-hidden rounded-md border border-border bg-surface shadow-sm"
              style={{ left: places[t.id].x, top: places[t.id].y, width: WIDTH }}
            >
              <h2
                onPointerDown={(e) => startMove(e, t.id)}
                className="flex cursor-move touch-none items-center gap-2 border-t-3 border-accent bg-surface-raised px-2 font-semibold select-none"
                style={{ height: HEADER }}
              >
                <Table2 size={14} aria-hidden className="shrink-0" />
                <span className="truncate">{t.name}</span>
              </h2>
              <ul
                className="overflow-y-auto pb-1"
                style={{ maxHeight: MAX_ROWS * ROW + 4 }}
                onScroll={(e) => {
                  const top = e.currentTarget.scrollTop;
                  setScroll((all) => ({ ...all, [t.id]: top }));
                }}
              >
                {t.columns.map((c) => {
                  const key = model.doc.relationships.some(
                    (r) => (r.from === t.id && r.fromColumn === c.name) || (r.to === t.id && r.toColumn === c.name),
                  );
                  return (
                    <li
                      key={c.name}
                      data-table={t.id}
                      data-column={c.name}
                      title="Drag this column to a column of another table to make a relationship"
                      onPointerDown={(e) => startLink(e, { dataset: t.id, column: c.name })}
                      className={cn("flex cursor-grab touch-none items-center gap-2 px-2 text-xs select-none hover:bg-accent-soft", key && "font-semibold")}
                      style={{ height: ROW }}
                    >
                      <TypeIcon type={c.data_type} size={12} />
                      <span className="truncate">{c.name}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        <aside aria-label="Relationships" className="flex w-72 shrink-0 flex-col gap-2 overflow-y-auto border-l border-border bg-surface p-3 text-xs">
          <h2 className="text-sm font-semibold">Relationships</h2>
          {drawn.length === 0 && (
            <p className="text-text-muted">
              {tables.length < 2
                ? "Import a second table to make a relationship."
                : "There are no relationships. Drag a column to a column of another table, or use Autodetect."}
            </p>
          )}
          <ul className="flex flex-col gap-1">
            {drawn.map((r) => (
              <li key={r.id} className={cn("flex items-center rounded-md", r.id === selected ? "bg-accent-soft" : "hover:bg-surface-raised")}>
                <button type="button" className="min-w-0 flex-1 px-2 py-1.5 text-left" onClick={() => setSelected(r.id)}>
                  <span className="block truncate">
                    {nameOf(r.from)}[{r.fromColumn}]
                  </span>
                  <span className="block truncate text-text-muted">
                    many to one · {nameOf(r.to)}[{r.toColumn}]
                  </span>
                </button>
                <Button variant="ghost" size="sm" aria-label={`Delete the relationship of ${nameOf(r.from)} and ${nameOf(r.to)}`} onClick={() => remove(r.id)}>
                  <Trash2 size={13} aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
          <h2 className="mt-3 text-sm font-semibold">Measures</h2>
          {model.doc.measures.length === 0 && <p className="text-text-muted">There are no measures.</p>}
          <ul>
            {model.doc.measures.map((m) => (
              <li key={m.name}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-surface-raised"
                  onClick={() => setMeasure({ name: m.name, dataset: m.dataset })}
                >
                  <Sigma size={12} aria-hidden className="shrink-0 text-accent-text" />
                  <span className="min-w-0">
                    <span className="block truncate">{m.name}</span>
                    <code className="block truncate text-text-muted">{m.formula}</code>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
      <StatusBar projectId={project.id}>
        <span>
          {tables.length} {tables.length === 1 ? "table" : "tables"} · {drawn.length} {drawn.length === 1 ? "relationship" : "relationships"}
        </span>
      </StatusBar>
      {dialog && <RelationshipDialog tables={tables} onConnect={connect} onClose={() => setDialog(false)} />}
    </>
  );
}

/** Makes a relationship with lists, for a user who does not drag. */
function RelationshipDialog({
  tables,
  onConnect,
  onClose,
}: {
  tables: Table[];
  onConnect: (from: End, to: End) => Promise<string | null>;
  onClose: () => void;
}) {
  const [ends, setEnds] = useState<[End, End]>(() => [
    { dataset: tables[0].id, column: tables[0].columns[0]?.name ?? "" },
    { dataset: tables[1].id, column: tables[1].columns[0]?.name ?? "" },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="New relationship" description="Select the column that connects the two tables. One table must have one row for each value.">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setWorking(true);
            void onConnect(...ends).then((problem) => {
              setWorking(false);
              if (problem) setError(problem);
              else onClose();
            });
          }}
        >
          {ends.map((end, i) => {
            const table = tables.find((t) => t.id === end.dataset);
            const set = (next: End) => setEnds(i === 0 ? [next, ends[1]] : [ends[0], next]);
            return (
              <fieldset key={i} className="grid grid-cols-2 gap-3">
                <legend className="sr-only">{i === 0 ? "First table" : "Second table"}</legend>
                <Select
                  label={i === 0 ? "First table" : "Second table"}
                  value={end.dataset}
                  onChange={(id) => set({ dataset: id, column: tables.find((t) => t.id === id)?.columns[0]?.name ?? "" })}
                >
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
                <Select label="Column" value={end.column} onChange={(column) => set({ ...end, column })}>
                  {table?.columns.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </fieldset>
            );
          })}
          {error && (
            <p role="alert" className="text-xs text-danger-text">
              {error}
            </p>
          )}
          <Button type="submit" className="self-end" disabled={working}>
            {working ? "Checking…" : "Make relationship"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
