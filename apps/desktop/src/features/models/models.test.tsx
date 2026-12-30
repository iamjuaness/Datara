import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { dataset, mockBackend, model as saved } from "../../test/backend";
import type { Step } from "../datasets/api";
import { ModelsCard } from "./ModelsCard";
import { COLORS } from "../report/palette";
import type { Curve, Model } from "./api";
import { curveOption } from "./chart";
import { cheapestPoint, countsAt, experiments, usualPoint } from "./decide";
import { Experiments } from "./Experiments";
import { ModelItem } from "./ModelItem";

vi.mock("../report/EChart", () => ({ EChart: ({ label }: { label: string }) => <p>Chart of {label}</p> }));

const curve: Curve = { positives: 10, negatives: 90, points: [[0.9, 4, 0], [0.6, 7, 5], [0.2, 10, 40], [0.05, 10, 90]] };
const old = saved as unknown as Model;
const variant = (id: string, score: number, more: Partial<Model> = {}): Model => ({ ...old, id, name: id, result: { ...old.result, report: { ...old.result.report!, score } }, ...more });
const churn = variant("Churn", 0.8, {
  spec: { ...old.spec, task: "classification", target: "left" },
  result: { ...old.result, report: { ...old.result.report!, positive: "gone", curve, score: 0.8, score_name: "Accuracy" } },
});

describe("the limit of a decision", () => {
  it("counts the rows and finds the cheapest limit", () => {
    expect(countsAt(curve, 1)).toEqual({ limit: 0.6, found: 7, alarms: 5, missed: 3, quiet: 85 });
    expect(usualPoint(curve)).toBe(1);
    expect(usualPoint({ ...curve, points: [[0.4, 1, 0], [0.1, 10, 90]] })).toBe(0);
    expect(usualPoint({ ...curve, points: [[0.9, 1, 0], [0.7, 10, 90]] })).toBe(1);
    // The costs are 6, 8, 40 and 90, then 60, 35, 40 and 90, then 600, 305, 40 and 90.
    expect([1, 10, 100].map((miss) => cheapestPoint(curve, miss, 1))).toEqual([0, 1, 2]);
  });

  it("draws both curves with the point of the limit", () => {
    const { series } = curveOption(curve, 1, COLORS.light);
    const last = (name: string) => series.filter((s) => s.name === name).map((s) => s.data);
    expect(last("Your limit")).toEqual([[[5 / 90, 0.7]], [[0.7, 7 / 12]]]);
    expect(last("ROC")[0][0]).toEqual([0, 0]);
  });
});

describe("experiments", () => {
  it("compares only the models with the same test rows", () => {
    const groups = experiments([variant("a", 0.7), variant("b", 0.9), variant("c", 0.99, { version_id: "other" }), variant("d", 1, { spec: { ...old.spec, target: "", task: "segments" } })]);
    expect(groups.map((g) => g.map((m) => m.id))).toEqual([["b", "a"], ["c"]]);
    const marked = (id: string, score: number, test_rows: string, version_id: string) => {
      const m = variant(id, score, { version_id });
      return { ...m, result: { ...m.result, report: { ...m.result.report!, test_rows } } };
    };
    // A lower log loss is better.
    const loss = (id: string, score: number) => {
      const m = variant(id, score);
      return { ...m, result: { ...m.result, report: { ...m.result.report!, score_name: "Log loss" } } };
    };
    expect(experiments([loss("a", 0.7), loss("b", 0.4)])[0].map((m) => m.id)).toEqual(["b", "a"]);
    // Two versions can have the same test rows.
    expect(experiments([marked("a", 0.7, "1f", "v1"), marked("b", 0.9, "1f", "v2"), marked("c", 0.8, "2a", "v2")]).map((g) => g.map((m) => m.id))).toEqual([["b", "a"], ["c"]]);
  });

  it("trains one again", () => {
    const again = vi.fn();
    const models = [variant("a", 0.7), old];
    render(<Experiments models={models} disabled={false} onAgain={again} />);
    // A model before stage 19 has its score in the metrics only.
    const rows = within(screen.getByRole("table", { name: "Experiments" })).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Price modelprecioR² 0.9123");
    expect(within(rows[1]).getByLabelText("Best of its group")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Train a again" }));
    expect(again).toHaveBeenCalledWith(models[0]);
  });
});

function show(model: Model) {
  const onPredict = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ModelItem model={model} open onPredict={onPredict} onCheck={vi.fn()} onUse={vi.fn()} onDelete={vi.fn()} onFinding={vi.fn()} />
    </QueryClientProvider>,
  );
  return onPredict;
}

