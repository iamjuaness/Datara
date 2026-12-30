import { useState, type FormEvent } from "react";
import { Button, Card, cn, Select, TextField } from "../../components/ui";
import { ColumnChecks, ColumnSelect } from "../analyze/columns";
import { taskOf, type Roles } from "../analyze/roles";
import type { Step } from "../datasets/api";
import { StartedJob, useStartedJob } from "../jobs/StartedJob";
import { formatMetric, plain } from "../report/format";
import { useStatisticsStatus } from "../statistics/api";
import { useCheckModel, useDeleteModel, useModels, usePredict, useTrainModel, type Model, type ModelMetric, type ModelSpec } from "./api";
import { designSpec, groupOf, problemOf, promoted, RECOMMENDED, type Design } from "./design";
import { Experiments } from "./Experiments";
import { candidateName, featuresOf, goalsOf, hasTarget, metricsOf, type ModelTask } from "./goals";
import { Leaks } from "./Leaks";
import { ModelItem } from "./ModelItem";
import { ModelLab } from "./ModelLab";
import { NotebookResults } from "./NotebookResults";

const TASKS: Record<ModelTask, string> = {
  regression: "Predict a number",
  classification: "Predict a class",
  survival: "Predict the risk of an event",
  segments: "Find segments",
  anomalies: "Find unusual rows",
};

const NAMES: Partial<Record<ModelTask, string>> = { survival: "Risk of the event", segments: "Segments", anomalies: "Unusual rows" };

const MAX_FEATURES = 1000;
const MAX_NAME = 120;

/**
 * Recommends what a model can do with the table, trains it and uses it (spec 11.15 and 11.22).
 * A prediction saves a new version. A `null` version is the current version.
 */
