function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Makes a report as one HTML file with no outside resources (spec 11.18). The file opens in any browser.
 * `pages` is the HTML that React made for each page, so its texts are already safe. The security policy of
 * the file blocks scripts and all requests.
 */
export function reportFile(title: string, pages: { name: string; html: string }[], css: string, date: Date): string {
  const sections = pages.map((p) => `<section><h2>${escape(p.name)}</h2>${p.html}</section>`).join("\n");
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escape(title)}</title>
<style>${css.replace(/<\//g, "<\\/")}
html, body { height: auto; }
body { margin: 0; padding: 24px; background: #edebe9; }
/* Each visual is a section too, so these rules are only for the pages. */
body > section { margin: 0 auto 32px; width: max-content; }
body > section > h2 { margin: 0 0 8px; font-weight: 600; }
.meta { width: max-content; margin: 0 auto; color: #605e5c; }
</style>
</head>
<body>
${sections}
<p class="meta">${escape(title)} · Made with Datara on ${escape(date.toISOString().slice(0, 16).replace("T", " "))} UTC.</p>
</body>
</html>
`;
}
