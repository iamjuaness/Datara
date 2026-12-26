import { useState } from "react";
import { Button, Dialog, DialogClose, DialogContent, TextField } from "../../components/ui";
import { useWebFile } from "../datasets/api";

export type WebFile = { path: string; address: string };

/** Asks for a web address and reads its file. The import dialog then shows the data. */
export function WebDialog({ projectId, open, onClose, onFile }: { projectId: string; open: boolean; onClose: () => void; onFile: (file: WebFile) => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && (
        <DialogContent title="Get data from the web" description="Enter the address of a data file, of a service that answers with JSON, or of a Google sheet.">
          <WebForm projectId={projectId} onFile={onFile} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function WebForm({ projectId, onFile }: { projectId: string; onFile: (file: WebFile) => void }) {
  const [text, setText] = useState("");
  const read = useWebFile(projectId);
  const address = text.trim();
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        read.mutate(address, { onSuccess: (path) => onFile({ path, address }) });
      }}
    >
      <TextField
        label="Address"
        hint="A refresh reads the address again. Share a Google sheet with all the persons who have the link."
        placeholder="https://example.com/sales.csv"
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
      />
      {read.error && (
        <p role="alert" className="text-xs text-danger-text">
          {read.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button type="submit" disabled={address === "" || read.isPending}>
          {read.isPending ? "Reading the address…" : "Continue"}
        </Button>
      </div>
    </form>
  );
}
