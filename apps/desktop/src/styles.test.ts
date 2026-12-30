// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Vitest gives an empty text for a CSS file that a test imports.
const css = String(readFileSync("src/styles.css", "utf8"));
const block = (start: string) => css.slice(css.indexOf(start), css.indexOf("}", css.indexOf(start)));
const colors = (text: string) => Object.fromEntries([...text.matchAll(/--color-([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
const light = colors(block("@theme {"));
const themes: Record<string, Record<string, string>> = { light, dark: { ...light, ...colors(block('[data-theme="dark"] {')) } };

/** The relative luminance of WCAG 2.2. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const BACKGROUNDS = ["bg", "surface", "surface-raised", "accent-soft"];
const TEXTS = ["text", "text-muted", "accent-text", "danger-text", "success", "warning"];

describe.each(Object.keys(themes))("the %s theme", (name) => {
  const theme = themes[name];
  const weak = (pairs: [string, string][], limit: number) =>
    pairs.map(([a, b]) => ({ pair: `${a} on ${b}`, ratio: contrast(theme[a] ?? a, theme[b]) })).filter((p) => !(p.ratio >= limit));

  it("has a contrast of 4.5 for each text", () => {
    expect(weak(TEXTS.flatMap((text) => BACKGROUNDS.map((b): [string, string] => [text, b])), 4.5)).toEqual([]);
    expect(weak(["accent", "accent-hover", "danger"].map((b) => ["#ffffff", b]), 4.5)).toEqual([]);
  });

  it("has a contrast of 3 for the edge of a control and for the focus ring", () => {
    expect(weak(["control-border", "focus"].flatMap((c) => BACKGROUNDS.map((b): [string, string] => [c, b])), 3)).toEqual([]);
    // The ring is different from the button that it surrounds.
    expect(theme.focus).not.toBe(theme.accent);
  });
});

it("knows the contrast of black on white", () => expect(contrast("#000000", "#ffffff")).toBe(21));
