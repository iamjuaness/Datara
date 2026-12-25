import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ModelDoc, Table } from "../model/doc";
import { useWorkspace } from "../workspace/context";
import { fetchRows } from "./engine";
import type { TableFacts } from "./quickReport";

/** Asks the engine for the facts of a table and of the tables that its rows point to. */
export async function readFacts(client: QueryClient, table: Table, tables: Table[], model: ModelDoc): Promise<TableFacts> {
  const near = model.relationships.filter((r) => r.from === table.id).map((r) => r.to);
  const parts = await Promise.all(
    tables
      .filter((t) => t.id === table.id || near.includes(t.id))
      .map(async (t) => {
        const aggregations = t.columns.flatMap(({ name }) => (["distinct", "min", "max"] as const).map((fn) => ({ function: fn, column: name })));
        const { rows } = await fetchRows(client, t.id, [{ op: "aggregate", by: [], aggregations: [{ function: "count", column: null }, ...aggregations] }]);
        const cells = rows[0] ?? [];
        const columns = t.columns.map((c, i) => ({ dataset: t.id, name: c.name, type: c.data_type, distinct: Number(cells[1 + i * 3] ?? 0), min: cells[2 + i * 3] ?? null, max: cells[3 + i * 3] ?? null }));
        return { id: t.id, rows: Number(cells[0] ?? 0), columns };
      }),
  );
  // The columns of the table come before the columns of the other tables.
  parts.sort((a, b) => Number(b.id === table.id) - Number(a.id === table.id));
  return { rows: parts[0]?.rows ?? 0, columns: parts.flatMap((p) => p.columns) };
}

/** The facts of a table and of the tables that its rows point to. */
export function useFacts(table: Table | undefined) {
  const { tables, model } = useWorkspace();
  const client = useQueryClient();
  return useQuery({
    queryKey: ["datasets", table?.id, "facts", model.doc.relationships],
    queryFn: () => (table ? readFacts(client, table, tables, model.doc) : null),
    enabled: table !== undefined,
    retry: false,
  });
}
