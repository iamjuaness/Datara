import { useState, type FormEvent } from "react";
import { Button, DialogClose, TextField } from "../../components/ui";
import type { ProjectInput } from "./api";

export type ProjectFormProps = {
  initial?: ProjectInput;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (input: ProjectInput) => void;
};

/** The name and description form of a project. The backend validates the values. */
export function ProjectForm({ initial, submitLabel, pending, error, onSubmit }: ProjectFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");

  const [isPrivate, setPrivate] = useState(initial?.private ?? false);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ name, description: description.trim() === "" ? null : description, private: isPrivate });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <TextField
        label="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={100}
        required
        autoFocus
      />
      <TextField
        label="Description"
        hint="Optional."
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        maxLength={2000}
      />
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1 accent-accent" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} />
        <span>
          <span className="font-medium">Private project</span>
          <span className="block text-xs text-text-muted">Its data go only to an AI model on this computer. An assistant gets only the names and the types of its columns. Use it for data that you must not give to other persons.</span>
        </span>
      </label>
      {error && (
        <p role="alert" className="text-xs text-danger-text">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
