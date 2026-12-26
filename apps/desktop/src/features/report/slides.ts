import { chartImage } from "./EChart";
import { COLORS } from "./palette";

// Reads a page of the export stage and lists what a slide needs: texts, tables, images and boxes.
// The sizes are in pixels of the page.

type Box = { x: number; y: number; w: number; h: number };
export type Run = { text: string; bold: boolean; color: string; size: number };
export type Cell = Run & { fill: string | null; align: Align; colspan: number };
type Align = "left" | "center" | "right";
type Row = { y: number; h: number; head: boolean; cells: Cell[] };
export type Item = Box &
  (
    | { kind: "text"; runs: Run[]; align: Align; wrap: boolean; line: number; heading: boolean }
    | { kind: "table"; widths: number[]; rows: Row[] }
    | { kind: "image"; data: Promise<string> | string; alt: string }
    | { kind: "box"; fill: string | null; border: string | null; radius: number }
  );

let pixel: CanvasRenderingContext2D | null = null;

/** The hexadecimal color of a CSS color on white paper. `null` is a transparent color. */
function hex(css: string): string | null {
  pixel ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!pixel) return null;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = css;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  if (a === 0) return null;
  const mix = (c: number) => Math.round((c * a) / 255 + 255 - a);
  return [r, g, b].map((c) => mix(c).toString(16).padStart(2, "0")).join("");
}

function alignOf(style: CSSStyleDeclaration): Align {
  return style.textAlign === "center" ? "center" : style.textAlign === "right" || style.textAlign === "end" ? "right" : "left";
}

function runStyle(element: Element): Omit<Run, "text"> {
  const style = getComputedStyle(element);
  return { bold: Number(style.fontWeight) >= 600, color: hex(style.color) ?? "000000", size: parseFloat(style.fontSize) };
}

/** An SVG drawing of a visual as a PNG image. */
async function svgImage(svg: SVGSVGElement, { w, h }: Box): Promise<string> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("width", String(w));
  copy.setAttribute("height", String(h));
  copy.setAttribute("font-family", "Segoe UI, sans-serif");
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [w * 2, h * 2];
  canvas.getContext("2d")?.drawImage(image, 0, 0, w * 2, h * 2);
  return canvas.toDataURL("image/png");
}

const isInline = (node: Node) => node instanceof HTMLElement && getComputedStyle(node).display.startsWith("inline") && !node.querySelector("input,table,[_echarts_instance_]") && node.tagName !== "INPUT";

