import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dataset, job, mockBackend, project, versions } from "../../test/backend";
import { renderApp } from "../../test/render-app";
import type { Dataset, Step, Version } from "../datasets/api";
import type { Job } from "../jobs/api";
import { emptyReport } from "../report/doc";
import { FINDINGS } from "../report/edit";
import { withFindings } from "../guide/findings";
import { EMPTY_LAB, labSchema, withResearch } from "./doc";
import { afterApply } from "./drafts";
import { byAssistant, jobEntry, versionEntry } from "./jobEntries";
import { addEntries, changeNote, MAX_ENTRIES, removeNote, type Entry } from "./journal";
import { evidenceOf, nextActions, phases, type Progress, type TableState } from "./progress";

const trim = (column: string): Step => ({ op: "trim", column }) as Step;
const entry = (id: string, minute: number, parts: Partial<Entry> = {}): Entry => ({ id, at: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(), actor: "you", kind: "applied", title: id, ...parts });

describe("the journal", () => {
  it("adds an entry one time, in the order of its time", () => {
    const journal = addEntries([entry("a", 1), entry("c", 3)], [entry("b", 2), entry("a", 1), entry("b", 2)]);
    expect(journal.map((e) => e.id)).toEqual(["a", "b", "c"]);
    // The same journal does not start a save.
    expect(addEntries(journal, [entry("a", 1)])).toBe(journal);
  });

  it("drops the oldest refreshes first when it is full", () => {
    const old = [entry("note", 0, { kind: "note" }), entry("refresh 1", 1, { kind: "refreshed" }), entry("refresh 2", 2, { kind: "refreshed" })];
    const full = [...old, ...Array.from({ length: MAX_ENTRIES - 3 }, (_, i) => entry(`e${i}`, 10 + i))];
    const next = addEntries(full, [entry("new", 99_999)]);
    expect(next).toHaveLength(MAX_ENTRIES);
    expect(next.slice(0, 2).map((e) => e.id)).toEqual(["note", "refresh 2"]);
    const later = addEntries(next, [entry("new 2", 99_999), entry("new 3", 99_999)]);
    expect(later).toHaveLength(MAX_ENTRIES);
    expect(later[0].id).toBe("e0");
  });

  it("lets the user change and delete only the notes", () => {
    const journal = [entry("note", 0, { kind: "note" }), entry("fact", 1)];
    expect(changeNote(changeNote(journal, "note", "x"), "fact", "x").map((e) => e.title)).toEqual(["x", "fact"]);
    expect(removeNote(removeNote(journal, "note"), "fact").map((e) => e.id)).toEqual(["fact"]);
  });

  it("tells which steps of a version are new, and which version the user restored", () => {
    const table = { id: "d", name: "sales" } as Dataset;
    const version = (n: number, steps: Step[], parent: number | null) => ({ id: `v${n}`, version_number: n, steps, parent_version_id: parent === null ? null : `v${parent}` }) as Version;
    const list = [version(4, [], 2), version(3, [trim("a"), trim("c")], 1), version(2, [trim("a"), trim("b")], 1), version(1, [], null)];
    const of = (id: string) => versionEntry(list, id, table, new Map());
    expect(of("v2")).toMatchObject({ kind: "applied", title: "Applied 2 steps to sales" });
    expect(of("v3")).toMatchObject({ kind: "changed", title: "Changed the steps of sales" });
    expect(of("v3").detail?.split("\n")).toEqual([expect.stringMatching(/^Before: .*b/), expect.stringMatching(/^Now: .*c/)]);
    expect(of("v4")).toEqual({ kind: "restored", title: "Restored version 2 of sales" });
  });

  it("writes the conclusion of a test without the marks of the column names", async () => {
    const client = { fetchQuery: async () => [{ id: "a1", title: "T", result: { conclusion: "`x` changes `y`." } }] };
    const done = { operation: "statistics.test", label: "Test", result_ref: "a1", project_id: "p" };
    const written = await jobEntry(client as never, done as Job, [{ id: "d" } as Dataset]);
    expect(written.detail).toBe("x changes y.");
  });

  it("knows the jobs that an assistant started", () => {
    const started = { project_id: "p", created_at: "2026-01-01T10:00:02Z" } as Job;
    const call = (text: string, time: string) => ({ project_id: "p", project: "", text, time, detail: null, error: null });
    expect(byAssistant(started, [call("Change sales", "2026-01-01T10:00:01Z")])).toBe(true);
    // This call only reads, and that one is later than the job.
    expect(byAssistant(started, [call("Read the rows of sales", "2026-01-01T10:00:01Z"), call("Change sales", "2026-01-01T10:00:03Z")])).toBe(false);
  });
});

