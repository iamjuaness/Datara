import { Select, TextField } from "../../components/ui";
import { ColumnChecks, ColumnSelect } from "../analyze/columns";
import type { Roles } from "../analyze/roles";
import { bestOf, type Answers, type Field } from "./fields";
import { FORECAST_MODELS, modelLabel } from "./forecast";

/** The inputs of a question. The list of the columns goes below the other inputs. */
export function QuestionFields({ fields, answers, roles, onChange }: { fields: Field[]; answers: Answers; roles: Roles; onChange: (name: string, answer: string | string[]) => void }) {
  const small = fields.filter((f) => f.kind !== "columns" && f.kind !== "models");
  const more = small.filter((f) => f.more);
  const one = (field: Field) => {
    const { name, label } = field;
    const value = answers[name] as string;
    const change = (answer: string) => onChange(name, answer);
    switch (field.kind) {
      case "column":
        return <ColumnSelect key={name} label={label} value={value} onChange={change} best={bestOf(field, roles)} all={roles.all} optional={field.optional} />;
      case "choice":
        return (
          <Select key={name} label={label} value={value} onChange={change} className="max-w-64">
            {Object.entries(field.options).map(([id, text]) => (
              <option key={id} value={id}>
                {text}
              </option>
            ))}
          </Select>
        );
      case "number":
        return <TextField key={name} label={label} type="number" step={field.whole ? 1 : "any"} min={field.min} max={field.max} placeholder={field.placeholder} value={value} onChange={(e) => change(e.target.value)} className="w-56" />;
      default:
        return null;
    }
  };
  const used = fields.flatMap((f) => (f.kind === "column" ? [answers[f.name]] : []));
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">{small.filter((f) => !f.more).map(one)}</div>
      {fields.map((field) => {
        const chosen = answers[field.name] as string[];
        const change = (names: string[]) => onChange(field.name, names);
        if (field.kind === "columns") {
          const numbers = field.best === "numbers" ? roles.numbers : roles.all;
          return <ColumnChecks key={field.name} legend={field.label} columns={numbers.filter((c) => !used.includes(c))} checked={chosen} onChange={change} />;
        }
        return field.kind === "models" ? <Models key={field.name} label={field.label} chosen={chosen} onChange={change} /> : null;
      })}
      {more.length > 0 && (
        <details className="rounded-md border border-border p-3">
          <summary className="cursor-pointer font-medium">More options</summary>
          <div className="mt-3 flex flex-wrap items-end gap-3">{more.map(one)}</div>
        </details>
      )}
    </>
  );
}

function Models({ label, chosen, onChange }: { label: string; chosen: string[]; onChange: (models: string[]) => void }) {
  return (
    <details className="rounded-md border border-border p-3">
      <summary className="cursor-pointer font-medium">{chosen.length > 0 ? `Models: ${chosen.map(modelLabel).join(", ")}` : label}</summary>
      <p className="mt-3 text-text-muted">Datara tests each model with past periods, and recommends one. Without a selection, it uses the fast models.</p>
      <fieldset className="mt-3 grid gap-2 md:grid-cols-2">
        <legend className="sr-only">Models</legend>
        {Object.entries(FORECAST_MODELS).map(([id, { label: name, text }]) => (
          <label key={id} className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={chosen.includes(id)} onChange={(e) => onChange(e.target.checked ? [...chosen, id] : chosen.filter((m) => m !== id))} />
            <span>
              <span className="font-medium">{name}. </span>
              <span className="text-text-muted">{text}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </details>
  );
}
