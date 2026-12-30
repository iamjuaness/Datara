import { useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert, ClipboardCheck, ChartColumn, WandSparkles, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Profile, Step } from "../datasets/api";
import { journalLines, suggestionKey, whyOf, type Suggestion } from "../suggestions/evidence";
import { SuggestionCard } from "../suggestions/SuggestionCard";
import { useDismiss } from "../suggestions/useDismiss";
import { useNavigate } from "react-router";
import { Button, Card } from "../../components/ui";
import { withFindings } from "../guide/findings";
import type { TableProfile } from "../guide/useProfiles";
import { VISUAL_NAMES } from "../report/fields";
import { withMeasures, withPages } from "../report/quickReport";
import { VisualBody } from "../report/VisualBody";
import { useWorkspace, WorkspaceContext } from "../workspace/context";
import { conclusionsOf, currentRecipes, doWork, engineOf, makePlan, resultsOf, stopWork, type AiResult, type Conclusion, type Made } from "./build";
import { ErrorText, INFO, ModelError, ModelSelect, ProviderPicker, useAiChoice } from "./ModelPicker";
import { arrange, chartsOf, checkPlan, errorsOf, without, type Checked, type CheckedPlan, type CheckedStep, type CheckedTable, type Project } from "./plan";
import type { AiPlan, PlanStep } from "./api";
import type { Evidence } from "./verify";