describe("the document of the lab", () => {
  it("opens with a part that this version cannot read, and tells what it lost", () => {
    const lab = labSchema.parse({ version: 9, journal: [entry("a", 0), { id: "bad" }], drafts: { good: [trim("a")], bad: [{ op: "future" }] }, dismissed: ["x", 3], research: { d: { ideas: "?" } } });
    expect(lab.drafts).toEqual({ good: [trim("a")] });
    expect(lab.dismissed).toEqual(["x"]);
    expect(lab.research).toEqual({});
    expect(lab.journal.map((e) => e.id)).toEqual(["a", "lost:bad"]);
    expect(lab.journal[1].detail).toContain("future");
    expect(labSchema.parse({})).toEqual(EMPTY_LAB);
  });

  it("does not change if the research has no results", () => {
    expect(withResearch(EMPTY_LAB, {})).toBe(EMPTY_LAB);
  });
});

describe("the undo of the steps", () => {
  it("gives the steps before the last apply as a draft", () => {
    const [saved, applied] = [[trim("a")], [trim("a"), trim("b")]];
    expect(afterApply({ past: [null], future: [] }, applied, applied, saved)).toEqual({ past: [saved], future: [] });
    // The Guide applies steps that are not in the draft.
    expect(afterApply({ past: [], future: [] }, null, applied, saved)).toEqual({ past: [saved], future: [] });
  });
});

describe("the state of the analysis", () => {
  const table = (parts: Partial<TableState> = {}): TableState => ({ id: "t", name: "sales", rows: 10, reading: false, corrections: 0, draft: false, failed: [], ...parts });
  const progress = (parts: Partial<Progress> = {}): Progress => ({ question: "Why?", tables: [table()], links: 0, visuals: 0, goals: 0, tests: 0, models: 0, findings: 0, alerts: [], ...parts });
  const ids = (p: Progress) => nextActions(p).map((a) => a.id);

  it("recommends the most important actions, a maximum of three", () => {
    expect(nextActions(progress({ tables: [] }))).toEqual([]);
    const all = progress({ question: "", tables: [table({ corrections: 2, draft: true }), table({ id: "u", name: "shops", failed: ["2 rows have no value."] })] });
    expect(ids(all)).toEqual(["rules", "drafts", "question"]);
    expect(nextActions(all)[0]).toMatchObject({ reason: "2 rows have no value.", to: "data", table: "u" });
    expect(ids(progress({ tables: [table({ corrections: 2 }), table({ id: "u", name: "shops" })] }))).toEqual(["clean", "links", "explore"]);
    expect(ids(progress({ visuals: 3 }))).toEqual(["test", "conclude"]);
    expect(ids(progress({ visuals: 3, tests: 1, findings: 2 }))).toEqual(["check"]);
  });

  it("gives each phase its state", () => {
    const states = (p: Progress) => phases(p).map((x) => x.state);
    expect(states(progress({ tables: [] }))).toEqual(["open", "open", "open", "optional", "open"]);
    expect(states(progress({ visuals: 1, models: 1, findings: 1 }))).toEqual(["done", "done", "done", "done", "done"]);
    const bad = progress({ tables: [table({ failed: ["x"] })], alerts: [{ title: "a", value: "1", text: "", page: emptyReport().pages[0] }] });
    expect(states(bad)).toEqual(["done", "attention", "open", "optional", "attention"]);
    expect(phases(bad)[1]).toMatchObject({ text: "1 quality rule fails", to: "data" });
  });

  it("finds the evidence of a finding", () => {
    const report = withFindings(emptyReport(), [{ title: "precio by producto", text: "x" }]);
    expect(report.pages.some((p) => p.name === FINDINGS)).toBe(true);
    // The finding is not the evidence of itself.
    expect(evidenceOf("precio by producto", report, [], [])).toBeNull();
    expect(evidenceOf("precio by producto", report, [{ title: "precio by producto" }], [])).toEqual({ label: "Test", to: "analyze?tool=statistics" });
  });
});

