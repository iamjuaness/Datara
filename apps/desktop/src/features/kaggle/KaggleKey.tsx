import { useState } from "react";
import { Button, TextField } from "../../components/ui";
import { useDeleteKey, useHasKey, useSetKey } from "./api";

/** The form for the Kaggle key, or a button that removes the saved one. */
export function KaggleKey() {
  const hasKey = useHasKey();
  const setKey = useSetKey();
  const deleteKey = useDeleteKey();
  const [text, setText] = useState("");
  const error = hasKey.error ?? setKey.error ?? deleteKey.error;

  return (
    <div className="flex flex-col gap-2">
      {hasKey.data === false && (
        <form
          aria-label="Add the Kaggle key"
          className="flex items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setKey.mutate(text, { onSuccess: () => setText("") });
          }}
        >
          <TextField label="Kaggle key" type="password" autoComplete="off" className="flex-1" value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={!text.trim() || setKey.isPending}>
            {setKey.isPending ? "Checking…" : "Save key"}
          </Button>
        </form>
      )}
      <div className="flex items-center gap-3 text-xs text-text-muted">
        {hasKey.data === false ? (
          <p>
            Make an API token in the settings of your Kaggle account, and paste it here. You can also paste the text of the file kaggle.json. Datara keeps the key in the
            credential store of the operating system.
          </p>
        ) : (
          hasKey.data && (
            <>
              <p>This computer has your Kaggle key.</p>
              <Button variant="ghost" size="sm" disabled={deleteKey.isPending} onClick={() => deleteKey.mutate()}>
                Remove key
              </Button>
            </>
          )
        )}
      </div>
      {error && <KaggleError message={error.message} />}
    </div>
  );
}

export function KaggleError({ message }: { message: string }) {
  return (
    <p role="alert" className="text-xs text-danger-text">
      {message}
    </p>
  );
}
