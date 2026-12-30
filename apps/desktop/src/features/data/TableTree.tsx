import { Table2 } from "lucide-react";
import { useWorkspace } from "../workspace/context";
import { TypeIcon } from "./DataGrid";

/** The tables of the project with their columns, next to a code editor. A click puts a name in the code. */
export function TableTree({ onTable, onColumn }: { onTable: (name: string) => void; onColumn: (name: string) => void }) {
  const { tables, tableId, selectTable } = useWorkspace();
  return (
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
              <button type="button" className="rounded px-1.5 py-0.5 text-accent-text hover:bg-surface-raised" onClick={() => onTable(t.name)}>
                Insert the table name
              </button>
            </li>
            {t.columns.map((c) => (
              <li key={c.name}>
                <button
                  type="button"
                  title="Insert the name in the code"
                  className="flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-left hover:bg-surface-raised"
                  onClick={() => onColumn(c.name)}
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
  );
}
