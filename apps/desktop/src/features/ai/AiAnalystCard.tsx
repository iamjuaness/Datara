import { useState, type FormEvent } from "react";
import { Button, Card, TextField } from "../../components/ui";
import { DataGrid } from "../data/DataGrid";
import type { Step } from "../datasets/api";
import { useRows } from "../report/engine";
import type { QueryResult } from "../report/query";
import { useAsk } from "./api";
import { ErrorText, ModelError, ModelSelect, ProviderPicker, RemoveKey, useAiChoice, type AiChoice } from "./ModelPicker";

/** The number of rows that the result of a query shows. */
const RESULT_ROWS = 100;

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
  const choice = useAiChoice();
  return (
    <Card
      title="AI Analyst"
      description="Ask a question about this table. Datara sends the column names and types, the row count and the profile statistics, including the most frequent values. It never sends the rows."
    >
      <div className="flex flex-col gap-4">
        <ProviderPicker choice={choice} />
        {choice.ready && (
          <Ask key={choice.provider} choice={choice} table={{ datasetId, versionId, steps }} onOpenSql={onOpenSql} onFinding={onFinding} />
        )}
      </div>
    </Card>
  );
}

/** The text of an answer in the report, with the first rows of its result. */
function answerText(answer: string, result: QueryResult | undefined): string {
  const names = result?.columns.map((c) => c.name) ?? [];
  const rows = (result?.rows ?? []).slice(0, 5).map((row) => `• ${row.map((cell, i) => `${names[i]}: ${cell ?? "blank"}`).join(", ")}`);
  return [answer, ...rows].filter(Boolean).join("\n");
}

function Ask({
  choice,
  table,
  onOpenSql,
  onFinding,
}: {
  choice: AiChoice;
  table: { datasetId: string; versionId: string | null; steps: Step[] };
  onOpenSql: (query: string) => void;
  onFinding: (title: string, text: string) => void;
}) {
  const { provider, model } = choice;
  const ask = useAsk();
  const [question, setQuestion] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!question.trim() || !model) return;
    ask.mutate({ ...table, provider, model, question });
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={submit} aria-label="Ask the AI Analyst" className="flex flex-wrap items-end gap-3">
        <TextField
          label="Question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          className="min-w-80 flex-1"
        />
        <ModelSelect choice={choice} />
        <Button type="submit" variant="primary" disabled={!question.trim() || !model || ask.isPending}>
          {ask.isPending ? "Asking" : "Ask"}
        </Button>
        <RemoveKey choice={choice} />
      </form>
      <ModelError choice={choice} />
      {ask.error && <ErrorText message={ask.error.message} />}
      {ask.data && (
        <section aria-label="Answer" className="flex flex-col gap-2 rounded-md border border-border p-3">
          <QueryAnswer {...table} answer={ask.data.answer} sql={ask.data.sql} title={ask.variables.question} onOpenSql={onOpenSql} onFinding={onFinding} />
        </section>
      )}
    </div>
  );
}

/** The text of a model with the result of its query. The query runs on this computer. */
export function QueryAnswer({
  datasetId,
  versionId,
  steps,
  answer,
  sql,
  title,
  onOpenSql,
  onFinding,
}: {
  datasetId: string;
  versionId: string | null;
  steps: Step[];
  answer: string;
  sql: string | null;
  /** The title of the answer in the report. */
  title: string;
  onOpenSql: (query: string) => void;
  onFinding: (title: string, text: string) => void;
}) {
  const result = useRows(sql ? datasetId : null, sql ? [...steps, { op: "sql", query: sql }] : [], RESULT_ROWS, versionId);
  return (
    <>
      {answer && <p className="whitespace-pre-wrap">{answer}</p>}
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
        <Button variant="secondary" size="sm" disabled={sql !== null && !result.data} onClick={() => onFinding(title, answerText(answer, sql ? result.data : undefined))}>
          Add to report
        </Button>
      </div>
    </>
  );
}
