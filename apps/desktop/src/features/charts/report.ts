/** One chart of a report: its name and its PNG image as a data URL. */
export type ReportChart = { name: string; image: string };

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Makes a report as one HTML file with no outside resources (spec 11.18). The file opens in any browser
 * and can be printed to PDF. Only `data:image/png` URLs go into the file.
 */
export function reportHtml(title: string, notes: string[], charts: ReportChart[], date: Date): string {
  const figures = charts
    .filter((c) => c.image.startsWith("data:image/png;base64,"))
    .map((c) => `<figure><figcaption>${escape(c.name)}</figcaption><img src="${c.image}" alt="${escape(c.name)}"></figure>`)
    .join("\n");
  const items = notes.map((n) => `<li>${escape(n)}</li>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escape(title)}</title>
<style>
body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 60rem; color: #1b1f24; }
h1 { margin-bottom: 0.25rem; }
.meta { color: #59616b; margin-top: 0; }
figure { margin: 2rem 0; break-inside: avoid; }
figcaption { font-weight: 600; margin-bottom: 0.5rem; }
img { width: 100%; border: 1px solid #d5dae0; border-radius: 6px; }
</style>
</head>
<body>
<h1>${escape(title)}</h1>
<p class="meta">Made with Datara on ${escape(date.toISOString().slice(0, 16).replace("T", " "))} UTC.</p>
${items ? `<ul>${items}</ul>` : ""}
${figures}
</body>
</html>
`;
}
