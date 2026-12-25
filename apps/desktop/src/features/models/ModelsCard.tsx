import { X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, Card, cn, Select, TextField } from "../../components/ui";
import { ColumnChecks, ColumnSelect } from "../analyze/columns";
import { taskOf, type Roles } from "../analyze/roles";
import type { Step } from "../datasets/api";
import { StartedJob, useStartedJob } from "../jobs/StartedJob";
import { formatMetric } from "../report/format";
import { useStatisticsStatus } from "../statistics/api";
import { useDeleteModel, useModels, usePredict, useTrainModel, type Model, type ModelSpec } from "./api";

const TASKS: Record<ModelSpec["task"], string> = {
  regression: "Regression: predict a number",
  classification: "Classification: predict a class",
};

const ALGORITHMS: Record<ModelSpec["algorithm"], string> = {
  linear: "Linear",
  random_forest: "Random forest",
  gradient_boosting: "Gradient boosting",
};

const MAX_FEATURES = 50;

/**
 * Trains models on a version and its recipe, and predicts with the models of the project (spec 11.15).
 * A prediction adds the column `prediction` and saves a new version. A `null` version is the current version.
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
  const remove = useDeleteModel(projectId);
  const { running, job } = useStartedJob(projectId, predict.data ?? train.data);
  // `null` is the suggestion of Datara.
  const [name, setName] = useState<string | null>(null);
  const [task, setTask] = useState<ModelSpec["task"] | null>(null);
  const [algorithm, setAlgorithm] = useState<ModelSpec["algorithm"]>("random_forest");
  const [target, setTarget] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chosenTarget = target ?? roles.target?.column ?? columns[0] ?? "";
  const chosenTask = task ?? taskOf(roles, chosenTarget);
  const chosenName = name ?? `Predict ${chosenTarget}`;
  const features = checked ?? roles.features.filter((c) => c !== chosenTarget).slice(0, MAX_FEATURES);

  function submit(event: FormEvent) {
    event.preventDefault();
    const chosen = columns.filter((c) => features.includes(c) && c !== chosenTarget);
    if (!chosenName.trim()) return setError("Enter a name.");
    if (chosen.length === 0 || chosen.length > MAX_FEATURES)
      return setError(`Select from 1 to ${MAX_FEATURES} features.`);
    setError(null);
    predict.reset();
    train.mutate({
      datasetId,
      versionId,
      steps,
      name: chosenName.trim(),
      spec: { task: chosenTask, algorithm, target: chosenTarget, features: chosen },
    });
  }

  if (status.data && !status.data.available) {
    return (
      <Card title="Prediction models" description="Train models that predict a column.">
        <p role="status" className="text-text-muted">
          {status.data.message}
        </p>
      </Card>
    );
  }

  return (
    <Card
      title="Prediction models"
      description="Train a model that predicts a column from the other columns. Datara trains it on this computer with 80% of the rows and scores it on the other 20%."
    >
      <div className="flex flex-col gap-4">
        <form onSubmit={submit} aria-label="Train a model" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <ColumnSelect
              label="Target"
              value={chosenTarget}
              onChange={(value) => {
                setTarget(value);
                setTask(null);
              }}
              best={[...new Set([...(roles.target ? [roles.target.column] : []), ...roles.numbers, ...roles.groups])]}
              all={columns}
            />
            <Select label="Task" value={chosenTask} onChange={setTask} options={TASKS} />
            <Select label="Algorithm" value={algorithm} onChange={setAlgorithm} options={ALGORITHMS} />
            <TextField label="Name" value={chosenName} onChange={(e) => setName(e.target.value)} className="w-52" />
            <Button type="submit" variant="primary" disabled={columns.length === 0 || train.isPending || running}>
              Train model
            </Button>
          </div>
          <ColumnChecks legend="Features" columns={columns.filter((c) => c !== chosenTarget)} checked={features} onChange={setChecked} />
          {(error ?? train.error ?? predict.error) && (
            <p role="alert" className="text-danger-text">
              {error ?? train.error?.message ?? predict.error?.message}
            </p>
          )}
          <StartedJob job={job} />
        </form>

        {models.length > 0 && (
          <ul aria-label="Models" className="flex flex-col gap-3">
            {models.map((model) => (
              <ModelItem
                key={model.id}
                model={model}
                onPredict={() => predict.mutate({ modelId: model.id, datasetId, versionId, steps })}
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

/** The text of a model in the report: its score and the features that help the most. */
function findingText({ spec, result }: Model): string {
  const [score] = result.metrics;
  const top = (result.table?.rows ?? []).filter((row) => Number(row[1]) > 0).slice(0, 3);
  return [
    `• ${ALGORITHMS[spec.algorithm]} model of ${spec.target}. ${score?.name}: ${score?.value == null ? "n/a" : formatMetric(score.value)}.`,
    ...(top.length > 0 ? [`• The columns that help the most: ${top.map(([name]) => name).join(", ")}.`] : []),
  ].join("\n");
}

function ModelItem({ model, onPredict, onDelete, onFinding }: { model: Model; onPredict: () => void; onDelete: () => void; onFinding: () => void }) {
  const { result, spec } = model;
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-medium">
          {model.name}{" "}
          <span className="text-text-muted">
            ({ALGORITHMS[spec.algorithm]}, {spec.task} of {spec.target})
          </span>
        </h3>
        <Button variant="secondary" size="sm" title="Adds the column prediction to this table" onClick={onPredict}>
          Add predictions to the table
        </Button>
        <Button variant="secondary" size="sm" onClick={onFinding}>
          Add to report
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Delete ${model.name}`} onClick={onDelete}>
          <X size={14} aria-hidden />
        </Button>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {result.metrics.map((metric) => (
          <div key={metric.name} className="flex gap-1.5">
            <dt className="text-text-muted">{metric.name}</dt>
            <dd className="font-mono">{metric.value === null ? "n/a" : formatMetric(metric.value)}</dd>
          </div>
        ))}
      </dl>
      {result.table && (
        <table aria-label={`Feature importance of ${model.name}`} className="text-sm">
          <thead>
            <tr>
              {result.table.columns.map((column) => (
                <th key={column} className="px-2 py-1 text-left font-medium">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.table.rows.map((row, i) => (
              <tr key={i} className="border-t border-border">
                {row.map((cell, j) => (
                  <td key={j} className={cn("px-2 py-1", j > 0 && "font-mono")}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-xs text-text-muted">{result.conclusion}</p>
    </li>
  );
}