/** Makes the complete analysis with a model: it proposes, Datara calculates and checks, the user approves (spec 11.21). */
export function AiBuilder({ profiles, onCheck }: { profiles: Record<string, TableProfile>; onCheck: () => void }) {
  const workspace = useWorkspace();
  const { datasets, tables, model, report, drafts, applyDraft, aiWork, setAiWork } = workspace;
  const client = useQueryClient();
  const navigate = useNavigate();
  const choice = useAiChoice();
  const { phase, error, project, plan, result } = aiWork;
  const [write, setWrite] = useState(true);
  const goal = model.doc.question;
  const { dismissed, dismiss } = useDismiss();
  const errors = plan ? errorsOf(plan.checked).length : 0;
  const ask = { provider: choice.provider, model: choice.model, goal };
  const waiting = datasets.some((d) => !profiles[d.id]?.profile && !profiles[d.id]?.error);

  /** Makes a plan. With `earlier`, the model corrects the errors of that plan. */
  const start = (earlier: Made | null) =>
    void doWork(setAiWork, "Datara reads the tables…", async (change) => {
      const recipes = await currentRecipes(client, tables, drafts);
      const before: Project = { tables, recipes, model: model.doc, profiles: Object.fromEntries(datasets.map((d) => [d.id, profiles[d.id]?.profile ?? null])) };
      const made = await makePlan(client, ask, before, earlier, (phase) => change({ phase }));
      // A dismissed suggestion does not come back with the same data.
      const gone = made.checked.tables.flatMap((t) => t.items.filter((i) => i.value && dismissed.includes(suggestionKey(t.id, i.value, before.profiles[t.id] ?? null))));
      if (gone.length === 0) return { project: before, plan: made, result: null };
      const next = gone.reduce((p, i) => without(p, i.source), made.plan);
      return { project: before, plan: { plan: next, checked: await checkPlan(next, before, engineOf(client)) }, result: null };
    });

  const remove = (item: Checked<unknown>["source"]) => {
    if (plan) recheck(without(plan.plan, item));
  };

  /** The analyst changed the step of a suggestion. The plan keeps the step of the model too. */
  const replace = (item: CheckedStep, step: Step) => {
    if (!plan) return;
    const source = item.source as PlanStep;
    const changed = { ...source, step, proposed: source.proposed ?? item.value ?? undefined };
    recheck({ ...plan.plan, cleaning: plan.plan.cleaning.map((i) => (i === item.source ? changed : i)) });
  };

  const recheck = (next: AiPlan) => {
    if (!project) return;
    void doWork(setAiWork, "Datara runs the plan on the data…", async () => ({ plan: { plan: next, checked: await checkPlan(next, project, engineOf(client)) } }));
  };

  async function create({ checked }: { checked: CheckedPlan }, onPhase: (text: string) => void): Promise<AiResult> {
    const { after } = checked;
    for (const table of checked.tables.filter((t) => t.items.some((i) => i.value))) {
      const { versionId, steps } = after.recipes[table.id];
      onPhase(`Datara corrects ${table.name}…`);
      const profile = profiles[table.id]?.profile ?? null;
      const list = table.items.flatMap((i) => (i.value ? [suggestionOf(i)] : []));
      const origin = { why: list.map((s) => whyOf(s, profile)).join("\n"), detail: list.flatMap((s) => journalLines(s, profile)).join("\n") };
      if (!(await applyDraft(table.id, versionId, steps, origin))) throw new Error(`Datara could not correct ${table.name}. The report did not change.`);
    }
    const measures = checked.measures.flatMap((m) => m.value ?? []);
    const pages = checked.pages.flatMap((p) => {
      const charts = p.charts.flatMap((c) => c.value ?? []);
      return charts.length > 0 ? [arrange(p.name, p.filters, charts)] : [];
    });
    model.change((doc) => withMeasures(doc, measures));
    report.change((doc) => withPages(doc, pages));
    const names = pages.map((p) => p.name);
    if (!write) return { pages: names, conclusions: [], nextSteps: [], problem: null };
    // The dashboard is complete here, so an error of the model does not remove it.
    try {
      onPhase("The dashboard is in the report. The model reads its results…");
      const results = await resultsOf(client, chartsOf(checked), after.tables, after.model);
      const { conclusions, nextSteps } = await conclusionsOf({ ...ask, projectId: workspace.project.id }, results);
      const good = conclusions.filter((c) => !c.problem).map((c) => ({ title: c.title, text: c.source ? `${c.text}\nSource: ${c.source.title}` : c.text }));
      const next = nextSteps.length > 0 ? [{ title: "Next steps", text: nextSteps.map((s) => `• ${s}`).join("\n") }] : [];
      if (good.length + next.length > 0) report.change((doc) => withFindings(doc, [...good, ...next]));
      return { pages: names, conclusions, nextSteps, problem: null };
    } catch (e) {
      return { pages: names, conclusions: [], nextSteps: [], problem: (e as { message?: string }).message ?? "The model did not write the conclusions." };
    }
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <header className="flex items-start gap-3">
        <WandSparkles size={22} aria-hidden className="mt-0.5 shrink-0 text-accent-text" />
        <div>
          <h2 className="text-lg font-semibold">Let the AI make the analysis</h2>
          <p className="text-text-muted">The AI proposes how to clean the tables, which columns and measures to add, and which charts answer your question. Datara runs each item on your data and shows you the result. Nothing changes before you approve it.</p>
        </div>
      </header>
      <Card title="1. The question and the model">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">What must the dashboard answer?</span>
            <textarea
              rows={2}
              className="rounded-md border border-border bg-bg px-3 py-2"
              placeholder="For example: which products lose money, and do we reach 10,000 each month?"
              value={goal}
              onChange={(e) => model.change((d) => ({ ...d, question: e.target.value }), "question")}
            />
          </label>
          <ProviderPicker choice={choice} />
          {choice.ready && <ModelSelect choice={choice} />}
          {choice.ready && <ModelError choice={choice} />}
          <p className="text-xs text-text-muted">
            {choice.provider === "ollama" ? "The model on this computer receives" : `${INFO[choice.provider].name} receives`} the names and types of the columns, their statistics, their frequent values and your question. It does not receive the rows, or the values of a column with personal data.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={phase !== null || waiting || tables.length === 0 || goal.trim() === "" || choice.model === ""} onClick={() => start(null)}>
              <WandSparkles size={16} aria-hidden />
              {plan ? "Make another plan" : "Make a plan"}
            </Button>
            {phase && (
              <>
                <p role="status" className="text-text-muted">
                  {phase}
                </p>
                {phase.startsWith("The model") && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => stopWork(setAiWork, aiWork)}
                  >
                    Stop
                  </Button>
                )}
              </>
            )}
            {!phase && tables.length === 0 && <span className="text-text-muted">Get data first.</span>}
            {!phase && tables.length > 0 && goal.trim() === "" && <span className="text-text-muted">Write a question first.</span>}
            {!phase && waiting && <span className="text-text-muted">Datara reads the tables…</span>}
          </div>
          {error && <ErrorText message={error} />}
        </div>
      </Card>
      {plan && !result && (
        <WorkspaceContext value={{ ...workspace, tables: plan.checked.after.tables, recipes: plan.checked.after.recipes, model: { ...model, doc: plan.checked.after.model } }}>
          {errors > 0 && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface px-4 py-2">
              <span>
                {errors === 1 ? "1 item of the plan does" : `${errors} items of the plan do`} not work with your data. Datara leaves {errors === 1 ? "it" : "them"} out.
              </span>
              <Button size="sm" variant="secondary" disabled={phase !== null || choice.model === ""} onClick={() => start(plan)}>
                Ask the model to correct the plan
              </Button>
            </div>
          )}
          <Review
            checked={plan.checked}
            rows={Object.fromEntries(datasets.map((d) => [d.id, d.row_count]))}
            busy={phase !== null}
            onRemove={remove}
            corrections={(table) => {
              const profile: Profile | null = profiles[table.id]?.profile ?? null;
              const { versionId, steps } = plan.checked.after.recipes[table.id] ?? { versionId: null, steps: [] };
              const valid = table.items.filter((i) => i.value);
              // The last steps of the recipe are the steps of the plan.
              const start = steps.length - valid.length;
              return table.items.map((item, i) => {
                if (!item.value) {
                  return (
                    <li key={i} className="py-2">
                      <Failure item={item} />
                    </li>
                  );
                }
                const suggestion = suggestionOf(item);
                return (
                  <li key={i} className="flex py-2">
                    <SuggestionCard
                      suggestion={suggestion}
                      source={{ datasetId: table.id, versionId, steps: steps.slice(0, start + valid.indexOf(item)), name: table.name }}
                      profile={profile}
                      busy={phase !== null}
                      heading={
                        <p className="flex items-center gap-1 text-xs text-text-muted">
                          <Check size={14} aria-label="Datara ran it" className="shrink-0 text-accent-text" />
                          {item.rows?.toLocaleString("en")} rows after this step
                        </p>
                      }
                      onChange={(step) => replace(item, step)}
                      onDismiss={(reason) => {
                        dismiss(table.id, suggestion, profile, reason);
                        remove(item.source);
                      }}
                    />
                  </li>
                );
              });
            }}
          />
          <Card title="4. Create the dashboard" description="Datara adds the corrections as steps of the tables, and the pages to the report. You can change or undo each one.">
            <label className="mb-4 flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={write} onChange={(e) => setWrite(e.target.checked)} />
              <span>
                Write the conclusions too
                <span className="block text-xs text-text-muted">
                  {choice.provider === "ollama" ? "The model on this computer" : INFO[choice.provider].name} receives the groups and the values of the charts. Datara looks for each number of its text in the results.
                </span>
              </span>
            </label>
            <Button
              disabled={phase !== null || chartsOf(plan.checked).length === 0}
              onClick={() => void doWork(setAiWork, "Datara makes the dashboard…", async (change) => ({ result: await create(plan, (phase) => change({ phase })) }))}
            >
              <ChartColumn size={16} aria-hidden />
              Create the dashboard
            </Button>
          </Card>
        </WorkspaceContext>
      )}
      {result && (
        <Done result={result} onReport={() => void navigate(`/projects/${workspace.project.id}/report`)} onCheck={onCheck} />
      )}
    </div>
  );
}

