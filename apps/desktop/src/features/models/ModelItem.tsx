import { CircleCheck, CircleX, Info, TriangleAlert, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Button, cn, Select, TextField } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { EChart } from "../report/EChart";
import { formatMetric, plain } from "../report/format";
import { COLORS } from "../report/palette";
import { usePredictOne, type Candidate, type Model, type ModelReport, type ModelSpec } from "./api";
import { predictionOption } from "./chart";
import { Checks } from "./Checks";
import { countsAt, settingsText, usualPoint } from "./decide";
import { Decision } from "./Decision";
import { ALGORITHMS, candidateName, hasTarget, lowerIsBetter } from "./goals";
import { Leaks } from "./Leaks";
import { ModelCharts } from "./ModelCharts";
import { Part } from "./Part";

const LEVELS = {
  good: { predicts: "Good model", groups: "Clear segments", icon: CircleCheck, color: "text-success" },
  fair: { predicts: "Use it with care", groups: "Segments with some overlap", icon: TriangleAlert, color: "text-warning" },
  weak: { predicts: "Weak model", groups: "No clear segments", icon: CircleX, color: "text-danger-text" },
};

const APPLY: Record<ModelSpec["task"], { label: string; title: string }> = {
  regression: { label: "Add predictions to the table", title: "Adds the column prediction and saves a new version" },
  classification: { label: "Add predictions to the table", title: "Adds the columns prediction, prediction_confidence and, with two classes, prediction_chance, and saves a new version" },
  survival: { label: "Add the risk to the table", title: "Adds the column risk and saves a new version. The usual row has a risk of 1" },
  segments: { label: "Add the segment to the table", title: "Adds the column segment and saves a new version" },
  anomalies: { label: "Mark the unusual rows", title: "Adds the columns unusual and unusual_score, and saves a new version" },
};