describe("ModelItem", () => {
  it("uses the limit of the user in the predictions", () => {
    const onPredict = show(churn);
    const add = screen.getByRole("button", { name: "Add predictions to the table" });
    fireEvent.click(add);
    expect(onPredict).toHaveBeenLastCalledWith(null, false);
    const part = within(screen.getByRole("region", { name: "Decision of Churn" }));
    expect(part.getByText("70% of the real ones")).toBeInTheDocument();
    fireEvent.change(part.getByLabelText("Cost of a missed row"), { target: { value: "100" } });
    fireEvent.click(part.getByRole("button", { name: "Use the cheapest limit" }));
    expect(part.getByText("100% of the real ones")).toBeInTheDocument();
    expect(part.getByText("Cost with this limit: 40")).toBeInTheDocument();
    expect(part.getByRole("slider")).toHaveValue("1");
    fireEvent.click(add);
    expect(onPredict).toHaveBeenLastCalledWith(0.2, false);
    fireEvent.click(screen.getByRole("button", { name: "Add predictions out of fold" }));
    expect(onPredict).toHaveBeenLastCalledWith(0.2, true);
  });

  it("shows the newest check with the columns that changed", () => {
    const check = (created_at: string, level: "stable" | "changed", conclusion: string) => ({
      created_at,
      dataset_name: "clients",
      version_number: 2,
      result: {
        level,
        metrics: [{ name: "Rows", value: 200 }],
        table: { columns: ["Column", "Change", "Index", "Detail"], rows: [["age", "Large", "0.9", "Mean 60. In the training: 40."], ["noise", "No change", "0", "Mean 0."]] },
        conclusion,
        notes: ["A note about `age`."],
      },
    });
    show({ ...churn, result: { ...churn.result, report: { ...churn.result.report!, checks: [check("2026-12-26T10:00:00Z", "changed", "The model is worse."), check("2026-12-25T10:00:00Z", "stable", "It works.")] } } });
    const part = within(screen.getByRole("region", { name: "Checks of Churn" }));
    expect(part.getByText("Train it again")).toBeInTheDocument();
    expect(part.getByRole("table", { name: "Columns that changed" })).not.toHaveTextContent("noise");
    expect(part.getByText("Earlier checks (1)")).toBeInTheDocument();
    expect(part.getByText("A note about age.")).toBeInTheDocument();
  });

  it("still shows a model of an earlier version", () => {
    show(old);
    expect(screen.queryByRole("region", { name: /Decision|Checks|Conclusions/ })).not.toBeInTheDocument();
    // Its comparison does not have the settings of the candidates.
    expect(screen.queryByRole("button", { name: /Use this model/ })).not.toBeInTheDocument();
    expect(screen.getByText("Good model")).toBeInTheDocument();
  });
});

describe("ModelsCard", () => {
  it("warns about a column that was calculated from the target and removes it", async () => {
    mockBackend(undefined, [dataset]);
    const roles = { rows: 100, all: ["ingreso", "acumulado", "ciudad"], numbers: ["ingreso", "acumulado"], groups: ["ciudad"], pairs: [], dates: [], period: "day" as const, features: ["acumulado", "ciudad"], target: { column: "ingreso", task: "regression" as const } };
    const steps: Step[] = [{ op: "window", name: "acumulado", function: "running_total", column: "ingreso" }];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ModelsCard projectId="p" datasetId={dataset.id} versionId={null} steps={steps} roles={roles} onFinding={vi.fn()} />
      </QueryClientProvider>,
    );
    const warning = await screen.findByRole("alert");
    expect(warning).toHaveTextContent("These columns were calculated from ingreso: acumulado.");
    fireEvent.click(within(warning).getByRole("button", { name: "Remove these columns" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("(1 columns to learn from)")).toBeInTheDocument();
  });

  it("keeps the warning with the result", () => {
    mockBackend();
    show({ ...churn, spec: { ...churn.spec, target: "ingreso", features: ["acumulado"] }, steps: [{ op: "window", name: "acumulado", function: "running_total", column: "ingreso" }] });
    expect(screen.getByRole("alert")).toHaveTextContent("acumulado");
  });
});
