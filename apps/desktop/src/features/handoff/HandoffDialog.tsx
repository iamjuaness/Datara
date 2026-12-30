import { useQueryClient } from "@tanstack/react-query";
import { open, save } from "@tauri-apps/plugin-dialog";
import { useId, useState } from "react";
import { Button, Dialog, DialogClose, DialogContent, Select, TextField } from "../../components/ui";
import { EXPORT_FORMATS, type ExportFormat } from "../datasets/api";
import { findingsOf } from "../guide/findings";
import { useCancelJob, useJobs } from "../jobs/api";
import { useWorkspace } from "../workspace/context";
import { useCheck, useHandoff, type Tool } from "./api";

const TOOLS: Record<Tool, { label: string; about: string; file?: string }> = {
  power_bi: { label: "Power BI", about: "A project (PBIP) with the tables, the relationships, the measures and an empty report." },
  tableau: { label: "Tableau", about: "A data source (TDS) with the tables, the relationships and the calculated fields. It has no .hyper file, because this format needs a package of Tableau." },
  excel: { label: "Excel", about: "One workbook with a sheet for each table, the dictionary and the applied steps.", file: "xlsx" },
  code: { label: "Python and R", about: "Two scripts that repeat the steps on the original data and compare the result with Datara." },
  quarto: { label: "Quarto", about: "A document (QMD) with the question, the method, the findings and code that reads the tables." },
  sqlite: { label: "SQLite", about: "One database with all the tables and the indexes of the relationships.", file: "sqlite" },
  files: { label: "Data files", about: "One file for each table, in the format that you select." },
};

/** Takes the project to another tool (stage 33). The export runs in a job. */
export function HandoffDialog({ onClose }: { onClose: () => void }) {
  const { project, tables: allTables, model, report } = useWorkspace();
  const client = useQueryClient();
  const ids = useId();
  const [tool, setTool] = useState<Tool>("power_bi");
  const [format, setFormat] = useState<ExportFormat>("dta");
  const [name, setName] = useState(project.name);
  const [skipped, setSkipped] = useState<string[]>([]);
  const tables = allTables.filter((t) => !skipped.includes(t.id));
  const choice = { tool, format, name: name.trim(), tables };
  const texts = { model: model.doc, about: report.doc.about, findings: [] };
  const check = useCheck(project.id, choice, allTables, texts);
  const handoff = useHandoff(project.id);
  const jobs = useJobs(project.id).data;
  const cancel = useCancelJob();
  const [problem, setProblem] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const { label, about, file } = TOOLS[tool];

  async function start() {
    setProblem(null);
    setPreparing(true);
    try {
      // The system asks before it replaces a file. In a folder, Datara always makes a new folder.
      const path = file
        ? await save({ defaultPath: `${choice.name}.${file}`, filters: [{ name: label, extensions: [file] }] })
        : await open({ directory: true, title: "Select the folder for the export" });
      if (!path) return;
      const findings = tool === "quarto" ? await findingsOf(client, report.doc, allTables, model.doc) : [];
      await handoff.mutateAsync({ choice, allTables, texts: { ...texts, findings }, path });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setPreparing(false);
    }
  }

  const done = handoff.data;
  const job = jobs?.find((j) => j.id === done?.job?.id) ?? done?.job;
  const running = job?.status === "pending" || job?.status === "running";
  const plan = done ?? check.data;
  const list = (
    <>
      {plan && plan.untranslated.length > 0 && (
        <section aria-labelledby={`${ids}-missing`} className="rounded-md border border-border bg-bg p-3">
          <h3 id={`${ids}-missing`} className="font-medium">
            Not translated ({plan.untranslated.length})
          </h3>
          <p className="mb-2 text-xs text-text-muted">Datara does not change a calculation in silence. Make these parts again in the other tool.</p>
          <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto text-xs">
            {plan.untranslated.map((part, i) => (
              <li key={i}>
                <span className="font-medium">
                  {part.tool}: {part.item}
                </span>
                <span className="block text-text-muted">{part.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {plan?.untranslated.length === 0 && <p className="text-xs text-text-muted">All the parts have a translation.</p>}
      {plan && plan.notes.length > 0 && (
        <ul aria-label="Notes" className="flex list-disc flex-col gap-1 pl-5 text-xs text-text-muted">
          {plan.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </>
  );

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent title="Take the project to another tool" description="Continue the work in the program that you or your team use." size="lg">
        {done && job ? (
          <div className="flex flex-col gap-4">
            <p role="status" className={job.status === "failed" ? "text-danger-text" : undefined}>
              {running
                ? `Datara writes the export: ${Math.round((job.progress ?? 0) * 100)}%. ${job.message ?? ""}`
                : job.status === "completed"
                  ? `The export is in ${done.path}`
                  : job.status === "cancelled"
                    ? "You stopped the export. It left no files."
                    : (job.message ?? "The export failed.")}
            </p>
            {list}
            <div className="flex justify-end gap-2">
              {running ? (
                <Button variant="secondary" onClick={() => cancel.mutate(job.id)}>
                  Stop
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => handoff.reset()}>
                  Make another export
                </Button>
              )}
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            </div>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void start();
            }}
          >
            <fieldset>
              <legend className="mb-1.5 font-medium">Tool</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Object.entries(TOOLS).map(([value, { label }]) => (
                  <label key={value} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 has-checked:border-accent">
                    <input type="radio" name="tool" className="accent-accent" value={value} checked={tool === value} onChange={() => setTool(value as Tool)} />
                    {label}
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-text-muted">{about}</p>
            </fieldset>
            {tool === "files" && (
              <Select label="Format" value={format} onChange={setFormat} options={EXPORT_FORMATS} />
            )}
            <TextField label="Name of the export" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <fieldset>
              <legend className="mb-1.5 font-medium">Tables</legend>
              <div className="flex max-h-32 flex-col gap-1.5 overflow-y-auto">
                {allTables.map((table) => (
                  <label key={table.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={!skipped.includes(table.id)}
                      onChange={(e) => setSkipped((s) => (e.target.checked ? s.filter((id) => id !== table.id) : [...s, table.id]))}
                    />
                    {table.name}
                  </label>
                ))}
              </div>
              {tables.length === 0 && <p className="mt-1 text-xs text-text-muted">Select one or more tables.</p>}
            </fieldset>
            {check.isFetching && !check.data && <p className="text-xs text-text-muted">Datara finds the parts without a translation…</p>}
            {list}
            {(problem ?? check.error?.message) && (
              <p role="alert" className="text-xs text-danger-text">
                {problem ?? check.error?.message}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">Cancel</Button>
              </DialogClose>
              <Button type="submit" disabled={preparing || tables.length === 0 || choice.name === ""}>
                {file ? "Choose file and export" : "Choose folder and export"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