/** A trained model: its quality, the reasons, the comparison and a form to use it with one row. */
export function ModelItem({
  model,
  open,
  onPredict,
  onCheck,
  onUse,
  disabled = false,
  onDelete,
  onFinding,
}: {
  model: Model;
  open: boolean;
  /** `threshold` is the limit of the user, or `null` for the usual decision of the model. */
  onPredict: (threshold: number | null, outOfFold: boolean) => void;
  onCheck: () => void;
  /** Trains a candidate of the comparison alone. */
  onUse: (candidate: Candidate) => void;
  /** `true` while a job runs. */
  disabled?: boolean;
  onDelete: () => void;
  onFinding: () => void;
}) {
  const { result, spec } = model;
  const { report } = result;
  const [point, setPoint] = useState<number | null>(null);
  const curve = report?.curve;
  const algorithm = report?.algorithm ?? (spec.algorithm === "auto" ? null : spec.algorithm);
  const predict = (outOfFold: boolean) => onPredict(curve && point !== null ? countsAt(curve, point).limit : null, outOfFold);
  const level = report?.level ? LEVELS[report.level] : null;
  return (
    <li className="flex flex-col gap-3 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-48 flex-1 font-medium">
          {model.name}{" "}
          <span className="font-normal text-text-muted">
            {hasTarget(spec.task) && !model.name.includes(spec.target) && (spec.event ? `Predicts the risk of ${spec.event}. ` : `Predicts ${spec.target}. `)}
            {algorithm && ALGORITHMS[algorithm]}
          </span>
        </h3>
        <Button variant="secondary" size="sm" title={APPLY[spec.task].title} onClick={() => predict(false)}>
          {APPLY[spec.task].label}
        </Button>
        {hasTarget(spec.task) && report && (
          <Button
            variant="secondary"
            size="sm"
            title="A model that did not learn from a row predicts it. Use these columns with the training table, to measure the model or to join some models. Adds columns that start with fold_"
            onClick={() => predict(true)}
          >
            Add predictions out of fold
          </Button>
        )}
        {hasTarget(spec.task) && report && (
          <Button variant="secondary" size="sm" title="Compares the selected table with the training data, and tells if the model still works" onClick={onCheck}>
            Check with this table
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={onFinding}>
          Add to report
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Delete ${model.name}`} onClick={onDelete}>
          <X size={14} aria-hidden />
        </Button>
      </div>
      {hasTarget(spec.task) && <Leaks datasetId={model.dataset_id} versionId={model.version_id} steps={model.steps} target={spec.target} features={spec.features} />}
      {report && (
        <p>
          {level && (
            <strong className={cn("mr-2 inline-flex items-center gap-1 align-bottom", level.color)}>
              <level.icon size={16} aria-hidden />
              {hasTarget(spec.task) ? level.predicts : level.groups}
            </strong>
          )}{" "}
          {plain(result.conclusion)}
        </p>
      )}
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {result.metrics.map((metric) => (
          <div key={metric.name} className="flex gap-1.5">
            <dt className="text-text-muted">{metric.name}</dt>
            <dd className="font-mono">{metric.value === null ? "n/a" : formatMetric(metric.value)}</dd>
          </div>
        ))}
      </dl>
      {report && report.notes.length > 0 && (
        <ul aria-label={`Notes about ${model.name}`} className="flex flex-col gap-1 text-text-muted">
          {report.notes.map((note) => (
            <li key={note} className="flex gap-1.5">
              <Info size={14} aria-hidden className="mt-0.5 shrink-0" />
              {plain(note)}
            </li>
          ))}
        </ul>
      )}
      {(report?.findings?.length ?? 0) > 0 && (
        <section aria-label={`Conclusions about ${model.name}`}>
          <h4 className="font-medium">What you can say, and what not</h4>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
            {report!.findings!.map((finding) => (
              <li key={finding}>{plain(finding)}</li>
            ))}
          </ul>
        </section>
      )}
      <Checks checks={report?.checks ?? []} name={model.name} />
      <details open={open}>
        <summary className="cursor-pointer font-medium">Details of the model</summary>
        <div className="mt-3 grid gap-5 lg:grid-cols-2">
          {result.table && <ResultTable model={model} wide={!hasTarget(spec.task)} />}
          {report && report.candidates.length > 0 && <Comparison report={report} name={model.name} disabled={disabled} onUse={hasTarget(spec.task) ? onUse : undefined} />}
          {report?.confusion && <Confusion {...report.confusion} name={model.name} />}
          {curve && report.positive && <Decision curve={curve} positive={report.positive} name={model.name} point={point ?? usualPoint(curve)} onPoint={setPoint} />}
          {report && report.points.length > 0 && <Points report={report} spec={spec} name={model.name} />}
          {report?.charts && <ModelCharts charts={report.charts} name={model.name} />}
        </div>
        {!report && <p className="mt-2 text-xs text-text-muted">{plain(result.conclusion)}</p>}
        {settingsText(model) && <p className="mt-3 text-xs text-text-muted">Settings to repeat the training: {settingsText(model)}.</p>}
      </details>
      {report && report.inputs.length > 0 && <TryIt model={model} inputs={report.inputs} />}
    </li>
  );
}

const HEAD = "px-2 py-1 text-left font-medium";

/** A number with a bar. The largest number of the list has the full width. */
function Bar({ value, most, text }: { value: number; most: number; text: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0 text-right font-mono">{text}</span>
      <span aria-hidden className="h-2.5 w-24 shrink-0">
        <span className="block h-full rounded-r-sm bg-accent" style={{ width: `${most > 0 ? Math.max(0, value / most) * 100 : 0}%` }} />
      </span>
    </div>
  );
}

const TITLES: Record<ModelSpec["task"], { title: string; text: string }> = {
  regression: { title: "The columns that help", text: "The importance is the loss of the score when Datara mixes the values of the column." },
  classification: { title: "The columns that help", text: "The importance is the loss of the score when Datara mixes the values of the column." },
  survival: { title: "The columns that help", text: "The importance is the loss of the score when Datara mixes the values of the column. The effect is on the risk." },
  segments: { title: "The segments", text: "What is different in each segment, compared with all rows." },
  anomalies: { title: "The most unusual rows", text: "The row is the position in the table. A score near 1 is very unusual." },
};

function ResultTable({ model: { name, spec, result }, wide }: { model: Model; wide: boolean }) {
  const { columns, rows: all } = result.table!;
  const most = Math.max(0, ...all.map((row) => Number(row[1])));
  // The effect of a column without importance is only chance.
  const helps = (row: string[]) => wide || Number(row[1]) > most / 100;
  const rows = all.filter(helps);
  const others = all.filter((row) => !helps(row)).map(([column]) => column);
  const positive = result.report?.positive;
  return (
    <Part title={TITLES[spec.task].title} text={TITLES[spec.task].text + (positive ? ` The effect is on the chance of ${positive}.` : "")} wide={wide}>
      <table aria-label={wide ? `Result of ${name}` : `Feature importance of ${name}`} className="text-sm">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} className={HEAD}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-border">
              {row.map((cell, j) => (
                <td key={j} className="px-2 py-1">
                  {!wide && j === 1 ? <Bar value={Number(cell)} most={most} text={cell} /> : plain(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {others.length > 0 && (
        <p className="text-xs text-text-muted">
          {others.length === 1 ? "This column does" : "These columns do"} not help: {others.join(", ")}.
        </p>
      )}
    </Part>
  );
}

function Comparison({ report, name, disabled, onUse }: { report: ModelReport; name: string; disabled: boolean; onUse?: (candidate: Candidate) => void }) {
  // A comparison before stage 31 does not have the settings of its candidates.
  const usable = onUse !== undefined && report.candidates.some((c) => !c.chosen && Object.keys(c.settings ?? {}).length > 0);
  const most = Math.max(...report.candidates.map((c) => c.score));
  const timed = report.candidates.some((c) => c.seconds !== null);
  const own = report.candidates.some((c) => c.train != null);
  const lower = lowerIsBetter(report.score_name);
  return (
    <Part
      title="Why this model"
      text={
        timed
          ? `Datara trained and scored each model some times, each time with different rows. It uses the simplest model with a score near the best one.${lower ? " A lower score is better." : ""}${own ? " A model with a much better score on its own rows learned them by heart." : ""}`
          : "Datara tried different divisions of the rows. The separation goes from -1 to 1, and a higher value is better."
      }
    >
      <table aria-label={`Comparison of ${name}`} className="text-sm">
        <thead>
          <tr>
            <th className={HEAD}>Model</th>
            <th className={HEAD}>{report.score_name}</th>
            {own && <th className={HEAD}>On its own rows</th>}
            {timed && <th className={HEAD}>Seconds</th>}
            {usable && (
              <th className={HEAD}>
                <span className="sr-only">Use</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {report.candidates.map((c) => (
            <tr key={c.algorithm} className={cn("border-t border-border", c.chosen && "bg-accent-soft font-medium")}>
              <td className="px-2 py-1">
                {candidateName(c.algorithm)}
                {c.chosen && " (selected)"}
              </td>
              <td className="px-2 py-1" title={c.spread === null ? undefined : `± ${formatMetric(c.spread)}`}>
                <Bar value={c.score} most={most} text={formatMetric(c.score)} />
              </td>
              {own && <td className="px-2 py-1 font-mono">{c.train == null ? "—" : formatMetric(c.train)}</td>}
              {timed && <td className="px-2 py-1 font-mono">{c.seconds}</td>}
              {usable && (
                <td className="px-2 py-1">
                  {!c.chosen && Object.keys(c.settings ?? {}).length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      aria-label={`Use this model: ${candidateName(c.algorithm)}`}
                      title="Trains this model with the same data, columns, test rows and settings, and keeps the present one"
                      onClick={() => onUse!(c)}
                    >
                      Use this model
                    </Button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </Part>
  );
}

function Confusion({ labels, counts, name }: { labels: string[]; counts: number[][]; name: string }) {
  return (
    <Part title="Correct and wrong predictions" text="Each row is a real class of the test rows. The cells on the diagonal are correct.">
      <div className="overflow-x-auto">
        <table aria-label={`Predictions of ${name}`} className="text-sm">
          <thead>
            <tr>
              <th className={HEAD}>Real</th>
              {labels.map((label) => (
                <th key={label} className="px-2 py-1 text-right font-medium">
                  Predicted {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {counts.map((row, i) => {
              const total = row.reduce((sum, n) => sum + n, 0);
              return (
                <tr key={labels[i]} className="border-t border-border">
                  <th scope="row" className={HEAD}>
                    {labels[i]}
                  </th>
                  {row.map((n, j) => (
                    <td
                      key={labels[j]}
                      className={cn("px-2 py-1 text-right font-mono", i === j && "font-medium")}
                      // The shade is the part of the real class. It stays light, so the number is easy to read.
                      style={{ background: `color-mix(in srgb, var(--color-accent) ${total > 0 ? Math.round((n / total) * 40) : 0}%, transparent)` }}
                    >
                      {n.toLocaleString("en")}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Part>
  );
}

function Points({ report, spec, name }: { report: ModelReport; spec: ModelSpec; name: string }) {
  const theme = useTheme();
  const option = useMemo(() => predictionOption(report.points, spec.target, COLORS[theme]), [report.points, spec.target, theme]);
  return (
    <Part title="Real values and predictions" text="Each point is a test row. On the dashed line, the prediction is equal to the real value.">
      <div className="h-72">
        <EChart option={option} label={`Real values and predictions of ${name}`} />
      </div>
    </Part>
  );
}

/** A form with one field for each feature. It starts with the usual values. */
function TryIt({ model, inputs }: { model: Model; inputs: ModelReport["inputs"] }) {
  const predict = usePredictOne();
  const [values, setValues] = useState(() => Object.fromEntries(inputs.map((i) => [i.name, i.value])));
  function change(name: string, value: string) {
    // An old answer does not agree with the new values.
    predict.reset();
    setValues({ ...values, [name]: value });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    predict.mutate({ modelId: model.id, values });
  }
  return (
    <details>
      <summary className="cursor-pointer font-medium">Try it with your values</summary>
      <form aria-label={`Try ${model.name}`} onSubmit={submit} className="mt-3 flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {inputs.map((input) =>
            input.kind === "category" ? (
              <Select key={input.name} label={input.name} value={values[input.name]} onChange={(value) => change(input.name, value)}>
                {input.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
                <option value="">(blank)</option>
              </Select>
            ) : (
              <TextField
                key={input.name}
                label={input.name}
                type={input.kind === "number" ? "number" : "text"}
                step="any"
                value={values[input.name]}
                onChange={(e) => change(input.name, e.target.value)}
              />
            ),
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={predict.isPending}>
            {predict.isPending ? "Calculating…" : "Calculate"}
          </Button>
          {predict.error && (
            <p role="alert" className="text-danger-text">
              {plain(predict.error.message)}
            </p>
          )}
          {predict.data && (
            <output>
              <Answer model={model} conclusion={predict.data.conclusion} metrics={predict.data.metrics} />
            </output>
          )}
        </div>
        {predict.data?.table && <Reasons rows={predict.data.table.rows} regression={model.spec.task !== "classification"} />}
      </form>
    </details>
  );
}

const MAX_REASONS = 10;

/** How much each column adds to one prediction. The first row is the mean of the training rows. */
function Reasons({ rows: [[, , start], ...parts], regression }: { rows: string[][]; regression: boolean }) {
  const amount = (value: number) => (regression ? formatMetric(value) : `${(value * 100).toFixed(1)}%`);
  const signed = (value: number) => `${value >= 0 ? "+" : "−"}${amount(Math.abs(value))}`;
  const most = Math.max(...parts.map((row) => Math.abs(Number(row[2]))));
  const rest = parts.slice(MAX_REASONS).reduce((sum, row) => sum + Number(row[2]), 0);
  const total = parts.reduce((sum, row) => sum + Number(row[2]), Number(start));
  return (
    <Part title="Why this answer" text={`The model starts at ${amount(Number(start))}, the mean of its training rows. Each column moves the answer up or down. The result is ${amount(total)}. A part is not a cause.`}>
      <table aria-label="Parts of the prediction" className="self-start text-sm">
        <tbody>
          {parts.slice(0, MAX_REASONS).map(([column, value, part]) => {
            const size = most > 0 ? (Math.abs(Number(part)) / most) * 50 : 0;
            return (
              <tr key={column} className="border-t border-border">
                <th scope="row" className={HEAD}>
                  {column} <span className="font-normal text-text-muted">= {value}</span>
                </th>
                <td className="px-2 py-1 text-right font-mono">{signed(Number(part))}</td>
                <td className="px-2 py-1">
                  {/* The middle is zero: the parts that lower the answer go to the left. */}
                  <span aria-hidden className="relative block h-2.5 w-48">
                    <span className="absolute inset-y-0 left-1/2 w-px bg-border" />
                    <span className={cn("absolute inset-y-0", Number(part) >= 0 ? "left-1/2 rounded-r-sm bg-accent" : "right-1/2 rounded-l-sm bg-warning")} style={{ width: `${size}%` }} />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {parts.length > MAX_REASONS && (
        <p className="text-xs text-text-muted">
          The other {parts.length - MAX_REASONS} columns: {signed(rest)}.
        </p>
      )}
    </Part>
  );
}

function Answer({ model: { spec }, conclusion, metrics }: { model: Model; conclusion: string; metrics: Model["result"]["metrics"] }) {
  const [first] = metrics;
  const more =
    spec.task === "survival"
      ? "The usual row has a risk of 1."
      : first?.value == null
      ? ""
      : spec.task === "regression"
        ? `The usual error is ${formatMetric(first.value)}.`
        : metrics
            .slice(0, 5)
            .map((m) => `${m.name}: ${Math.round((m.value ?? 0) * 100)}%`)
            .join(" · ");
  return (
    <>
      {spec.task === "survival" ? "Risk: " : hasTarget(spec.task) && `${spec.target}: `}
      <strong className="text-lg">{spec.task === "regression" || spec.task === "survival" ? formatMetric(Number(conclusion)) : conclusion}</strong>
      {" "}
      {more && <span className="ml-3 text-text-muted">{more}</span>}
    </>
  );
}
