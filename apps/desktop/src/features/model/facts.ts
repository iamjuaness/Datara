import type { QueryClient } from "@tanstack/react-query";
import { fetchRows } from "../report/engine";
import type { Facts } from "./detect";

/** Asks the engine about keys, for the relationships. */
export function engineFacts(client: QueryClient): Facts {
  return {
    isUnique: async (dataset, column) => {
      const { rows } = await fetchRows(client, dataset, [
        {
          op: "aggregate",
          by: [],
          aggregations: [
            { function: "count", column: null },
            { function: "distinct", column },
          ],
        },
      ]);
      return rows[0]?.[0] === rows[0]?.[1];
    },
    matches: async ({ from, fromColumn, to, toColumn }) => {
      const count = { op: "aggregate" as const, by: [], aggregations: [{ function: "count" as const, column: null }] };
      const join = {
        op: "join" as const,
        dataset_id: to,
        version_id: null,
        how: "inner" as const,
        on: [{ left: fromColumn, right: toColumn }],
      };
      const [all, matched] = await Promise.all([
        fetchRows(client, from, [count]),
        fetchRows(client, from, [join, count]),
      ]);
      return Number(matched.rows[0]?.[0] ?? 0) / Math.max(1, Number(all.rows[0]?.[0] ?? 0));
    },
  };
}
