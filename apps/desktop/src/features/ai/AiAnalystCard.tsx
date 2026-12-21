import { useState, type FormEvent } from "react";
import { Button, Card, TextField } from "../../components/ui";
import type { Step } from "../datasets/api";
import { useAiStatus, useAsk, useDeleteKey, useSetKey } from "./api";

const MODEL_KEY = "datara.ai.model";

/**
 * Asks Claude about this version and its recipe (spec 11.16). Datara sends the column names and types,
 * the row count and the profile statistics, never the rows. A proposed SQL query goes to the recipe only
 * when the user adds it, so the preview shows its result first.
 */
export function AiAnalystCard({
  datasetId,
  versionId,
  steps,
  onUseSql,
}: {
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  /** Adds a SQL step to the recipe. `undefined` for an old version, which has no recipe. */
  onUseSql?: (query: string) => void;
}) {
  const status = useAiStatus();
  const setKey = useSetKey();
  const deleteKey = useDeleteKey();
  const ask = useAsk();
  const [key, setKeyText] = useState("");
  const [question, setQuestion] = useState("");
  const models = status.data?.models ?? [];
  const [model, setModel] = useState(() => localStorage.getItem(MODEL_KEY) ?? "");
  const chosen = models.includes(model) ? model : (models[0] ?? "");

  function saveKey(event: FormEvent) {
    event.preventDefault();
    setKey.mutate(key, { onSuccess: () => setKeyText("") });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!question.trim()) return;
    ask.mutate({ datasetId, versionId, steps, model: chosen, question });
  }

  const description =
    "Ask Claude about this version. Datara sends the column names and types, the row count and the profile statistics, including the most frequent values. It never sends the rows.";

  if (status.data && !status.data.has_key) {
    return (
      <Card title="AI Analyst" description={description}>
        <form onSubmit={saveKey} aria-label="Add an API key" className="flex flex-wrap items-end gap-3">
          <TextField
            label="Anthropic API key"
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
        <p className="mt-2 text-xs text-text-muted">
          Datara keeps the key in the credential store of the operating system. Get a key in the Claude Console.
        </p>
        {setKey.error && (
          <p role="alert" className="text-danger-text">
            {setKey.error.message}
          </p>
        )}
      </Card>
    );
  }

  return (
    <Card title="AI Analyst" description={description}>
      <div className="flex flex-col gap-3">
        <form onSubmit={submit} aria-label="Ask the AI Analyst" className="flex flex-wrap items-end gap-3">
          <TextField
            label="Question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="min-w-80 flex-1"
          />
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Model</span>
            <select
              className="h-9 rounded-md border border-border bg-bg px-2 text-text"
              value={chosen}
              onChange={(e) => {
                setModel(e.target.value);
                localStorage.setItem(MODEL_KEY, e.target.value);
              }}
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="secondary" disabled={!question.trim() || ask.isPending}>
            {ask.isPending ? "Asking" : "Ask"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => deleteKey.mutate()}>
            Remove key
          </Button>
        </form>
        {ask.error && (
          <p role="alert" className="text-danger-text">
            {ask.error.message}
          </p>
        )}
        {ask.data && (
          <section aria-label="Answer" className="flex flex-col gap-2 rounded-md border border-border p-3">
            <p className="whitespace-pre-wrap">{ask.data.answer}</p>
            {ask.data.sql && (
              <>
                <pre className="overflow-x-auto rounded bg-surface-raised p-2 font-mono text-sm">{ask.data.sql}</pre>
                {onUseSql && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="self-start"
                    onClick={() => onUseSql(ask.data.sql ?? "")}
                  >
                    Add to recipe
                  </Button>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </Card>
  );
}
