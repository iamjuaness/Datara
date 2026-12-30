import { useNavigate } from "react-router";
import { Button, Card } from "../../components/ui";
import { useVersions, type Step } from "../datasets/api";
import { lineage } from "../datasets/lineage";
import type { Relationship } from "../model/doc";
import { useRows } from "../report/engine";
import { useWorkspace } from "../workspace/context";

/** The number of values that the engine compares, and the number that the view shows. */
const [MAX_KEYS, MAX_SHOWN] = [5000, 8];

/** The same text for two spellings, like the step `unify`. */
const spelling = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Pairs each value without a match with the value of the other table that has another spelling. */
export function respell(missing: string[], known: string[]): Map<string, string> {
  const forms = new Map(known.map((k) => [spelling(k), k]));
  return new Map(missing.flatMap((m) => (forms.has(spelling(m)) ? [[m, forms.get(spelling(m)) ?? m] as const] : [])));
}

/** The relationships between the tables, and the rows that they lose. */
export function ConnectStep() {
  const { tables, model, project } = useWorkspace();
  const navigate = useNavigate();
  const { relationships } = model.doc;
  return (
    <Card>
      {tables.length < 2 ? (
        <p>You have one table, so there is nothing to connect.</p>
      ) : relationships.length === 0 ? (
        <p>Datara found no equal keys. If two tables have the same key, connect them in the Relationships view.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {relationships.map((r) => (
            <Link key={r.id} relationship={r} />
          ))}
        </ul>
      )}
      <Button variant="secondary" className="mt-4" onClick={() => void navigate(`/projects/${project.id}/model`)}>
        Open the Relationships view
      </Button>
    </Card>
  );
}

function Link({ relationship: { from, fromColumn, to, toColumn } }: { relationship: Relationship }) {
  const { tables, datasets, drafts, applyDraft, applying } = useWorkspace();
  const name = (id: string) => tables.find((t) => t.id === id)?.name ?? id;
  const versions = useVersions(from);
  const line = versions.data && lineage(versions.data);
  const prefix = "other.";
  const keys = useRows(from, [
    { op: "join", dataset_id: to, version_id: null, how: "left", on: [{ left: fromColumn, right: toColumn }], prefix },
    { op: "filter", column: `${prefix}${toColumn}`, condition: "is_null" },
    { op: "aggregate", by: [fromColumn], aggregations: [{ function: "count", column: null }] },
    { op: "sort", column: "count", descending: true },
  ], MAX_KEYS);
  const known = useRows(to, [{ op: "select", columns: [toColumn] }], MAX_KEYS);
  const missing = (keys.data?.rows ?? []).map(([value, count]) => ({ value, count: Number(count) }));
  const rows = missing.reduce((sum, m) => sum + m.count, 0);
  const total = datasets.find((d) => d.id === from)?.row_count ?? 0;
  const fixes = respell(missing.flatMap((m) => m.value ?? []), (known.data?.rows ?? []).flatMap(([v]) => v ?? []));
  const steps = [...fixes].map(([value, correct]): Step => ({ op: "replace", column: fromColumn, from: value, to: correct }));
  const busy = applying.includes(from);
  return (
    <li className="py-3">
      <p>
        Many rows of <span className="font-medium">{name(from)}</span> have one row of <span className="font-medium">{name(to)}</span>: {fromColumn} = {toColumn}
      </p>
      {keys.error && (
        <p role="alert" className="text-danger-text">
          {keys.error.message}
        </p>
      )}
      {keys.data && rows === 0 && <p className="text-text-muted">All rows have a match.</p>}
      {rows > 0 && (
        <div role="alert" className="mt-2 rounded-md border border-border p-3">
          <p>
            {rows.toLocaleString("en")} of {total.toLocaleString("en")} rows have no match, so a chart with the two tables shows them as blank.
          </p>
          <p className="text-text-muted">
            Values without a match:{" "}
            {missing
              .slice(0, MAX_SHOWN)
              .map((m) => `${m.value ?? "(blank)"} (${m.count.toLocaleString("en")})`)
              .join(", ")}
            {missing.length > MAX_SHOWN && ` and ${missing.length - MAX_SHOWN} more`}
          </p>
          {steps.length > 0 && line && (
            <Button size="sm" className="mt-2" disabled={busy} onClick={() => void applyDraft(from, line.base.id, [...(drafts[from] ?? line.steps), ...steps])}>
              {busy
                ? "Datara corrects the table…"
                : `Write ${[...fixes]
                    .slice(0, 3)
                    .map(([value, correct]) => `${value} as ${correct}`)
                    .join(", ")}${fixes.size > 3 ? ` and ${fixes.size - 3} more` : ""}`}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
