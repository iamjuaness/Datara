import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { model as saved } from "../../test/backend";
import { COLORS } from "../report/palette";
import type { Candidate, Model, ModelChart } from "./api";
import { CATALOG, NAMES, settingsOf } from "./catalog";
import { modelChartOption } from "./chart";
import { automaticOf, designSpec, misfitOf, problemOf, promoted, RECOMMENDED, type Design, type Facts } from "./design";
import type { ModelTask } from "./goals";
import { ModelItem } from "./ModelItem";
import { ModelLab } from "./ModelLab";

vi.mock("../report/EChart", () => ({ EChart: ({ label }: { label: string }) => <p>Chart of {label}</p> }));

const facts: Facts = { rows: 900, columns: 5, group: false };

describe("the design of a training", () => {
  it("sends nothing more than the task when the analyst changes nothing", () => {
    for (const task of ["regression", "classification", "survival", "segments", "anomalies"] as const) expect(designSpec(RECOMMENDED, task)).toEqual({ algorithm: "auto" });
  });

  it("sends only the changes that fit the task", () => {
    const design: Design = {
      algorithms: ["linear", "naive_bayes", "decision_tree", "kmeans"],
      settings: { decision_tree: { max_depth: "4", min_samples_leaf: "" }, svm: { C: "3" } },
      tune: true,
      rows: "group:client",
      folds: "4",
      share: "30",
      preparation: { blanks: "neighbors" },
      clusters: "3",
      unusual: "2",
    };
    const shared = { group: "client", tune: true, folds: 4, test_share: 30, preparation: { blanks: "neighbors" }, settings: { decision_tree: { max_depth: "4" } } };
    expect(designSpec(design, "classification")).toEqual({ algorithm: "auto", algorithms: ["linear", "naive_bayes", "decision_tree"], ...shared });
    expect(designSpec(design, "regression").algorithms).toEqual(["linear", "decision_tree"]);
    expect(designSpec(design, "segments")).toEqual({ algorithm: "kmeans", clusters: 3 });
    expect(designSpec(design, "anomalies")).toEqual({ algorithm: "auto", unusual_percent: "2" });
    expect(designSpec({ ...RECOMMENDED, algorithms: ["linear"], rows: "day", share: "20" }, "regression")).toEqual({ algorithm: "linear", date: "day" });
  });

  it("tells the problem before the training", () => {
    const problem = (part: Partial<Design>, task: ModelTask = "regression") => problemOf({ ...RECOMMENDED, ...part }, task);
    expect(problem({})).toBeNull();
    expect(problem({ algorithms: ["linear", "stack"] })).toBe("Select two or more models for the stack of the models.");
    expect(problem({ algorithms: ["linear", "lasso", "stack"], rows: "group:client" })).toMatch(/complete groups/);
    expect(problem({ algorithms: ["decision_tree"], settings: { decision_tree: { max_depth: "2.5" } } })).toBe("Levels of the tree of Decision tree must be a whole number from 1 to 100.");
    expect(problem({ algorithms: ["linear"], settings: { linear: { alpha: "x" } } })).toMatch(/a number from/);
    expect(problem({ clusters: "1" }, "segments")).toMatch(/2 to 20/);
    expect(problem({ unusual: "60" }, "anomalies")).toMatch(/0.1 to 50/);
  });

  it("tells why a model does not fit the data", () => {
    expect(misfitOf("naive_bayes", "regression", facts)).toEqual({ reason: "It cannot predict a number.", blocks: true });
    expect(misfitOf("stack", "regression", { ...facts, group: true })?.blocks).toBe(true);
    expect(misfitOf("neural_network", "regression", { ...facts, rows: 200 })?.reason).toMatch(/200 rows. It needs 500/);
    expect(misfitOf("svm", "regression", { ...facts, rows: 50_000 })?.reason).toMatch(/learns from 10,000 of them/);
    expect(misfitOf("neighbors", "regression", { ...facts, columns: 45 })?.reason).toMatch(/45 columns/);
    expect(misfitOf("linear", "regression", facts)).toBeNull();
    // The new models are not in the automatic comparison, so its results stay the same.
    expect(automaticOf("classification", facts)).toEqual(["linear", "naive_bayes", "neighbors", "gradient_boosting", "random_forest", "extra_trees", "svm", "blend"]);
    expect(automaticOf("regression", { ...facts, rows: 4000 })).not.toContain("svm");
  });

  it("trains one candidate with the same data and its settings", () => {
    const spec = { task: "regression" as const, algorithm: "auto" as const, algorithms: ["linear" as const, "decision_tree" as const], target: "y", features: ["a"], tune: true, folds: 4, settings: { linear: { alpha: "2" } } };
    const candidate = (algorithm: string, settings: Candidate["settings"]): Candidate => ({ algorithm, score: 1, spread: null, seconds: null, chosen: false, settings });
    const same = { task: "regression", target: "y", features: ["a"], folds: 4 };
    expect(promoted(spec, candidate("decision_tree:tuned", { decision_tree: { max_depth: "3" } }))).toEqual({ ...same, algorithm: "decision_tree", settings: { decision_tree: { max_depth: "3" } } });
    expect(promoted(spec, candidate("blend", { decision_tree: {}, linear: { alpha: "2" } }))).toEqual({ ...same, algorithm: "blend", algorithms: ["decision_tree", "linear"], settings: { linear: { alpha: "2" } } });
  });

  it("describes each model in simple words", () => {
    for (const name of NAMES) {
      const { good, limits, tasks } = CATALOG[name];
      for (const sentence of [good, limits, ...CATALOG[name].settings.map((s) => s.text)].flatMap((t) => t.split(/(?<=[.])\s/))) expect(sentence.split(" ").length, sentence).toBeLessThanOrEqual(25);
      for (const task of tasks) expect(settingsOf(name, task).length).toBeLessThanOrEqual(5);
    }
  });
});

