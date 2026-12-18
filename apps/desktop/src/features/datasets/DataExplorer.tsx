import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Card, TextField } from "../../components/ui";
import { useDatasetPage, type DatasetDetail, type PageRequest, type Step, type Version } from "./api";

const PAGE_SIZES = [25, 50, 100];

/**
 * Shows one page of a dataset version with sort, text search and paging (spec 11.6).
 * With no `version`, it shows the current version. With `steps`, it shows the result of the recipe.
 */
export function DataExplorer({
  dataset,
  version,
  steps = [],
  onColumns,
}: {
  dataset: DatasetDetail;
  version?: Version;
  steps?: Step[];
  /** Receives the column names of each page, after the steps. */
  onColumns?: (columns: string[]) => void;
}) {
  const [request, setRequest] = useState<PageRequest>({
    offset: 0,
    limit: 50,
    sortColumn: null,
    sortDescending: false,
    search: null,
    versionId: version?.id ?? null,
  });
  const rowCount = version ? version.row_count : dataset.row_count;
  const versionNumber = version?.version_number ?? dataset.version_number;
  const [searchText, setSearchText] = useState("");
  const page = useDatasetPage(dataset.id, { ...request, steps });
  const columnNames = page.data?.columns.map((c) => c.name).join("\n");
  useEffect(() => {
    if (columnNames !== undefined) onColumns?.(columnNames ? columnNames.split("\n") : []);
  }, [columnNames, onColumns]);
  const total = page.data?.total_rows ?? 0;
  const shownColumns = page.data?.columns.length ?? 0;

  function search(event: FormEvent) {
    event.preventDefault();
    setRequest({ ...request, offset: 0, search: searchText.trim() || null });
  }

  // Each click goes through ascending, descending, then the file order.
  function sortBy(column: string) {
    const next =
      request.sortColumn !== column
        ? { sortColumn: column, sortDescending: false }
        : request.sortDescending
          ? { sortColumn: null, sortDescending: false }
          : { sortColumn: column, sortDescending: true };
    setRequest({ ...request, ...next, offset: 0 });
  }

  return (
    <Card
      title="Data"
      description={
        steps.length
          ? `Preview of version ${versionNumber} with ${steps.length} recipe ${steps.length === 1 ? "step" : "steps"}`
          : `Version ${versionNumber} · ${rowCount?.toLocaleString() ?? "?"} ${rowCount === 1 ? "row" : "rows"}`
      }
    >
      <div className="flex flex-col gap-3">
        <form onSubmit={search} className="flex items-end gap-2" role="search">
          <div className="w-72">
            <TextField label="Search" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
          </div>
          <Button type="submit" variant="secondary">
            <Search size={14} aria-hidden />
            Search
          </Button>
        </form>

        {page.isError && (
          <p role="alert" className="text-danger-text">
            {page.error.message}
          </p>
        )}
        {page.isPending && <p className="text-text-muted">Loading rows…</p>}
        {page.data && (
          <>
            <div className="max-h-[32rem] overflow-auto rounded-md border border-border">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">Rows of {dataset.name}</caption>
                <thead className="sticky top-0 bg-surface-raised">
                  <tr>
                    {page.data.columns.map((column) => {
                      const sorted = request.sortColumn === column.name;
                      return (
                        <th
                          key={column.name}
                          scope="col"
                          aria-sort={sorted ? (request.sortDescending ? "descending" : "ascending") : "none"}
                          className="px-3 py-2 font-medium whitespace-nowrap"
                        >
                          <button
                            type="button"
                            onClick={() => sortBy(column.name)}
                            className="inline-flex items-center gap-1 hover:text-accent"
                          >
                            {column.name}{" "}
                            <span className="font-normal text-text-muted">{column.data_type}</span>
                            {sorted &&
                              (request.sortDescending ? (
                                <ArrowDown size={12} aria-hidden />
                              ) : (
                                <ArrowUp size={12} aria-hidden />
                              ))}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {page.data.rows.map((row, rowIndex) => (
                    <tr key={request.offset + rowIndex} className="border-t border-border">
                      {row.map((cell, cellIndex) => (
                        <td key={cellIndex} className="max-w-60 truncate px-3 py-1.5 whitespace-nowrap">
                          {cell ?? <span className="text-text-muted italic">null</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {page.data.rows.length === 0 && <p className="p-3 text-text-muted">No rows match the search.</p>}
            </div>

            {!version && !steps.length && shownColumns < dataset.column_count && (
              <p className="text-xs text-text-muted">
                Showing the first {shownColumns} of {dataset.column_count} columns.
              </p>
            )}
            <div className="flex items-center gap-3">
              <span className="text-text-muted">
                {total === 0
                  ? "0 rows"
                  : `Rows ${(request.offset + 1).toLocaleString()}–${Math.min(request.offset + request.limit, total).toLocaleString()} of ${total.toLocaleString()}`}
              </span>
              <label className="ml-auto flex items-center gap-2">
                <span className="text-text-muted">Rows per page</span>
                <select
                  className="h-8 rounded-md border border-border bg-bg px-2 text-text"
                  value={request.limit}
                  onChange={(e) => setRequest({ ...request, offset: 0, limit: Number(e.target.value) })}
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="secondary"
                size="sm"
                disabled={request.offset === 0}
                onClick={() => setRequest({ ...request, offset: Math.max(0, request.offset - request.limit) })}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={request.offset + request.limit >= total}
                onClick={() => setRequest({ ...request, offset: request.offset + request.limit })}
              >
                Next
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
