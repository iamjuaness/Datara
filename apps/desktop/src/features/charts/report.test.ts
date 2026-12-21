import { describe, expect, it } from "vitest";
import { reportHtml } from "./report";

describe("reportHtml", () => {
  it("escapes the text and keeps only PNG images", () => {
    const html = reportHtml(
      "Sales <Q1>",
      ["Filter: region = \"north\""],
      [
        { name: "Revenue & cost", image: "data:image/png;base64,AAAA" },
        { name: "Bad", image: "javascript:alert(1)" },
      ],
      new Date("2026-12-20T10:30:00Z"),
    );
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("<title>Sales &#60;Q1&#62;</title>");
    expect(html).toContain("Revenue &#38; cost");
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).not.toContain("javascript:");
    expect(html).toContain("2026-12-20 10:30 UTC");
    expect(html).toContain("<li>Filter: region = &#34;north&#34;</li>");
  });
});
