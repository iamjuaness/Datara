import { ChevronDown, Plus } from "lucide-react";
import { useState } from "react";
import { cn, Menu } from "../../components/ui";
import { newId, newPage, type ReportDoc } from "./doc";
import { updatePage } from "./edit";
import type { ChangeReport } from "./Canvas";

/** Adds a page after the others. */
export function addPage(doc: ReportDoc, id: string): ReportDoc {
  const names = new Set(doc.pages.map((p) => p.name));
  let n = doc.pages.length + 1;
  while (names.has(`Page ${n}`)) n++;
  return { ...doc, pages: [...doc.pages, { ...newPage(`Page ${n}`), id }] };
}

export function duplicatePage(doc: ReportDoc, id: string, copyId: string): ReportDoc {
  const at = doc.pages.findIndex((p) => p.id === id);
  const page = doc.pages[at];
  const copy = { ...page, id: copyId, name: `${page.name} (copy)`, visuals: page.visuals.map((v) => ({ ...v, id: newId() })) };
  return { ...doc, pages: [...doc.pages.slice(0, at + 1), copy, ...doc.pages.slice(at + 1)] };
}

/** The pages of the report as tabs under the page. */
export function PageTabs({
  doc,
  current,
  onSelect,
  onChange,
  onMake,
}: {
  doc: ReportDoc;
  current: string;
  onSelect: (id: string) => void;
  onChange: ChangeReport;
  /** Makes a page with the given ID and opens it. */
  onMake: (update: (doc: ReportDoc, id: string) => ReportDoc) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const move = (at: number, by: number) =>
    onChange((d) => {
      const pages = [...d.pages];
      const [page] = pages.splice(at, 1);
      pages.splice(at + by, 0, page);
      return { ...d, pages };
    });
  return (
    <div role="tablist" aria-label="Pages" className="flex h-8 shrink-0 items-stretch gap-0.5 overflow-x-auto border-t border-border bg-surface px-2 text-xs">
      {doc.pages.map((page, i) => {
        const active = page.id === current;
        if (renaming === page.id) {
          return (
            <input
              key={page.id}
              autoFocus
              aria-label="Page name"
              defaultValue={page.name}
              maxLength={80}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name) onChange((d) => updatePage(d, page.id, (p) => ({ ...p, name })));
                setRenaming(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setRenaming(null);
              }}
              className="w-32 border-b-2 border-accent bg-transparent px-2"
            />
          );
        }
        return (
          <span key={page.id} className={cn("flex items-center border-b-2", active ? "border-accent font-semibold" : "border-transparent text-text-muted hover:bg-surface-raised")}>
            <button type="button" role="tab" aria-selected={active} className="h-full px-3" onClick={() => onSelect(page.id)} onDoubleClick={() => setRenaming(page.id)}>
              {page.name}
            </button>
            {active && (
              <Menu
                items={[
                  { label: "Rename", onSelect: () => setTimeout(() => setRenaming(page.id), 0) },
                  { label: "Duplicate", onSelect: () => onMake((d, id) => duplicatePage(d, page.id, id)) },
                  { label: "Move left", disabled: i === 0, onSelect: () => move(i, -1) },
                  { label: "Move right", disabled: i === doc.pages.length - 1, onSelect: () => move(i, 1) },
                  "separator",
                  {
                    label: "Delete",
                    danger: true,
                    disabled: doc.pages.length === 1,
                    onSelect: () => {
                      onSelect(doc.pages[i === 0 ? 1 : i - 1].id);
                      onChange((d) => ({ ...d, pages: d.pages.filter((p) => p.id !== page.id) }));
                    },
                  },
                ]}
              >
                <button type="button" aria-label={`Actions for ${page.name}`} className="mr-1 rounded p-0.5 hover:bg-surface-raised">
                  <ChevronDown size={11} aria-hidden />
                </button>
              </Menu>
            )}
          </span>
        );
      })}
      <button
        type="button"
        aria-label="New page"
        title="New page"
        className="px-2 text-text-muted hover:bg-surface-raised"
        onClick={() => onMake(addPage)}
      >
        <Plus size={13} aria-hidden />
      </button>
    </div>
  );
}
