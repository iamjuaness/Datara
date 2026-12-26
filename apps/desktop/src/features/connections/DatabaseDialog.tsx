import { Database, Pencil, Plus, Search, Table2, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, cn, Dialog, DialogContent, Select, TextField } from "../../components/ui";
import type { Preview } from "../datasets/api";
import { PreviewTable } from "../datasets/ImportDialog";
import {
  useConnections,
  useDeleteConnection,
  useImportQuery,
  usePreviewQuery,
  useRemoteTables,
  useSaveConnection,
  type Connection,
  type RemoteTable,
  type Server,
} from "./api";

const KINDS: Record<Server["kind"], string> = {
  postgres: "PostgreSQL",
  mysql: "MySQL or MariaDB",
  sqlserver: "SQL Server",
  oracle: "Oracle",
};
const PORTS: Record<Server["kind"], number> = { postgres: 5432, mysql: 3306, sqlserver: 1433, oracle: 1521 };
const SECURITY: Record<Server["security"], string> = {
  verify: "Encrypted, with a certificate check",
  encrypt: "Encrypted, without a certificate check",
  off: "Not encrypted",
};
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|::1|\.)?(\\.*)?$/i;
const FIRST_USE = "The first time, Datara prepares Python. This can take some minutes.";

/** Connects to a database server and imports a table or a query (`professional-evolution.md`, stage 14). */
export function DatabaseDialog({ projectId, open, onClose }: { projectId: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && (
        <DialogContent
          title="Get data from a database"
          description="Datara only reads the server. It keeps the password in the credential store of this computer."
          size="lg"
        >
          <Body projectId={projectId} onDone={onClose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Body({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const connections = useConnections();
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<"new" | "edit" | "delete" | null>(null);
  if (connections.error) return <Problem error={connections.error} />;
  if (!connections.data) return null;
  const all = connections.data;
  const current = all.find((c) => c.id === selected) ?? all[0];

  if (form === "new" || form === "edit" || !current) {
    return (
      <ConnectionForm
        connection={form === "edit" ? current : undefined}
        onSaved={(id) => {
          setSelected(id);
          setForm(null);
        }}
        onCancel={current && (() => setForm(null))}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-2">
        <Select label="Connection" className="w-80" value={current.id} onChange={setSelected}>
          {all.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({KINDS[c.kind]})
            </option>
          ))}
        </Select>
        <Button variant="secondary" onClick={() => setForm("new")}>
          <Plus size={16} aria-hidden />
          New
        </Button>
        <Button variant="ghost" aria-label={`Change ${current.name}`} onClick={() => setForm("edit")}>
          <Pencil size={16} aria-hidden />
        </Button>
        <Button variant="ghost" aria-label={`Delete ${current.name}`} onClick={() => setForm("delete")}>
          <Trash2 size={16} aria-hidden />
        </Button>
      </div>
      {form === "delete" ? (
        <DeleteConnection connection={current} onDone={() => setForm(null)} />
      ) : (
        <QueryForm key={current.id} projectId={projectId} connection={current} onDone={onDone} />
      )}
    </div>
  );
}

function ConnectionForm({
  connection,
  onSaved,
  onCancel,
}: {
  connection?: Connection;
  onSaved: (id: string) => void;
  onCancel?: () => void;
}) {
  const save = useSaveConnection();
  const [name, setName] = useState(connection?.name ?? "");
  const [password, setPassword] = useState("");
  const [port, setPort] = useState(connection?.port?.toString() ?? "");
  const [server, setServer] = useState<Omit<Server, "port" | "security">>(
    connection ?? { kind: "postgres", host: "localhost", database: "", user: "" },
  );
  const [security, setSecurity] = useState<Server["security"] | null>(connection?.security ?? null);
  // A server on this computer usually has no certificate, and its data do not go on the network.
  const safe = security ?? (LOCAL.test(server.host.trim()) ? "off" : "verify");
  const { kind } = server;
  const set = (change: Partial<typeof server>) => setServer({ ...server, ...change });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(
          {
            connectionId: connection?.id ?? null,
            name: name.trim() || server.database.trim() || server.host.trim(),
            server: {
              kind,
              host: server.host,
              port: port === "" ? null : Number(port),
              database: server.database,
              user: server.user,
              security: safe,
            },
            password: connection && password === "" ? null : password,
          },
          { onSuccess: (saved) => onSaved(saved.id) },
        );
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Select label="Database type" value={kind} options={KINDS} onChange={(next) => set({ kind: next })} />
        <TextField
          label="Connection name"
          hint="Empty: Datara uses the name of the database."
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          label="Server"
          hint={kind === "sqlserver" ? "For a named instance, enter SERVER\\INSTANCE." : undefined}
          required
          value={server.host}
          maxLength={200}
          onChange={(e) => set({ host: e.target.value })}
        />
        <TextField
          label="Port"
          type="number"
          min={1}
          max={65535}
          placeholder={String(PORTS[kind])}
          value={port}
          onChange={(e) => setPort(e.target.value)}
        />
        <TextField
          label={kind === "oracle" ? "Service name" : "Database"}
          required={kind === "postgres" || kind === "oracle"}
          value={server.database}
          maxLength={200}
          onChange={(e) => set({ database: e.target.value })}
        />
        <Select label="Security" value={safe} options={SECURITY} onChange={setSecurity} />
        <TextField
          label="User"
          hint={kind === "sqlserver" ? "Empty: Datara uses your Windows account." : undefined}
          required={kind !== "sqlserver"}
          autoComplete="off"
          value={server.user}
          maxLength={200}
          onChange={(e) => set({ user: e.target.value })}
        />
        <TextField
          label="Password"
          hint={connection ? "Empty: Datara keeps the saved password." : undefined}
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      {safe !== "verify" && !LOCAL.test(server.host.trim()) && (
        <p className="text-xs text-text-muted">
          {safe === "off"
            ? "Other persons on the network can read the password and the data."
            : "Datara does not check that the server is the correct one."}
        </p>
      )}
      <Problem error={save.error} />
      {save.isPending && (
        <p role="status" className="text-xs text-text-muted">
          Datara connects to the server. {FIRST_USE}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Back
          </Button>
        )}
        <Button type="submit" disabled={save.isPending}>
          <Database size={16} aria-hidden />
          {save.isPending ? "Connecting…" : "Connect"}
        </Button>
      </div>
    </form>
  );
}

function DeleteConnection({ connection, onDone }: { connection: Connection; onDone: () => void }) {
  const remove = useDeleteConnection();
  return (
    <div role="alertdialog" aria-label="Delete the connection" className="rounded-md border border-border p-4">
      <p>
        Delete the connection “{connection.name}” and its password from this computer? The tables that you imported stay, but
        Datara cannot refresh them. The server does not change.
      </p>
      <Problem error={remove.error} />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(connection.id, { onSuccess: onDone })}>
          Delete connection
        </Button>
      </div>
    </div>
  );
}

const UPDATES = {
  all: "Read all the rows again",
  new: "Add the new rows",
  changed: "Add the new rows and replace the changed rows",
};

function QueryForm({ projectId, connection, onDone }: { projectId: string; connection: Connection; onDone: () => void }) {
  const tables = useRemoteTables(connection.id);
  const preview = usePreviewQuery(projectId, connection.id);
  const start = useImportQuery(projectId, connection.id);
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [update, setUpdate] = useState<keyof typeof UPDATES>("all");
  const [column, setColumn] = useState("");
  const [key, setKey] = useState("");
  // The preview belongs to the query that made it.
  const shown = preview.data && preview.variables === query ? preview.data : null;
  const names = shown?.columns.map((c) => c.name) ?? [];
  const incremental = update === "all" ? null : { column, key: update === "changed" ? key : null };
  const complete = !incremental || (names.includes(column) && (incremental.key === null || names.includes(key)));

  function select(table: RemoteTable) {
    setQuery(table.query);
    setName(table.name);
    preview.mutate(table.query);
  }

  return (
    <div className="flex gap-4">
      <TableList tables={tables.data} pending={tables.isPending} error={tables.error} query={query} onSelect={select} />
      <form
        className="flex min-w-0 flex-1 flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (shown && complete) start.mutate({ name: name.trim() || "Query", query, incremental }, { onSuccess: onDone });
        }}
      >
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">Query</span>
          <textarea
            rows={4}
            value={query}
            spellCheck={false}
            placeholder="Select a table, or write a SELECT query of the server."
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key === "Enter") {
                e.preventDefault();
                preview.mutate(query);
              }
            }}
            className="rounded-md border border-border bg-bg px-3 py-2 font-mono text-xs text-text placeholder:text-text-muted"
          />
        </label>
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          disabled={!query.trim() || preview.isPending}
          onClick={() => preview.mutate(query)}
        >
          {preview.isPending ? "Reading…" : "See the first rows"}
        </Button>
        <Problem error={preview.error ?? start.error} />
        {shown && <PreviewTable preview={shown} />}
        {shown && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <TextField label="Table name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              <Select label="On each refresh" value={update} options={UPDATES} onChange={setUpdate} />
            </div>
            {update !== "all" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Column label="Column that grows in each change" value={column} columns={shown.columns} onChange={setColumn} />
                  {update === "changed" && (
                    <Column label="Column that identifies a row" value={key} columns={shown.columns} onChange={setKey} />
                  )}
                </div>
                <p className="text-xs text-text-muted">
                  Use a date of the last change or a number that only grows. Datara does not see the rows that the server
                  deleted. To remove them, use “Refresh all the rows” in the menu of the table.
                </p>
              </>
            )}
          </>
        )}
        <Button type="submit" className="self-end" disabled={!shown || !complete || start.isPending}>
          {start.isPending ? "Importing…" : "Import"}
        </Button>
      </form>
    </div>
  );
}

