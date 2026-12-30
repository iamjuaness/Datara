import { ChevronDown, ChevronRight, EllipsisVertical, Pencil, Plus, Sigma, Trash2 } from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { cn, Menu } from "../../components/ui";
import { TypeIcon } from "../data/DataGrid";
import { dictionaryQuery } from "../datasets/api";
import type { MeasureDraft } from "../model/MeasureBar";
import { useWorkspace } from "../workspace/context";
import type { Field, Visual } from "./doc";
import { useDrag } from "./drag";

/** The Data pane: the tables with their columns and measures. The user drags or selects a field. */
export function FieldsPane({
  visual,
  onToggle,
  onMeasure,
}: {
  /** The selected visual. Its fields have a check mark. */
  visual: Visual | null;
  onToggle: (field: Field, used: boolean) => void;
  onMeasure: (draft: MeasureDraft) => void;
}) {
  const { project, tables, model, selectTable, getData } = useWorkspace();
  const navigate = useNavigate();
  const drag = useDrag();
  const [search, setSearch] = useState("");
  const [closed, setClosed] = useState<string[]>(() => (tables.length > 3 ? tables.slice(1).map((t) => t.id) : []));
  // The dictionary tells what each column means.
  const notes = useQueries({ queries: tables.map((t) => dictionaryQuery(t.id)) });
  const descriptions = new Map(tables.flatMap((t, i) => (notes[i].data?.catalog.columns ?? []).map((n) => [`${t.id} ${n.name}`, n.description] as const)));
  const text = search.trim().toLowerCase();
  const used = new Set(Object.values(visual?.wells ?? {}).flatMap((list) => list ?? []).map((f) => `${f.measure ? "m" : f.dataset} ${f.column}`));
  const row = "group flex items-center gap-1.5 rounded px-1 py-0.5 text-xs hover:bg-surface-raised";

  function item(field: Field, icon: React.ReactNode, end?: React.ReactNode) {
    const active = used.has(`${field.measure ? "m" : field.dataset} ${field.column}`);
    return (
      <li key={`${field.measure} ${field.column}`} className={row}>
        <input
          type="checkbox"
          aria-label={`Use ${field.column}`}
          checked={active}
          onChange={() => onToggle(field, active)}
          className="accent-accent"
        />
        <span
          title={[descriptions.get(`${field.dataset} ${field.column}`), "Drag this field to the page, to a visual or to a well"].filter(Boolean).join("\n")}
          onPointerDown={(e) => drag(e, { field }, field.column)}
          className="flex min-w-0 flex-1 cursor-grab touch-none items-center gap-1.5 select-none"
        >
          {icon}
          <span className="truncate">{field.column}</span>
        </span>
        {end}
      </li>
    );
  }

  return (
    <>
      <input
        type="search"
        aria-label="Search the fields"
        placeholder="Search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mx-2 mb-2 h-7 rounded-md border border-border bg-bg px-2 text-xs"
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
        {tables.map((table) => {
          const measures = model.doc.measures.filter((m) => m.dataset === table.id && m.name.toLowerCase().includes(text));
          const columns = table.columns.filter((c) => c.name.toLowerCase().includes(text));
          if (text && measures.length + columns.length === 0) return null;
          const open = text !== "" || !closed.includes(table.id);
          return (
            <section key={table.id} aria-label={table.name} className="mb-1">
              <div className="group flex items-center rounded hover:bg-surface-raised">
                <button
                  type="button"
                  aria-expanded={open}
                  className="flex min-w-0 flex-1 items-center gap-1 px-1 py-1 text-left text-[13px] font-medium"
                  onClick={() => setClosed(open ? [...closed, table.id] : closed.filter((id) => id !== table.id))}
                >
                  {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                  <span className="truncate">{table.name}</span>
                </button>
                <Menu
                  align="end"
                  items={[
                    { label: "New measure", icon: Sigma, onSelect: () => onMeasure({ name: null, dataset: table.id }) },
                    {
                      label: "Edit data",
                      icon: Pencil,
                      onSelect: () => {
                        selectTable(table.id);
                        void navigate(`/projects/${project.id}/data`);
                      },
                    },
                  ]}
                >
                  <button type="button" aria-label={`Actions for ${table.name}`} className="rounded p-1 text-text-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100">
                    <EllipsisVertical size={13} aria-hidden />
                  </button>
                </Menu>
              </div>
              {open && (
                <ul className="pl-3">
                  {measures.map((m) =>
                    item(
                      { dataset: m.dataset, column: m.name, measure: true },
                      <Sigma size={12} aria-hidden className="shrink-0 text-accent-text" />,
                      <Menu
                        align="end"
                        items={[
                          { label: "Edit formula", icon: Pencil, onSelect: () => onMeasure({ name: m.name, dataset: m.dataset }) },
                          {
                            label: "Delete",
                            icon: Trash2,
                            danger: true,
                            onSelect: () => model.change((doc) => ({ ...doc, measures: doc.measures.filter((x) => x.name !== m.name) })),
                          },
                        ]}
                      >
                        <button type="button" aria-label={`Actions for ${m.name}`} className="rounded p-0.5 text-text-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100">
                          <EllipsisVertical size={12} aria-hidden />
                        </button>
                      </Menu>,
                    ),
                  )}
                  {columns.map((c) => item({ dataset: table.id, column: c.name }, <TypeIcon type={c.data_type} size={12} />))}
                </ul>
              )}
            </section>
          );
        })}
        <button type="button" className={cn(row, "mt-2 text-accent-text")} onClick={getData}>
          <Plus size={12} aria-hidden />
          Add data
        </button>
      </div>
    </>
  );
}
