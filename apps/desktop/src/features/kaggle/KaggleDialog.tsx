import { Button, Dialog, DialogClose, DialogContent, TextField } from "../../components/ui";
import { isDataset, useAddress } from "./address";
import { useDownload, useHasKey } from "./api";
import { KaggleError, KaggleKey } from "./KaggleKey";

/** Reads the data of a competition or of a dataset. The import dialog then shows the files. */
export function KaggleDialog({ projectId, onFile, onClose }: { projectId: string; onFile: (path: string) => void; onClose: () => void }) {
  const { address, setAddress } = useAddress(projectId);
  const hasKey = useHasKey().data;
  const download = useDownload(projectId);
  // Kaggle gives a public dataset to all the persons.
  const ready = hasKey === true || isDataset(address);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Get data from Kaggle" description="Datara downloads the files, and you select the ones to import.">
        <div className="flex flex-col gap-4">
          <KaggleKey />
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              download.mutate(address, { onSuccess: onFile });
            }}
          >
            <TextField
              label="Address of the competition or the dataset"
              hint="For a competition, join it and accept its rules on its page first. A public dataset needs no key."
              placeholder="https://www.kaggle.com/competitions/titanic"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
            {download.error && <KaggleError message={download.error.message} />}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">Cancel</Button>
              </DialogClose>
              <Button type="submit" disabled={!address.trim() || !ready || download.isPending}>
                {download.isPending ? "Downloading…" : "Download"}
              </Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
