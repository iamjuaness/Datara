import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { analysis as saved, dataset, mockBackend, project } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import type { AiIdea } from "../ai/api";
import { unverified } from "../ai/verify";
import { rolesOf, type Roles } from "../analyze/roles";
import type { Table } from "../model/doc";
import type { TableFacts } from "../report/quickReport";
import type { Analysis } from "../statistics/api";
import { evidenceOf, ideasOf, mentioned, researchText, sameCheck, toCheck, verdictOf, type Check, type Idea } from "./ideas";

// jsdom has no canvas.
vi.mock("../report/EChart", () => ({ EChart: ({ label }: { label: string }) => <p>Chart of {label}</p>, chartImage: () => null }));

const column = (name: string, type: string, distinct: number, min: string | number = 0, max: string | number = 9) => ({ dataset: "t", name, type, distinct, min, max });
function read(facts: TableFacts): { table: Table; roles: Roles } {
  const table = { id: "t", name: "people", columns: facts.columns.map((c) => ({ name: c.name, data_type: c.type })) };
  return { table, roles: rolesOf(table, facts) };
}
const people = read({
  rows: 891,
  columns: [column("PassengerId", "Int64", 891), column("Survived", "Int64", 2, 0, 1), column("Pclass", "Int64", 3), column("Sex", "String", 2), column("Age", "Float64", 88), column("TicketPrice", "Float64", 248)],
});
const short = (ideas: AiIdea[]) => ideas.map((i) => `${i.method}: ${i.columns.join(", ")}`);

describe("the ideas of Datara", () => {
  it("find the columns that a question names", () => {
    expect(mentioned("¿Cómo cambian los PRECIOS según la región?", ["Region", "Precio", "Pre"])).toEqual(["Precio", "Region"]);
    expect(mentioned("Do the monthly charges change the churn?", ["Churn", "MonthlyCharges", "monthly_charge", "charge"])).toEqual(["MonthlyCharges", "monthly_charge", "charge", "Churn"]);
    // `age` is a part of `average`, but it is not a word.
    expect(mentioned("What is the average?", ["age"])).toEqual([]);
  });

  it("test the column that the table explains, or the one of the question", () => {
    expect(short(ideasOf(people.roles, ""))).toEqual(["chi_square: Survived, Pclass", "chi_square: Survived, Sex", "compare: Age, Survived", "compare: TicketPrice, Survived", "logistic: Survived, Pclass, Sex, Age, TicketPrice"]);
    const asked = ideasOf(people.roles, "What changes the ticket price? Is it the sex?");
    expect(short(asked)).toEqual(["compare: TicketPrice, Sex", "compare: TicketPrice, Survived", "compare: TicketPrice, Pclass", "correlation: TicketPrice, Age", "regression: TicketPrice, Sex, Survived, Pclass, Age"]);
    expect(asked[0].hypothesis).toBe("TicketPrice is different between the groups of Sex.");
    // Each idea of the rules works with its table.
    for (const idea of [...asked, ...ideasOf(people.roles, "")]) expect(toCheck(idea, people.table, people.roles)).toMatchObject({ kind: "test" });
  });

  it("compare the categories of a table without numbers", () => {
    const { roles } = read({ rows: 100, columns: [column("Plan", "String", 3), column("City", "String", 5), column("Channel", "String", 4)] });
    expect(short(ideasOf(roles, "Does the channel change?"))).toEqual(["chi_square: Channel, Plan", "chi_square: Channel, City"]);
    expect(ideasOf(read({ rows: 5, columns: [column("Note", "String", 5)] }).roles, "")).toEqual([]);
  });
});

