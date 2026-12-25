import { useState, type FormEvent } from "react";
import { Button, Card, cn, Select, TextField } from "../../components/ui";
import { DataGrid } from "../data/DataGrid";
import type { Step } from "../datasets/api";
import { useRows } from "../report/engine";
import type { QueryResult } from "../report/query";
import { useAiModels, useAiStatus, useAsk, useDeleteKey, useSetKey, type Provider } from "./api";

const PROVIDER_KEY = "datara.ai.provider";
const MODEL_KEY = "datara.ai.model";

/** The number of rows that the result of a query shows. */
const RESULT_ROWS = 100;

const INFO: Record<Provider, { name: string; price: string; key?: string; text: string }> = {
  openrouter: {
    name: "OpenRouter",
    price: "Free and paid models",
    key: "OpenRouter API key",
    text: "Make a free account and a key at openrouter.ai/keys. The free models need no credit, but some of them keep the questions that they receive.",
  },
  ollama: {
    name: "Ollama",
    price: "Free, on this computer",
    text: "The model runs on this computer. No data leaves it.",
  },
  anthropic: {
    name: "Claude",
    price: "Paid",
    key: "Anthropic API key",
    text: "Make a key in the Claude Console. Anthropic bills each question to your account.",
  },
};

/**
 * Asks a model about this version and its recipe (spec 11.16). Datara sends the column names and types,
 * the row count and the profile statistics, never the rows. A proposed SQL query runs on this computer, and
 * its result shows below the answer. The provider does not get the result.
 */
export function AiAnalystCard({
  datasetId,
  versionId,
  steps,
  onOpenSql,
  onFinding,
}: {
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  /** Opens a query in the SQL view. */
  onOpenSql: (query: string) => void;
  /** Adds an answer to the report. */
  onFinding: (title: string, text: string) => void;
}) {
  const status = useAiStatus();
  const [provider, setProvider] = useState<Provider>(() => {
    const saved = localStorage.getItem(PROVIDER_KEY);
    return saved && saved in INFO ? (saved as Provider) : "openrouter";
  });
  const current = status.data?.find((p) => p.id === provider);

  return (
    <Card
      title="AI Analyst"
      description="Ask a question about this table. Datara sends the column names and types, the row count and the profile statistics, including the most frequent values. It never sends the rows."
    >
      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label="AI provider" className="grid gap-2 sm:grid-cols-3">
          {status.data?.map(({ id }) => (
            <label
              key={id}
              className={cn(
                "flex cursor-pointer flex-col rounded-md border px-3 py-2 has-[:focus-visible]:outline-2",
                id === provider ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-raised",
              )}
            >
              <input
                type="radio"
                name="ai-provider"
                className="sr-only"
                aria-label={INFO[id].name}
                checked={id === provider}
                onChange={() => {
                  setProvider(id);
                  localStorage.setItem(PROVIDER_KEY, id);
                }}
              />
              <span className="font-medium">{INFO[id].name}</span>
              <span className="text-xs text-text-muted">{INFO[id].price}</span>
            </label>
          ))}
        </div>
        <p className="text-xs text-text-muted">{INFO[provider].text}</p>
        {status.error && <ErrorText message={status.error.message} />}
        {current &&
          (current.needs_key && !current.has_key ? (
            <KeyForm key={provider} provider={provider} />
          ) : (
            <Ask
              key={provider}
              provider={provider}
              hasKey={current.has_key}
              table={{ datasetId, versionId, steps }}
              onOpenSql={onOpenSql}
              onFinding={onFinding}
            />
          ))}
      </div>
    </Card>
  );
}

function ErrorText({ message }: { message: string }) {
  return (
    <p role="alert" className="text-danger-text">
      {message}
    </p>
  );
}

function KeyForm({ provider }: { provider: Provider }) {
  const setKey = useSetKey();
  const [key, setKeyText] = useState("");

  function saveKey(event: FormEvent) {
    event.preventDefault();
    setKey.mutate({ provider, key });
  }

  return (
    <div>
      <form onSubmit={saveKey} aria-label="Add an API key" className="flex flex-wrap items-end gap-3">
        <TextField
          label={INFO[provider].key ?? "API key"}
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKeyText(e.target.value)}
          className="w-80"
        />
        <Button type="submit" variant="secondary" disabled={!key.trim() || setKey.isPending}>
          Save key
        </Button>
      </form>
      <p className="mt-2 text-xs text-text-muted">Datara keeps the key in the credential store of the operating system.</p>
      {setKey.error && <ErrorText message={setKey.error.message} />}
    </div>
  );
}

