import { useState } from "react";
import { Button, Dialog, DialogContent, TextField } from "../../components/ui";
import { useDeriveDataset } from "../datasets/api";
import { parseRows, rowsQuery } from "./paste";
import { useWorkspace } from "./context";

const EXAMPLE = "region\tgoal\nNorth\t12000\nSouth\t9500";

/** Makes a small table from typed or copied cells, for example the goals of each month. */
export function EnterDataDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { project, datasets } = useWorkspace();
  const derive = useDeriveDataset(project.id);
  const [name, setName] = useState("Goals");
  const [text, setText] = useState("");
  const rows = parseRows(text);
  const [header = [], ...body] = rows;
  const problem =
    datasets.length === 0
      ? "Import a file first."
      : body.length === 0
        ? "Enter a row of column names and one or more rows of data."
        : new Set(header.map((h) => h.toLowerCase())).size < header.length || header.includes("")
          ? "Each column needs a different name."
          : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title="Enter data"
        description="Paste cells from Excel, or type rows with commas. The first row has the names of the columns."
        size="lg"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (problem) return;
            derive.mutate(
              // The rows do not use the first table. The engine needs one table to start.
              { datasetId: datasets[0].id, name, steps: [{ op: "sql", query: rowsQuery(rows) }] },
              {
                onSuccess: () => {
                  setText("");
                  onClose();
                },
              },
            );
          }}
        >
          <TextField label="Table name" value={name} onChange={(e) => setName(e.target.value)} className="w-72" />
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Cells</span>
            <textarea
              rows={6}
              value={text}
              placeholder={EXAMPLE}
              spellCheck={false}
              onChange={(e) => setText(e.target.value)}
              className="rounded-md border border-border bg-bg px-3 py-2 font-mono text-text placeholder:text-text-muted"
            />
          </label>
          {body.length > 0 && (
            <div className="max-h-48 overflow-auto rounded-md border border-border">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">The rows of the new table</caption>
                <thead className="sticky top-0 bg-surface-raised">
                  <tr>
                    {header.map((h, i) => (
                      <th key={i} scope="col" className="px-3 py-1.5 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {body.slice(0, 50).map((row, r) => (
                    <tr key={r} className="border-t border-border">
                      {header.map((_, i) => (
                        <td key={i} className="px-3 py-1">
                          {row[i]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(problem ?? derive.error?.message) && (
            <p role={derive.error ? "alert" : undefined} className="text-xs text-text-muted">
              {derive.error?.message ?? problem}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" disabled={problem !== null || derive.isPending}>
              Make table
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
