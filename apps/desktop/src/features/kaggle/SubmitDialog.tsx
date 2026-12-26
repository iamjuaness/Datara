import { save } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { Button, Dialog, DialogContent, Select, TextField } from "../../components/ui";
import type { DatasetDetail } from "../datasets/api";
import { useAddress } from "./address";
import { useCheck, useHasKey, useSubmit } from "./api";
import { KaggleError, KaggleKey } from "./KaggleKey";
import { Submissions } from "./Submissions";

/** Checks a table with the sample file of a competition, writes the CSV file and sends it to Kaggle. */
export function SubmitDialog({ dataset, datasets, onClose }: { dataset: DatasetDetail; datasets: DatasetDetail[]; onClose: () => void }) {
  const others = datasets.filter((d) => d.id !== dataset.id);
  const guess = others.find((d) => /sample|submission/i.test(d.name)) ?? others.at(0);
  const [sampleId, setSampleId] = useState(guess?.id ?? "");
  const [note, setNote] = useState("");
  const { address, setAddress } = useAddress(dataset.project_id);
  const hasKey = useHasKey().data === true;
  const check = useCheck();
  const submit = useSubmit();
  const found = check.data;
  const correct = found?.problems.length === 0;
  const rows = found && `${found.rows.toLocaleString("en")} rows with the columns ${found.columns.join(", ")}`;

  async function writeFile() {
    const path = await save({ defaultPath: "submission.csv", filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (path) check.mutate({ datasetId: dataset.id, sampleId, path });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Send to Kaggle" description={`Compare "${dataset.name}" with the sample file of the competition, then send it.`}>
        <div className="flex flex-col gap-4">
          {others.length === 0 ? (
            <p>Import the sample file of the competition first. Its usual name is sample_submission.csv.</p>
          ) : (
            <>
              <div className="flex items-end gap-3">
                <Select
                  label="Sample file"
                  className="flex-1"
                  value={sampleId}
                  onChange={(id) => {
                    setSampleId(id);
                    check.reset();
                    submit.reset();
                  }}
                  options={Object.fromEntries(others.map((d) => [d.id, d.name]))}
                />
                <Button variant="secondary" disabled={check.isPending} onClick={() => check.mutate({ datasetId: dataset.id, sampleId, path: null })}>
                  {check.isPending ? "Checking…" : "Check"}
                </Button>
              </div>
              {check.error && <KaggleError message={check.error.message} />}
              {found && !correct && (
                <div role="alert" className="rounded-md border border-danger p-3">
                  <p className="font-medium">The table does not agree with the sample. Kaggle would not accept it.</p>
                  <ul className="mt-1 list-disc pl-5">
                    {found.problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
              {found && correct && (
                <div role="status" className="rounded-md border border-border p-3">
                  <p className="font-medium">
                    {check.variables.path ? "The file is saved" : "The table is correct"}: {rows}.
                  </p>
                  {found.ignored.length > 0 && <p className="text-xs text-text-muted">These columns do not go to the file: {found.ignored.join(", ")}.</p>}
                  <Button variant="secondary" size="sm" className="mt-2" disabled={check.isPending} onClick={() => void writeFile()}>
                    Save the CSV file…
                  </Button>
                </div>
              )}
              <KaggleKey />
              {hasKey && (
                <form
                  className="flex flex-col gap-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    submit.mutate({ datasetId: dataset.id, sampleId, competition: address, note });
                  }}
                >
                  <TextField
                    label="Address of the competition"
                    placeholder="https://www.kaggle.com/competitions/titanic"
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                      submit.reset();
                    }}
                  />
                  <TextField label="Note" hint="Optional. It helps you to know this submission later." maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                  <p className="text-xs text-text-muted">
                    {correct ? `This action sends ${rows} to Kaggle.` : "Check the table before you send it."} A competition accepts only some submissions each day.
                  </p>
                  {submit.error && <KaggleError message={submit.error.message} />}
                  {submit.data && <p role="status">{submit.data}</p>}
                  <Button type="submit" className="self-end" disabled={!correct || !address.trim() || submit.isPending || submit.isSuccess}>
                    {submit.isPending ? "Sending…" : "Send to Kaggle"}
                  </Button>
                  <Submissions address={address} />
                </form>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
