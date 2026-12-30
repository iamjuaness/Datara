import { useDictionary, useVersions, type DatasetDetail } from "../datasets/api";
import { PERSONAL } from "../data/DictionaryDialog";
import { lineage } from "../datasets/lineage";
import { originOf, usesOf } from "../datasets/origin";
import { typeName } from "../datasets/steps";
import { Card } from "../../components/ui";
import { ChartList, TableProcess, useTableProcess } from "../guide/evidence";
import { useProfiles, type TableProfile } from "../guide/useProfiles";
import { ACTORS } from "../lab/journal";
import { useWorkspace } from "../workspace/context";
import { limitsOf } from "./limits";

const lines = (text: string) => text.split("\n").map((t) => t.trim()).filter(Boolean);

/** The first page of an exported report: the title, the question and the conclusions. */
export function ReportCover() {
  const { project, model, report } = useWorkspace();
  const { title, author, conclusions } = report.doc.about;
  const list = lines(conclusions);
  const small = conclusions.length > 500 || list.length > 6;
  return (
    <div className="flex h-full flex-col justify-center gap-5 px-20 py-14">
      <div aria-hidden className="h-2 w-28 bg-accent" />
      <h1 className="text-5xl leading-tight font-semibold">{title.trim() || project.name}</h1>
      {model.doc.question && <p className="text-xl text-text-muted">{model.doc.question}</p>}
      <p className="text-text-muted">{[author.trim(), new Date().toLocaleDateString("en", { dateStyle: "long" })].filter(Boolean).join(" · ")}</p>
      {list.length > 0 && (
        <div className="mt-4">
          <h2 className="mb-2 text-lg font-semibold">Conclusions</h2>
          <ul className={small ? "list-disc columns-2 gap-x-10 pl-5 text-sm" : "flex list-disc flex-col gap-1.5 pl-5 text-lg"}>
            {list.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The last pages of an exported report: how to get the same numbers, and what the data cannot tell. */
export function ReportAnnex() {
  const { project, datasets, report } = useWorkspace();
  const profiles = useProfiles(project.id, datasets);
  const own = lines(report.doc.about.limits);
  return (
    <>
      <h1 className="text-2xl font-semibold">Method and sources</h1>
      <Card title="Limits" description="Read these points before you use the numbers.">
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {own.map((text, i) => (
            <li key={i}>{text}</li>
          ))}
          {datasets.map((dataset) => (
            <TableLimits key={dataset.id} dataset={dataset} profile={profiles[dataset.id]} />
          ))}
        </ul>
      </Card>
      {datasets.map((dataset) => (
        <TableProcess key={dataset.id} dataset={dataset} />
      ))}
      <ChartList />
      {datasets.map((dataset) => (
        <TableDictionary key={dataset.id} dataset={dataset} />
      ))}
      {report.doc.about.journal && <JournalTable />}
    </>
  );
}

/** The journal of the project, the oldest entry first. The refreshes repeat, so they stay out. */
function JournalTable() {
  const { lab } = useWorkspace();
  const entries = lab.doc.journal.filter((e) => e.kind !== "refreshed");
  return (
    <Card title="Journal" description="What was done in the project, who did it and why.">
      {entries.length === 0 && <p className="text-text-muted">The journal has no entries.</p>}
      {entries.length > 0 && (
        <table className="w-full text-left">
          <thead>
            <tr className="text-xs text-text-muted">
              {["Date", "Who", "What", "Why"].map((head) => (
                <th key={head} className="py-1 pr-4 font-medium">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id} className="border-t border-border align-top">
                <td className="py-1.5 pr-4 whitespace-nowrap">{new Date(entry.at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</td>
                <td className="py-1.5 pr-4">{ACTORS[entry.actor]}</td>
                <td className="py-1.5 pr-4 whitespace-pre-wrap">{[entry.title, entry.detail].filter(Boolean).join("\n")}</td>
                <td className="py-1.5">{entry.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function TableLimits({ dataset, profile }: { dataset: DatasetDetail; profile: TableProfile }) {
  const { datasets, tables, model, report } = useWorkspace();
  const { steps, rows, verdicts, loading } = useTableProcess(dataset);
  const dictionary = useDictionary(dataset.id);
  if (loading || dictionary.isFetching || (!profile.profile && !profile.error)) return <li data-busy>…</li>;
  const table = tables.find((t) => t.id === dataset.id);
  const nameOf = (id: string) => datasets.find((d) => d.id === id)?.name ?? id;
  const facts = {
    name: dataset.name,
    file: dataset.source.original_name,
    importedAt: dataset.source.imported_at,
    steps,
    rows,
    verdicts,
    personal: dictionary.data?.personal ?? [],
    profile: profile.profile,
    used: table ? table.columns.map((c) => c.name).filter((c) => usesOf(table, c, model.doc, report.doc, nameOf).length > 0) : [],
  };
  return limitsOf(facts).map((text) => <li key={text}>{text}</li>);
}

function TableDictionary({ dataset }: { dataset: DatasetDetail }) {
  const dictionary = useDictionary(dataset.id);
  const versions = useVersions(dataset.id);
  const steps = (versions.data && lineage(versions.data)?.steps) ?? [];
  const { catalog, personal } = dictionary.data ?? { catalog: { description: "", columns: [] }, personal: [] };
  return (
    <Card data-busy={dictionary.isLoading || versions.isLoading || undefined} title={`Dictionary of ${dataset.name}`} description={catalog.description || undefined}>
      <table className="w-full text-left">
        <thead>
          <tr className="text-xs text-text-muted">
            {["Column", "Type", "Meaning", "Comes from"].map((head) => (
              <th key={head} className="py-1 pr-4 font-medium">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dataset.columns.map((column) => {
            const kind = personal.find((p) => p.column === column.name)?.kind;
            const meaning = catalog.columns.find((c) => c.name === column.name)?.description ?? "";
            return (
              <tr key={column.name} className="border-t border-border align-top">
                <td className="py-1.5 pr-4 font-medium">{column.name}</td>
                <td className="py-1.5 pr-4 whitespace-nowrap">{typeName(column.data_type)}</td>
                <td className="py-1.5 pr-4">{[meaning, kind && `Personal data: ${PERSONAL[kind]}.`].filter(Boolean).join(" ")}</td>
                <td className="py-1.5 text-text-muted">{originOf(steps, column.name).columns.join(", ") || "A calculation"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
