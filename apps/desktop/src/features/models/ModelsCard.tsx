import { X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button, Card, TextField } from "../../components/ui";
import type { Step } from "../datasets/api";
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
  columns,
}: {
  projectId: string;
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  /** The column names after the recipe. */
  columns: string[];
}) {
  const status = useStatisticsStatus();
  const models = useModels(projectId).data ?? [];
  const train = useTrainModel(projectId);
  const predict = usePredict(projectId);
  const remove = useDeleteModel(projectId);
  const [name, setName] = useState("");
  const [task, setTask] = useState<ModelSpec["task"]>("regression");
  const [algorithm, setAlgorithm] = useState<ModelSpec["algorithm"]>("random_forest");
  const [target, setTarget] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const chosenTarget = columns.includes(target) ? target : (columns[0] ?? "");

  function submit(event: FormEvent) {
    event.preventDefault();
    const chosen = columns.filter((c) => features.includes(c) && c !== chosenTarget);
    if (!name.trim()) return setError("Enter a name.");
    if (chosen.length === 0 || chosen.length > MAX_FEATURES)
      return setError(`Select from 1 to ${MAX_FEATURES} features.`);
    setError(null);
    train.mutate({
      datasetId,
      versionId,
      steps,
      name: name.trim(),
      spec: { task, algorithm, target: chosenTarget, features: chosen },
    });
  }

  if (status.data && !status.data.available) {
    return (
      <Card title="Models" description="Train models that predict a column.">
        <p role="status" className="text-text-muted">
          {status.data.message}
        </p>
      </Card>
    );
  }

  return (
    <Card
      title="Models"
      description="Train a model on this version and its recipe. Python trains it in a job with 80% of the rows and scores it on the other 20%."
    >
      <div className="flex flex-col gap-4">
        <form onSubmit={submit} aria-label="Train a model" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} className="w-48" />
            <Select label="Task" value={task} onChange={(v) => setTask(v as ModelSpec["task"])}>
              {Object.entries(TASKS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <Select label="Algorithm" value={algorithm} onChange={(v) => setAlgorithm(v as ModelSpec["algorithm"])}>
              {Object.entries(ALGORITHMS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <Select label="Target" value={chosenTarget} onChange={setTarget}>
              {columns.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Button type="submit" variant="secondary" disabled={columns.length === 0 || train.isPending}>
              Train model
            </Button>
          </div>
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1 font-medium">Features</legend>
            {columns
              .filter((c) => c !== chosenTarget)
              .map((c) => (
                <label key={c} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={features.includes(c)}
                    onChange={(e) => setFeatures(e.target.checked ? [...features, c] : features.filter((f) => f !== c))}
                  />
                  {c}
                </label>
              ))}
          </fieldset>
          {(error ?? train.error ?? predict.error) && (
            <p role="alert" className="text-danger-text">
              {error ?? train.error?.message ?? predict.error?.message}
            </p>
          )}
          {(train.isSuccess || predict.isSuccess) && (
            <p role="status" className="text-text-muted">
              The work runs in a job. The Jobs card shows its progress.
            </p>
          )}
        </form>

        {models.length > 0 && (
          <ul aria-label="Models" className="flex flex-col gap-3">
            {models.map((model) => (
              <ModelItem
                key={model.id}
                model={model}
                onPredict={() => predict.mutate({ modelId: model.id, datasetId, versionId, steps })}
                onDelete={() => remove.mutate(model.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function ModelItem({ model, onPredict, onDelete }: { model: Model; onPredict: () => void; onDelete: () => void }) {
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
        <Button variant="secondary" size="sm" onClick={onPredict}>
          Predict here
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Delete ${model.name}`} onClick={onDelete}>
          <X size={14} aria-hidden />
        </Button>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {result.metrics.map((metric) => (
          <div key={metric.name} className="flex gap-1.5">
            <dt className="text-text-muted">{metric.name}</dt>
            <dd className="font-mono">
              {metric.value === null
                ? "n/a"
                : Number.isInteger(metric.value)
                  ? metric.value
                  : metric.value.toPrecision(4)}
            </dd>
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
                  <td key={j} className="px-2 py-1 font-mono">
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

function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      <select
        className="h-9 rounded-md border border-border bg-bg px-2 text-text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </label>
  );
}
