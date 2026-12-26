import type { DatasetDetail } from "../datasets/api";

export const NODE = { width: 220, height: 84, gapX: 90, gapY: 22, margin: 32 };

export type Node = {
  id: string;
  x: number;
  y: number;
  /** A file or a server. `null` for a table. */
  source: { name: string; type: string } | null;
};
export type Graph = { nodes: Node[]; edges: { from: string; to: string }[]; width: number; height: number };

/**
 * The places of the sources and the tables. The sources are in the first column, and each table is at the
 * right of the tables that it reads. `inputs` has the tables that each table reads.
 */
export function layout(datasets: Pick<DatasetDetail, "id" | "source">[], inputs: Record<string, string[]>): Graph {
  const known = new Set(datasets.map((d) => d.id));
  const readsOf = (id: string) => (inputs[id] ?? []).filter((other) => known.has(other) && other !== id);
  const depths = new Map<string, number>();
  // Two tables can read each other with a merge step. The path stops that loop.
  const depth = (id: string, path: string[] = []): number => {
    const saved = depths.get(id);
    if (saved) return saved;
    const found = 1 + Math.max(0, ...readsOf(id).filter((other) => !path.includes(other)).map((other) => depth(other, [...path, id])));
    if (path.length === 0) depths.set(id, found);
    return found;
  };

  const edges: Graph["edges"] = [];
  const columns: { id: string; source: Node["source"]; reads: string[] }[][] = [[]];
  // The oldest table is first, like the order of the work.
  for (const d of [...datasets].sort((a, b) => a.id.localeCompare(b.id))) {
    const reads = readsOf(d.id);
    if (d.source.source_type !== "derived") {
      const id = `${d.source.source_type} ${d.source.original_path ?? d.source.original_name}`;
      if (!columns[0].some((n) => n.id === id)) {
        columns[0].push({ id, source: { name: d.source.original_name, type: d.source.source_type }, reads: [] });
      }
      reads.unshift(id);
    }
    (columns[depth(d.id)] ??= []).push({ id: d.id, source: null, reads });
    edges.push(...reads.map((from) => ({ from, to: d.id })));
  }

  const nodes: Node[] = [];
  let x = NODE.margin;
  for (const column of columns.filter((c) => c?.length)) {
    const rows = column.map((n) => {
      const ys = nodes.filter((other) => n.reads.includes(other.id)).map((other) => other.y);
      return { ...n, wanted: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0 };
    });
    // A table near its inputs makes fewer crossed lines.
    rows.sort((a, b) => a.wanted - b.wanted);
    let free = NODE.margin;
    for (const { id, source, wanted } of rows) {
      const y = Math.max(free, wanted);
      nodes.push({ id, source, x, y });
      free = y + NODE.height + NODE.gapY;
    }
    x += NODE.width + NODE.gapX;
  }
  return {
    nodes,
    edges,
    width: x - NODE.gapX + NODE.margin,
    height: Math.max(0, ...nodes.map((n) => n.y + NODE.height)) + NODE.margin,
  };
}
