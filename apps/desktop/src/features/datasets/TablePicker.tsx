import { useState } from "react";
import { Button, cn, Select } from "../../components/ui";
import type { Area, Layout } from "./api";

/** The tables of a file and the table that the preview shows. */
export type Tables = { list: { area: Area; on: boolean }[]; active: number };

/** `A` for column 1, `AA` for column 27, like Excel. */
export function columnName(column: number): string {
  let name = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** The limits of a table in the words of Excel, for example `B3:F20`. */
export function areaName(area: Area, layout: Layout): string {
  const width = layout.rows[0]?.length ?? area.first_column;
  return `${columnName(area.first_column)}${area.first_row}:${columnName(area.last_column ?? width)}${area.last_row ?? layout.row_count}`;
}

/**
 * Shows the cells of a file as they are, with the tables that Datara found (spec 11.21). The user selects
 * the tables to import, and changes their limits with the fields or with the mouse.
 */
export function TablePicker({ layout, tables, onChange }: { layout: Layout; tables: Tables; onChange: (tables: Tables) => void }) {
  const [start, setStart] = useState<{ row: number; column: number } | null>(null);
  const active = tables.list[tables.active];
  const { area } = active;
  const width = layout.rows[0]?.length ?? 0;
  const left = area.last_row === null ? 0 : layout.row_count - area.last_row;
  const outside = area.first_row - 1 + left;

  const edit = (changes: Partial<Area>) =>
    onChange({ ...tables, list: tables.list.map((t, i) => (i === tables.active ? { on: true, area: { ...area, ...changes } } : t)) });
  /** The cells from the start of the movement of the mouse to this cell. */
  function dragTo(row: number, column: number) {
    if (!start) return;
    const last = Math.max(start.row, row);
    edit({
      first_row: Math.min(start.row, row),
      // The grid shows only the first rows of a long file, so its last row goes to the end.
      last_row: last >= layout.row_count || (last === layout.rows.length && last < layout.row_count) ? null : last,
      first_column: Math.min(start.column, column),
      last_column: Math.max(start.column, column) === width ? null : Math.max(start.column, column),
    });
  }
  const inside = (row: number, column: number) =>
    row >= area.first_row && row <= (area.last_row ?? Infinity) && column >= area.first_column && column <= (area.last_column ?? Infinity);
  const columns = Array.from({ length: width }, (_, i) => i + 1);
  const number = (label: string, value: number | null, onValue: (value: number | null) => void, placeholder?: string) => (
    <label className="flex flex-col gap-0.5 text-xs">
      <span className="text-text-muted">{label}</span>
      <input
        type="number"
        min={label === "Rows with names" ? 0 : 1}
        max={label === "Rows with names" ? 5 : layout.row_count}
        placeholder={placeholder}
        className="h-7 w-24 rounded-md border border-border bg-surface px-2 text-text"
        value={value ?? ""}
        onChange={(e) => onValue(e.target.value === "" ? null : Math.max(0, Math.trunc(Number(e.target.value))))}
      />
    </label>
  );

  return (
    <section aria-label="Tables in the file" className="flex flex-col gap-3 rounded-md border border-border bg-surface-raised p-3">
      <p>
        {layout.tables.length === 0
          ? "Datara found no table. Select its cells."
          : `Datara found ${layout.tables.length === 1 ? "a table" : `${layout.tables.length} tables`} in this file.`}{" "}
        {outside > 0 && `The selected table leaves out ${outside.toLocaleString("en")} ${outside === 1 ? "row" : "rows"} above and below it.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {tables.list.map((table, index) => (
          <span
            key={index}
            className={cn("flex items-center gap-2 rounded-md border px-2 py-1", index === tables.active ? "border-accent bg-accent-soft" : "border-border bg-surface")}
          >
            <input
              type="checkbox"
              className="accent-accent"
              aria-label={`Import table ${index + 1}`}
              checked={table.on}
              onChange={(e) => onChange({ active: index, list: tables.list.map((t, i) => (i === index ? { ...t, on: e.target.checked } : t)) })}
            />
            <button type="button" aria-pressed={index === tables.active} onClick={() => onChange({ ...tables, active: index })}>
              Table {index + 1} <span className="text-text-muted">{areaName(table.area, layout)}</span>
            </button>
          </span>
        ))}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            const all: Area = { first_row: 1, last_row: null, first_column: 1, last_column: null, header_rows: 1 };
            onChange({ active: tables.list.length, list: [...tables.list, { area: all, on: true }] });
          }}
        >
          Add a table
        </Button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {number("First row", area.first_row, (n) => edit({ first_row: Math.max(1, n ?? 1) }))}
        {number("Last row", area.last_row, (last_row) => edit({ last_row: last_row === 0 ? null : last_row }), "End")}
        <Select label="First column" compact value={String(area.first_column)} onChange={(v) => edit({ first_column: Number(v) })}>
          {columns.map((c) => (
            <option key={c} value={c}>
              {columnName(c)}
            </option>
          ))}
        </Select>
        <Select label="Last column" compact value={String(area.last_column ?? "")} onChange={(v) => edit({ last_column: v === "" ? null : Number(v) })}>
          <option value="">End</option>
          {columns.map((c) => (
            <option key={c} value={c}>
              {columnName(c)}
            </option>
          ))}
        </Select>
        {number("Rows with names", area.header_rows, (n) => edit({ header_rows: Math.min(5, n ?? 0) }))}
        <p className="text-xs text-text-muted">You can also drag the mouse over the cells of the table.</p>
      </div>
      <div className="max-h-56 overflow-auto rounded-md border border-border bg-surface" onMouseUp={() => setStart(null)} onMouseLeave={() => setStart(null)}>
        <table className="border-collapse text-left text-xs select-none">
          <caption className="sr-only">The first {layout.rows.length} rows of the file as they are</caption>
          <thead className="sticky top-0 bg-surface-raised">
            <tr>
              <th aria-label="Row" className="w-10" />
              {columns.map((c) => (
                <th key={c} scope="col" className="border-l border-border px-2 py-1 text-center font-medium text-text-muted">
                  {columnName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {layout.rows.map((cells, index) => {
              const row = index + 1;
              return (
                <tr key={row} className="border-t border-border">
                  <th scope="row" className="sticky left-0 bg-surface-raised px-2 text-right font-normal text-text-muted">
                    {row}
                  </th>
                  {cells.map((cell, i) => {
                    const column = i + 1;
                    const used = inside(row, column);
                    const name = used && row < area.first_row + area.header_rows;
                    return (
                      <td
                        key={column}
                        data-table={used || undefined}
                        className={cn(
                          "h-6 max-w-52 min-w-14 cursor-cell truncate border-l border-border px-2 whitespace-nowrap",
                          used ? "bg-accent-soft" : "text-text-muted",
                          name && "font-semibold",
                        )}
                        onMouseDown={(e) => {
                          if (e.button !== 0) return;
                          setStart({ row, column });
                        }}
                        onMouseEnter={() => dragTo(row, column)}
                      >
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
