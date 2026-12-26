import { useState } from "react";
import { Button, Dialog, DialogContent, TextField } from "../../components/ui";
import { isDataset, useAddress } from "./address";
import { useHasKey, useNotebookRun, usePushNotebook, useSubmitNotebook } from "./api";
import { KaggleError, KaggleKey } from "./KaggleKey";
import { Submissions } from "./Submissions";

const STATES: Record<string, string> = {
  complete: "Kaggle ran the notebook.",
  error: "The notebook has an error on Kaggle. Open it there to see the error.",
  cancelled: "Kaggle stopped the notebook.",
};

/** Saves the notebook in the Kaggle account of the user. Kaggle runs it, and its file can go to a competition. */
export function PushDialog({ projectId, name, text, onClose }: { projectId: string; name: string; text: string; onClose: () => void }) {
  const [title, setTitle] = useState(name.slice(0, 50));
  const [internet, setInternet] = useState(false);
  const { address, setAddress } = useAddress(projectId);
  const hasKey = useHasKey().data === true;
  const push = usePushNotebook();
  const run = useNotebookRun(push.data);
  const submit = useSubmitNotebook();
  const status = run.data?.status;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Send the notebook to Kaggle" description="The notebook goes to your account as a private notebook, and Kaggle runs it. Its outputs do not go.">
        <div className="flex flex-col gap-4">
          <KaggleKey />
          {hasKey && (
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                submit.reset();
                push.mutate({ title: title.trim(), text, source: address, internet });
              }}
            >
              <TextField label="Title" hint="The same title makes a new version of the same notebook." maxLength={50} value={title} onChange={(e) => setTitle(e.target.value)} />
              <TextField
                label="Address of the competition or the dataset"
                hint="The notebook reads the original files there. They do not have the steps that you applied in Datara."
                placeholder="https://www.kaggle.com/competitions/titanic"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
              <label className="flex items-center gap-2">
                <input type="checkbox" className="accent-accent" checked={internet} onChange={(e) => setInternet(e.target.checked)} />
                Let the notebook use the internet. Many competitions do not accept this.
              </label>
              {push.error && <KaggleError message={push.error.message} />}
              <Button type="submit" className="self-end" disabled={title.trim().length < 5 || !address.trim() || push.isPending}>
                {push.isPending ? "Sending…" : "Send the notebook"}
              </Button>
            </form>
          )}
          {push.data && (
            <div role="status" className="flex flex-col gap-2 rounded-md border border-border p-3">
              <p>
                Version {push.data.version} is at <span className="break-all select-text">{push.data.address}</span>
              </p>
              <p>{(status && STATES[status]) ?? "Kaggle runs the notebook. You can close this window."}</p>
              {run.data?.message && <p className="text-xs text-danger-text">{run.data.message}</p>}
              {run.error && <KaggleError message={run.error.message} />}
              {status === "complete" && !isDataset(address) && (
                <>
                  <p className="text-xs text-text-muted">
                    To take part, the notebook must write the file submission.csv. The code save(data, &quot;submission&quot;) does this. A competition accepts only some
                    submissions each day.
                  </p>
                  {submit.error && <KaggleError message={submit.error.message} />}
                  {submit.data ? (
                    <p>{submit.data}</p>
                  ) : (
                    <Button
                      className="self-start"
                      disabled={submit.isPending}
                      onClick={() => submit.mutate({ competition: address, name: push.data.name, version: push.data.version, note: "" })}
                    >
                      {submit.isPending ? "Sending…" : "Send its result to the competition"}
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
          {hasKey && <Submissions address={address} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
