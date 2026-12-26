import { useState } from "react";
import { Button, Card } from "../../components/ui";
import { useAssistant, useAssistantActions, useSetAssistant } from "./api";

/** Lets an assistant, for example Claude, work in Datara, and shows what it did (stage 27). */
export function AssistantCard() {
  const assistant = useAssistant();
  const set = useSetAssistant();
  useAssistantActions();
  const state = assistant.data;
  const error = assistant.error ?? set.error;

  return (
    <Card title="Assistant" description="An assistant with MCP, for example Claude, can work in Datara while you see the changes.">
      <div className="flex flex-col items-start gap-4">
        {state && (
          <>
            <Option
              label="Let an assistant use Datara"
              text="The assistant reads rows of your projects, and the company of the assistant receives them. A private project gives only the names and the types of its columns. The assistant cannot delete a project, a table or a model."
              checked={state.enabled}
              disabled={set.isPending}
              onChange={(enabled) => set.mutate({ enabled, python: enabled && state.python })}
            />
            {state.enabled && (
              <>
                <Option
                  label="Let it run Python code"
                  text="The code runs with your permissions. It can read all your files, private projects too, change them, and use the internet."
                  checked={state.python}
                  disabled={set.isPending}
                  onChange={(python) => set.mutate({ enabled: true, python })}
                />
                <Connect program={state.program} />
                <section aria-label="What the assistant did" className="w-full">
                  <h3 className="mb-1 font-medium">What the assistant did</h3>
                  {state.actions.length === 0 ? (
                    <p className="text-text-muted">Nothing since you opened Datara.</p>
                  ) : (
                    <ul className="max-h-72 overflow-y-auto">
                      {state.actions.map((action, index) => (
                        // The newest action is first, so the position from the end does not change.
                        <li key={state.actions.length - index} className="border-t border-border py-2 first:border-t-0">
                          <p className="flex gap-3">
                            <span className="min-w-0 flex-1">
                              {action.project && <span className="font-medium">{action.project}: </span>}
                              {action.text}
                            </span>
                            <time dateTime={action.time} className="shrink-0 text-xs text-text-muted">
                              {new Date(action.time).toLocaleTimeString("en")}
                            </time>
                          </p>
                          {action.detail && <pre className="max-h-24 overflow-auto text-xs whitespace-pre-wrap text-text-muted">{action.detail}</pre>}
                          {action.error && <p className="text-xs text-danger-text">{action.error}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-danger-text">
            {error.message}
          </p>
        )}
      </div>
    </Card>
  );
}

function Option({ label, text, checked, disabled, onChange }: { label: string; text: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1 accent-accent" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-xs text-text-muted">{text}</span>
      </span>
    </label>
  );
}

/** The two usual ways to add an MCP server to an assistant. */
function Connect({ program }: { program: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const ways = [
    { name: "Claude Code: run this command", text: `claude mcp add --scope user datara -- "${program}" mcp` },
    { name: "Claude Desktop and others: add this to the file of the MCP servers", text: JSON.stringify({ mcpServers: { datara: { command: program, args: ["mcp"] } } }, null, 2) },
  ];
  return (
    <section aria-label="Connect the assistant" className="flex w-full flex-col gap-3">
      <h3 className="font-medium">Connect the assistant one time</h3>
      {ways.map(({ name, text }) => (
        <div key={name}>
          <div className="flex items-center gap-3">
            <p className="flex-1 text-xs">{name}</p>
            <Button variant="ghost" size="sm" aria-label={`Copy: ${name}`} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(name))}>
              {copied === name ? "Copied" : "Copy"}
            </Button>
          </div>
          <pre className="overflow-x-auto rounded border border-border bg-surface-raised p-2 text-xs select-text">{text}</pre>
        </div>
      ))}
    </section>
  );
}
