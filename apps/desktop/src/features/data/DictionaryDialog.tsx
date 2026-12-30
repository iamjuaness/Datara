import { useQuery } from "@tanstack/react-query";
import { EyeOff, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Button, Dialog, DialogContent, Menu } from "../../components/ui";
import { useDictionary, useProfile, useRunProfile, useSaveCatalog, type Catalog, type DatasetDetail, type Dictionary, type PersonalKind, type Step } from "../datasets/api";
import { originOf, usesOf } from "../datasets/origin";
import { describe, typeName } from "../datasets/steps";
import { rowsQuery } from "../report/engine";
import { useWorkspace } from "../workspace/context";

export const PERSONAL: Record<PersonalKind, string> = {
  email: "Email",
  phone: "Phone",
  document: "Identity document",
  card: "Payment card",
  ip: "IP address",
  name: "Name of a person",
  address: "Address",
  birth_date: "Date of birth",
  other: "Personal data",
};

type Note = Catalog["columns"][number];
type Props = {
  dataset: DatasetDetail;
  /** The steps of the current version, and the version that they read. */
  steps: Step[];
  baseId: string;
  /** Adds a step to the table. */
  onStep: (step: Step) => void;
  onClose: () => void;
};

/** What each column means, where it comes from, who uses it and if it has personal data (stage 16). */
export function DictionaryDialog(props: Props) {
  const dictionary = useDictionary(props.dataset.id);
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent title={`Data dictionary of ${props.dataset.name}`} description="Tell other people what each column means. The report includes this dictionary." size="lg">
        {dictionary.error && (
          <p role="alert" className="text-danger-text">
            {dictionary.error.message}
          </p>
        )}
        {dictionary.data && <Editor {...props} dictionary={dictionary.data} />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ dataset, steps, baseId, onStep, onClose, dictionary }: Props & { dictionary: Dictionary }) {
  const { project, datasets, tables, model, report } = useWorkspace();
  const save = useSaveCatalog(dataset.id);
  const profile = useProfile(dataset.id, null);
  const makeProfile = useRunProfile(project.id);
  const [catalog, setCatalog] = useState(dictionary.catalog);
  // The columns of the source tell which columns came from another table.
  const source = useQuery(rowsQuery(dataset.id, [], 1, baseId)).data?.columns.map((c) => c.name);
  const table = tables.find((t) => t.id === dataset.id);
  const nameOf = (id: string) => datasets.find((d) => d.id === id)?.name ?? "another table";

  const noteOf = (name: string): Note => catalog.columns.find((n) => n.name === name) ?? { name, description: "", personal: null };
  const change = (note: Note) => setCatalog((c) => ({ ...c, columns: [...c.columns.filter((n) => n.name !== note.name), note] }));
  const hide = (step: Step) => save.mutate(catalog, { onSuccess: () => onStep(step) });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(catalog, { onSuccess: onClose });
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">What is this table?</span>
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="For example: one row for each order of the online shop, from 2024."
          className="rounded-md border border-border bg-bg px-2.5 py-1.5"
          value={catalog.description}
          onChange={(e) => setCatalog((c) => ({ ...c, description: e.target.value }))}
        />
      </label>
      <ul aria-label="Columns" className="flex flex-col divide-y divide-border rounded-md border border-border">
        {dataset.columns.map((column) => {
          const note = noteOf(column.name);
          const found = dictionary.personal.find((p) => p.column === column.name)?.kind;
          const kind = note.personal === false ? undefined : (found ?? (note.personal ? "other" : undefined));
          const origin = originOf(steps, column.name);
          const uses = table ? usesOf(table, column.name, model.doc, report.doc, nameOf) : [];
          const from = origin.columns.map((name) => (!source || source.includes(name) ? name : `${name} (another table)`));
          return (
            <li key={column.name} className="flex flex-col gap-1.5 px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{column.name}</span>
                <span className="text-xs text-text-muted">{typeName(column.data_type)}</span>
                {kind && (
                  <span className="flex items-center gap-1 rounded bg-surface-raised px-1.5 py-0.5 text-xs">
                    <ShieldAlert size={12} aria-hidden className="text-danger-text" />
                    {PERSONAL[kind]}
                  </span>
                )}
                <select
                  aria-label={`Personal data in ${column.name}`}
                  className="ml-auto h-7 shrink-0 rounded-md border border-border bg-surface px-1.5 text-xs"
                  value={note.personal === null ? "auto" : note.personal ? "yes" : "no"}
                  onChange={(e) => change({ ...note, personal: e.target.value === "auto" ? null : e.target.value === "yes" })}
                >
                  <option value="auto">Personal data: Datara decides</option>
                  <option value="yes">It has personal data</option>
                  <option value="no">It has no personal data</option>
                </select>
                {kind && (
                  <Menu
                    align="end"
                    items={[
                      { label: "Replace with codes", onSelect: () => hide({ op: "mask", column: column.name, how: "code" }) },
                      { label: "Replace with asterisks", onSelect: () => hide({ op: "mask", column: column.name, how: "partial" }) },
                      { label: "Remove the column", onSelect: () => hide({ op: "drop", columns: [column.name] }) },
                    ]}
                  >
                    <Button size="sm" variant="secondary" aria-label={`Hide ${column.name}`}>
                      <EyeOff size={13} aria-hidden /> Hide
                    </Button>
                  </Menu>
                )}
              </div>
              <input
                aria-label={`Description of ${column.name}`}
                placeholder="What does it mean? Include the unit."
                maxLength={2000}
                className="h-8 rounded-md border border-border bg-bg px-2.5"
                value={note.description}
                onChange={(e) => change({ ...note, description: e.target.value })}
              />
              <p className="text-xs break-words text-text-muted">
                From {from.length ? from.join(", ") : "a calculation"} of {dataset.source.original_name}
                {origin.steps.length > 0 && `. Steps: ${origin.steps.map((s) => describe(s, new Map(datasets.map((d) => [d.id, d.name])))).join("; ")}`}
                {`. ${uses.length ? `Used in: ${uses.join(", ")}` : "No chart or measure uses it"}.`}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-text-muted">
        Datara never sends the values of a column with personal data to an AI provider. The step that hides a column changes the table and the report. The file and its first version on
        this computer keep the original values.
      </p>
      {profile.data === null && (
        <p className="text-xs text-text-muted">
          Without the profile of the table, Datara finds personal data only from the names of the columns.{" "}
          <button type="button" className="text-accent-text underline" disabled={makeProfile.isPending} onClick={() => makeProfile.mutate({ datasetId: dataset.id, versionId: null })}>
            Make the profile now
          </button>
        </p>
      )}
      {save.error && (
        <p role="alert" className="text-xs text-danger-text">
          {save.error.message}
        </p>
      )}
      <Button type="submit" className="self-end" disabled={save.isPending}>
        Save
      </Button>
    </form>
  );
}
