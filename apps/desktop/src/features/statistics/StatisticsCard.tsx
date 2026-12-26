import { useMemo, useState, type FormEvent } from "react";
import { Button, Card, Select, TextField } from "../../components/ui";
import { ColumnChecks, ColumnSelect } from "../analyze/columns";
import type { Roles } from "../analyze/roles";
import type { Step } from "../datasets/api";
import { StartedJob, useStartedJob } from "../jobs/StartedJob";
import { columnRef } from "../model/doc";
import { DATE_PARTS } from "../report/doc";
import { DATE_FORMULAS } from "../report/query";
import { AnalysisResult, findingText } from "./AnalysisResult";
import { useAnalyses, useDeleteAnalysis, useRunTest, useStatisticsStatus, type StatTest } from "./api";
import { correctedPValues, QUESTIONS, type Kind } from "./questions";
import { SampleSize } from "./SampleSize";

type Period = "day" | "week" | "month";
type Method = "auto" | "means" | "ranks" | "pearson" | "spearman" | "kendall";

const MAX_FEATURES = 10;
const MAX_COMPONENTS = 30;
const MAX_HORIZON = 365;
const AUTOMATIC = "Automatic (recommended)";
const COMPARISONS = { auto: AUTOMATIC, means: "Compare the means", ranks: "Compare the order of the values" };
const CORRELATIONS = { auto: AUTOMATIC, pearson: "Pearson (straight line)", spearman: "Spearman (order)", kendall: "Kendall (order, few rows)" };

/** The names of the columns of each question. A question without a second name has one column. */
const COLUMNS: Record<Kind, [string?, string?]> = {
  components: [],
  discover: ["Measure"],
  normality: ["Column"],
  compare: ["Value column", "Group column"],
  paired: ["Value before", "Value after"],
  ab_test: ["Variant column", "Result column"],
  chi_square: ["First column", "Second column"],
  correlation: ["First column", "Second column"],
  regression: ["Target"],
  logistic: ["Target"],
  forecast: ["Date column", "Value column"],
  simulation: ["Date column", "Value column"],
  survival: ["Time column"],
};

/**
 * Answers a question about a version and its recipe in the Python Worker (spec 11.14 and stage 18).
 * The results stay in the list. A `null` version is the current version.
 */
