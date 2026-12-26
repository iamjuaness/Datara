import { useState } from "react";
import { Button, Dialog, DialogContent, Select } from "../../components/ui";
import type { ModelMeasure, Table } from "../model/doc";
import { useWorkspace } from "../workspace/context";
import type { Page } from "./doc";
import { useFacts } from "./facts";
import type { TableFacts } from "./quickReport";
import { AREAS, candidates, fromTemplate, missing, ROLES, suggest, type Area, type Roles } from "./templates";

/** Makes the report of an area. Datara proposes the column of each datum, and the user can change it. */
export function TemplateDialog({ area, onClose, onCreate }: { area: Area; onClose: () => void; onCreate: (pages: Page[], measures: ModelMeasure[]) => void }) {
  const { tables, tableId } = useWorkspace();
  const [chosen, setChosen] = useState(() => (tables.find((t) => t.id === tableId) ?? tables[0]).id);
  const table = tables.find((t) => t.id === chosen) ?? tables[0];
  const facts = useFacts(table);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={`${AREAS[area]} report`} description="Tell Datara what each column is. It makes the measures, the charts and the filters. You can change all of it later." size="lg">
        <div className="flex flex-col gap-4">
          {tables.length > 1 && <Select label="Table" value={table.id} onChange={setChosen} options={Object.fromEntries(tables.map((t) => [t.id, t.name]))} />}
          {facts.error && (
            <p role="alert" className="text-danger-text">
              {facts.error.message}
            </p>
          )}
          {facts.isPending && <p className="text-text-muted">Datara reads the columns…</p>}
          {facts.data && <Columns key={table.id} area={area} table={table} facts={facts.data} onClose={onClose} onCreate={onCreate} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Columns({ area, table, facts, onClose, onCreate }: { area: Area; table: Table; facts: TableFacts; onClose: () => void; onCreate: (pages: Page[], measures: ModelMeasure[]) => void }) {
  const { tables, model } = useWorkspace();
  const [roles, setRoles] = useState<Roles>(() => suggest(area, table, facts));
  const problem = missing(area, roles);
  const made = problem ? null : fromTemplate(area, roles, table, facts, model.doc, tables);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (made) onCreate(made.pages, made.measures);
      }}
    >
      <div className="grid grid-cols-3 gap-x-4 gap-y-3">
        {ROLES[area].map((role) => {
          const list = candidates(role, table, facts);
          const current = roles[role.key];
          return (
            <Select key={role.key} label={role.label} disabled={list.length === 0} value={current ? String(list.indexOf(current)) : ""} onChange={(at) => setRoles({ ...roles, [role.key]: at === "" ? undefined : list[Number(at)] })}>
              <option value="">Not in this table</option>
              {list.map((c, i) => (
                <option key={i} value={i}>
                  {c.dataset === table.id ? c.name : `${tables.find((t) => t.id === c.dataset)?.name}: ${c.name}`}
                </option>
              ))}
            </Select>
          );
        })}
      </div>
      {problem ? (
        <p role="alert" className="text-text-muted">
          {problem}
        </p>
      ) : (
        <p className="text-xs text-text-muted">
          Datara makes {made?.pages.length === 1 ? "one page" : `${made?.pages.length} pages`} and these measures: {made?.measures.map((m) => m.name).join(", ")}.
          {area === "people" && " These data are about persons. Before you share the report, check who can see it."}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!made}>
          Make the report
        </Button>
      </div>
    </form>
  );
}