export function ModelsCard({
  projectId,
  datasetId,
  versionId,
  steps,
  roles,
  onFinding,
}: {
  projectId: string;
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  roles: Roles;
  /** Adds a result to the report. */
  onFinding: (title: string, text: string) => void;
}) {
  const columns = roles.all;
  const status = useStatisticsStatus();
  const models = useModels(projectId).data ?? [];
  const train = useTrainModel(projectId);
  const predict = usePredict(projectId);
  const check = useCheckModel(projectId);
  const remove = useDeleteModel(projectId);
  const { running, job } = useStartedJob(projectId, check.data ?? predict.data ?? train.data);
  // `null` is the suggestion of Datara.
  const [name, setName] = useState<string | null>(null);
  const [task, setTask] = useState<ModelTask | null>(null);
  const [design, setDesign] = useState<Design>(RECOMMENDED);
  const [target, setTarget] = useState<string | null>(null);
  const [event, setEvent] = useState<string | null>(null);
  const [metric, setMetric] = useState<ModelMetric | "">("");
  const [checked, setChecked] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const goals = goalsOf(roles);
  const chosenTask = task ?? goals[0]?.task ?? "regression";
  const predicts = hasTarget(chosenTask);
  const chosenTarget = predicts ? (target ?? goals[0]?.target ?? "") : "";
  const risk = chosenTask === "survival";
  const chosenEvent = risk ? (event ?? roles.pairs.find((c) => c !== chosenTarget) ?? "") : "";
  const group = predicts ? groupOf(design) : "";
  const { algorithm } = designSpec(design, chosenTask);
  // An option of another task does not fit this one.
  const chosenMetric = metric in metricsOf(chosenTask) ? metric : "";
  const canLearn = columns.filter((c) => c !== chosenTarget && c !== chosenEvent && c !== group);
  const chosenName = name ?? NAMES[chosenTask] ?? `Predict ${chosenTarget}`;
  // A segment can come from the target, so a model that learns from it has a false score.
  const segmented = models.some((m) => m.dataset_id === datasetId && m.spec.task === "segments");
  const features = checked ?? featuresOf(roles, chosenTask, chosenTarget, MAX_FEATURES).filter((c) => !segmented || c !== "segment");

  /** Only the job of the last action is on the screen. */
  function start(action: () => void) {
    for (const other of [train, predict, check]) other.reset();
    action();
  }

  function submit(form: FormEvent) {
    form.preventDefault();
    const chosen = canLearn.filter((c) => features.includes(c));
    if (!chosenName.trim()) return setError("Enter a name.");
    if (chosen.length === 0 || chosen.length > MAX_FEATURES)
      return setError(`Select from 1 to ${MAX_FEATURES} columns to learn from.`);
    if (risk && !chosenEvent) return setError("Select the column that tells if the event happened.");
    const problem = problemOf(design, chosenTask);
    if (problem) return setError(problem);
    setError(null);
    const spec: ModelSpec = {
      task: chosenTask,
      target: chosenTarget,
      ...(risk ? { event: chosenEvent } : {}),
      features: chosen,
      ...(chosenMetric ? { metric: chosenMetric } : {}),
      ...designSpec(design, chosenTask),
    };
    start(() => train.mutate({ datasetId, versionId, steps, name: chosenName.trim(), spec }));
  }

  if (status.data && !status.data.available) {
    return (
      <Card title="Machine learning" description="Predict a column, or find segments and unusual rows.">
        <p role="status" className="text-text-muted">
          {status.data.message}
        </p>
      </Card>
    );
  }

  return (
    <Card
      title="Machine learning"
      description="Select what you want to know. Datara compares the models on this computer, selects the best one and tells you if you can use it."
    >
      <div className="flex flex-col gap-4">
        <form onSubmit={submit} noValidate aria-label="Train a model" className="flex flex-col gap-3">
          <ul aria-label="Goals" className="grid gap-2 sm:grid-cols-2">
            {goals.map((goal, i) => {
              const selected = goal.task === chosenTask && goal.target === chosenTarget;
              return (
                <li key={`${goal.task} ${goal.target}`}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setTask(goal.task);
                      setTarget(goal.target || null);
                      setChecked(null);
                    }}
                    className={cn("flex h-full w-full flex-col gap-0.5 rounded-md border px-3 py-2 text-left", selected ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-raised")}
                  >
                    <span className="font-medium">
                      {goal.title}
                      {i === 0 && <span className="ml-2 text-xs font-normal text-text-muted">Recommended</span>}
                    </span>
                    <span className="text-xs text-text-muted">{goal.reason}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-end gap-3">
            {predicts && (
              <ColumnSelect
                label={risk ? "Time until the event" : "Column to predict"}
                value={chosenTarget}
                onChange={(value) => {
                  setTarget(value);
                  if (!risk) setTask(taskOf(roles, value));
                }}
                best={[...new Set([...(roles.target ? [roles.target.column] : []), ...roles.numbers, ...roles.groups])]}
                all={columns}
              />
            )}
            {risk && <ColumnSelect label="Did the event happen?" value={chosenEvent} onChange={setEvent} best={roles.pairs} all={columns.filter((c) => c !== chosenTarget)} optional />}
            <Button type="submit" variant="primary" disabled={columns.length === 0 || train.isPending || running}>
              {!predicts ? TASKS[chosenTask] : algorithm === "auto" || algorithm === "blend" || algorithm === "stack" ? "Find the best model" : "Train the model"}
            </Button>
          </div>
          {predicts && (
            <Leaks
              datasetId={datasetId}
              versionId={versionId}
              steps={steps}
              target={chosenTarget}
              features={canLearn.filter((c) => features.includes(c))}
              onRemove={(leaks) => setChecked(features.filter((c) => !leaks.includes(c)))}
            />
          )}
          <details>
            <summary className="cursor-pointer">
              Options <span className="text-text-muted">({canLearn.filter((c) => features.includes(c)).length} columns to learn from)</span>
            </summary>
            <div className="mt-3 flex flex-col gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <Select label="Task" value={chosenTask} onChange={setTask} options={TASKS} />
                {predicts && !risk && <Select label="Score to improve" value={chosenMetric} onChange={setMetric} options={metricsOf(chosenTask) as Record<ModelMetric | "", string>} />}
                <TextField label="Name" value={chosenName} onChange={(e) => setName(e.target.value)} className="w-52" />
              </div>
              <ColumnChecks legend="Columns to learn from" columns={canLearn} checked={features} onChange={setChecked} />
            </div>
          </details>
          <ModelLab
            task={chosenTask}
            design={design}
            onChange={setDesign}
            facts={{ rows: roles.rows, columns: canLearn.filter((c) => features.includes(c)).length, group: group !== "" }}
            dates={roles.dates}
            groups={columns.filter((c) => c !== chosenTarget && c !== chosenEvent)}
          />
          {(error ?? train.error ?? predict.error ?? check.error) && (
            <p role="alert" className="text-danger-text">
              {error ?? plain((train.error ?? predict.error ?? check.error)?.message ?? "")}
            </p>
          )}
          <StartedJob job={job} />
        </form>

        <Experiments models={models} disabled={running} onAgain={(m) => start(() => train.mutate({ datasetId: m.dataset_id, versionId: null, steps: m.steps, name: m.name, spec: m.spec }))} />

        <NotebookResults projectId={projectId} />

        {models.length > 0 && (
          <ul aria-label="Models" className="flex flex-col gap-3">
            {models.map((model, i) => (
              <ModelItem
                key={model.id}
                model={model}
                open={i === 0}
                onPredict={(threshold, outOfFold) => start(() => predict.mutate({ modelId: model.id, datasetId, versionId, steps, options: { threshold, outOfFold } }))}
                onCheck={() => start(() => check.mutate({ modelId: model.id, datasetId, versionId, steps }))}
                onUse={(candidate) =>
                  start(() =>
                    train.mutate({
                      datasetId: model.dataset_id,
                      versionId: model.version_id,
                      steps: model.steps,
                      name: `${model.name}: ${candidateName(candidate.algorithm)}`.slice(0, MAX_NAME),
                      spec: promoted(model.spec, candidate),
                    }),
                  )
                }
                disabled={running}
                onDelete={() => remove.mutate(model.id)}
                onFinding={() => onFinding(model.name, findingText(model))}
              />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/** The text of a model in the report: its quality and the most important rows of its table. */
function findingText({ spec, result }: Model): string {
  const [score] = result.metrics;
  const rows = result.table?.rows ?? [];
  const findings = (result.report?.findings ?? []).map((finding) => `• ${plain(finding)}`);
  if (!hasTarget(spec.task)) {
    return [`• ${plain(result.conclusion)}`, ...findings, ...rows.slice(0, 5).map((row) => plain(spec.task === "segments" ? `• ${row[0]} (${row[2]} of the rows): ${row[3]}.` : `• Row ${row[0]}: ${row[1]}.`))].join("\n");
  }
  const top = rows.filter((row) => Number(row[1]) > 0).slice(0, 3);
  return [
    result.report ? `• ${plain(result.conclusion)}` : `• Model of ${spec.target}. ${score?.name}: ${score?.value == null ? "n/a" : formatMetric(score.value)}.`,
    ...findings,
    ...(top.length > 0 ? [`• The columns that help the most: ${top.map(([name]) => name).join(", ")}.`] : []),
  ].join("\n");
}