describe("the lab", () => {
  afterEach(() => clearMocks());
  const base = `/projects/${project.id}`;
  const labOf = (calls: ReturnType<typeof mockBackend>) => calls.filter((c) => c.cmd === "document_save" && c.args.kind === "lab").at(-1)?.args.body as typeof EMPTY_LAB | undefined;

  it("keeps the notes and the steps that are not applied for the next session", async () => {
    const documents = {};
    const calls = mockBackend(undefined, [dataset], [], [], documents);
    const first = renderApp(base);
    // The project opens on the lab.
    const journal = within(await screen.findByRole("region", { name: "Journal" }));
    fireEvent.click(journal.getByRole("button", { name: "Add a note" }));
    fireEvent.change(journal.getByLabelText("Note"), { target: { value: "The prices have no tax." } });
    fireEvent.click(journal.getByRole("button", { name: "Save the note" }));
    expect(journal.getByText("The prices have no tax.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "Data" }));
    await screen.findByRole("list", { name: "Applied steps" });
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    fireEvent.click(await screen.findByRole("button", { name: "producto" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "producto" }), { key: "Delete" });
    expect(await screen.findByRole("button", { name: "Steps not applied: ventas" })).toBeInTheDocument();
    // Undo and redo work for the steps, with the keys too.
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Steps not applied/ })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(await screen.findByRole("button", { name: "Steps not applied: ventas" })).toBeInTheDocument();
    first.unmount();
    await waitFor(() => expect(labOf(calls)?.drafts[dataset.id]).toEqual([...versions[0].steps, { op: "drop", columns: ["producto"] }]));

    mockBackend(undefined, [dataset], [], [], documents);
    renderApp(base);
    expect(await screen.findByText("The prices have no tax.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Steps not applied: ventas" })).toBeInTheDocument();
    const actions = within(screen.getByRole("region", { name: "Next actions" }));
    fireEvent.click(actions.getByRole("button", { name: "See the steps" }));
    await waitFor(() => expect(window.location.hash).toBe(`#${base}/data`));
    expect(await screen.findByRole("button", { name: "Apply changes" })).toBeEnabled();
  });

  it("does not let an old draft replace the steps of a newer version", async () => {
    const documents = { lab: { version: 1, journal: [], drafts: { [dataset.id]: [{ op: "trim", column: "producto" }] }, draftBases: { [dataset.id]: 0 }, dismissed: [], research: {} } };
    const calls = mockBackend(undefined, [dataset], [], [], documents);
    renderApp(`${base}/data`);
    expect(await screen.findByText("The table changed after you made these steps. They would replace the newer steps.")).toBeInTheDocument();
    const apply = screen.getByRole("button", { name: "Apply changes" });
    expect(apply).toBeDisabled();
    // The ribbon asks too, and it does not save.
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText(/Open the Data view and decide about them/)).toBeInTheDocument();
    expect(calls.some((c) => c.cmd === "dataset_apply_recipe")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Replace them with mine" }));
    expect(apply).toBeEnabled();
  });

  it("writes each completed job one time", async () => {
    const documents = {};
    const done = { ...job, status: "completed", progress: 1, message: null, error_code: null, result_ref: dataset.id } as never;
    const calls = mockBackend(undefined, [dataset], [done], [], documents);
    const first = renderApp(base);
    const journal = within(await screen.findByRole("region", { name: "Journal" }));
    expect(await journal.findByText("Imported ventas.csv")).toBeInTheDocument();
    expect(journal.getByText("The table ventas has 2 rows and 2 columns.")).toBeInTheDocument();
    await act(() => emit("job:completed", { ...(done as object), id: "j2", operation: "dataset.refresh", label: "Scheduled refresh", result_ref: null }));
    first.unmount();
    await waitFor(() => expect(labOf(calls)?.journal.map((e) => e.id)).toContain(`job:${job.id}`));

    mockBackend(undefined, [dataset], [done], [], documents);
    renderApp(base);
    expect(await screen.findAllByText("Imported ventas.csv")).toHaveLength(1);
  });

  it("writes the question in its place", async () => {
    const calls = mockBackend(undefined, [dataset]);
    renderApp(base);
    fireEvent.click(await screen.findByRole("button", { name: "What do you want to know?" }));
    const field = screen.getByLabelText("The question of the project");
    fireEvent.change(field, { target: { value: "Which product loses money?" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Which product loses money?" })).toBeInTheDocument();
    await waitFor(() => expect(calls.find((c) => c.cmd === "document_save" && c.args.kind === "model")?.args.body).toMatchObject({ question: "Which product loses money?" }));
  });

  it("shows the sources in a new project", async () => {
    mockBackend();
    renderApp(base);
    expect(await screen.findByRole("heading", { name: "Start with your data" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect to a database" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Next actions" })).not.toBeInTheDocument();
  });
});