/** The text of an answer in the report, with the first rows of its result. */
function answerText(answer: string, result: QueryResult | undefined): string {
  const names = result?.columns.map((c) => c.name) ?? [];
  const rows = (result?.rows ?? []).slice(0, 5).map((row) => `• ${row.map((cell, i) => `${names[i]}: ${cell ?? "blank"}`).join(", ")}`);
  return [answer, ...rows].join("\n");
}

function Ask({
  provider,
  hasKey,
  table,
  onOpenSql,
  onFinding,
}: {
  provider: Provider;
  hasKey: boolean;
  table: { datasetId: string; versionId: string | null; steps: Step[] };
  onOpenSql: (query: string) => void;
  onFinding: (title: string, text: string) => void;
}) {
  const list = useAiModels(provider, true);
  const deleteKey = useDeleteKey();
  const ask = useAsk();
  const [question, setQuestion] = useState("");
  const modelKey = `${MODEL_KEY}.${provider}`;
  const [model, setModel] = useState(() => localStorage.getItem(modelKey) ?? "");
  const models = list.data ?? [];
  const chosen = models.some((m) => m.id === model) ? model : (models[0]?.id ?? "");
  const free = models.filter((m) => m.free);
  const paid = models.filter((m) => !m.free);
  const sql = ask.data?.sql;
  const result = useRows(sql ? table.datasetId : null, sql ? [...table.steps, { op: "sql", query: sql }] : [], RESULT_ROWS, table.versionId);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!question.trim() || !chosen) return;
    ask.mutate({ ...table, provider, model: chosen, question });
  }

  const options = (items: typeof models) =>
    items.map((m) => (
      <option key={m.id} value={m.id}>
        {m.name}
      </option>
    ));

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={submit} aria-label="Ask the AI Analyst" className="flex flex-wrap items-end gap-3">
        <TextField
          label="Question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          className="min-w-80 flex-1"
        />
        <Select
          label="Model"
          value={chosen}
          disabled={models.length === 0}
          className="w-64"
          onChange={(id) => {
            setModel(id);
            localStorage.setItem(modelKey, id);
          }}
        >
          {list.isPending && <option value="">Loading the models</option>}
          {free.length > 0 && paid.length > 0 ? (
            <>
              <optgroup label="Free">{options(free)}</optgroup>
              <optgroup label="Paid">{options(paid)}</optgroup>
            </>
          ) : (
            options(models)
          )}
        </Select>
        <Button type="submit" variant="primary" disabled={!question.trim() || !chosen || ask.isPending}>
          {ask.isPending ? "Asking" : "Ask"}
        </Button>
        {hasKey && (
          <Button type="button" variant="ghost" size="sm" onClick={() => deleteKey.mutate(provider)}>
            Remove key
          </Button>
        )}
      </form>
      {list.error && (
        <div className="flex flex-wrap items-center gap-3">
          <ErrorText message={list.error.message} />
          <Button variant="secondary" size="sm" disabled={list.isFetching} onClick={() => void list.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {ask.error && <ErrorText message={ask.error.message} />}
      {ask.data && (
        <section aria-label="Answer" className="flex flex-col gap-2 rounded-md border border-border p-3">
          <p className="whitespace-pre-wrap">{ask.data.answer}</p>
          {sql && (
            <>
              {result.error ? (
                <ErrorText message={`The query of the model does not work. ${result.error.message}`} />
              ) : result.data ? (
                <div className="flex max-h-80 flex-col rounded border border-border">
                  <DataGrid label="Result of the query" page={result.data} />
                </div>
              ) : (
                <p className="text-text-muted">Running the query…</p>
              )}
              <details>
                <summary className="cursor-pointer text-xs text-text-muted">SQL query</summary>
                <pre className="mt-1 rounded bg-surface-raised p-2 font-mono text-xs whitespace-pre-wrap">{sql}</pre>
              </details>
            </>
          )}
          <div className="flex gap-2">
            {sql && (
              <Button variant="secondary" size="sm" onClick={() => onOpenSql(sql)}>
                Open in the SQL view
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => onFinding(ask.variables.question, answerText(ask.data.answer, sql ? result.data : undefined))}>
              Add to report
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
