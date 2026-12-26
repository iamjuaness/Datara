import { DataGrid } from "../data/DataGrid";
import type { Output } from "./doc";

/** The outputs of a cell. */
export function Outputs({ outputs }: { outputs: Output[] }) {
  return outputs.map((output, i) => <One key={i} output={output} />);
}

function One({ output }: { output: Output }) {
  switch (output.type) {
    case "text":
      return (
        <pre className={`max-h-96 overflow-auto font-mono text-xs whitespace-pre-wrap ${output.stream === "stderr" ? "text-warning" : ""}`}>{output.text}</pre>
      );
    case "table":
      return (
        <div className="flex max-h-80 flex-col gap-1">
          <div className="flex min-h-0 overflow-hidden rounded border border-border">
            <DataGrid label="Table of the cell" page={output} />
          </div>
          <p className="text-xs text-text-muted">
            {output.total_rows.toLocaleString("en")} rows × {output.total_columns.toLocaleString("en")} columns
            {output.total_rows > output.rows.length && `. The table shows the first ${output.rows.length} rows.`}
          </p>
        </div>
      );
    case "image":
      return <img alt="Figure of the cell" src={`data:image/png;base64,${output.data}`} className="max-w-full self-start rounded bg-white" />;
    case "error":
      return (
        <div role="alert" className="rounded border border-danger/40 bg-danger/5 px-3 py-2">
          <p className="text-danger-text">
            <strong>{output.name}</strong>
            {output.line !== null && ` in line ${output.line}`}: {output.message}
          </p>
          {output.trace && (
            <details className="mt-1 text-xs">
              <summary className="cursor-pointer text-text-muted">Details</summary>
              <pre className="mt-1 max-h-80 overflow-auto font-mono whitespace-pre-wrap">{output.trace}</pre>
            </details>
          )}
        </div>
      );
  }
}