describe("the check of an idea", () => {
  const check = (method: AiIdea["method"], columns: string[], code = "") => toCheck({ hypothesis: "", reason: "", method, columns, code }, people.table, people.roles);

  it("makes the test, also if the model writes the group first or another case", () => {
    expect(check("compare", ["sex", "AGE"])).toEqual({ kind: "test", columns: ["Age", "Sex"], test: { test: "compare", column: "Age", group: "Sex", method: "auto" } });
    expect(check("logistic", ["Survived", "Age", "Sex"])).toMatchObject({ test: { test: "logistic", target: "Survived", features: ["Age", "Sex"], positive: null } });
    expect(check("ab_test", ["Sex", "Survived"])).toMatchObject({ test: { test: "ab_test", variant: "Sex", outcome: "Survived", control: null } });
    expect(check("sql", [], " SELECT 1; ")).toEqual({ kind: "sql", query: "SELECT 1" });
  });

  it("selects the method that fits the types of the columns", () => {
    const test = (method: AiIdea["method"], columns: string[]) => check(method, columns) as Extract<Check, { kind: "test" }>;
    expect(test("compare", ["Sex", "Survived"]).test).toMatchObject({ test: "compare", column: "Survived", group: "Sex" });
    expect(test("correlation", ["Age", "Sex"]).test).toMatchObject({ test: "compare", column: "Age", group: "Sex" });
    expect(test("chi_square", ["Sex", "Age"]).test).toMatchObject({ test: "compare", column: "Age", group: "Sex" });
    expect(test("compare", ["Age", "TicketPrice"]).test).toMatchObject({ test: "correlation" });
    expect(test("logistic", ["TicketPrice", "Age"]).test).toMatchObject({ test: "regression", target: "TicketPrice" });
    expect(test("regression", ["Sex", "Age"]).test).toMatchObject({ test: "logistic", target: "Sex" });
    // A method that fits stays.
    expect(test("correlation", ["Survived", "Age"]).test).toMatchObject({ test: "correlation" });
    expect(sameCheck(test("chi_square", ["Sex", "Pclass"]))).toBe(sameCheck(test("chi_square", ["Pclass", "Sex"])));
    expect(sameCheck(test("regression", ["Age", "TicketPrice"]))).not.toBe(sameCheck(test("regression", ["TicketPrice", "Age"])));
  });

  it("keeps the method of the idea when the profile of the table is not available", () => {
    const test = (method: AiIdea["method"], columns: string[]) => toCheck({ hypothesis: "", reason: "", method, columns, code: "" }, people.table, rolesOf(people.table, null));
    expect(test("logistic", ["Survived", "Age"])).toMatchObject({ test: { test: "logistic", target: "Survived" } });
    expect(test("ab_test", ["Pclass", "Survived"])).toMatchObject({ test: { test: "ab_test", variant: "Pclass" } });
    expect(test("compare", ["Age", "Survived"])).toMatchObject({ test: { test: "compare", column: "Age", group: "Survived" } });
  });

  it("tells why an idea does not work", () => {
    expect(check("compare", ["Age", "City"])).toBe("The table people has no column City.");
    expect(check("paired", ["Age", "Sex"])).toBe("Sex is not a number column.");
    expect(check("correlation", ["Age", "age"])).toBe("The method needs two different columns.");
    expect(check("ab_test", ["Age", "Survived"])).toBe("Age has too many different numbers for a group.");
    expect(check("regression", ["Age"])).toBe("The method needs one column to explain and 1 to 10 columns that explain it.");
    expect(check("python", [], " ")).toBe("The idea has no code.");
  });
});

describe("the verdict of a hypothesis", () => {
  const result = saved as unknown as Analysis;
  const withP = (value: number | null, size = "large") => ({ ...result, result: { ...result.result, metrics: [{ name: "p-value", value }], study: { ...result.result.study, effect: { ...result.result.study?.effect, size } } } }) as Analysis;

  it("uses the p-value after the correction and the size of the effect", () => {
    expect(verdictOf(withP(0.01), 0.03)).toMatchObject({ found: true, label: "Relation found" });
    expect(verdictOf(withP(0.01), 0.2)).toMatchObject({ found: false, label: "Can be chance" });
    expect(verdictOf(withP(0.4), 0.8)).toMatchObject({ found: false, label: "No relation found" });
    expect(verdictOf(withP(0.0001, "very small (Hedges' g)"), 0.0001)).toMatchObject({ found: true, label: "Very small relation" });
    expect(verdictOf(withP(null), undefined).found).toBeNull();
    // The same test again has no corrected value.
    expect(verdictOf(withP(0.01), undefined).found).toBe(true);
  });

  it("gives a model the results without the columns with personal data", () => {
    const idea: Idea = { id: "1", hypothesis: "Café costs more.", reason: "", byModel: true, check: { kind: "test", columns: ["precio", "producto"], test: result.test } };
    const answered = [{ idea, analysis: result, verdict: verdictOf(result, 0.012) }];
    const [evidence] = evidenceOf(answered, new Set(["t other"]), "t");
    expect(evidence.rows).toEqual([["Café", 3], ["Té", 4]]);
    expect(evidence.facts[0]).toBe("Relation found. p = 0.012 < 0.05: the means of Café and Té are different.");
    // A number of the conclusion is correct, and an invented number is not.
    expect(unverified("The means are different (p = 0.012), by 2.1.", [evidence], evidence)).toEqual([]);
    expect(unverified("Café costs 35% more.", [evidence], evidence)).toEqual(["35%"]);
    expect(evidenceOf(answered, new Set(["t producto"]), "t")).toEqual([]);
    expect(researchText(answered, "ventas", 2)).toBe(
      "• Café costs more. Relation found. p = 0.012 < 0.05: the means of Café and Té are different. Method: Welch t-test.\nDatara made 2 tests on ventas and corrected the p-values for all of them. A relation is not a cause.",
    );
  });
});

