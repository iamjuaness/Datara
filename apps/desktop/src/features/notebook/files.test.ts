import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { suggestPython } from "../../components/CodeEditor";
import { addOutput, sourceOf, variableName, type Cell, type Notebook, type Output, type Run } from "./doc";
import { fromJupyter, toHtml, toJupyter, toScript } from "./files";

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

describe("the files of a notebook", () => {
  it("writes a Jupyter notebook that Datara reads again", () => {
    const text = toJupyter(notebook, runs, ["ventas"]);
    const file = JSON.parse(text) as { cells: { source: string[]; outputs: { output_type: string }[]; execution_count: number }[] };
    expect(file.cells[0].source.join("")).toContain("def table(name):");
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
    const script = toScript(notebook, ["ventas"]);
    expect(script).toContain("# %% [markdown]\n# # Sales");
    expect(script).toContain('for name in ["ventas"]:');
    const html = toHtml(notebook, runs);
    expect(html).toContain("<h1>Sales</h1>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("The first 2 of 9 rows.");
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
