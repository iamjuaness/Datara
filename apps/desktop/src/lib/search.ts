/** A text without capital letters and accents. */
export const plainText = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** `true` if the text has each word of the search. */
export function matches(text: string, search: string): boolean {
  const all = plainText(text);
  return plainText(search).split(/\s+/).every((word) => all.includes(word));
}

/** The items with each word of the search. The items that start with the search are first, then the ones with a word that starts with it. */
export function findItems<T>(items: T[], search: string, textOf: (item: T) => { label: string; more?: string }): T[] {
  const wanted = plainText(search).trim();
  if (!wanted) return items;
  const rank = (label: string) => {
    const text = plainText(label);
    return text.startsWith(wanted) ? 0 : text.includes(` ${wanted}`) ? 1 : text.includes(wanted) ? 2 : 3;
  };
  return items
    .map((item) => ({ item, ...textOf(item) }))
    .filter(({ label, more }) => matches(`${label} ${more ?? ""}`, wanted))
    .sort((a, b) => rank(a.label) - rank(b.label))
    .map(({ item }) => item);
}
