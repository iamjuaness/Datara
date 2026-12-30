import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, CircleHelp, CircleMinus, FileText, Lightbulb, LoaderCircle, NotebookPen, Play, WandSparkles, X } from "lucide-react";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import { Button, Card, cn } from "../../components/ui";
import { Conclusions } from "../ai/AiBuilder";
import { QueryAnswer } from "../ai/AiAnalystCard";
import { conclusionsOf, doWork, personalColumns, stopWork } from "../ai/build";
import { ErrorText, INFO, ModelError, ModelSelect, ProviderPicker, useAiChoice } from "../ai/ModelPicker";
import type { Roles } from "../analyze/roles";
import { withFindings } from "../guide/findings";
import type { Table } from "../model/doc";
import { newId } from "../report/doc";
import { FINDINGS } from "../report/edit";
import { plain } from "../report/format";
import { AnalysisResult, findingText } from "../statistics/AnalysisResult";
import { useAnalyses, useDeleteAnalysis, useStatisticsStatus } from "../statistics/api";
import { correctedPValues } from "../statistics/questions";
import { useWorkspace } from "../workspace/context";
import { evidenceOf, ideasOf, methodOf, researchText, verdictOf, type Answered, type Idea } from "./ideas";
import { askIdeas, checkIdeas, INTRO, newResearch, runTest, type Research } from "./work";

/** The notebook that gets the code of the ideas. */
const NOTEBOOK = "Research";