/** Lists the content of a page in the order that the browser draws it. */
export function readPage(page: HTMLElement): Item[] {
  const items: Item[] = [];
  const origin = page.getBoundingClientRect();
  const place = (r: DOMRect): Box => ({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height });
  const inside = (box: Box, clip: Box) => box.y + box.h / 2 >= clip.y && box.y + box.h / 2 <= clip.y + clip.h && box.x < clip.x + clip.w && box.x + box.w > clip.x;

  function addText(element: HTMLElement, nodes: Node[], clip: Box, marker: string) {
    const style = getComputedStyle(element);
    const keep = style.whiteSpace.startsWith("pre") || style.whiteSpaceCollapse === "preserve";
    const runs: Run[] = [];
    const visit = (node: Node, parent: Element) => {
      if (node instanceof Text) {
        const text = keep ? node.data : node.data.replace(/\s+/g, " ");
        if (text) runs.push({ text, ...runStyle(parent) });
      } else if (node instanceof HTMLElement && getComputedStyle(node).display !== "none") {
        if (node.tagName === "BR") runs.push({ text: "\n", ...runStyle(parent) });
        node.childNodes.forEach((child) => visit(child, node));
      }
    };
    nodes.forEach((node) => visit(node, element));
    if (!runs.some((r) => r.text.trim())) return;
    if (!keep) {
      runs[0].text = runs[0].text.trimStart();
      runs[runs.length - 1].text = runs[runs.length - 1].text.trimEnd();
    }
    const range = document.createRange();
    range.setStartBefore(nodes[0]);
    range.setEndAfter(nodes[nodes.length - 1]);
    const box = place(range.getBoundingClientRect());
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.35;
    const alone = nodes.length === element.childNodes.length && !style.display.includes("flex");
    if (alone) {
      // The alignment needs the width of the element, and a long text ends at its edge.
      const own = place(element.getBoundingClientRect());
      const [left, right] = [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)];
      box.x = own.x + left;
      box.w = own.w - left - right;
      const { scrollWidth, clientWidth } = element;
      if (style.overflowX === "hidden" && scrollWidth > clientWidth + 1 && runs.length === 1) {
        runs[0].text = `${runs[0].text.slice(0, Math.max(1, Math.floor((runs[0].text.length * clientWidth) / scrollWidth) - 2)).trimEnd()}…`;
      }
    }
    if (!inside(box, clip)) return;
    if (marker) items.push({ kind: "text", x: box.x - 22, y: box.y, w: 18, h: box.h > line * 1.5 ? line : box.h, runs: [{ ...runs[0], text: marker }], align: "right", wrap: false, line, heading: false });
    items.push({ kind: "text", ...box, runs, align: alignOf(style), wrap: box.h > line * 1.5, line, heading: /^H\d$/.test(element.tagName) });
  }

  function addTable(table: HTMLTableElement, clip: Box) {
    const foot = table.tFoot ? place(table.tFoot.getBoundingClientRect()) : null;
    const end = Math.min(clip.y + clip.h, foot?.y ?? Infinity) + 1;
    const rows: Row[] = [...table.rows].flatMap((row) => {
      const box = place(row.getBoundingClientRect());
      const section = row.parentElement?.tagName;
      if (section === "TBODY" && box.y + box.h > end) return [];
      const cells = [...row.cells].map((cell): Cell => {
        const inner = cell.querySelector(":scope > *") ?? cell;
        const fill = hex(getComputedStyle(cell).backgroundColor);
        return { text: cell.innerText.trim(), ...runStyle(cell.childNodes.length === 1 ? inner : cell), fill: fill === "ffffff" ? null : fill, align: alignOf(getComputedStyle(cell)), colspan: cell.colSpan };
      });
      return [{ y: box.y, h: box.h, head: section === "THEAD", cells }];
    });
    const model = [...table.rows].find((row) => [...row.cells].every((c) => c.colSpan === 1));
    if (!model || rows.length === 0) return;
    const widths = [...model.cells].map((c) => c.getBoundingClientRect().width);
    items.push({ kind: "table", x: place(table.getBoundingClientRect()).x, y: rows[0].y, w: widths.reduce((a, b) => a + b, 0), h: rows.reduce((sum, r) => sum + r.h, 0), widths, rows });
  }

  function walk(element: Element, clip: Box) {
    const style = getComputedStyle(element);
    const box = place(element.getBoundingClientRect());
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0 || box.w <= 1 || box.h <= 1) return;
    if (element instanceof SVGSVGElement) {
      if (element.getAttribute("role") === "img") items.push({ kind: "image", ...box, data: svgImage(element, box), alt: element.getAttribute("aria-label") ?? "" });
      return;
    }
    if (!(element instanceof HTMLElement)) return;
    if (element.hasAttribute("_echarts_instance_")) {
      const data = chartImage(element.parentElement ?? element, COLORS.light.surface);
      if (data) items.push({ kind: "image", ...box, data, alt: element.getAttribute("aria-label") ?? "" });
      return;
    }
    if (element instanceof HTMLTableElement) return addTable(element, clip);
    const fill = hex(style.backgroundColor);
    const border = parseFloat(style.borderTopWidth) > 0 && parseFloat(style.borderLeftWidth) > 0 ? hex(style.borderTopColor) : null;
    if ((fill || border) && element !== page && inside(box, clip)) items.push({ kind: "box", ...box, fill, border, radius: Math.min(parseFloat(style.borderTopLeftRadius) || 0, box.h / 2, box.w / 2) });
    if (element instanceof HTMLInputElement) {
      const text = element.type === "checkbox" || element.type === "radio" ? (element.checked ? "☑" : "☐") : element.value;
      if (text && inside(box, clip)) items.push({ kind: "text", ...box, runs: [{ text, ...runStyle(element) }], align: "left", wrap: false, line: box.h, heading: false });
      return;
    }
    if (style.overflowY !== "visible") {
      const y = Math.max(clip.y, box.y);
      clip = { ...clip, y, h: Math.min(clip.y + clip.h, box.y + box.h) - y };
    }
    let marker = "";
    if (style.display === "list-item" && style.listStyleType !== "none") {
      marker = style.listStyleType === "decimal" ? `${[...(element.parentElement?.children ?? [])].indexOf(element) + 1}.` : "•";
    }
    let group: Node[] = [];
    const flush = () => {
      if (group.length > 0) addText(element, group, clip, marker);
      if (group.length > 0) marker = "";
      group = [];
    };
    for (const node of element.childNodes) {
      if (isInline(node) || (node instanceof Text && (group.length > 0 || node.data.trim()))) group.push(node);
      else if (node instanceof Element) {
        flush();
        walk(node, clip);
      }
    }
    flush();
  }

  walk(page, { x: 0, y: 0, w: origin.width, h: origin.height });
  return items;
}

/**
 * Divides a long page into slides of a height. A row of a table and a text never divide. A table that
 * continues repeats its head.
 */
export function paginate(items: Item[], height: number): Item[][] {
  type Part = { top: number; bottom: number; put: (slide: Item[], shift: number) => void };
  const parts = items.flatMap((item): Part[] => {
    // The box of a card can be longer than a slide.
    if (item.kind === "box") return [];
    if (item.kind !== "table") {
      const { y, h } = item;
      // A heading stays with the text after it.
      const after = item.kind === "text" && item.heading ? 90 : 0;
      return [{ top: y, bottom: y + h + after, put: (slide, shift) => slide.push({ ...item, y: y - shift }) }];
    }
    const head = item.rows.filter((r) => r.head);
    const headHeight = head.reduce((sum, r) => sum + r.h, 0);
    return item.rows
      .filter((r) => !r.head)
      .map((row, i): Part => ({
        top: row.y - headHeight,
        bottom: row.y + row.h,
        put: (slide, shift) => {
          const open = slide[slide.length - 1];
          if (open?.kind === "table" && i > 0) {
            open.rows.push(row);
            open.h += row.h;
          } else slide.push({ ...item, y: Math.max(0, row.y - headHeight - shift), h: headHeight + row.h, rows: [...head, row] });
        },
      }));
  });
  parts.sort((a, b) => a.top - b.top);
  const slides: Item[][] = [];
  let shift = 0;
  let last: number | null = null;
  for (const part of parts) {
    if (last === null || part.bottom - shift > height) {
      // The first part of a slide starts at its top.
      slides.push([]);
      shift = part.top;
    }
    last = part.bottom;
    part.put(slides[slides.length - 1], shift);
  }
  return slides;
}
