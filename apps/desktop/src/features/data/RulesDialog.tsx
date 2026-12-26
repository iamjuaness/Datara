import { CircleAlert, CircleCheck, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Dialog, DialogContent, Select, TextField } from "../../components/ui";
import { useRuleResults, useRules, useSaveRules, type DatasetDetail, type QualityRule } from "../datasets/api";

type Check = QualityRule["check"];

const CHECKS: Record<Check, string> = {
  not_blank: "The column has no blanks",
  unique: "The value is in one row only",
  range: "The value is in a range",
  one_of: "The value is in a list",
  pattern: "The text has a format",
  min_rows: "The table has a minimum of rows",
  columns: "The table has the same columns",
  recent: "The data are recent",
};
const PATTERNS = {
  "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$": "Email",
  "^\\d+$": "Digits only",
  "^[A-Z]{2,3}$": "Code of 2 or 3 capital letters",
  "^https?://": "Web address",
  other: "Other (regular expression)",
};

/** The text of a rule for a person. */
export function describeRule(rule: QualityRule): string {
  switch (rule.check) {
    case "not_blank":
      return `${rule.column} has no blanks`;
    case "unique":
      return `${rule.columns.join(" + ")} is in one row only`;
    case "range":
      return rule.min === null ? `${rule.column} is ${rule.max} or less` : rule.max === null ? `${rule.column} is ${rule.min} or more` : `${rule.column} is from ${rule.min} to ${rule.max}`;
    case "one_of":
      return `${rule.column} is ${rule.values.join(", ")}`;
    case "pattern":
      return `${rule.column} has the format ${(PATTERNS as Record<string, string>)[rule.pattern] ?? rule.pattern}`;
    case "min_rows":
      return `The table has ${rule.rows.toLocaleString("en")} rows or more`;
    case "columns":
      return `The table has the same ${rule.columns.length} columns`;
    case "recent":
      return `${rule.column} has a date of the last ${rule.days} days`;
  }
}