/** Answers a question with hypotheses: Datara or a model proposes them, the user selects them, and Datara tests them (stage 22). */
export function ResearchCard({ table, roles, onOpenSql, onFinding }: { table: Table; roles: Roles; onOpenSql: (query: string) => void; onFinding: (title: string, text: string) => void }) {
  const { project, model, report, notebook, notify, research: all, setResearch } = useWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const choice = useAiChoice();
  const status = useStatisticsStatus().data;
  const list = useAnalyses(table.id).data;
  const remove = useDeleteAnalysis(table.id);
  const corrected = useMemo(() => correctedPValues(list ?? []), [list]);
  const research = all[table.id] ?? newResearch();
  const { phase, ideas, bad, skipped, done, conclusions } = research;
  const set = (update: (research: Research) => Research) => setResearch((r) => ({ ...r, [table.id]: update(r[table.id] ?? newResearch()) }));
  const question = model.doc.question.trim();
  const ask = { provider: choice.provider, model: choice.model, goal: question };
  const receiver = choice.provider === "ollama" ? "The model on this computer" : INFO[choice.provider].name;

  const waiting = ideas.filter((i) => !done[i.id]);
  // Python code runs only in the notebook, after the user reads it.
  const canRun = ({ check }: Idea) => check.kind === "sql" || (check.kind === "test" && status?.available !== false);
  const selected = waiting.filter((i) => canRun(i) && !skipped.includes(i.id));
  const answered: Answered[] = ideas.flatMap((idea) => {
    const analysis = list?.find((a) => a.id === done[idea.id]?.analysis);
    return analysis ? [{ idea, analysis, verdict: verdictOf(analysis, corrected.get(analysis.id)) }] : [];
  });
  const found = answered.filter((a) => a.verdict.found).length;

  const suggest = () =>
    void doWork(set, "Datara looks for ideas…", async () => {
      const next = await checkIdeas(client, ideasOf(roles, question), false, table, roles, ideas);
      if (next.ideas.length === 0) throw new Error(ideas.length > 0 ? "Datara has no more ideas for this question. Name a different column in the question." : "Datara found no columns to compare. Correct the types of the columns in the Data view first.");
      return { ideas: [...ideas, ...next.ideas] };
    });

  const askModel = () =>
    void doWork(set, "The model looks for ideas. A model on this computer can need some minutes…", async (change) => {
      const proposed = await askIdeas(client, ask, table, answered, bad);
      change({ phase: "Datara checks the ideas with the table…" });
      const next = await checkIdeas(client, proposed, true, table, roles, ideas);
      if (next.ideas.length + next.bad.length === 0) throw new Error("The model has no new ideas.");
      return { ideas: [...ideas, ...next.ideas], bad: next.bad };
    });

  const run = (some: Idea[]) =>
    void doWork(set, some.length === 1 ? "Datara checks the idea…" : `Datara checks ${some.length} ideas…`, async (change, signal) => {
      change({ conclusions: null });
      const finish = (id: string, answer: Research["done"][string]) => set((r) => ({ ...r, done: { ...r.done, [id]: answer } }));
      await Promise.all(
        some.map(async ({ id, check, hypothesis }) => {
          if (check.kind !== "test") return finish(id, {});
          try {
            finish(id, { analysis: await runTest(table.id, check.test, hypothesis, signal) });
          } catch (error) {
            if (!signal.aborted) finish(id, { error: (error as { message?: string }).message ?? "The test stopped." });
          }
        }),
      );
      return {};
    });

  const conclude = () =>
    void doWork(set, "The model reads the results…", async () => {
      const evidence = evidenceOf(answered, await personalColumns(client, [table]), table.id);
      if (evidence.length === 0) throw new Error("All the results have columns with personal data, so Datara sent nothing to the model.");
      return { conclusions: await conclusionsOf({ ...ask, projectId: project.id }, evidence, INTRO) };
    });

  /** The idea goes back to the list of the ideas that did not run. */
  const reset = (id: string) => set((r) => ({ ...r, conclusions: null, done: Object.fromEntries(Object.entries(r.done).filter(([key]) => key !== id)) }));

  function openNotebook({ hypothesis }: Idea, code: string) {
    notebook.change((doc) => {
      const cells = [
        { id: newId(), kind: "text" as const, source: `### ${hypothesis}`, variable: "result" },
        { id: newId(), kind: "python" as const, source: code, variable: "result" },
      ];
      const own = doc.notebooks.find((n) => n.name === NOTEBOOK);
      return { ...doc, notebooks: own ? doc.notebooks.map((n) => (n === own ? { ...n, cells: [...n.cells, ...cells] } : n)) : [{ id: newId(), name: NOTEBOOK, cells }, ...doc.notebooks] };
    });
    notify({ kind: "info", text: `Datara added the code to the notebook ${NOTEBOOK} and did not run it. A model wrote it, so read it first: it runs with your permissions.` });
    void navigate(`/projects/${project.id}/notebook`);
  }

  function addToReport() {
    const good = (conclusions?.conclusions ?? []).filter((c) => !c.problem).map(({ title, text }) => ({ title, text }));
    const next = conclusions?.nextSteps.length ? [{ title: "Next steps", text: conclusions.nextSteps.map((s) => `• ${s}`).join("\n") }] : [];
    report.change((doc) => withFindings(doc, [{ title: `Research: ${question || table.name}`, text: researchText(answered, table.name, corrected.size) }, ...good, ...next]));
    notify({ kind: "info", text: `Datara added the research to the page ${FINDINGS} of the report.` });
  }

  return (
    <div className="flex flex-col gap-4">
      <Card title="Research" description="Write a question. Datara proposes hypotheses, you select them, and Datara tests them on this computer. Nothing runs before you select it.">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">What do you want to know about {table.name}?</span>
            <textarea
              rows={2}
              className="rounded-md border border-border bg-bg px-3 py-2"
              placeholder="For example: what changes the price? Use the names of the columns."
              value={model.doc.question}
              onChange={(e) => model.change((d) => ({ ...d, question: e.target.value }), "question")}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={phase !== null} onClick={suggest}>
              <Lightbulb size={16} aria-hidden />
              Propose ideas
            </Button>
            {phase && (
              <>
                <p role="status" className="flex items-center gap-2 text-text-muted">
                  <LoaderCircle size={14} aria-hidden className="animate-spin" />
                  {phase}
                </p>
                <Button size="sm" variant="ghost" onClick={() => stopWork(set, research)}>
                  Stop
                </Button>
              </>
            )}
          </div>
          {research.error && <ErrorText message={research.error} />}
          <details>
            <summary className="cursor-pointer text-accent-text">Ask an AI model for more ideas (optional)</summary>
            <div className="mt-3 flex flex-col gap-3">
              <ProviderPicker choice={choice} />
              {choice.ready && <ModelSelect choice={choice} />}
              {choice.ready && <ModelError choice={choice} />}
              <p className="text-xs text-text-muted">
                {receiver} receives your question, the names and types of the columns, their statistics and frequent values, and the results of the tests below. It does not receive the rows, the results of the SQL queries, or the values of a column with personal data.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" disabled={phase !== null || question === "" || choice.model === ""} onClick={askModel}>
                  <WandSparkles size={16} aria-hidden />
                  {bad.length > 0 ? "Ask for corrected ideas" : answered.length > 0 ? "Ask for ideas from the results" : "Ask the model for ideas"}
                </Button>
                {question === "" && <span className="text-text-muted">Write a question first.</span>}
              </div>
            </div>
          </details>
        </div>
      </Card>

      {(waiting.length > 0 || bad.length > 0) && (
        <Card title="Ideas" description="Remove the check mark of an idea that does not help. Each test keeps its hypothesis before the result.">
          {status?.available === false && <p role="status" className="mb-3 text-text-muted">{status.message}</p>}
          <ul aria-label="Ideas" className="divide-y divide-border">
            {waiting.map((idea) => (
              <li key={idea.id} className="flex items-start gap-3 py-2">
                {idea.check.kind === "python" ? (
                  <NotebookPen size={16} aria-hidden className="mt-0.5 shrink-0 text-text-muted" />
                ) : (
                  <input
                    type="checkbox"
                    className="mt-1"
                    aria-label={idea.hypothesis}
                    disabled={phase !== null || !canRun(idea)}
                    checked={selected.includes(idea)}
                    onChange={(e) => set((r) => ({ ...r, skipped: e.target.checked ? r.skipped.filter((id) => id !== idea.id) : [...r.skipped, idea.id] }))}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p>{idea.hypothesis}</p>
                  <p className="text-xs text-text-muted">{[methodOf(idea), idea.byModel ? "Idea of the AI" : "", idea.reason].filter(Boolean).join(" · ")}</p>
                  {idea.check.kind !== "test" && (
                    <details>
                      <summary className="cursor-pointer text-xs text-accent-text">See the code</summary>
                      <pre className="mt-1 rounded bg-surface-raised p-2 font-mono text-xs whitespace-pre-wrap">{idea.check.kind === "sql" ? idea.check.query : idea.check.code}</pre>
                    </details>
                  )}
                </div>
                {idea.check.kind === "python" && (
                  <Button size="sm" variant="secondary" onClick={() => idea.check.kind === "python" && openNotebook(idea, idea.check.code)}>
                    Open in the notebook
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={phase !== null} aria-label={`Remove the idea: ${idea.hypothesis}`} onClick={() => set((r) => ({ ...r, ideas: r.ideas.filter((i) => i.id !== idea.id) }))}>
                  <X size={14} aria-hidden />
                </Button>
              </li>
            ))}
            {bad.map(({ idea, problem }, i) => (
              <li key={i} className="flex items-start gap-3 py-2 text-text-muted">
                <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p>Left out: {idea.hypothesis}</p>
                  <p className="text-xs">{problem}</p>
                </div>
              </li>
            ))}
          </ul>
          {waiting.some(canRun) && (
            <Button className="mt-3" disabled={phase !== null || selected.length === 0} onClick={() => run(selected)}>
              <Play size={16} aria-hidden />
              {selected.length === 1 ? "Check 1 idea" : `Check ${selected.length} ideas`}
            </Button>
          )}
        </Card>
      )}

      {waiting.length < ideas.length && (
        <Card
          title="Results"
          description={answered.length > 0 ? `Datara found a relation in ${found} of ${answered.length} ${answered.length === 1 ? "hypothesis" : "hypotheses"}. A relation is not a cause. Its direction can be the opposite of the hypothesis, so read each result.` : undefined}
        >
          <ul aria-label="Results" className="flex flex-col gap-3">
            {ideas
              .filter((i) => done[i.id])
              .map((idea) => {
                const answer = answered.find((a) => a.idea === idea);
                return (
                  <li key={idea.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
                    <p className="font-medium">{idea.hypothesis}</p>
                    {idea.check.kind === "sql" && <QueryAnswer datasetId={table.id} versionId={null} steps={[]} sql={idea.check.query} title={idea.hypothesis} answer="" onOpenSql={onOpenSql} onFinding={onFinding} />}
                    {done[idea.id].error && <ErrorText message={`Datara could not test it. ${done[idea.id].error}`} />}
                    {/* The user can delete the analysis in Statistics. */}
                    {(done[idea.id].error || idea.check.kind === "sql" || (list && !answer)) && phase === null && (
                      <div>
                        <Button size="sm" variant="ghost" onClick={() => reset(idea.id)}>
                          Put it back in the ideas
                        </Button>
                      </div>
                    )}
                    {answer && (
                      <>
                        <VerdictLine {...answer} />
                        <details>
                          <summary className="cursor-pointer text-accent-text">See the complete result</summary>
                          <ul className="mt-2">
                            <AnalysisResult
                              analysis={answer.analysis}
                              corrected={corrected.get(answer.analysis.id)}
                              tests={corrected.size}
                              onAgain={() => run([idea])}
                              onDelete={() => {
                                reset(idea.id);
                                remove.mutate(answer.analysis.id);
                              }}
                              onFinding={() => onFinding(answer.analysis.title, findingText(answer.analysis))}
                            />
                          </ul>
                        </details>
                      </>
                    )}
                  </li>
                );
              })}
          </ul>
          {answered.length > 0 && (
            <div className="mt-4 flex flex-col gap-4">
              {conclusions && (
                <Conclusions
                  list={conclusions.conclusions}
                  source={({ title, facts }) => (
                    <p className="text-text-muted">
                      Source: {title} {facts[0]}
                    </p>
                  )}
                />
              )}
              {conclusions && conclusions.nextSteps.length > 0 && (
                <section aria-label="Next steps">
                  <h3 className="font-medium">Next steps</h3>
                  <ul className="list-disc pl-5">
                    {conclusions.nextSteps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ul>
                </section>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button disabled={phase !== null} onClick={addToReport}>
                  <FileText size={16} aria-hidden />
                  Add all to the report
                </Button>
                {choice.ready && (
                  <Button variant="secondary" disabled={phase !== null || question === "" || choice.model === ""} onClick={conclude}>
                    <WandSparkles size={16} aria-hidden />
                    Write the conclusions with AI
                  </Button>
                )}
              </div>
              {choice.ready && <p className="text-xs text-text-muted">{receiver} receives the results of these tests and writes the conclusions. Datara looks for each number of the text in the results.</p>}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function VerdictLine({ analysis, verdict }: Answered) {
  const Icon = verdict.found === null ? CircleHelp : verdict.found ? CircleCheck : CircleMinus;
  return (
    <div className="flex gap-2">
      <Icon size={18} aria-hidden className={cn("mt-0.5 shrink-0", verdict.found ? "text-success" : "text-text-muted")} />
      <div>
        <p>
          <span className="font-medium">{verdict.label}. </span>
          {plain(analysis.result.conclusion)}
        </p>
        {verdict.text && <p className="text-xs text-text-muted">{verdict.text}</p>}
      </div>
    </div>
  );
}
