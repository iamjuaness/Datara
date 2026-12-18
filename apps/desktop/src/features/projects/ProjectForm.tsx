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

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ name, description: description.trim() === "" ? null : description });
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
