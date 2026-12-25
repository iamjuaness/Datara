import type { Page, Visual } from "./doc";
import type { Handle } from "./VisualFrame";

/** The page has a grid of this size, in pixels. */
export const GRID = 10;
const MIN = { w: 60, h: 40 };

export const snap = (value: number) => Math.round(value / GRID) * GRID;
const between = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

type Box = Pick<Visual, "x" | "y" | "w" | "h">;

/** Moves a box and keeps it on the page. */
export function moved(box: Box, dx: number, dy: number, page: Page): Box {
  return { ...box, x: between(snap(box.x + dx), 0, page.width - box.w), y: between(snap(box.y + dy), 0, page.height - box.h) };
}

/** Moves one or two edges of a box. */
export function resized(box: Box, handle: Handle, dx: number, dy: number, page: Page): Box {
  let [left, top, right, bottom] = [box.x, box.y, box.x + box.w, box.y + box.h];
  if (handle.includes("w")) left = between(snap(left + dx), 0, right - MIN.w);
  if (handle.includes("e")) right = between(snap(right + dx), left + MIN.w, page.width);
  if (handle.includes("n")) top = between(snap(top + dy), 0, bottom - MIN.h);
  if (handle.includes("s")) bottom = between(snap(bottom + dy), top + MIN.h, page.height);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The first free place for a visual: row by row, from the top left. `null` if the page is full. */
export function freeSpot(page: Page, w: number, h: number): { x: number; y: number } | null {
  const free = (x: number, y: number) => page.visuals.every((v) => x + w + GRID <= v.x || v.x + v.w + GRID <= x || y + h + GRID <= v.y || v.y + v.h + GRID <= y);
  for (let y = GRID * 2; y + h <= page.height - GRID; y += GRID) {
    for (let x = GRID * 2; x + w <= page.width - GRID; x += GRID) if (free(x, y)) return { x, y };
  }
  return null;
}

/** The place for a new visual. */
export function freePlace(page: Page, w: number, h: number): { x: number; y: number } {
  const spot = freeSpot(page, w, h);
  if (spot) return spot;
  // A full page puts the new visual over the others, a little lower for each visual.
  const step = (page.visuals.length % 10) * 20;
  return { x: 40 + step, y: 40 + step };
}