/** The rules that the data of a table must meet, with their results on the current data. */
export function RulesDialog({ dataset, onClose }: { dataset: DatasetDetail; onClose: () => void }) {
  const rules = useRules(dataset.id);
  const results = useRuleResults(dataset.id);
  const save = useSaveRules(dataset.id);
  const all = rules.data ?? [];
  // The results belong to the rules that made them.
  const shown = results.data?.length === all.length && !results.isFetching ? results.data : null;
  const error = rules.error ?? save.error ?? results.error;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={`Quality rules of ${dataset.name}`}
        description="Datara checks these rules on the current data and on each refresh. A rule never changes the data."
        size="lg"
      >
        <div className="flex flex-col gap-5">
          {rules.data && all.length === 0 && <p className="text-text-muted">The table has no rules yet. Add the first one here.</p>}
          {all.length > 0 && (
            <ul aria-label="Rules" className="flex flex-col divide-y divide-border rounded-md border border-border">
              {all.map((rule, i) => (
                <li key={i} className="flex items-start gap-3 px-3 py-2.5">
                  <Result result={shown?.[i]} />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium break-words">{describeRule(rule)}</p>
                    <p className={shown && !shown[i].passed ? "text-xs text-danger-text" : "text-xs text-text-muted"}>
                      {shown ? shown[i].message : "Checking…"}
                    </p>
                    {shown && shown[i].examples.length > 0 && (
                      <p className="text-xs break-words text-text-muted">For example: {shown[i].examples.join(" · ")}</p>
                    )}
                  </div>
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={rule.blocks}
                      disabled={save.isPending}
                      onChange={(e) => save.mutate(all.map((r, n) => (n === i ? { ...r, blocks: e.target.checked } : r)))}
                    />
                    Stop the refresh
                  </label>
                  <button
                    type="button"
                    aria-label={`Remove the rule: ${describeRule(rule)}`}
                    disabled={save.isPending}
                    className="rounded p-1 text-text-muted hover:text-danger-text"
                    onClick={() => save.mutate(all.filter((_, n) => n !== i))}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p role="alert" className="text-xs text-danger-text">
              {error.message}
            </p>
          )}
          <RuleForm dataset={dataset} disabled={!rules.data || save.isPending} onAdd={(rule) => save.mutate([...all, rule])} />
          <p className="text-xs text-text-muted">
            With “Stop the refresh”, a refresh that does not meet the rule fails, and the table keeps its last data.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Result({ result }: { result: { passed: boolean } | undefined }) {
  if (!result) return <span className="mt-0.5 size-4" />;
  const Icon = result.passed ? CircleCheck : CircleAlert;
  return (
    <span className="mt-0.5 shrink-0">
      <Icon size={16} aria-hidden className={result.passed ? "text-success" : "text-danger-text"} />
      <span className="sr-only">{result.passed ? "Correct" : "Failed"}</span>
    </span>
  );
}

function RuleForm({ dataset, disabled, onAdd }: { dataset: DatasetDetail; disabled: boolean; onAdd: (rule: QualityRule) => void }) {
  const [check, setCheck] = useState<Check>("not_blank");
  const names = dataset.columns.map((c) => c.name);
  const dates = dataset.columns.filter((c) => c.data_type.startsWith("Date")).map((c) => c.name);
  const usable = check === "recent" ? dates : names;
  const [selected, setColumn] = useState("");
  const column = usable.includes(selected) ? selected : (usable[0] ?? "");
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [preset, setPreset] = useState<string>(Object.keys(PATTERNS)[0]);
  const rule = make();

  /** The rule of the form, or `null` if a value is missing. */
  function make(): QualityRule | null {
    const [a, b] = [first.trim(), second.trim()];
    const count = /^\d+$/.test(a) ? Number(a) : null;
    switch (check) {
      case "not_blank":
        return column ? { check, column, blocks: false } : null;
      case "unique":
        return column ? { check, columns: [column, ...(names.includes(b) && b !== column ? [b] : [])], blocks: false } : null;
      case "range":
        return a || b ? { check, column, min: a || null, max: b || null, blocks: false } : null;
      case "one_of": {
        const values = [...new Set(first.split(/[\n,]/).map((v) => v.trim()).filter(Boolean))];
        return values.length > 0 ? { check, column, values, blocks: false } : null;
      }
      case "pattern": {
        const pattern = preset === "other" ? a : preset;
        return pattern ? { check, column, pattern, blocks: false } : null;
      }
      case "min_rows":
        return count === null ? null : { check, rows: count, blocks: false };
      case "columns":
        return { check, columns: names, blocks: false };
      case "recent":
        return column && count !== null ? { check, column, days: count, blocks: false } : null;
    }
  }
  function clear() {
    setFirst("");
    setSecond("");
  }

  return (
    <form
      aria-label="New rule"
      className="flex flex-col gap-3 rounded-md bg-surface-raised p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!rule) return;
        onAdd(rule);
        clear();
      }}
    >
      <div className="grid grid-cols-2 items-start gap-3">
        <Select
          label="Rule"
          value={check}
          options={CHECKS}
          onChange={(next) => {
            setCheck(next);
            clear();
          }}
        />
        {check !== "min_rows" && check !== "columns" && (
          <Select label="Column" value={column} onChange={setColumn}>
            {usable.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </Select>
        )}
        {check === "unique" && (
          <Select label="With this other column" value={second} onChange={setSecond}>
            <option value="">None</option>
            {names
              .filter((name) => name !== column)
              .map((name) => (
                <option key={name}>{name}</option>
              ))}
          </Select>
        )}
        {check === "range" && (
          <>
            <TextField label="Minimum" hint="A number, or a date as 2026-12-31." value={first} onChange={(e) => setFirst(e.target.value)} />
            <TextField label="Maximum" hint="Leave one of the two empty for no limit." value={second} onChange={(e) => setSecond(e.target.value)} />
          </>
        )}
        {check === "one_of" && (
          <TextField label="Correct values" hint="Separate the values with commas." value={first} onChange={(e) => setFirst(e.target.value)} />
        )}
        {check === "pattern" && <Select label="Format" value={preset} options={PATTERNS as Record<string, string>} onChange={setPreset} />}
        {check === "pattern" && preset === "other" && (
          <TextField label="Regular expression" value={first} onChange={(e) => setFirst(e.target.value)} />
        )}
        {check === "min_rows" && (
          <TextField label="Minimum of rows" type="number" min={1} value={first} onChange={(e) => setFirst(e.target.value)} />
        )}
        {check === "recent" && (
          <TextField label="Maximum age in days" type="number" min={0} value={first} onChange={(e) => setFirst(e.target.value)} />
        )}
      </div>
      {check === "recent" && dates.length === 0 && <p className="text-xs text-text-muted">The table has no date column.</p>}
      <Button type="submit" size="sm" className="self-end" disabled={disabled || !rule}>
        <Plus size={14} aria-hidden />
        Add rule
      </Button>
    </form>
  );
}
