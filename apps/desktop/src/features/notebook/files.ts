import { Marked } from "marked";
import { z } from "zod";
import { newId } from "../report/doc";
import { pythonText, sourceOf, type Cell, type Notebook, type Output, type Run } from "./doc";

/** A table of the project, with the name of the file that it came from. */
type TableFile = { name: string; source: { original_name: string } };

/** The files on Kaggle keep their names, but the user can give another name to a table. */
function originalFiles(tables: TableFile[]): string {
  const other = tables.filter(({ name, source: { original_name: file } }) => /\.(csv|tsv|parquet)$/i.test(file) && file.replace(/\.\w+$/, "") !== name);
  return other.map((t) => `${pythonText(t.name)}: ${pythonText(t.source.original_name)}`).join(", ");
}

/**
 * The code that `table`, `save` and the SQL cells need out of Datara.
 * shortcut: a query must name its tables. The name `data` works only in Datara.
 */
function setup(notebook: Notebook, tables: TableFile[]): string {
  const hasSql = notebook.cells.some((c) => c.kind === "sql");
  const logs = notebook.cells.some((c) => c.source.includes("log_model("));
  const lines = [
    "# Datara made this cell. Export each table from Datara to this folder as a Parquet or CSV file.",
    "# On Kaggle, the notebook reads the original files.",
    "from pathlib import Path",
    "",
    ...(hasSql ? ["import duckdb  # pip install duckdb"] : []),
    "import pandas as pd",
    "import pyarrow.parquet as pq",
    "",
    "",
    `FILES = {${originalFiles(tables)}}`,
    "",
    "",
    "def table(name):",
    '    names = [f"{name}.parquet", f"{name}.csv", f"{name}.tsv", *([FILES[name]] if name in FILES else [])]',
    '    kaggle = [path for file in names for path in sorted(Path("/kaggle/input").rglob(file))]',
    "    for path in [*map(Path, names), *kaggle]:",
    "        if not path.exists():",
    "            continue",
    '        if path.suffix.lower() == ".parquet":',
    "            return pq.read_table(path).to_pandas(date_as_object=False)",
    '        return pd.read_csv(path, sep="\\t" if path.suffix.lower() == ".tsv" else ",")',
    '    raise FileNotFoundError(f"Export the table {name} from Datara to {Path.cwd()} as a Parquet file.")',
    "",
    "",
    "def save(data, name):",
    '    data.to_parquet(f"{name}.parquet")',
    '    if name == "submission":',
    '        data.to_csv("submission.csv", index=False)',
  ];
  if (logs) lines.push("", "", "def log_model(name, **result):", '    print(f"Result of {name}: {result}")');
  if (hasSql) {
    lines.push(
      "",
      "",
      "def sql(query):",
      "    connection = duckdb.connect()",
      `    for name in [${tables.map((t) => pythonText(t.name)).join(", ")}]:`,
      "        if name.lower() in query.lower():",
      "            connection.register(name, table(name))",
      "    return connection.sql(query).df()",
    );
  }
  return lines.join("\n");
}

/** A SQL cell as Python code. */
function sqlCode(cell: Cell): string {
  const query = cell.source.replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"');
  return `${cell.variable} = sql("""\n${query}\n""")\n${cell.variable}`;
}

const codeOf = (cell: Cell) => (cell.kind === "sql" ? sqlCode(cell) : cell.source);

/** The lines of a text with their ends, like Jupyter saves them. */
const lines = (text: string) => text.split(/(?<=\n)/);

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function tableHtml(output: Extract<Output, { type: "table" }>): string {
  const head = output.columns.map((c) => `<th>${escape(c.name)}</th>`).join("");
  const body = output.rows.map((row) => `<tr>${row.map((v) => `<td>${escape(v ?? "")}</td>`).join("")}</tr>`).join("\n");
  const more = output.total_rows > output.rows.length ? `<p>The first ${output.rows.length} of ${output.total_rows} rows.</p>` : "";
  return `<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>${more}`;
}

function jupyterOutput(output: Output) {
  switch (output.type) {
    case "text":
      return { output_type: "stream", name: output.stream, text: lines(output.text) };
    case "image":
      return { output_type: "display_data", metadata: {}, data: { "image/png": output.data, "text/plain": ["<Figure>"] } };
    case "table":
      return {
        output_type: "display_data",
        metadata: {},
        data: { "text/html": lines(tableHtml(output)), "text/plain": [`${output.total_rows} rows × ${output.total_columns} columns`] },
      };
    case "error":
      return { output_type: "error", ename: output.name, evalue: output.message, traceback: output.trace.split("\n") };
  }
}