export function StatisticsCard({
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
  const list = useAnalyses(datasetId).data;
  const analyses = list ?? [];
  const corrected = useMemo(() => correctedPValues(list ?? []), [list]);
  const run = useRunTest(projectId);
  const { running, job } = useStartedJob(projectId, run.data);
  const remove = useDeleteAnalysis(datasetId);
  const [kind, setKind] = useState<Kind>("discover");
  // `null` is the suggestion of Datara for the question.
  const [first, setFirst] = useState<string | null>(null);
  const [second, setSecond] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[] | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [event, setEvent] = useState<string | null>(null);
  const [group, setGroup] = useState("");
  const [method, setMethod] = useState<Method>("auto");
  const [value, setValue] = useState("");
  const [target, setTarget] = useState("");
  const [horizon, setHorizon] = useState("12");
  const [period, setPeriod] = useState<Period>(roles.period);
  const [expectation, setExpectation] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { numbers, groups, pairs, dates } = roles;
  const pairsFirst = [...pairs, ...groups.filter((g) => !pairs.includes(g))];
  const ahead = kind === "forecast" || kind === "simulation";
  const explains = kind === "regression" || kind === "logistic";
  const suggestions = (): [string[], string[]] => {
    if (ahead) return [dates, numbers];
    if (kind === "chi_square") return [groups, groups];
    if (kind === "ab_test") return [pairsFirst, [...pairs, ...numbers.filter((n) => !pairs.includes(n))]];
    if (kind === "logistic") return [pairsFirst, []];
    if (kind === "paired" || kind === "correlation") return [numbers, numbers];
    return [numbers, groups];
  };
  const best = suggestions();
  const pick = (names: string[], not?: string) => [...names, ...columns].find((c) => c !== not) ?? columns[0] ?? "";
  const a = first ?? pick(best[0]);
  const b = second ?? pick(best[1], a);
  const day = date ?? dates[0] ?? "";
  const happened = event ?? pairs.find((c) => c !== a) ?? "";
  const joins = kind === "components";
  const possible = joins ? numbers : kind === "discover" || numbers.length < 2 ? groups : numbers;
  const features = checked ?? (joins ? possible.slice(0, MAX_COMPONENTS) : possible.filter((c) => c !== a && c !== day).slice(0, MAX_FEATURES));

  // The Python Worker adds the values with the same date, so the start of each period is sufficient.
  const grouped = ahead && period !== "day" && dates.includes(a);
  const monthName = `${a} (${DATE_PARTS[period]})`;

  function build(): StatTest | string {
    switch (kind) {
      case "compare":
        if (a === b) return "Select a group column that is not the value column.";
        return { test: kind, column: a, group: b, method: method as "auto" };
      case "paired":
        return a === b ? "Select two different columns." : { test: kind, before: a, after: b, method: method as "auto" };
      case "correlation":
        return a === b ? "Select two different columns." : { test: kind, left: a, right: b, method: method as "auto" };
      case "chi_square":
        return a === b ? "Select two different columns." : { test: kind, left: a, right: b };
      case "ab_test":
        return a === b ? "Select two different columns." : { test: kind, variant: a, outcome: b, control: value.trim() || null };
      case "components": {
        const chosen = columns.filter((c) => features.includes(c));
        return chosen.length < 2 || chosen.length > MAX_COMPONENTS ? `Select from 2 to ${MAX_COMPONENTS} number columns.` : { test: kind, columns: chosen };
      }
      case "normality":
        return { test: kind, column: a };
      case "survival": {
        const used = [a, happened, group].filter((c) => c !== "");
        if (new Set(used).size !== used.length) return "Select different columns for the time, the event and the group.";
        return { test: kind, duration: a, event: happened || null, group: group || null };
      }
      case "regression":
      case "logistic": {
        const chosen = columns.filter((c) => features.includes(c) && c !== a);
        if (chosen.length === 0 || chosen.length > MAX_FEATURES) return `Select from 1 to ${MAX_FEATURES} features.`;
        return kind === "regression" ? { test: kind, target: a, features: chosen } : { test: kind, target: a, features: chosen, positive: value.trim() || null };
      }
      case "forecast":
      case "simulation": {
        const periods = Number(horizon);
        if (a === b) return "Select a value column that is not the date column.";
        if (!Number.isInteger(periods) || periods < 1 || periods > MAX_HORIZON) return `Enter from 1 to ${MAX_HORIZON} periods.`;
        const common = { date: grouped ? monthName : a, value: b, horizon: periods };
        if (kind === "forecast") return { test: kind, ...common };
        const wanted = target.trim() === "" ? null : Number(target);
        return Number.isNaN(wanted) ? "Enter a number for the target." : { test: kind, ...common, target: wanted };
      }
      case "discover": {
        const chosenDate = day && day !== a ? day : null;
        const chosen = columns.filter((c) => features.includes(c) && c !== a && c !== chosenDate);
        if (chosen.length === 0 || chosen.length > MAX_FEATURES) return `Select from 1 to ${MAX_FEATURES} dimensions.`;
        return { test: kind, measure: a, dimensions: chosen, date: chosenDate };
      }
    }
  }

  function submit(submitted: FormEvent) {
    submitted.preventDefault();
    const test = build();
    if (typeof test === "string") {
      setError(test);
      return;
    }
    setError(null);
    const all: Step[] = grouped ? [...steps, { op: "add_column", name: monthName, formula: DATE_FORMULAS[period](columnRef(a)) }] : steps;
    run.mutate({ datasetId, versionId, steps: all, test, expectation: expectation.trim() || null });
  }

  function select(next: Kind) {
    setKind(next);
    setFirst(null);
    setSecond(null);
    setChecked(null);
    setMethod("auto");
    setValue("");
    setError(null);
  }

  const [firstLabel, secondLabel] = COLUMNS[kind];
  const help = Object.values(QUESTIONS).find((questions) => questions[kind])?.[kind]?.help;
  const methods = kind === "compare" || kind === "paired" ? COMPARISONS : kind === "correlation" ? CORRELATIONS : null;
  const others = columns.filter((c) => c !== a);

  return (
    <Card title="Statistics" description="Select a question. Datara selects the method, checks it and tells its limits. The work runs on this computer and the results stay below.">
      <div className="flex flex-col gap-4">
        {status.data && !status.data.available ? (
          <p role="status" className="text-text-muted">
            {status.data.message}
          </p>
        ) : (
          <form onSubmit={submit} aria-label="Ask a question" className="flex flex-col gap-3">
            <Select label="Question" value={kind} onChange={(next) => select(next as Kind)} className="max-w-xl">
              {Object.entries(QUESTIONS).map(([name, questions]) => (
                <optgroup key={name} label={name}>
                  {Object.entries(questions).map(([id, { label }]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
            <p className="text-text-muted">{help}</p>
            <div className="flex flex-wrap items-end gap-3">
              {firstLabel && <ColumnSelect label={firstLabel} value={a} onChange={setFirst} best={best[0]} all={columns} />}
              {secondLabel && <ColumnSelect label={secondLabel} value={b} onChange={setSecond} best={best[1]} all={columns} />}
              {kind === "discover" && <ColumnSelect label="Date column" value={day} onChange={setDate} best={dates} all={others} optional />}
              {kind === "survival" && (
                <>
                  <ColumnSelect label="Did it happen? (yes or no)" value={happened} onChange={setEvent} best={pairs} all={others} optional />
                  <ColumnSelect label="Compare by" value={group} onChange={setGroup} best={groups} all={others} optional />
                </>
              )}
              {methods && <Select label="Method" value={method} options={methods as Record<Method, string>} onChange={setMethod} />}
              {kind === "ab_test" && <TextField label="Usual variant (optional)" placeholder="A" value={value} onChange={(e) => setValue(e.target.value)} className="w-44" />}
              {kind === "logistic" && <TextField label="Value to explain (optional)" placeholder="yes" value={value} onChange={(e) => setValue(e.target.value)} className="w-48" />}
              {ahead && (
                <>
                  {dates.includes(a) && <Select label="Period" value={period} options={{ day: "Day", week: "Week", month: "Month" }} onChange={setPeriod} />}
                  <TextField
                    label={kind === "forecast" ? "Periods to forecast" : "Next periods"}
                    type="number"
                    min={1}
                    max={MAX_HORIZON}
                    value={horizon}
                    onChange={(e) => setHorizon(e.target.value)}
                    className="w-40"
                  />
                </>
              )}
              {kind === "simulation" && <TextField label="Target of the total (optional)" type="number" step="any" value={target} onChange={(e) => setTarget(e.target.value)} className="w-52" />}
            </div>
            {(explains || joins || kind === "discover") && (
              <ColumnChecks
                legend={joins ? "Number columns" : explains ? "Features" : "Dimensions"}
                columns={joins ? numbers : columns.filter((c) => c !== a && (kind !== "discover" || c !== day))}
                checked={features}
                onChange={setChecked}
              />
            )}
            {kind === "ab_test" && <SampleSize />}
            <div className="flex flex-wrap items-end gap-3">
              <TextField
                label="What do you expect? (optional)"
                placeholder="Write it before you see the result"
                maxLength={1000}
                value={expectation}
                onChange={(e) => setExpectation(e.target.value)}
                className="min-w-60 flex-1"
              />
              <Button type="submit" variant="primary" disabled={columns.length === 0 || run.isPending || running}>
                Get the answer
              </Button>
            </div>
            {(error ?? run.error) && (
              <p role="alert" className="text-danger-text">
                {error ?? run.error?.message}
              </p>
            )}
            <StartedJob job={job} />
            {running && analyses.length === 0 && <p className="text-xs text-text-muted">The first question can also install the Python packages. That needs some minutes, one time.</p>}
          </form>
        )}

        {analyses.length > 0 && (
          <ul aria-label="Analyses" className="flex flex-col gap-3">
            {analyses.map((analysis) => (
              <AnalysisResult
                key={analysis.id}
                analysis={analysis}
                corrected={corrected.get(analysis.id)}
                tests={corrected.size}
                onAgain={() => run.mutate({ datasetId, versionId, steps: analysis.steps, test: analysis.test, expectation: analysis.result.study?.expectation ?? null })}
                onDelete={() => remove.mutate(analysis.id)}
                onFinding={() => onFinding(analysis.title, findingText(analysis))}
              />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