function Lab({ task, onDesign }: { task: ModelTask; onDesign: (design: Design) => void }) {
  const [design, setDesign] = useState(RECOMMENDED);
  const change = (next: Design) => {
    onDesign(next);
    setDesign(next);
  };
  return <ModelLab task={task} design={design} onChange={change} facts={facts} dates={["day"]} groups={["client"]} />;
}

describe("ModelLab", () => {
  it("shows the recommendation with its reason, and keeps the reason after a change", () => {
    const onDesign = vi.fn<(design: Design) => void>();
    render(<Lab task="regression" onDesign={onDesign} />);
    expect(screen.getByText("(the recommendation is ready)")).toBeInTheDocument();
    expect(screen.queryByText("Changed by you")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Models to compare" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Only the models that I select"));
    expect(screen.getByLabelText("Linear")).toBeChecked();
    expect(screen.getByLabelText("Naive Bayes")).toBeDisabled();
    // Naive Bayes and the linear discriminant.
    expect(screen.getAllByText("It cannot predict a number.")).toHaveLength(2);
    fireEvent.click(screen.getByLabelText("Lasso"));
    // The models stay in order from the simplest.
    expect(onDesign.mock.lastCall![0].algorithms.slice(0, 2)).toEqual(["linear", "lasso"]);
    expect(screen.getByText(/No model is the best for all tables/)).toBeInTheDocument();

    const lasso = within(screen.getByRole("region", { name: "Settings of Lasso" }));
    expect(lasso.getByLabelText("Penalty")).toHaveAttribute("placeholder", "0.01");
    fireEvent.change(lasso.getByLabelText("Penalty"), { target: { value: "0.5" } });
    fireEvent.change(screen.getByLabelText("Blanks of the numbers"), { target: { value: "keep" } });
    expect(screen.getByText(/cannot read a blank, so they use the median: Linear, Lasso/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Size of the test"), { target: { value: "30" } });
    expect(screen.getByText("The newest 30%, by day")).toBeInTheDocument();
    expect(screen.getAllByText("Changed by you")).toHaveLength(4);
    expect(designSpec(onDesign.mock.lastCall![0], "regression")).toMatchObject({ settings: { lasso: { alpha: "0.5" } }, preparation: { blanks: "keep" }, test_share: 30 });

    for (const part of ["settings", "models", "test", "preparation"]) fireEvent.click(screen.getByRole("button", { name: `Use the recommendation for ${part}` }));
    expect(screen.getByText("(the recommendation is ready)")).toBeInTheDocument();
    expect(designSpec(onDesign.mock.lastCall![0], "regression")).toEqual({ algorithm: "auto" });
  });

  it("selects the method of the segments and of the unusual rows", () => {
    const onDesign = vi.fn<(design: Design) => void>();
    const { unmount } = render(<Lab task="segments" onDesign={onDesign} />);
    expect(screen.queryByLabelText("Blanks of the numbers")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Number of segments"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Method"), { target: { value: "gaussian_mixture" } });
    fireEvent.change(screen.getByLabelText("Form of a segment"), { target: { value: "diag" } });
    expect(designSpec(onDesign.mock.lastCall![0], "segments")).toEqual({ algorithm: "gaussian_mixture", clusters: 4, settings: { gaussian_mixture: { covariance_type: "diag" } } });
    fireEvent.change(screen.getByLabelText("Method"), { target: { value: "hdbscan" } });
    // This method finds the number itself.
    expect(screen.queryByLabelText("Number of segments")).not.toBeInTheDocument();
    expect(designSpec(onDesign.mock.lastCall![0], "segments")).toEqual({ algorithm: "hdbscan" });
    unmount();
    render(<Lab task="anomalies" onDesign={onDesign} />);
    fireEvent.change(screen.getByLabelText("Percent of unusual rows"), { target: { value: "0.5" } });
    expect(designSpec(onDesign.mock.lastCall![0], "anomalies")).toEqual({ algorithm: "auto", unusual_percent: "0.5" });
  });
});

