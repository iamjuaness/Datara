import { Check, FlaskConical, Lightbulb, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Button, Card, Select } from "../../components/ui";
import type { ReportDoc } from "../report/doc";
import { addCharts } from "../report/edit";
import { useFacts } from "../report/facts";
import { VISUAL_NAMES } from "../report/fields";
import { valueKey, valuesOf, valueText, withMeasures } from "../report/quickReport";
import { VisualBody } from "../report/VisualBody";
import { useWorkspace, WorkspaceContext } from "../workspace/context";
import { recommendCharts, type Recommendation } from "./charts";
import { openCorrections } from "./cleaning";
import { goalsOf } from "../models/goals";
import { rolesOf } from "../analyze/roles";
import type { TableProfile } from "./useProfiles";

/** `true` if the report has a chart of this kind with these fields. */
function isIn(report: ReportDoc, { visual }: Recommendation): boolean {
  const wells = JSON.stringify(visual.wells);
  return report.pages.some((p) => p.visuals.some((v) => v.kind === visual.kind && JSON.stringify(v.wells) === wells));
}

/** The charts that Datara recommends for a table, with the real data, the question and the reason. */
export function ExploreStep({ profiles, onClean }: { profiles: Record<string, TableProfile>; onClean: () => void }) {
  const workspace = useWorkspace();
  const { project, tables, tableId, selectTable, model, report } = workspace;
  const table = tables.find((t) => t.id === tableId) ?? tables[0];
  const facts = useFacts(table);
  const [key, setKey] = useState("");

  if (facts.error) {
    return (
      <p role="alert" className="text-danger-text">
        {facts.error.message}
      </p>
    );
  }
  if (!facts.data) {
    return (
      <p role="status" className="text-text-muted">
        Datara reads the columns…
      </p>
    );
  }
  const values = valuesOf(table, facts.data);
  const value = values.find((v) => valueKey(v) === key) ?? values[0];
  const profile = profiles[table.id]?.profile ?? null;
  const faults = profile ? openCorrections(table.id, profile, workspace.lab.doc.dismissed).filter((c) => c.recommended).length : 0;
  const list = recommendCharts(table, facts.data, profile, model.doc, value);
  const rest = list.filter((r) => !isIn(report.doc, r));
  const add = (chosen: Recommendation[]) => {
    const measures = chosen.flatMap((r) => r.measures);
    if (measures.length > 0) model.change((doc) => withMeasures(doc, measures));
    report.change((doc) =>
      addCharts(
        doc,
        chosen.map((r) => r.visual),
      ),
    );
  };
  // A preview needs the measures of the charts that are not in the model yet.
  const preview = { ...workspace, model: { ...model, doc: withMeasures(model.doc, list.flatMap((r) => r.measures)) } };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        {tables.length > 1 && <Select label="Table" value={table.id} onChange={selectTable} options={Object.fromEntries(tables.map((t) => [t.id, t.name]))} />}
        <Select label="What do you want to explain?" value={valueKey(value)} onChange={setKey} options={Object.fromEntries(values.map((v) => [valueKey(v), valueText(v)]))} />
        <Button className="ml-auto" disabled={rest.length === 0} onClick={() => add(rest)}>
          <Plus size={16} aria-hidden />
          {rest.length === 0 ? "All charts are in the report" : `Add ${rest.length === list.length ? "all" : "the other"} ${rest.length} charts to the report`}
        </Button>
      </div>
      {faults > 0 && (
        <p role="alert" className="flex items-center justify-between gap-3 rounded-md border border-danger px-4 py-2">
          {table.name} has {faults} recommended {faults === 1 ? "correction" : "corrections"}. Without {faults === 1 ? "it" : "them"}, these charts can be wrong.
          <Button size="sm" variant="secondary" onClick={onClean}>
            Clean the data
          </Button>
        </p>
      )}
      <WorkspaceContext value={preview}>
        <ul className="grid gap-4 xl:grid-cols-2">
          {list.map((r) => {
            const added = !rest.includes(r);
            return (
              <li key={r.id}>
                <Card title={r.question} description={r.reason} className="flex h-full flex-col">
                  <div className="flex h-60 min-h-0 flex-col">
                    <VisualBody visual={r.visual} filters={[]} />
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-xs text-text-muted">{VISUAL_NAMES[r.visual.kind]}</span>
                    <Button size="sm" variant="secondary" disabled={added} aria-label={`Add to the report: ${r.question}`} onClick={() => add([r])}>
                      {added ? <Check size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
                      {added ? "In the report" : "Add to the report"}
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      </WorkspaceContext>
      <Card title="Answer a question with tests" description="Datara proposes hypotheses about your columns, tests the ones that you select and tells you if a difference can be chance.">
        <Link to={`/projects/${project.id}/analyze?tool=research`} className="inline-flex items-center gap-2 text-accent-text hover:underline">
          <Lightbulb size={16} aria-hidden />
          Open the research
        </Link>
      </Card>
      <Card title="Go further with machine learning" description="Datara compares the models on this computer and tells you if you can use the best one.">
        <ul className="mb-3 flex flex-col gap-1">
          {goalsOf(rolesOf(table, facts.data)).map((goal) => (
            <li key={goal.title}>
              <strong className="font-medium">{goal.title}.</strong> <span className="text-text-muted">{goal.reason}</span>
            </li>
          ))}
        </ul>
        <Link to={`/projects/${project.id}/analyze?tool=models`} className="inline-flex items-center gap-2 text-accent-text hover:underline">
          <FlaskConical size={16} aria-hidden />
          Open machine learning
        </Link>
      </Card>
    </div>
  );
}
