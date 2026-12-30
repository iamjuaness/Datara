import type { ReactNode } from "react";
import { Button, Select, TextField } from "../../components/ui";
import type { Preparation } from "./api";
import { CATALOG, defaultOf, NAMES, settingsOf, type AlgorithmName } from "./catalog";
import { automaticOf, changesOf, chosenOf, GROUP, groupOf, misfitOf, RECOMMENDED, USUAL_SHARE, type Design, type Facts } from "./design";
import { hasTarget, type ModelTask } from "./goals";

const BLANKS: Record<NonNullable<Preparation["blanks"]> | "", string> = {
  "": "Median (recommended)",
  mean: "Mean",
  neighbors: "Mean of the 5 nearest rows",
  iterative: "A small model for each column",
  keep: "Leave them, if the model can read them",
  median: "Median",
};
const SCALES = { "": "The one of each model (recommended)", standard: "Mean 0 and deviation 1", robust: "Median and quartiles, for extreme values", none: "No change" };
const CATEGORIES = { "": "The one of each model (recommended)", one_hot: "One column for each value", ordinal: "One number for each value" };
const LEVELS = { "": "30 (recommended)", "5": "5", "10": "10", "20": "20", "50": "50", "100": "100" };
const FOLDS = { "": "5, or 3 with many rows or a date (recommended)", ...Object.fromEntries([3, 4, 5, 6, 7, 8, 9, 10].map((n) => [n, String(n)])) };

type Props = {
  task: ModelTask;
  design: Design;
  onChange: (design: Design) => void;
  facts: Facts;
  dates: string[];
  /** The columns that can put rows in groups. */
  groups: string[];
};

/**
 * How Datara trains a model: the algorithms, their settings, the test and the preparation of the columns.
 * Each part starts with the recommendation and its reason, and the analyst can change it there.
 */
