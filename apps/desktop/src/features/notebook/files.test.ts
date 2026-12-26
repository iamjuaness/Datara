import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { suggestPython } from "../../components/CodeEditor";
import { addOutput, sourceOf, variableName, type Cell, type Notebook, type Output, type Run } from "./doc";
import { fromJupyter, toHtml, toJupyter, toScript } from "./files";
import { flowCells } from "./templates/ml";

const cells: Cell[] = [
  { id: "a", kind: "text", source: "# Sales\n<script>alert(1)</script>", variable: "result" },
  { id: "b", kind: "python", source: 'x = 1\nprint("<b>")', variable: "result" },
  { id: "c", kind: "sql", source: "SELECT * FROM ventas", variable: "filas" },
];
const notebook: Notebook = { id: "n", name: "Notebook 1", cells };
const run = (cell: Cell, outputs: Output[]): Run => ({ ok: true, number: 2, milliseconds: 5, source: sourceOf(cell), outputs });
const runs = {
  b: run(cells[1], [{ type: "text", stream: "stdout", text: "<b>\n" }, { type: "image", data: "iVBOR" }]),
  c: run(cells[2], [{ type: "table", columns: [{ name: "n", data_type: "Int64" }], rows: [["1"], [null]], total_rows: 9, total_columns: 1 }]),
};

const tables = [
  { name: "ventas", source: { original_name: "sales 2024.csv" } },
  { name: "train", source: { original_name: "train.csv" } },
  { name: "hoja", source: { original_name: "book.xlsx" } },
];

describe("the files of a notebook", () => {
  it("writes a Jupyter notebook that Datara reads again", () => {
    const text = toJupyter(notebook, runs, tables);
    const file = JSON.parse(text) as { cells: { source: string[]; outputs: { output_type: string }[]; execution_count: number }[] };
    const setup = file.cells[0].source.join("");
    expect(setup).toContain("def table(name):");
    // Only a table with another name needs the name of its file on Kaggle.
    expect(setup).toContain('FILES = {"ventas": "sales 2024.csv"}\n');
    expect(file.cells[2].outputs.map((o) => o.output_type)).toEqual(["stream", "display_data"]);
    expect(file.cells[3].source.join("")).toBe('filas = sql("""\nSELECT * FROM ventas\n""")\nfilas');
    const read = fromJupyter(text, "Copy");
    expect(read.cells.map(({ kind, source, variable }) => ({ kind, source, variable }))).toEqual(cells.map(({ kind, source, variable }) => ({ kind, source, variable })));
  });

  it("leaves out the output of code that changed", () => {
    const changed = { ...notebook, cells: [{ ...cells[1], source: "x = 2" }] };
    expect(JSON.parse(toJupyter(changed, runs, [])).cells[1].outputs).toEqual([]);
  });

  it("reads the notebook of another program and turns its commands into comments", () => {
    const file = { nbformat: 4, metadata: {}, cells: [{ cell_type: "code", metadata: {}, source: ["%matplotlib inline\n", "!pip install x\n", "a = 5 % 2"] }, { cell_type: "markdown", source: "Hi" }] };
    const read = fromJupyter(JSON.stringify(file), "Kaggle");
    expect(read.cells[0].source).toBe("# %matplotlib inline\n# !pip install x\na = 5 % 2");
    expect(read.cells[1]).toMatchObject({ kind: "text", source: "Hi" });
    expect(() => fromJupyter("print(1)", "x")).toThrow("not a Jupyter notebook");
  });

  it("writes a script and a page without the HTML of the user", () => {
    const script = toScript(notebook, tables);
    expect(script).toContain("# %% [markdown]\n# # Sales");
    expect(script).toContain('for name in ["ventas", "train", "hoja"]:');
    const html = toHtml(notebook, runs);
    expect(html).toContain("<h1>Sales</h1>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("The first 2 of 9 rows.");
  });
});

describe("the template of machine learning", () => {
  it("puts the settings of the user in the second cell", () => {
    const made = flowCells({ TRAIN: 'the "horses" $1', TEST: null, TARGET: "año", METRIC: "auto", ID: "id", IGNORE: ["a", "b"], GROUP: null });
    expect(made[0]).toMatchObject({ kind: "text" });
    expect(made[0].source).toMatch(/^# Predict a column/);
    const settings = made[1].source;
    expect(settings).toContain('TRAIN = "the \\"horses\\" $1"  # The table');
    expect(settings).toMatch(/^TEST = None {2}#/m);
    expect(settings).toContain('TARGET = "año"  #');
    expect(settings).toContain('IGNORE = ["a", "b"]  #');
    // The other cells stay equal, and no cell keeps a mark of the file.
    expect(made.length).toBeGreaterThan(30);
    expect(made.some((c) => /^# %%/m.test(c.source))).toBe(false);
    const file = JSON.parse(toJupyter({ id: "n", name: "x", cells: made }, {}, [])) as { cells: { source: string[] }[] };
    expect(file.cells[0].source.join("")).toContain("def log_model(name, **result):");
  });
});

describe("the outputs and the names", () => {
  it("joins the parts of a text and writes a progress line again", () => {
    const text = (part: string): Output => ({ type: "text", stream: "stdout", text: part });
    const joined = ["start\n10%", "\r50%", "\r100%\n", "end"].map(text).reduce(addOutput, []);
    expect(joined).toEqual([text("start\n100%\nend")]);
  });

  it("makes a correct name of a variable", () => {
    expect(["Ventas 2024", "año", "2024-sales", " (x) "].map(variableName)).toEqual(["ventas_2024", "año", "t_2024_sales", "x"]);
  });

  it("suggests the columns of a table, the tables and the variables", () => {
    const names = { tables: [{ name: "ventas", columns: ["total"] }], variables: [{ name: "df", detail: "", columns: ["ciudad", "total"] }] };
    const labels = (doc: string) => suggestPython(names, new CompletionContext(EditorState.create({ doc }), doc.length, false))?.options.map((o) => o.label);
    expect(labels('df["')).toEqual(["ciudad", "total"]);
    expect(labels('df[["ciudad", "t')).toEqual(["ciudad", "total"]);
    expect(labels('table("ve')).toEqual(["ventas"]);
    expect(labels("d")).toContain("df");
    expect(labels("df.gr")).toBeUndefined();
  });
});