function Column({
  label,
  value,
  columns,
  onChange,
}: {
  label: string;
  value: string;
  columns: Preview["columns"];
  onChange: (name: string) => void;
}) {
  return (
    <Select label={label} value={columns.some((c) => c.name === value) ? value : ""} onChange={onChange}>
      <option value="" disabled>
        Select a column
      </option>
      {columns.map((c) => (
        <option key={c.name} value={c.name}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

function TableList({
  tables,
  pending,
  error,
  query,
  onSelect,
}: {
  tables: RemoteTable[] | undefined;
  pending: boolean;
  error: Error | null;
  query: string;
  onSelect: (table: RemoteTable) => void;
}) {
  const [search, setSearch] = useState("");
  const found = (tables ?? []).filter((t) => `${t.schema}.${t.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <section aria-label="Tables of the server" className="flex w-60 shrink-0 flex-col gap-2">
      <label className="relative">
        <span className="sr-only">Search tables</span>
        <Search size={14} aria-hidden className="absolute top-2 left-2 text-text-muted" />
        <input
          type="search"
          value={search}
          placeholder="Search tables"
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-full rounded-md border border-border bg-bg pr-2 pl-7 text-xs"
        />
      </label>
      {pending && (
        <p role="status" className="text-xs text-text-muted">
          Datara reads the names of the tables. {FIRST_USE}
        </p>
      )}
      <Problem error={error} />
      {tables && found.length === 0 && <p className="text-xs text-text-muted">No table has this name.</p>}
      <ul className="max-h-96 overflow-y-auto rounded-md border border-border text-xs empty:hidden">
        {/* shortcut: the list shows 500 names, use a virtual list if a person needs to scroll more. */}
        {found.slice(0, 500).map((t) => (
          <li key={`${t.schema}.${t.name}`}>
            <button
              type="button"
              title={`${t.schema}.${t.name}`}
              aria-current={t.query === query ? "true" : undefined}
              onClick={() => onSelect(t)}
              className={cn(
                "flex w-full items-center gap-2 px-2 py-1.5 text-left",
                t.query === query ? "bg-accent-soft" : "hover:bg-surface-raised",
              )}
            >
              <Table2 size={13} aria-hidden className="shrink-0 text-text-muted" />
              <span className="min-w-0 flex-1 truncate">{t.name}</span>{" "}
              <span className="max-w-20 truncate text-text-muted">{t.schema}</span>
            </button>
          </li>
        ))}
      </ul>
      {found.length > 500 && <p className="text-xs text-text-muted">Search to see the other {found.length - 500} tables.</p>}
    </section>
  );
}

function Problem({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-xs break-words text-danger-text">
      {error.message}
    </p>
  );
}