const chart: ModelChart = { kind: "calibration", title: "The chances and the real shares", x: "Chance", y: "Share", labels: [], series: [{ name: "Test rows", points: [[0.2, 0.3], [0.8, 0.7]] }], conclusion: "The chance of `gone` is too sure." };

describe("the result of a comparison", () => {
  it("draws a perfect line, bars for a text column and one legend for two lines", () => {
    const calibration = modelChartOption(chart, COLORS.light);
    expect(calibration.series[0]).toMatchObject({ name: "Perfect", data: [[0, 0], [1, 1]] });
    const effect = modelChartOption({ ...chart, kind: "effect", labels: ["a", "b"], series: [{ name: "Mean prediction", points: [[0, 5], [1, 7]] }] }, COLORS.light);
    expect(effect.series).toMatchObject([{ type: "bar", data: [5, 7] }]);
    expect(effect).not.toHaveProperty("legend");
    expect(modelChartOption({ ...chart, kind: "learning", series: [...chart.series, ...chart.series] }, COLORS.light)).toHaveProperty("legend");
  });

  it("shows the conclusions and the charts, and uses another candidate", () => {
    const old = saved as unknown as Model;
    const [baseline, linear, forest] = old.result.report!.candidates;
    const candidates = [baseline, { ...linear, settings: { linear: {} } }, { ...forest, settings: { random_forest: {} } }];
    const report = { ...old.result.report!, candidates, charts: [chart], findings: ["Do not say that a column causes `precio`."] };
    const onUse = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ModelItem model={{ ...old, result: { ...old.result, report } }} open onPredict={vi.fn()} onCheck={vi.fn()} onUse={onUse} onDelete={vi.fn()} onFinding={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(within(screen.getByRole("region", { name: "Conclusions about Price model" })).getByText("Do not say that a column causes precio.")).toBeInTheDocument();
    expect(screen.getByText("The chance of gone is too sure.")).toBeInTheDocument();
    expect(screen.getByText("Chart of The chances and the real shares of Price model")).toBeInTheDocument();
    // The simple rule and the selected model have no button.
    expect(screen.getAllByRole("button", { name: /Use this model/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Use this model: Random forest" }));
    expect(onUse).toHaveBeenCalledWith(candidates[2]);
  });
});