describe("the Research tool", () => {
  afterEach(() => clearMocks());

  it("checks the ideas of a model, runs the selected ones and adds the results to the report", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/analyze?tool=research`);
    fireEvent.change(await screen.findByLabelText(/What do you want to know about ventas/), { target: { value: "Which product costs more?" } });
    fireEvent.click(screen.getByRole("radio", { name: "Ollama" }));
    await waitFor(() => expect(screen.getByLabelText("Model")).toHaveValue("qwen3.5:latest"));
    fireEvent.click(screen.getByRole("button", { name: "Ask the model for ideas" }));

    const ideas = within(await screen.findByRole("list", { name: "Ideas" }));
    expect(calls.find((c) => c.cmd === "ai_research")?.args).toEqual({ datasetId: dataset.id, notes: "", provider: "ollama", model: "qwen3.5:latest", goal: "Which product costs more?" });
    expect(ideas.getByText("The table ventas has no column tienda.")).toBeInTheDocument();
    expect(ideas.getByText("The column `broken` does not exist.")).toBeInTheDocument();
    // The code has no check mark, because it never runs here.
    expect(ideas.getAllByRole("checkbox")).toHaveLength(2);
    expect(calls.some((c) => c.cmd === "statistics_run" || c.cmd === "notebook_run")).toBe(false);

    fireEvent.click(ideas.getByRole("checkbox", { name: "One product has most of the sales." }));
    fireEvent.click(screen.getByRole("button", { name: "Check 1 idea" }));
    const results = within(await screen.findByRole("list", { name: "Results" }));
    expect(await results.findByText("Relation found.")).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "statistics_run")?.args).toEqual({
      datasetId: dataset.id,
      versionId: null,
      steps: [],
      test: { test: "compare", column: "precio", group: "producto", method: "auto" },
      expectation: "Café costs more.",
    });
    expect(screen.getByText("Datara found a relation in 1 of 1 hypothesis. A relation is not a cause. Its direction can be the opposite of the hypothesis, so read each result.")).toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole("button", { name: "Write the conclusions with AI" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Write the conclusions with AI" }));
    expect(await screen.findByRole("region", { name: "Conclusions left out" })).toHaveTextContent("80%");
    expect(screen.getByRole("region", { name: "Next steps" })).toHaveTextContent("Compare the products each month.");
    fireEvent.click(screen.getByRole("button", { name: "Add all to the report" }));
    await waitFor(() => expect(JSON.stringify(calls.filter((c) => c.cmd === "document_save").map((c) => c.args))).toContain("Research: Which product costs more?"));

    // The next question to the model has the results and the errors.
    fireEvent.click(screen.getByRole("button", { name: "Ask for corrected ideas" }));
    await waitFor(() => expect(calls.filter((c) => c.cmd === "ai_research")).toHaveLength(2));
    const { notes } = calls.filter((c) => c.cmd === "ai_research")[1].args as unknown as { notes: string };
    expect(notes).toContain("Chart 1: Café costs more.");
    expect(notes).toContain("Error: The table ventas has no column tienda.");
  });

  it("opens the code of a model in the notebook and does not run it", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(`/projects/${project.id}/analyze?tool=research`);
    fireEvent.change(await screen.findByLabelText(/What do you want to know about ventas/), { target: { value: "Prices?" } });
    fireEvent.click(screen.getByRole("radio", { name: "Ollama" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Ask the model for ideas" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Ask the model for ideas" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open in the notebook" }));
    expect(await screen.findByText(/did not run it/)).toBeInTheDocument();
    await waitFor(() => expect(JSON.stringify(calls.filter((c) => c.cmd === "document_save").map((c) => c.args))).toContain("The prices have two peaks."));
    expect(calls.some((c) => c.cmd === "notebook_run")).toBe(false);
  });
});
