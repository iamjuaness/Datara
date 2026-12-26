import { describe, expect, it } from "vitest";
import { limitsOf, type TableFacts } from "./limits";
import { writeDeck } from "./presentation";
import { paginate, type Item } from "./slides";

const text = (y: number, words: string, heading = false): Item => ({
  kind: "text", x: 0, y, w: 100, h: 20, runs: [{ text: words, bold: false, color: "000000", size: 14 }], align: "left", wrap: false, line: 20, heading,
});
const row = (y: number, words: string, head = false) => ({ y, h: 20, head, cells: [{ text: words, bold: head, color: "000000", size: 12, fill: null, align: "left" as const, colspan: 1 }] });
const table = (y: number, count: number): Item => ({
  kind: "table", x: 0, y, w: 100, h: 20 * (count + 1), widths: [100], rows: [row(y, "Head", true), ...Array.from({ length: count }, (_, i) => row(y + 20 * (i + 1), `Row ${i + 1}`))],
});
const words = (slides: Item[][]) => slides.map((s) => s.map((i) => (i.kind === "text" ? i.runs[0].text : i.kind === "table" ? i.rows.map((r) => r.cells[0].text).join("|") : i.kind)));

describe("the slides of a long page", () => {
  it("repeats the head of a table that continues, and keeps each row whole", () => {
    const slides = paginate([text(0, "Intro"), table(30, 5), text(160, "End")], 100);
    expect(words(slides)).toEqual([["Intro", "Head|Row 1|Row 2"], ["Head|Row 3|Row 4|Row 5"], ["End"]]);
    expect(slides[1][0]).toMatchObject({ y: 0, h: 80 });
  });

  it("puts a heading on the slide of its text", () => {
    expect(words(paginate([text(0, "One"), text(40, "Title", true), text(70, "Two")], 100))).toEqual([["One"], ["Title", "Two"]]);
  });

  it("writes a presentation", async () => {
    const box: Item = { kind: "box", x: 0, y: 0, w: 50, h: 20, fill: "ffffff", border: "d8d5d2", radius: 4 };
    const bytes = await writeDeck({ title: "Sales", author: "", width: 1280, height: 720, slides: [{ items: [box, text(0, "One\ntwo"), table(30, 2)], scale: 1, x: 0, y: 0 }] });
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 3, 4]);
  });
});

describe("the limits of the data", () => {
  const facts: TableFacts = { name: "sales", file: "sales.csv", importedAt: "2026-12-25T10:00:00Z", steps: [{ op: "dedupe", columns: [] }], rows: [200, 150], verdicts: [], personal: [], profile: null, used: ["price", "email"] };
  it("tells the removed rows, the failed rules, the blanks and the personal data that the report uses", () => {
    const column = (name: string, null_count: number) => ({ name, null_count }) as never;
    const limits = limitsOf({
      ...facts,
      verdicts: [
        { rule: { check: "min_rows", rows: 500, blocks: false }, result: { passed: false, message: "The table has 150 rows.", examples: [] } },
        { rule: { check: "min_rows", rows: 5, blocks: false }, result: { passed: true, message: "", examples: [] } },
      ],
      personal: [{ column: "email", kind: "email" }, { column: "phone", kind: "phone" }],
      profile: { row_count: 150, columns: [column("price", 15), column("phone", 9), column("email", 0)] } as never,
    });
    expect(limits.slice(1)).toEqual([
      "The steps removed 50 of the 200 rows of sales (25.0%).",
      expect.stringMatching(/^sales does not meet this rule: .*The table has 150 rows\.$/),
      "price of sales has no value in 15 of 150 rows (10.0%). A sum or an average leaves out these rows.",
      "The report uses personal data of sales: email. Give it only to persons who can see these data.",
    ]);
  });

  it("does not compare the rows after a step that makes other rows", () => {
    const steps = [{ op: "aggregate", by: ["city"], aggregations: [] }] satisfies TableFacts["steps"];
    expect(limitsOf({ ...facts, steps, rows: [200, 3] })).toHaveLength(1);
  });
});
