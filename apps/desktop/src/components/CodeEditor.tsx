import { completeFromList, snippetCompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { indentWithTab } from "@codemirror/commands";
import { python, pythonLanguage } from "@codemirror/lang-python";
import { schemaCompletionSource, sql, StandardSQL } from "@codemirror/lang-sql";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

/** The names that the editor suggests. */
export type Names = {
  tables: { name: string; columns: string[] }[];
  /** The variables of Python. */
  variables?: { name: string; detail: string; columns: string[] }[];
};

/** Puts a text at the cursor of an editor. */
export type Insert = (text: string) => void;

const theme = EditorView.theme({
  "&": { fontSize: "13px", backgroundColor: "transparent", color: "var(--color-text)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.5" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--color-text-muted)" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "transparent" },
  "&.cm-focused .cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--color-surface-raised) 60%, transparent)" },
  ".cm-cursor": { borderLeftColor: "var(--color-text)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--color-accent-soft)" },
  ".cm-tooltip": { backgroundColor: "var(--color-surface)", border: "1px solid var(--color-border)", color: "var(--color-text)" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--color-accent)", color: "#fff" },
});

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: "var(--color-code-keyword)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--color-code-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--color-code-number)" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.definition(tags.variableName)], color: "var(--color-code-function)" },
  { tag: tags.comment, color: "var(--color-text-muted)", fontStyle: "italic" },
]);

/** A name in a SQL query. Quotes keep the spaces and the capital letters. */
export const quoted = (name: string) => (/^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name}"`);

/** Suggests the columns of `df["…"]`, the tables of `table("…")` and the variables. */
export function suggestPython({ tables, variables = [] }: Names, context: CompletionContext): CompletionResult | null {
  const key = context.matchBefore(/[\p{L}_][\p{L}\p{N}_]*\[\[?(?:["'][^"'\]]*["'],\s*)*["'][^"'\]]*$/u);
  if (key) {
    const variable = variables.find((v) => v.name === /^[\p{L}\p{N}_]+/u.exec(key.text)?.[0]);
    if (!variable?.columns.length) return null;
    const start = Math.max(key.text.lastIndexOf('"'), key.text.lastIndexOf("'")) + 1;
    return { from: key.from + start, options: variable.columns.map((label) => ({ label, type: "property" })) };
  }
  const table = context.matchBefore(/\btable\(\s*["'][^"')]*$/);
  if (table) {
    const start = Math.max(table.text.lastIndexOf('"'), table.text.lastIndexOf("'")) + 1;
    return { from: table.from + start, options: tables.map((t) => ({ label: t.name, type: "class" })) };
  }
  const word = context.matchBefore(/(?<![.\p{L}\p{N}_"'])[\p{L}_][\p{L}\p{N}_]*$/u);
  if (!word && !context.explicit) return null;
  return {
    from: word?.from ?? context.pos,
    options: [
      snippetCompletion('table("${name}")', { label: "table", detail: "read a table of the project", type: "function" }),
      snippetCompletion('save(${data}, "${name}")', { label: "save", detail: "save as a table of the project", type: "function" }),
      snippetCompletion("display(${value})", { label: "display", detail: "show a value", type: "function" }),
      ...variables.map((v) => ({ label: v.name, detail: v.detail, type: "variable" })),
    ],
    validFor: /^[\p{L}\p{N}_]*$/u,
  };
}

/** A code editor with colors, suggestions and line numbers. Escape and then Tab leaves the editor. */
export function CodeEditor({
  label,
  language,
  value,
  names,
  onChange,
  onRun,
  onRunNext,
  onFocus,
  autoFocus = false,
  className,
}: {
  label: string;
  language: "python" | "sql";
  value: string;
  names: Names;
  onChange: (value: string) => void;
  /** Ctrl+Enter. */
  onRun: () => void;
  /** Shift+Enter. Without it, Shift+Enter makes a new line. */
  onRunNext?: () => void;
  /** Gives the function that puts a text in this editor. */
  onFocus?: (insert: Insert) => void;
  autoFocus?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  // The editor lives longer than one render, so its functions read the last values here.
  const last = useRef({ value, names, onChange, onRun, onRunNext, onFocus });
  useEffect(() => {
    last.current = { value, names, onChange, onRun, onRunNext, onFocus };
  });

  useEffect(() => {
    const run = (action: () => (() => void) | undefined) => () => {
      const work = action();
      work?.();
      return work !== undefined;
    };
    const complete =
      language === "python"
        ? pythonLanguage.data.of({ autocomplete: (context: CompletionContext) => suggestPython(last.current.names, context) })
        : StandardSQL.language.data.of({
            autocomplete: (context: CompletionContext) => {
              const { tables } = last.current.names;
              // The dots of a name are not a path.
              const schema = Object.fromEntries(tables.map((t) => [quoted(t.name).replace(/\./g, "\\."), t.columns.map(quoted)]));
              const columns = [...new Set(tables.flatMap((t) => t.columns))].map((c) => ({ label: quoted(c), type: "property" }));
              return schemaCompletionSource({ dialect: StandardSQL, schema })(context) ?? completeFromList(columns)(context);
            },
          });
    const view = new EditorView({
      parent: box.current ?? undefined,
      state: EditorState.create({
        doc: last.current.value,
        extensions: [
          Prec.highest(
            keymap.of([
              { key: "Ctrl-Enter", run: run(() => last.current.onRun) },
              { key: "Shift-Enter", run: run(() => last.current.onRunNext) },
            ]),
          ),
          basicSetup,
          keymap.of([indentWithTab]),
          indentUnit.of(language === "python" ? "    " : "  "),
          language === "python" ? python() : sql({ dialect: StandardSQL, upperCaseKeywords: true }),
          complete,
          theme,
          syntaxHighlighting(colors),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const text = update.state.doc.toString();
              // A run right after a key must use the new text, so the change cannot wait.
              if (text !== last.current.value) flushSync(() => last.current.onChange(text));
            }
            if (update.focusChanged && update.view.hasFocus) {
              last.current.onFocus?.((text) => {
                update.view.dispatch(update.view.state.replaceSelection(text));
                update.view.focus();
              });
            }
          }),
        ],
      }),
    });
    editor.current = view;
    if (autoFocus) view.focus();
    return () => {
      editor.current = null;
      view.destroy();
    };
    // `autoFocus` is for the first render only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label, language]);

  // Undo in the title bar, or a new query, changes the text from outside.
  useEffect(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  }, [value]);

  return <div ref={box} className={className} />;
}
