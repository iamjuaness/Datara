import { describe, expect, it } from "vitest";
import type { Field } from "./doc";
import { defaultWell, newVisual } from "./fields";
import { AUTO } from "./format";
import { mapChart } from "./mapOption";
import type { Cell } from "./query";
import countries from "./world.json";
import { makeWorld } from "./world";

const world = makeWorld(countries);
const field = (column: string, more: Partial<Field> = {}): Field => ({ dataset: "t", column, ...more });
const sales = field("sales", { fn: "sum" });

describe("the map", () => {
  it("finds a country by its name in some languages, and by its code", () => {
    const found = Object.fromEntries(
      ["Colombia", "Estados Unidos", "United States", "USA", "us", "España", "SPAIN", "ESP", "Brasil", "Brazil", "Côte d'Ivoire", "Ivory Coast", "South Korea", "Korea, Republic of", "Germany", "Alemania", "Russian Federation", "Bolivia, Plurinational State of", "Congo, Dem. Rep.", "Singapur"].map((name) => [name, world.find(name)?.id]),
    );
    expect(found).toEqual({
      Colombia: "CO", "Estados Unidos": "US", "United States": "US", USA: "US", us: "US", España: "ES", SPAIN: "ES", ESP: "ES", Brasil: "BR", Brazil: "BR", "Côte d'Ivoire": "CI", "Ivory Coast": "CI",
      "South Korea": "KR", "Korea, Republic of": "KR", Germany: "DE", Alemania: "DE", "Russian Federation": "RU", "Bolivia, Plurinational State of": "BO", "Congo, Dem. Rep.": "CD", Singapur: "SG",
    });
    for (const name of ["Atlantis", "", "Congo, x", "Korea, x"]) expect(world.find(name), name).toBeNull();
  });

  const chart = (rows: Cell[][], value = sales) =>
    mapChart({ visual: { ...newVisual("map", 0, 0), wells: { location: [field("country")], values: [value] } }, rows, groups: [field("country")], values: [value], formats: [AUTO], theme: "light", selected: null }, world);

  it("adds two names of one country and names the places that it does not know", () => {
    const { option, note, pick } = chart([["USA", 5], ["United States", 7], ["Perú", 2], ["Narnia", 9], [null, 1]]);
    expect((option.series as { data: { name: string; value: number }[] }[])[0].data).toMatchObject([{ name: "United States of America", value: 12 }, { name: "Peru", value: 2 }]);
    expect(note).toBe("Not on the map: Narnia, (Blank).");
    expect(pick(0, 1)).toEqual(["Perú"]);
    expect(pick(0, 100)).toBeNull();
  });

  it("has no scale of colors when it knows no country", () => {
    const { option, note } = chart([["Narnia", 9]]);
    expect(option.visualMap).toBe(false);
    expect(note).toBe("Not on the map: Narnia.");
  });

  it("puts a latitude and a longitude in their wells", () => {
    const columns = ["Latitud", "lon", "sales"].map((name) => ({ name, data_type: "Float64" }));
    const wells = columns.map((c) => defaultWell(newVisual("map", 0, 0), field(c.name), [{ id: "t", name: "t", columns }]));
    expect(wells).toEqual(["lat", "lon", "values"]);
  });

  it("does not add two averages", () => {
    const { option, note } = chart([["USA", 5], ["United States", 7]], field("sales", { fn: "mean" }));
    expect((option.series as { data: { value: number }[] }[])[0].data).toMatchObject([{ value: 5 }]);
    expect(note).toContain("the same country");
  });

  it("draws points and leaves out the wrong coordinates", () => {
    const wells = { lat: [field("lat")], lon: [field("lon")], values: [sales] };
    const { option, note, pick } = mapChart(
      { visual: { ...newVisual("map", 0, 0), wells }, rows: [[4.6, -74.1, 10], [6.2, -75.6, 5], [95, 10, 1], [null, null, 3]], groups: [wells.lat[0], wells.lon[0]], values: [sales], formats: [AUTO], theme: "light", selected: null },
      world,
    );
    expect((option.series as { data: { value: number[] }[] }[])[0].data.map((p) => p.value)).toEqual([[-74.1, 4.6, 10], [-75.6, 6.2, 5]]);
    expect(note).toBe("2 points have no correct latitude and longitude.");
    expect(pick(0, 1)).toEqual([6.2, -75.6]);
  });
});
