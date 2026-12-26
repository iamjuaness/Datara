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

/** Writes a long decimal number with fewer digits and without a power of 10, and `39.0` as `39`. The title has all digits. */
function shorten(cell: string, type: string): string {
  if (!type.startsWith("Float")) return cell;
  if (!/\.\d{7}|e/.test(cell)) return cell.replace(/\.0$/, "");
  const number = Number(cell);
  const digits = Math.abs(number) < 0.001 ? { maximumSignificantDigits: 6 } : { maximumFractionDigits: 6 };
  return number.toLocaleString("en-US", { ...digits, useGrouping: false });
}

/** A table of rows with a menu in each column header. */
export function DataGrid({
  label,
  page,
  offset = 0,
  selected,
  onSelect,
  rows,
  onRows,
  onDelete,
  menu,
}: {
  label: string;
  page: QueryResult;
  /** The number of the first row, minus one. */
  offset?: number;
  selected?: string | null;
  onSelect?: (column: string) => void;
  /** The numbers of the selected rows. */
  rows?: number[];
  /** Selects rows by their numbers. Without it, the user cannot select rows. */
  onRows?: (rows: number[]) => void;
  /** Runs when the user presses the Delete key in the table. */
  onDelete?: () => void;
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

  // The start of a range that Shift selects.
  const anchor = useRef<number | null>(null);
  function selectRow(row: number, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
    const current = rows ?? [];
    if (event.shiftKey && anchor.current !== null) {
      const [from, to] = [Math.min(anchor.current, row), Math.max(anchor.current, row)];
      onRows?.(Array.from({ length: to - from + 1 }, (_, i) => from + i));
      return;
    }
    anchor.current = row;
    if (event.ctrlKey || event.metaKey) onRows?.(current.includes(row) ? current.filter((r) => r !== row) : [...current, row]);
    else onRows?.(current.length === 1 && current[0] === row ? [] : [row]);
  }
  const chosen = new Set(rows);

  return (
    <div
      // The hidden caption is absolute. Without `relative`, it makes the page of the app longer.
      className="relative min-h-0 flex-1 overflow-auto bg-surface"
      onKeyDown={(event) => {
        if (event.key !== "Delete" || !onDelete) return;
        event.preventDefault();
        onDelete();
      }}
    >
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
            <tr key={offset + r} className={cn("hover:bg-surface-raised/60", chosen.has(offset + r + 1) && "bg-accent-soft hover:bg-accent-soft")}>
              <th
                scope="row"
                className={cn(
                  "sticky left-0 border-r border-b border-border bg-surface-raised text-right font-normal text-text-muted",
                  onRows ? "p-0" : "px-2",
                  chosen.has(offset + r + 1) && "bg-accent-soft text-text",
                )}
              >
                {onRows ? (
                  <button
                    type="button"
                    title="Select the row. Use Ctrl or Shift to select more rows."
                    aria-label={`Select row ${offset + r + 1}`}
                    aria-pressed={chosen.has(offset + r + 1)}
                    onClick={(event) => selectRow(offset + r + 1, event)}
                    className="w-full px-2 py-1 text-right select-none"
                  >
                    {(offset + r + 1).toLocaleString("en")}
                  </button>
                ) : (
                  (offset + r + 1).toLocaleString("en")
                )}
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
                  {cell !== null ? shorten(cell, page.columns[c].data_type) : <span className="text-text-muted italic">blank</span>}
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
