/** A country of the offline map. Shapes without a code only draw a border. */
export type Country = { id: string; iso3: string; name: string; shape: number[][][][] };

export type World = { countries: Country[]; find: (text: string) => Country | null };

/** The languages of the names that Datara knows. The names are from the web view, so they need no file. */
const LANGUAGES = ["en", "es", "fr", "pt", "de", "it"];

/** Names that data often use and that differ from the names of the web view. */
const ALIASES: Record<string, string> = {
  "u s a": "US", "u s": "US", eeuu: "US", "ee uu": "US", "estados unidos de america": "US", uk: "GB", "great britain": "GB", "gran bretana": "GB",
  "south korea": "KR", "korea south": "KR", "republic of korea": "KR", "korea republic of": "KR", "korea rep": "KR", "north korea": "KP", "korea north": "KP",
  "russian federation": "RU", "czech republic": "CZ", "republica checa": "CZ", "ivory coast": "CI", "cote divoire": "CI", "viet nam": "VN", burma: "MM",
  birmania: "MM", swaziland: "SZ", macedonia: "MK", holland: "NL", holanda: "NL", turkey: "TR", "cape verde": "CV", "lao pdr": "LA", "syrian arab republic": "SY",
  "hong kong": "HK", macau: "MO", macao: "MO", palestine: "PS", palestina: "PS", "state of palestine": "PS", "east timor": "TL", "the bahamas": "BS", "the gambia": "GM",
  "dr congo": "CD", "d r congo": "CD", "democratic republic of the congo": "CD", "democratic republic of congo": "CD", "congo dem rep": "CD", "congo democratic republic of the": "CD",
  "congo the democratic republic of the": "CD", "republic of the congo": "CG", "congo rep": "CG", "congo republic of the": "CG", emiratos: "AE", uae: "AE", "slovak republic": "SK",
  "kyrgyz republic": "KG", "brunei darussalam": "BN",
};

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Finds the country of a name in some languages, or of an ISO code of two or three letters. */
export function makeWorld(countries: Country[]): World {
  const byId = new Map(countries.filter((c) => c.id).map((c) => [c.id, c]));
  const index = new Map<string, Country>();
  const names = LANGUAGES.map((language) => new Intl.DisplayNames([language], { type: "region" }));
  for (const country of byId.values()) {
    for (const text of [country.id, country.iso3, country.name, ...names.map((n) => n.of(country.id) ?? "")]) {
      const key = plain(text);
      if (key && !index.has(key)) index.set(key, country);
    }
  }
  for (const [name, id] of Object.entries(ALIASES)) {
    const country = byId.get(id);
    if (country) index.set(name, country);
  }
  const find = (text: string) => {
    const found = index.get(plain(text));
    if (found) return found;
    // `Bolivia, Plurinational State of`. Congo and Korea are two countries, so their first word is not sufficient.
    const [head, rest] = text.split(",");
    return rest === undefined || plain(head) === "congo" ? null : (index.get(plain(head)) ?? null);
  };
  return { countries, find };
}