/** A correction of the plan as a suggestion of the AI. */
function suggestionOf(item: CheckedStep): Suggestion {
  const step = item.value as Step;
  return { by: "ai", proposed: (item.source as PlanStep).proposed ?? step, reason: item.reason, step };
}

/** The plan with the result of the check of each item. */
function Review({ checked, rows, busy, onRemove, corrections }: { checked: CheckedPlan; rows: Record<string, number | null>; busy: boolean; onRemove: (item: Checked<unknown>["source"]) => void; corrections: (table: CheckedTable) => ReactNode }) {
  const changed = checked.tables.filter((t) => t.items.length > 0);
  const items = { busy, onRemove };
  return (
    <>
      <Card title="2. The data" description={checked.summary}>
        {changed.length === 0 && checked.measures.length === 0 && <p>The plan does not change the tables.</p>}
        {changed.map((table) => (
          <section key={table.id} aria-label={`Corrections of ${table.name}`} className="mb-4">
            <h3 className="font-medium">
              {table.name} {rows[table.id] != null && <span className="font-normal text-text-muted">· {rows[table.id]?.toLocaleString("en")} rows now</span>}
            </h3>
            <ul className="divide-y divide-border">{corrections(table)}</ul>
          </section>
        ))}
        {checked.measures.length > 0 && (
          <section aria-label="New measures">
            <h3 className="font-medium">New measures</h3>
            <ul className="divide-y divide-border">
              {checked.measures.map((item, i) => (
                <ItemRow key={i} item={item} {...items} note="" />
              ))}
            </ul>
          </section>
        )}
      </Card>
      <Card title="3. The charts" description="These charts use the corrected data.">
        {checked.pages.map((page, i) => (
          <section key={i} aria-label={`Page ${page.name}`} className="mb-4">
            <h3 className="mb-2 font-medium">
              Page {page.name}
              {page.filters.length > 0 && <span className="font-normal text-text-muted"> · filters: {page.filters.map((f) => f.field.column).join(", ")}</span>}
            </h3>
            <ul className="grid gap-3 lg:grid-cols-2">
              {page.charts.map((item, n) => (
                <li key={n} className="flex flex-col rounded-md border border-border p-3">
                  {item.value ? (
                    <>
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{item.text || VISUAL_NAMES[item.value.kind]}</p>
                          <p className="text-xs text-text-muted">{item.reason}</p>
                        </div>
                        <RemoveButton item={item} {...items} />
                      </div>
                      <div className="mt-2 flex h-52 min-h-0 flex-col">
                        <VisualBody visual={item.value} filters={item.value.filters} />
                      </div>
                    </>
                  ) : (
                    <Failure item={item} />
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Card>
    </>
  );
}

type ItemProps = { item: Checked<unknown>; busy: boolean; onRemove: (item: Checked<unknown>["source"]) => void };

function ItemRow({ item, note, ...props }: ItemProps & { note: string }) {
  if (!item.value) {
    return (
      <li className="py-2">
        <Failure item={item} />
      </li>
    );
  }
  return (
    <li className="flex items-start gap-3 py-2">
      <Check size={16} aria-label="Datara ran it" className="mt-0.5 shrink-0 text-accent-text" />
      <div className="min-w-0 flex-1">
        <p>{item.text}</p>
        <p className="text-xs text-text-muted">{[item.reason, note].filter(Boolean).join(" · ")}</p>
      </div>
      <RemoveButton item={item} {...props} />
    </li>
  );
}

function RemoveButton({ item, busy, onRemove }: ItemProps) {
  return (
    <Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove from the plan: ${item.text}`} onClick={() => onRemove(item.source)}>
      <X size={14} aria-hidden />
    </Button>
  );
}

/** An item that does not work with the data. The dashboard does not have it. */
function Failure({ item }: { item: Checked<unknown> }) {
  return (
    <div className="flex items-start gap-3 text-text-muted">
      <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
      <div className="min-w-0">
        <p>Left out: {item.text}</p>
        <p className="text-xs">{item.error}</p>
      </div>
    </div>
  );
}

/** The conclusions of a model: first the ones whose numbers are in the results, then the others with their cause. */
export function Conclusions<E extends Evidence>({ list, source }: { list: Conclusion<E>[]; source: (source: E) => ReactNode }) {
  const good = list.filter((c) => !c.problem);
  const bad = list.filter((c) => c.problem);
  return (
    <>
      {good.length > 0 && (
        <section aria-label="Verified conclusions">
          <h3 className="font-medium">Conclusions with verified numbers</h3>
          <p className="text-text-muted">Datara found each number in the results. A model can still explain a correct number in a wrong way, so compare each text with its source.</p>
          <ul className="mt-3 flex flex-col gap-3">
            {good.map((c, i) => (
              <li key={i} className="grid gap-4 rounded-md border border-border p-3 md:grid-cols-2">
                <div className="flex gap-3">
                  <Check size={16} aria-label="Verified" className="mt-0.5 shrink-0 text-accent-text" />
                  <div>
                    <p className="font-medium">{c.title}</p>
                    <p>{c.text}</p>
                  </div>
                </div>
                {c.source && source(c.source)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {bad.length > 0 && (
        <section aria-label="Conclusions left out">
          <h3 className="font-medium">Left out: Datara could not verify these conclusions</h3>
          <ul className="mt-2 flex flex-col gap-2 text-text-muted">
            {bad.map((c, i) => (
              <li key={i}>
                {c.title}. {c.text} <span className="text-danger-text">{c.problem}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Done({ result, onReport, onCheck }: { result: AiResult; onReport: () => void; onCheck: () => void }) {
  return (
    <Card title="The dashboard is ready" description={`Datara made the pages ${result.pages.join(", ")}.`}>
      <div className="flex flex-col gap-4">
        {result.problem && <ErrorText message={`The dashboard has no conclusions. ${result.problem}`} />}
        <Conclusions
          list={result.conclusions}
          source={({ title, visual }) => (
            <figure className="flex h-44 min-h-0 flex-col">
              <figcaption className="text-xs text-text-muted">Source: {title}</figcaption>
              <VisualBody visual={visual} filters={visual.filters} />
            </figure>
          )}
        />
        <div className="flex gap-2">
          <Button onClick={onReport}>
            <ChartColumn size={16} aria-hidden />
            Open the report
          </Button>
          <Button variant="secondary" onClick={onCheck}>
            <ClipboardCheck size={16} aria-hidden />
            Check the process
          </Button>
        </div>
      </div>
    </Card>
  );
}