export function ModelLab({ task, design, onChange, facts, dates, groups }: Props) {
  const changes = changesOf(design, task);
  const change = (part: Partial<Design>) => onChange({ ...design, ...part });
  const share = design.share || USUAL_SHARE;
  const chosen = chosenOf(design, task);
  const { preparation } = design;
  /** An empty value goes back to the recommendation. */
  const prepare = (part: Partial<Record<keyof Preparation, unknown>>) =>
    change({ preparation: Object.fromEntries(Object.entries({ ...preparation, ...part }).filter(([, value]) => value !== "" && value !== undefined)) as Preparation });
  const cannotRead = preparation.blanks === "keep" ? (chosen.length > 0 ? chosen : automaticOf(task, facts)).filter((name) => !CATALOG[name].joins && !CATALOG[name].reads_blanks) : [];

  return (
    <details>
      <summary className="cursor-pointer">
        Change how Datara does it{" "}
        <span className="text-text-muted">{changes === 0 ? "(the recommendation is ready)" : `(you changed ${changes === 1 ? "1 part" : `${changes} parts`})`}</span>
      </summary>
      <div className="mt-3 flex flex-col gap-4">
        {hasTarget(task) ? (
          <Models task={task} chosen={chosen} facts={facts} onChange={(algorithms) => change({ algorithms })} />
        ) : (
          <Method task={task} design={design} chosen={chosen[0]} facts={facts} onChange={change} />
        )}
        <Part
          title="2. Settings"
          reason="The usual settings work well for most tables. A field with no value uses the setting that it shows."
          changed={chosen.some((name) => settingsOf(name, task).some((s) => design.settings[name]?.[s.name])) || (hasTarget(task) && design.tune)}
          onReset={() => change({ settings: RECOMMENDED.settings, tune: RECOMMENDED.tune })}
        >
          {chosen.map((name) => (
            <AlgorithmSettings key={name} name={name} task={task} values={design.settings[name] ?? {}} onChange={(values) => change({ settings: { ...design.settings, [name]: values } })} />
          ))}
          {!chosen.some((name) => settingsOf(name, task).length > 0) && <p className="text-xs text-text-muted">Select a {hasTarget(task) ? "model" : "method"} with settings in part 1 to change them here.</p>}
          {hasTarget(task) && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={design.tune} onChange={(e) => change({ tune: e.target.checked })} />
              Search for better settings <span className="text-text-muted">(up to 3 minutes more, it starts from the settings above)</span>
            </label>
          )}
        </Part>
        {hasTarget(task) && (
          <>
            <Part
              title="3. Test"
              reason={
                dates.length > 0
                  ? `The test rows show how the model works with rows that it did not see. To predict the future, select the newest rows by ${dates[0]}.`
                  : "The test rows show how the model works with rows that it did not see. 20% leaves sufficient rows for the training."
              }
              changed={design.rows !== "" || design.folds !== "" || share !== USUAL_SHARE}
              onReset={() => change({ rows: "", folds: "", share: "" })}
            >
              <div className="flex flex-wrap items-end gap-3">
                <Select label="Rows for the test" value={design.rows} onChange={(rows) => change({ rows })}>
                  <option value="">{share}% of the rows, at random</option>
                  {dates.map((d) => (
                    <option key={d} value={d}>
                      The newest {share}%, by {d}
                    </option>
                  ))}
                  <optgroup label="Complete groups, for example patients">
                    {groups.map((c) => (
                      <option key={c} value={GROUP + c}>
                        {share}% of the groups of {c}
                      </option>
                    ))}
                  </optgroup>
                </Select>
                <Select label="Size of the test" value={share} onChange={(value) => change({ share: value })} options={Object.fromEntries([10, 15, 20, 25, 30, 40].map((n) => [n, `${n}%${n === 20 ? " (recommended)" : ""}`]))} />
                <Select label="Parts of the validation" value={design.folds} onChange={(folds) => change({ folds })} options={FOLDS} />
              </div>
              <p className="text-xs text-text-muted">The comparison trains each model one time for each part of the training rows. More parts give a more stable score and need more time.</p>
            </Part>
            <Part
              title="4. Preparation"
              reason="Extreme values do not change the median. Linear models need columns of the same size, and trees do not. The preparation learns only from the training rows, so the test stays honest."
              changed={Object.keys(preparation).length > 0}
              onReset={() => change({ preparation: {} })}
            >
              <div className="flex flex-wrap items-end gap-3">
                <Select label="Blanks of the numbers" value={preparation.blanks ?? ""} onChange={(value) => prepare({ blanks: value === "median" ? "" : value })}>
                  {Object.entries(BLANKS)
                    .filter(([value]) => value !== "median")
                    .map(([value, text]) => (
                      <option key={value} value={value}>
                        {text}
                      </option>
                    ))}
                </Select>
                <Select label="Size of the numbers" value={preparation.scale ?? ""} onChange={(scale) => prepare({ scale })} options={SCALES} />
                <Select label="Text columns" value={preparation.categories ?? ""} onChange={(categories) => prepare({ categories })} options={CATEGORIES} />
                <Select label="Most values of a text column" value={String(preparation.levels ?? "")} onChange={(levels) => prepare({ levels: levels && Number(levels) })} options={LEVELS} />
              </div>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={preparation.blank_marks ?? true} onChange={(e) => prepare({ blank_marks: e.target.checked ? "" : false })} />
                Tell the model which values were blank <span className="text-text-muted">(a blank can have a meaning)</span>
              </label>
              {cannotRead.length > 0 && <p className="text-xs text-text-muted">These models cannot read a blank, so they use the median: {cannotRead.map((name) => CATALOG[name].name).join(", ")}.</p>}
            </Part>
          </>
        )}
      </div>
    </details>
  );
}

/** One part with its reason. The reason stays after a change, and one button brings the recommendation back. */
function Part({ title, reason, changed, onReset, children }: { title: string; reason: string; changed: boolean; onReset: () => void; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
      <legend className="sr-only">{title}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden className="font-medium">
          {title}
        </span>
        {changed && (
          <>
            <span className="rounded-sm bg-accent-soft px-1.5 text-xs">Changed by you</span>
            <Button variant="ghost" size="sm" aria-label={`Use the recommendation for ${title.slice(3).toLowerCase()}`} onClick={onReset}>
              Use the recommendation
            </Button>
          </>
        )}
      </div>
      <p className="text-xs text-text-muted">{reason}</p>
      {children}
    </fieldset>
  );
}

const list = (names: AlgorithmName[]) => names.map((name) => CATALOG[name].name).join(", ");

