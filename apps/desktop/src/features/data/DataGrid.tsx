import { Binary, Calendar, ChevronDown, Hash, Type } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn, Menu, type MenuItem } from "../../components/ui";
import { typeName } from "../datasets/steps";
import type { QueryResult } from "../report/query";
import { isDateType, isNumberType } from "../report/query";

/** The icon of a data type, like the header of Power Query. */
export function TypeIcon({ type, size = 13 }: { type: string; size?: number }) {
  const Icon = isNumberType(type) ? Hash : isDateType(type) ? Calendar : type === "Boolean" ? Binary : Type;
  return <Icon size={size} aria-hidden className="shrink-0 text-text-muted" />;
}

/** Removes the last digits of a long decimal number. The title of the cell has all of them. */
function shorten(cell: string): string {
  return /^-?\d+\.\d{7,}$/.test(cell) && Math.abs(Number(cell)) >= 0.001 ? String(Number(Number(cell).toFixed(6))) : cell;
}

/** A table of rows with a menu in each column header. */
export function DataGrid({
  label,
  page,
  offset = 0,
  selected,
  onSelect,
  menu,
}: {
  label: string;
  page: QueryResult;
  /** The number of the first row, minus one. */
  offset?: number;
  selected?: string | null;
  onSelect?: (column: string) => void;
  menu?: (column: { name: string; data_type: string }) => MenuItem[];
}) {
  // A new column can be out of the view.
  const header = useRef<HTMLTableCellElement>(null);
  const shown = page.columns.some((c) => c.name === selected);
  useEffect(() => {
    if (!shown) return;
    // The widths of the columns are final in the next frame.
    const frame = requestAnimationFrame(() => header.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [selected, shown]);

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-surface">
      <table className="border-separate border-spacing-0 text-left text-xs">
        <caption className="sr-only">{label}</caption>
        <thead className="sticky top-0 z-10">
          <tr>
            <th scope="col" className="sticky left-0 z-10 min-w-12 border-r border-b border-border bg-surface-raised">
              <span className="sr-only">Row</span>
            </th>
            {page.columns.map((column) => (
              <th
                key={column.name}
                ref={selected === column.name ? header : undefined}
                scope="col"
                className={cn(
                  "border-r border-b border-border bg-surface-raised p-0 font-medium whitespace-nowrap",
                  selected === column.name && "bg-accent-soft",
                )}
              >
                <div className="flex items-center">
                  <button
                    type="button"
                    title={`${column.name} (${typeName(column.data_type)})`}
                    aria-pressed={onSelect ? selected === column.name : undefined}
                    onClick={() => onSelect?.(column.name)}
                    className="flex max-w-64 min-w-20 flex-1 items-center gap-1.5 px-2 py-1.5"
                  >
                    <TypeIcon type={column.data_type} />
                    <span className="truncate">{column.name}</span>
                  </button>
                  {menu && (
                    <Menu items={menu(column)}>
                      <button
                        type="button"
                        aria-label={`Actions for ${column.name}`}
                        className="mr-1 rounded p-0.5 text-text-muted hover:bg-border hover:text-text"
                      >
                        <ChevronDown size={14} aria-hidden />
                      </button>
                    </Menu>
                  )}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {page.rows.map((row, r) => (
            <tr key={offset + r} className="hover:bg-surface-raised/60">
              <th
                scope="row"
                className="sticky left-0 border-r border-b border-border bg-surface-raised px-2 text-right font-normal text-text-muted"
              >
                {(offset + r + 1).toLocaleString("en")}
              </th>
              {row.map((cell, c) => (
                <td
                  key={c}
                  title={cell ?? undefined}
                  className={cn(
                    "max-w-72 truncate border-r border-b border-border px-2 py-1 whitespace-nowrap",
                    isNumberType(page.columns[c].data_type) && "text-right tabular-nums",
                    selected === page.columns[c].name && "bg-accent-soft/60",
                  )}
                >
                  {cell !== null ? shorten(cell) : <span className="text-text-muted italic">blank</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {page.rows.length === 0 && <p className="p-4 text-text-muted">There are no rows.</p>}
    </div>
  );
}
