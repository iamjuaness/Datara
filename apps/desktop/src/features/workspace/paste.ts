/** The rows of a text that the user copied from a spreadsheet or typed with commas. */
export function parseRows(text: string): string[][] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  const separator = lines[0]?.includes("\t") ? "\t" : lines[0]?.includes(";") ? ";" : ",";
  return lines.map((line) => line.split(separator).map((cell) => cell.trim()));
}

const NUMBER = /^-?\d+(\.\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;

/** The query that makes a table from typed rows. The first row has the names of the columns. */
export function rowsQuery([header, ...rows]: string[][]): string {
  const kinds = header.map((_, i) => {
    const cells = rows.map((row) => row[i] ?? "").filter(Boolean);
    if (cells.length === 0) return "text";
    return cells.every((c) => NUMBER.test(c)) ? "number" : cells.every((c) => DATE.test(c)) ? "date" : "text";
  });
  const cell = (value: string, i: number) => {
    const type = { number: "DOUBLE", date: "DATE", text: "VARCHAR" }[kinds[i]];
    if (value === "") return `CAST(NULL AS ${type})`;
    return kinds[i] === "number" ? `CAST(${value} AS DOUBLE)` : kinds[i] === "date" ? `CAST(${quote(value)} AS DATE)` : quote(value);
  };
  return rows
    .map((row) => {
      const cells = header.map((name, i) => `${cell(row[i] ?? "", i)} AS "${name.replace(/"/g, "")}"`);
      return `SELECT ${cells.join(", ")}`;
    })
    .join("\nUNION ALL ");
}
