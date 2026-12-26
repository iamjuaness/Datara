// Makes the offline map of the world (apps/desktop/src/features/report/world.json).
//
// The shapes are from Natural Earth (public domain) through the package world-atlas. To run it again:
//   npm install --prefix <folder> world-atlas@2.0.2 topojson-client@3.1.0 i18n-iso-countries@7.14.0
//   node scripts/world-map.mjs <folder>
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const folder = process.argv[2];
if (!folder) throw new Error("Give the folder with the packages.");
const require = createRequire(resolve(folder, "package.json"));
const { feature } = require("topojson-client");
const codes = require("i18n-iso-countries");

const read = (scale) => {
  const atlas = require(`world-atlas/countries-${scale}.json`);
  return feature(atlas, atlas.objects.countries).features;
};
const round = (value) => (Array.isArray(value) ? value.map(round) : Math.round(value * 100) / 100);

/** Keeps the part of a ring at one side of the longitude 180. */
const side = (ring, east) => {
  const out = [];
  const inside = ([x]) => (east ? x >= 180 : x <= 180);
  ring.forEach((b, i) => {
    const a = ring[(i + ring.length - 1) % ring.length];
    if (inside(a) !== inside(b)) out.push([180, a[1] + ((b[1] - a[1]) * (180 - a[0])) / (b[0] - a[0])]);
    if (inside(b)) out.push(b);
  });
  if (out.length < 3) return [];
  const moved = east ? out.map(([x, y]) => [x - 360, y]) : out;
  return [[...moved, moved[0]]];
};
/** Cuts a polygon that crosses the longitude 180. Without the cut, it draws a line across the map. */
const cut = (polygon) => {
  if (!polygon[0].some(([x], i) => i > 0 && Math.abs(x - polygon[0][i - 1][0]) > 180)) return [polygon];
  const rings = polygon.map((ring) => ring.slice(0, -1).map(([x, y]) => [x < 0 ? x + 360 : x, y]));
  return [false, true].map((east) => rings.flatMap((ring) => side(ring, east))).filter((p) => p.length > 0);
};

const large = read("110m").filter((f) => f.properties.name !== "Antarctica");
const known = new Set(large.map((f) => f.id));
// The small scale leaves out the small countries, for example Singapore.
const small = read("50m").filter((f) => f.id && !known.has(f.id) && f.properties.name !== "Antarctica");

const countries = [...large, ...small].map(({ id, properties, geometry }) => ({
  // Kosovo has no numeric code. A shape without a code only draws a border.
  id: properties.name === "Kosovo" ? "XK" : (id && codes.numericToAlpha2(id)) || "",
  iso3: properties.name === "Kosovo" ? "XKX" : (id && codes.numericToAlpha3(id)) || "",
  name: properties.name,
  shape: round((geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates).flatMap(cut)),
}));
const missing = countries.filter((c) => c.id === "").map((c) => c.name);
const target = new URL("../apps/desktop/src/features/report/world.json", import.meta.url);
writeFileSync(target, `[\n${countries.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`);
console.log(`${countries.length} shapes. Without a code: ${missing.join(", ") || "none"}.`);
