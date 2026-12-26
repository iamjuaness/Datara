import type { Chart, ChartInput } from "./chartOption";
import { additive, base } from "./chartOption";
import { fieldLabel } from "./fields";
import { formatGroup, formatNumber, formatTick } from "./format";
import { COLORS } from "./palette";
import type { Cell } from "./query";
import type { Country, World } from "./world";

export const WORLD = "world";

/** The shapes of the world in the form that ECharts reads. */
export const worldShapes = (countries: Country[]) => ({
  type: "FeatureCollection",
  features: countries.map(({ name, shape }) => ({ type: "Feature", properties: { name }, geometry: { type: "MultiPolygon", coordinates: shape } })),
});

type Box = [west: number, south: number, east: number, north: number];

const boxOf = (points: number[][]): Box =>
  points.reduce<Box>(([w, s, e, n], [x, y]) => [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)], [180, 90, -180, -90]);

/** The part of the map with the data. Data of all the world keep the full map. */
function view(points: number[][]) {
  if (points.length === 0) return {};
  const [w, s, e, n] = boxOf(points);
  if (e - w > 150) return {};
  const space = Math.max(1, Math.max(e - w, n - s) * 0.1);
  return { boundingCoords: [[w - space, n + space], [e + space, s - space]] };
}

/** Some names of a list, for a note. */
function some(names: string[]): string {
  return names.slice(0, 5).join(", ") + (names.length > 5 ? ` and ${names.length - 5} more` : "");
}

/** Countries with a color, or points with a latitude and a longitude. `adds` tells that the measure of the map is a sum. */
export function mapChart(input: ChartInput, world: World, adds = false): Chart {
  return input.visual.wells.lat?.length && input.visual.wells.lon?.length ? pointMap(input) : countryMap(input, world, adds);
}

function frame({ visual, theme }: ChartInput, points: number[][]) {
  const c = COLORS[theme];
  return {
    map: WORLD,
    roam: true,
    selectedMode: false,
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    ...view(points),
    itemStyle: { areaColor: c.grid, borderColor: visual.options.background === false ? c.axis : c.surface, borderWidth: 0.6 },
    label: { show: false },
    emphasis: { label: { show: false }, itemStyle: { areaColor: undefined, borderColor: c.text, borderWidth: 1 } },
  };
}

function countryMap(input: ChartInput, world: World, adds: boolean): Chart {
  const { visual, rows, values, formats, theme, selected } = input;
  const c = COLORS[theme];
  const found = new Map<string, { country: Country; cell: Cell; value: number }>();
  const unknown: string[] = [];
  const repeated: string[] = [];
  for (const [cell, value] of rows) {
    const country = cell === null ? null : world.find(String(cell));
    if (!country) unknown.push(formatGroup(cell));
    if (!country || typeof value !== "number") continue;
    const other = found.get(country.id);
    // Two names of one country, for example USA and United States.
    if (!other) found.set(country.id, { country, cell, value });
    else if (additive(values[0]) || adds) other.value += value;
    else repeated.push(country.name);
  }
  const list = [...found.values()];
  const numbers = list.map((p) => p.value);
  const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
  const settings = base(theme, visual, 1);
  const notes = [
    unknown.length > 0 && `Not on the map: ${some(unknown)}.`,
    repeated.length > 0 && `Some names are the same country, and the map shows only the first one: ${some(repeated)}.`,
  ].filter(Boolean);
  return {
    option: {
      ...settings,
      grid: undefined,
      tooltip: { ...settings.tooltip, trigger: "item" },
      // ECharts cannot draw a scale without a value.
      visualMap: numbers.length > 0 && {
        min: low === high ? Math.min(0, low) : low,
        max: high,
        left: 0,
        bottom: 0,
        itemWidth: 10,
        itemHeight: 70,
        textStyle: { color: c.muted, fontSize: 10 },
        text: [formatTick(high, formats[0]), formatTick(low, formats[0])],
        inRange: { color: c.ramp },
      },
      series: [
        {
          ...frame(input, list.flatMap((p) => p.country.shape.flat(2))),
          type: "map",
          showLegendSymbol: false,
          name: fieldLabel(values[0]),
          tooltip: { valueFormatter: (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? formatNumber(v, formats[0]) : "–") },
          data: list.map((p) => ({
            name: p.country.name,
            value: p.value,
            ...(selected && selected[0] !== p.cell ? { itemStyle: { opacity: 0.35 } } : {}),
          })),
        },
      ],
    },
    note: notes.join(" ") || null,
    // ECharts adds the countries without data after the data.
    pick: (_, d) => (list[d] ? [list[d].cell] : null),
  };
}

function pointMap(input: ChartInput): Chart {
  const { visual, rows, groups, values, formats, theme, selected } = input;
  const c = COLORS[theme];
  const details = visual.wells.details?.length ? groups[0] : undefined;
  const [latAt, lonAt] = details ? [1, 2] : [0, 1];
  const inside = (cell: Cell, limit: number) => typeof cell === "number" && Math.abs(cell) <= limit;
  const points = rows.filter((r) => inside(r[latAt], 90) && inside(r[lonAt], 180));
  const sizeAt = groups.length;
  const value = (row: Cell[]) => (values.length > 0 && typeof row[sizeAt] === "number" ? row[sizeAt] : null);
  const largest = Math.max(0, ...points.map((r) => Math.abs(value(r) ?? 0)));
  const settings = base(theme, visual, 1);
  const color = visual.options.color ?? c.series[0];
  const small = points.length > 500 ? 4 : 7;
  const active = (row: Cell[]) => !selected || selected.every((cell, i) => cell === row[i]);
  const missing = rows.length - points.length;
  return {
    option: {
      ...settings,
      grid: undefined,
      geo: { ...frame(input, points.map((r) => [Number(r[lonAt]), Number(r[latAt])])), silent: true },
      tooltip: { ...settings.tooltip, trigger: "item" },
      series: [
        {
          type: "scatter",
          coordinateSystem: "geo",
          name: values.length > 0 ? fieldLabel(values[0]) : "Point",
          dimensions: ["Longitude", "Latitude", ...(values.length > 0 ? [fieldLabel(values[0])] : [])],
          encode: { lng: 0, lat: 1, tooltip: values.length > 0 ? [2] : [1, 0] },
          tooltip: { valueFormatter: (v: unknown) => (typeof v === "number" ? (values.length > 0 ? formatNumber(v, formats[0]) : String(v)) : "–") },
          data: points.map((row) => ({
            name: details ? formatGroup(row[0], details.part) : `${row[latAt]}, ${row[lonAt]}`,
            value: [row[lonAt], row[latAt], ...(values.length > 0 ? [value(row)] : [])],
            symbolSize: largest > 0 ? small + 28 * Math.sqrt(Math.abs(value(row) ?? 0) / largest) : small + 1,
            ...(active(row) ? {} : { itemStyle: { color: c.quiet } }),
          })),
          itemStyle: { color, opacity: points.length > 500 ? 0.5 : 0.7, borderColor: c.surface, borderWidth: 0.5 },
        },
      ],
    },
    note: missing > 0 ? `${missing.toLocaleString("en")} points have no correct latitude and longitude.` : null,
    pick: (_, d) => (points[d] ? points[d].slice(0, details ? 1 : 2) : null),
  };
}