function Models({ task, chosen, facts, onChange }: { task: ModelTask; chosen: AlgorithmName[]; facts: Facts; onChange: (algorithms: AlgorithmName[]) => void }) {
  const automatic = automaticOf(task, facts);
  const own = chosen.length > 0;
  // The models without a target are for other tasks.
  const names = NAMES.filter((name) => CATALOG[name].tasks.some(hasTarget));
  return (
    <Part title="1. Models" reason={`No model is the best for all tables. Datara compares ${list(automatic)}, and uses the simplest one with a score near the best one.`} changed={own} onReset={() => onChange([])}>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <label className="flex items-center gap-2">
          <input type="radio" name="models" checked={!own} onChange={() => onChange([])} />
          Automatic (recommended)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="models" checked={own} onChange={() => onChange(automatic)} />
          Only the models that I select
        </label>
      </div>
      {own && (
        <ul aria-label="Models to compare" className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
          {names.map((name) => {
            const { good, limits, package: needed } = CATALOG[name];
            const misfit = misfitOf(name, task, facts);
            const checked = chosen.includes(name);
            return (
              <li key={name} className="flex items-start gap-2">
                <input
                  id={`model-${name}`}
                  type="checkbox"
                  className="mt-1"
                  checked={checked}
                  disabled={misfit?.blocks && !checked}
                  aria-describedby={`model-${name}-text`}
                  // The order of the table goes from the simplest to the most complex.
                  onChange={(e) => onChange(NAMES.filter((n) => (n === name ? e.target.checked : chosen.includes(n))))}
                />
                <span className="flex flex-col">
                  <label htmlFor={`model-${name}`} className="font-medium">
                    {CATALOG[name].name}
                  </label>
                  <span id={`model-${name}-text`} className="text-xs text-text-muted">
                    Good for: {good} Limit: {limits}
                    {misfit && <span className="block text-warning">{misfit.reason}</span>}
                    {needed && checked && <span className="block">This model needs its package. If it is not installed, open a notebook, select Packages and install {name}.</span>}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Part>
  );
}

/** The method of the segments or of the unusual rows, and how many of them. */
function Method({ task, design, chosen, facts, onChange }: { task: ModelTask; design: Design; chosen: AlgorithmName | undefined; facts: Facts; onChange: (part: Partial<Design>) => void }) {
  const names = NAMES.filter((name) => CATALOG[name].tasks.includes(task));
  const usual = names.find((name) => CATALOG[name].automatic)!;
  const name = chosen ?? usual;
  const misfit = misfitOf(name, task, facts);
  const segments = task === "segments";
  return (
    <Part
      title="1. Method"
      reason={segments ? "K-means is fast and its segments are easy to explain. Datara tries from 2 to 8 segments and uses the number with the best separation." : "The isolation forest works with most tables. About 1 of 100 rows is a small list that a person can read."}
      changed={chosen !== undefined || (segments ? design.clusters !== "" : design.unusual !== "")}
      onReset={() => onChange({ algorithms: [], clusters: "", unusual: "" })}
    >
      <div className="flex flex-wrap items-start gap-3">
        <Select
          label="Method"
          value={name}
          onChange={(value) => onChange({ algorithms: value === usual ? [] : [value] })}
          options={Object.fromEntries(names.map((n) => [n, CATALOG[n].name + (n === usual ? " (recommended)" : "")]))}
        />
        {segments ? (
          name !== "hdbscan" && <TextField label="Number of segments" type="number" min={2} max={20} placeholder="Automatic" value={design.clusters} onChange={(e) => onChange({ clusters: e.target.value })} className="w-44" />
        ) : (
          <TextField label="Percent of unusual rows" type="number" min={0.1} max={50} step="any" placeholder="1" value={design.unusual} onChange={(e) => onChange({ unusual: e.target.value })} className="w-44" />
        )}
      </div>
      <p className="text-xs text-text-muted">
        Good for: {CATALOG[name].good} Limit: {CATALOG[name].limits}
        {misfit && <span className="block text-warning">{misfit.reason}</span>}
      </p>
    </Part>
  );
}

function AlgorithmSettings({ name, task, values, onChange }: { name: AlgorithmName; task: ModelTask; values: Record<string, string>; onChange: (values: Record<string, string>) => void }) {
  const settings = settingsOf(name, task);
  if (settings.length === 0) return null;
  const title = CATALOG[name].name;
  return (
    <section aria-label={`Settings of ${title}`} className="flex flex-col gap-2">
      <h4 className="font-medium">{title}</h4>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {settings.map((setting) => {
          const usual = defaultOf(setting, task);
          const value = values[setting.name] ?? "";
          const set = (next: string) => onChange({ ...values, [setting.name]: next });
          return setting.kind === "choice" ? (
            <div key={setting.name} className="flex flex-col gap-1.5">
              <Select label={setting.label} value={value || (usual ?? "")} onChange={(next) => set(next === usual ? "" : next)} options={setting.options} />
              <p className="text-xs text-text-muted">{setting.text}</p>
            </div>
          ) : (
            <TextField
              key={setting.name}
              label={setting.label}
              type="number"
              min={setting.low}
              max={setting.high}
              step={setting.kind === "integer" ? 1 : "any"}
              placeholder={usual ?? "Automatic"}
              hint={`${setting.text} From ${setting.low!.toLocaleString("en", { maximumSignificantDigits: 3 })} to ${setting.high!.toLocaleString("en")}.`}
              value={value}
              onChange={(e) => set(e.target.value)}
            />
          );
        })}
      </div>
    </section>
  );
}