/** Writes a Jupyter notebook. A SQL cell becomes Python code, and its metadata keeps the query for Datara. */
export function toJupyter(notebook: Notebook, runs: Record<string, Run>, tables: TableFile[]): string {
  const code = (id: string, source: string, datara: object, run?: Run) => ({
    cell_type: "code",
    id: id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64),
    metadata: { datara },
    source: lines(source),
    execution_count: run?.number ?? null,
    outputs: run?.outputs.map(jupyterOutput) ?? [],
  });
  const cells = notebook.cells.map((cell) => {
    if (cell.kind === "text") return { cell_type: "markdown", id: cell.id.slice(0, 64), metadata: {}, source: lines(cell.source) };
    const datara = cell.kind === "sql" ? { kind: "sql", query: cell.source, variable: cell.variable } : { kind: "python" };
    // The output of other code is not the output of this cell.
    const run = runs[cell.id] as Run | undefined;
    return code(cell.id, codeOf(cell), datara, run?.source === sourceOf(cell) ? run : undefined);
  });
  const file = {
    cells: [code("datara-setup", setup(notebook, tables), { kind: "setup" }), ...cells],
    metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" }, language_info: { name: "python" } },
    nbformat: 4,
    nbformat_minor: 5,
  };
  return `${JSON.stringify(file, null, 1)}\n`;
}

/** Writes a Python script with the `# %%` marks that the editors know. */
export function toScript(notebook: Notebook, tables: TableFile[]): string {
  const cells = notebook.cells.map((cell) =>
    cell.kind === "text" ? `# %% [markdown]\n${cell.source.split("\n").map((l) => `# ${l}`.trimEnd()).join("\n")}` : `# %%\n${codeOf(cell)}`,
  );
  return `${[`# %%\n${setup(notebook, tables)}\n\n\ndef display(*values):\n    print(*values, sep="\\n")`, ...cells].join("\n\n")}\n`;
}

const jupyterSchema = z.object({
  cells: z.array(
    z.object({
      cell_type: z.string(),
      source: z.union([z.string(), z.array(z.string())]),
      metadata: z.object({ datara: z.object({ kind: z.string(), query: z.string(), variable: z.string() }).partial().optional().catch(undefined) }).optional(),
    }),
  ),
});

/** Reads a Jupyter notebook. The commands of IPython become comments. It throws an error for another file. */
export function fromJupyter(text: string, name: string): Notebook {
  let parsed: z.infer<typeof jupyterSchema>;
  try {
    parsed = jupyterSchema.parse(JSON.parse(text));
  } catch {
    throw new Error("The file is not a Jupyter notebook of version 4.");
  }
  const cells = parsed.cells.flatMap((cell): Cell[] => {
    const source = Array.isArray(cell.source) ? cell.source.join("") : cell.source;
    const datara = cell.metadata?.datara;
    if (datara?.kind === "setup") return [];
    if (datara?.kind === "sql" && datara.query !== undefined) return [{ id: newId(), kind: "sql", source: datara.query, variable: datara.variable ?? "result" }];
    if (cell.cell_type !== "code") return [{ id: newId(), kind: "text", source, variable: "result" }];
    return [{ id: newId(), kind: "python", source: source.replace(/^(\s*)([%!])/gm, "$1# $2"), variable: "result" }];
  });
  return { id: newId(), name, cells };
}

const page = new Marked({
  renderer: {
    // The HTML of a text can have a script.
    html: ({ text }) => escape(text),
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      return /^https?:/i.test(href) ? `<a href="${escape(href)}">${text}</a>` : text;
    },
    image: ({ text }) => `[${escape(text)}]`,
  },
});

const STYLE = `body{font:14px/1.5 "Segoe UI",system-ui,sans-serif;max-width:960px;margin:32px auto;padding:0 16px;color:#201f1e}
pre{background:#f3f2f1;padding:10px;border-radius:4px;overflow:auto;font:13px/1.5 Consolas,monospace;white-space:pre-wrap}
.output{border-left:3px solid #d8d5d2;padding-left:12px;margin:8px 0 24px;overflow:auto}.output pre{background:none;padding:0;margin:4px 0}
.error{color:#a4262c}table{border-collapse:collapse;font-size:12px}th,td{border:1px solid #d8d5d2;padding:3px 8px;text-align:left}
img{max-width:100%}.note{color:#605e5c;font-size:12px}`;

/** Writes one HTML page with the texts, the code and the outputs. It has no script. */
export function toHtml(notebook: Notebook, runs: Record<string, Run>): string {
  const outputs = (output: Output) => {
    switch (output.type) {
      case "text":
        return `<pre>${escape(output.text)}</pre>`;
      case "table":
        return tableHtml(output);
      case "image":
        return `<img alt="Figure" src="data:image/png;base64,${output.data}">`;
      case "error":
        return `<pre class="error">${escape(`${output.name}: ${output.message}`)}</pre>`;
    }
  };
  const cells = notebook.cells.map((cell) => {
    if (cell.kind === "text") return page.parse(cell.source, { async: false });
    const run = runs[cell.id] as Run | undefined;
    const old = run && run.source !== sourceOf(cell) ? '<p class="note">The code changed after this output.</p>' : "";
    return `<pre>${escape(cell.source)}</pre>${run ? `<div class="output">${old}${run.outputs.map(outputs).join("\n")}</div>` : ""}`;
  });
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${escape(notebook.name)}</title><style>${STYLE}</style></head>
<body><h1>${escape(notebook.name)}</h1>
${cells.join("\n")}
</body></html>
`;
}

