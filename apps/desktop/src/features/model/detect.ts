import { isNumberType } from "../report/query";
import type { ModelDoc, Relationship, Table } from "./doc";

type Pair = Omit<Relationship, "id">;

/** Answers questions about the data. The engine gives the answers, and a test gives fixed answers. */
export type Facts = {
  /** `true` if each row has a different value. */
  isUnique: (dataset: string, column: string) => Promise<boolean>;
  /** The part of the rows of `from` that have a row in `to`, from 0 to 1. */
  matches: (pair: Pair) => Promise<number>;
};

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const singular = (name: string) => plain(name).replace(/(es|s)$/, "");
const isKeyName = (name: string) => /(id|code|key|sku|codigo|clave)$/.test(plain(name));

/** The column pairs of two tables that can be a relationship, the best pair first. */
export function candidates(a: Table, b: Table): Pair[] {
  const pairs: { pair: Pair; score: number }[] = [];
  for (const x of a.columns) {
    for (const y of b.columns) {
      const numbers = [x, y].map((c) => isNumberType(c.data_type));
      const decimals = [x, y].some((c) => /^(Float|Decimal|Boolean)/.test(c.data_type));
      if (numbers[0] !== numbers[1] || decimals) continue;
      const [p, q] = [plain(x.name), plain(y.name)];
      // `customer_id` in Orders and `id` in Customers.
      const toKey = (key: string, id: string, table: Table) => id === "id" && key === `${singular(table.name)}id`;
      const score = toKey(p, q, b) || toKey(q, p, a) ? 3 : p !== q || p === "id" ? 0 : isKeyName(p) ? 2 : 1;
      if (score > 0) pairs.push({ pair: { from: a.id, fromColumn: x.name, to: b.id, toColumn: y.name }, score });
    }
  }
  return pairs.sort((m, n) => n.score - m.score).map((p) => p.pair);
}

/** Puts the many side first. The result is `null` if no column has unique values. */
export async function direct(pair: Pair, facts: Facts): Promise<Pair | null> {
  if (await facts.isUnique(pair.to, pair.toColumn)) return pair;
  if (await facts.isUnique(pair.from, pair.fromColumn)) {
    return { from: pair.to, fromColumn: pair.toColumn, to: pair.from, toColumn: pair.fromColumn };
  }
  return null;
}

function connected(relationships: Pair[], a: string, b: string): boolean {
  const seen = new Set([a]);
  const queue = [a];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const r of relationships) {
      const other = r.from === id ? r.to : r.to === id ? r.from : null;
      if (other !== null && !seen.has(other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  return seen.has(b);
}

/**
 * Finds the relationships between tables that have none (spec 11.20). With `only`, it checks only the
 * pairs with one of these tables.
 */
export async function detect(tables: Table[], model: ModelDoc, facts: Facts, only?: string[]): Promise<Pair[]> {
  const found: Pair[] = [];
  for (const [i, a] of tables.entries()) {
    for (const b of tables.slice(i + 1)) {
      if (only && !only.includes(a.id) && !only.includes(b.id)) continue;
      // Two paths between two tables make the joins ambiguous.
      if (connected([...model.relationships, ...found], a.id, b.id)) continue;
      for (const candidate of candidates(a, b)) {
        const pair = await direct(candidate, facts);
        if (pair && (await facts.matches(pair)) >= 0.5) {
          found.push(pair);
          break;
        }
      }
    }
  }
  return found;
}
