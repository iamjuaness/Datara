import { useState, type FormEvent } from "react";
import { Button, Dialog, DialogContent, Select } from "../../components/ui";
import { ColumnChecks, ColumnSelect } from "../analyze/columns";
import { metricsOf } from "../models/goals";
import type { Table } from "../model/doc";
import { isKey } from "../report/fields";
import { useInstallPackage, usePackages } from "./api";
import { newId } from "../report/doc";
import type { Notebook } from "./doc";
import { FLOW_PACKAGES, flowCells } from "./templates/ml";

const options = (values: Partial<Record<string, string>>) =>
  Object.entries(values)
    .filter(([key]) => key !== "")
    .map(([key, text]) => (
      <option key={key} value={key}>
        {text}
      </option>
    ));

/** Makes a notebook with the complete flow of machine learning for a table (stage 25). */
export function TemplateDialog({ projectId, tables, tableId, onCreate, onClose }: { projectId: string; tables: Table[]; tableId: string | null; onCreate: (notebook: Notebook) => void; onClose: () => void }) {
  const [trainId, setTrainId] = useState(tableId ?? tables[0].id);
  const train = tables.find((t) => t.id === trainId) ?? tables[0];
  const columns = train.columns.map((c) => c.name);
  const others = tables.filter((t) => t.id !== train.id);
  // `null` is the suggestion of Datara.
  const [test, setTest] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [metric, setMetric] = useState("auto");
  const [id, setId] = useState<string | null>(null);
  const [group, setGroup] = useState("");
  const [ignored, setIgnored] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chosenTest = test ?? others.find((t) => /test|prueba/i.test(t.name))?.id ?? "";
  const keys = columns.filter(isKey);
  const chosenId = id ?? (keys[0] !== target ? keys[0] : undefined) ?? "";
  const rest = columns.filter((c) => c !== target && c !== chosenId && c !== group);
  const notUsed = (ignored ?? keys).filter((c) => rest.includes(c));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!target) return setError("Select the column to predict.");
    if (notUsed.length === rest.length) return setError("The models need one column or more to learn from.");
    const cells = flowCells({
      TRAIN: train.name,
      TEST: tables.find((t) => t.id === chosenTest)?.name ?? null,
      TARGET: target,
      METRIC: metric,
      ID: chosenId || null,
      IGNORE: notUsed,
      GROUP: group || null,
    });
    onCreate({ id: newId(), name: `Predict ${target}`.slice(0, 100), cells });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Predict a column" description="Datara makes a notebook with the complete flow: know the data, prepare them, compare and improve the models, test the best one and explain it. You can change all the cells.">
        <form aria-label="Predict a column" className="flex flex-col gap-4" onSubmit={submit}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Table to learn from"
              value={train.id}
              onChange={(value) => {
                setTrainId(value);
                setTarget("");
                setId(null);
                setGroup("");
                setIgnored(null);
              }}
              options={Object.fromEntries(tables.map((t) => [t.id, t.name]))}
            />
            <Select label="Column to predict" value={target} onChange={setTarget}>
              <option value="">Select a column</option>
              {options(Object.fromEntries(columns.map((c) => [c, c])))}
            </Select>
            <Select label="Table for the test" value={chosenTest} onChange={setTest}>
              <option value="">20% of the rows of {train.name}</option>
              {options(Object.fromEntries(others.map((t) => [t.id, t.name])))}
            </Select>
            <Select label="Score to improve" value={metric} onChange={setMetric}>
              <option value="auto">The one that fits (recommended)</option>
              <optgroup label="For a class">{options(metricsOf("classification"))}</optgroup>
              <optgroup label="For a number">{options(metricsOf("regression"))}</optgroup>
            </Select>
            <ColumnSelect label="Column that identifies a row" value={chosenId} onChange={setId} best={keys} all={columns.filter((c) => c !== target)} optional />
            <ColumnSelect label="Keep these rows together" value={group} onChange={setGroup} best={[]} all={columns.filter((c) => c !== target)} optional />
          </div>
          <p className="text-xs text-text-muted">
            If the table for the test has the column to predict, the notebook tests the models with it. If not, the notebook predicts its rows. Rows of the same patient, client or place must stay together.
          </p>
          <div className="max-h-32 overflow-y-auto text-xs">
            <ColumnChecks legend="Columns that the models must not use" columns={rest} checked={notUsed} onChange={setIgnored} />
          </div>
          <Extras projectId={projectId} />
          {error && (
            <p role="alert" className="text-danger-text">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" className="self-end">
            Make the notebook
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The optional packages of the template, with a button that installs the missing ones. */
function Extras({ projectId }: { projectId: string }) {
  const packages = usePackages(projectId);
  const install = useInstallPackage(projectId);
  const [current, setCurrent] = useState<string | null>(null);
  if (!packages.data) return null;
  const installed = packages.data.packages.map((p) => p.split(" ")[0].replace(/_/g, "-").toLowerCase());
  const missing = FLOW_PACKAGES.filter((p) => !installed.includes(p));
  if (missing.length === 0) return <p className="text-xs text-text-muted">The optional packages are installed: {FLOW_PACKAGES.join(", ")}.</p>;

  async function installAll() {
    try {
      for (const name of missing) {
        setCurrent(name);
        await install.mutateAsync(name);
      }
    } catch {
      // The mutation keeps the error for the text below.
    }
    setCurrent(null);
  }

  return (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <p className="min-w-0 flex-1 text-text-muted">
        <span className="font-medium text-text">Optional packages: </span>
        {missing.join(", ")}. They add models, a better search and the explanation of each prediction. They need about 750 MB. The notebook also works without them.
      </p>
      <Button size="sm" variant="secondary" disabled={current !== null} onClick={() => void installAll()}>
        {current ? `Installing ${current}…` : "Install them"}
      </Button>
      {install.error && (
        <p role="alert" className="w-full text-danger-text">
          {install.error.message}
        </p>
      )}
    </div>
  );
}
