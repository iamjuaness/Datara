import type PptxGenJS from "pptxgenjs";
import { paginate, readPage, type Item, type Run } from "./slides";

const FONT = "Segoe UI";
/** The space around the content of a long page, in pixels of a slide. */
const MARGIN = 40;

export type Deck = { title: string; author: string; width: number; height: number; slides: { items: Item[]; scale: number; x: number; y: number }[] };

/** Reads the pages of the export stage. A page with `data-flow` can be longer than one slide. */
export function deckOf(stage: HTMLElement, title: string, author: string): Deck {
  const pages = [...stage.querySelectorAll<HTMLElement>("[data-page]")];
  // A presentation has one size for all its slides, so it takes the size of the first page of the report.
  const first = pages.find((p) => p.dataset.page !== "cover" && p.dataset.flow === undefined) ?? pages[0];
  const [width, height] = [first.offsetWidth, first.offsetHeight];
  const slides = pages.flatMap((page) => {
    const [w, h] = [page.offsetWidth, page.offsetHeight];
    if (page.dataset.flow !== undefined) {
      const scale = (width - 2 * MARGIN) / w;
      return paginate(readPage(page), (height - 2 * MARGIN) / scale).map((items) => ({ items, scale, x: MARGIN, y: MARGIN }));
    }
    const scale = Math.min(width / w, height / h);
    return [{ items: readPage(page), scale, x: (width - w * scale) / 2, y: (height - h * scale) / 2 }];
  });
  return { title, author, width, height, slides };
}

/** Writes a PowerPoint file. The texts and the tables stay as text, and the charts are images. */
export async function writeDeck(deck: Deck): Promise<Uint8Array> {
  const { default: Pptx } = await import("pptxgenjs");
  const file = new Pptx();
  const inch = (px: number) => px / 96;
  file.defineLayout({ name: "report", width: inch(deck.width), height: inch(deck.height) });
  file.layout = "report";
  file.title = deck.title;
  file.author = deck.author || "Datara";
  file.company = "";
  for (const { items, scale, x, y } of deck.slides) {
    const slide = file.addSlide();
    const box = (item: Item) => ({ x: inch(x + item.x * scale), y: inch(y + item.y * scale), w: inch(item.w * scale), h: inch(item.h * scale) });
    const points = (px: number) => Math.round(px * scale * 7.5) / 10;
    const font = (run: Run) => ({ fontFace: FONT, fontSize: points(run.size), bold: run.bold, color: run.color });
    for (const item of items) {
      if (item.kind === "image") slide.addImage({ ...box(item), data: await item.data, altText: item.alt });
      else if (item.kind === "box") {
        slide.addShape(item.radius > 0 ? "roundRect" : "rect", {
          ...box(item),
          fill: item.fill ? { color: item.fill } : undefined,
          line: item.border ? { color: item.border, width: 0.75 } : undefined,
          rectRadius: item.radius > 0 ? inch(item.radius * scale) : undefined,
        });
      } else if (item.kind === "text") {
        const runs = item.runs.flatMap((run) =>
          run.text.split("\n").map((text, i, all): PptxGenJS.TextProps => ({ text, options: { ...font(run), breakLine: i < all.length - 1 } })),
        );
        slide.addText(runs, { ...box(item), align: item.align, valign: item.wrap ? "top" : "middle", margin: 0, wrap: item.wrap, lineSpacing: item.wrap ? points(item.line) : undefined });
      } else {
        const rows = item.rows.map((row) =>
          row.cells.map((cell): PptxGenJS.TableCell => ({
            text: cell.text,
            options: {
              ...font(cell),
              align: cell.align,
              valign: "middle",
              colspan: cell.colspan > 1 ? cell.colspan : undefined,
              fill: cell.fill ? { color: cell.fill } : undefined,
            },
          })),
        );
        const line = { type: "solid", pt: 0.5, color: "D8D5D2" } as const;
        const none = { type: "none" } as const;
        slide.addTable(rows, {
          ...box(item),
          colW: item.widths.map((w) => inch(w * scale)),
          rowH: item.rows.map((r) => inch(r.h * scale)),
          border: [none, none, line, none],
          margin: [0.02, 0.06, 0.02, 0.06],
        });
      }
    }
  }
  return (await file.write({ outputType: "uint8array" })) as Uint8Array;
}
