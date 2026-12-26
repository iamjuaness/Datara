import { marked, type Token, type Tokens } from "marked";
import { Fragment, type ReactNode } from "react";

const HEADINGS = ["text-xl font-semibold", "text-lg font-semibold", "text-base font-semibold"];

/** Shows Markdown as React elements. The HTML of the text shows as text, so a notebook of another person cannot run code. */
export function Markdown({ source }: { source: string }) {
  return <div className="flex flex-col gap-2 leading-relaxed">{blocks(marked.lexer(source))}</div>;
}

function blocks(tokens: Token[]): ReactNode {
  return tokens.map((token, i) => <Fragment key={i}>{block(token)}</Fragment>);
}

function block(token: Token): ReactNode {
  switch (token.type) {
    case "space":
    case "def":
      return null;
    case "heading": {
      const { depth, tokens } = token as Tokens.Heading;
      // The view has the first level.
      const Tag = `h${Math.min(depth + 1, 6)}` as "h2";
      return <Tag className={HEADINGS[depth - 1] ?? "font-semibold"}>{inline(tokens)}</Tag>;
    }
    case "paragraph":
      return <p>{inline((token as Tokens.Paragraph).tokens)}</p>;
    case "code":
      return <pre className="overflow-x-auto rounded bg-surface-raised p-2 font-mono text-xs">{(token as Tokens.Code).text}</pre>;
    case "blockquote":
      return <blockquote className="border-l-3 border-border pl-3 text-text-muted">{blocks((token as Tokens.Blockquote).tokens)}</blockquote>;
    case "hr":
      return <hr className="border-border" />;
    case "list": {
      const { ordered, start, items } = token as Tokens.List;
      const children = items.map((item, i) => (
        <li key={i}>
          {item.task && <input type="checkbox" checked={item.checked ?? false} readOnly disabled className="mr-1.5" />}
          {blocks(item.tokens.filter((t) => t.type !== "checkbox"))}
        </li>
      ));
      return ordered ? (
        <ol className="list-decimal pl-6" start={start === "" ? 1 : start}>
          {children}
        </ol>
      ) : (
        <ul className="list-disc pl-6">{children}</ul>
      );
    }
    case "table": {
      const { header, rows } = token as Tokens.Table;
      const cell = "border border-border px-2 py-1 text-left";
      return (
        <table className="self-start text-xs">
          <thead>
            <tr>
              {header.map((c, i) => (
                <th key={i} className={cell}>
                  {inline(c.tokens)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((c, i) => (
                  <td key={i} className={cell}>
                    {inline(c.tokens)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case "html":
      return <p>{(token as Tokens.HTML).text}</p>;
    default:
      return inline([token]);
  }
}

function inline(tokens: Token[] | undefined): ReactNode {
  return tokens?.map((token, i) => <Fragment key={i}>{span(token)}</Fragment>);
}

function span(token: Token): ReactNode {
  const { tokens, text } = token as Tokens.Text;
  switch (token.type) {
    case "strong":
      return <strong>{inline(tokens)}</strong>;
    case "em":
      return <em>{inline(tokens)}</em>;
    case "del":
      return <del>{inline(tokens)}</del>;
    case "codespan":
      return <code className="rounded bg-surface-raised px-1 font-mono text-[0.9em]">{text}</code>;
    case "br":
      return <br />;
    case "link": {
      // Datara opens no page, so the address shows as text.
      const { href } = token as Tokens.Link;
      return href === text ? text : <span title={href}>{inline(tokens)} ({href})</span>;
    }
    case "image":
      return `[${text || "Image"}]`;
    default:
      return tokens?.length ? inline(tokens) : text;
  }
}
