import { useState, type FormEvent } from "react";
import { Button, cn, Select, TextField } from "../../components/ui";
import { useWorkspace } from "../workspace/context";
import { useAiModels, useAiStatus, useDeleteKey, useSetKey, type Provider } from "./api";

const PROVIDER_KEY = "datara.ai.provider";
const MODEL_KEY = "datara.ai.model";

export const INFO: Record<Provider, { name: string; price: string; key?: string; text: string }> = {
  openrouter: {
    name: "OpenRouter",
    price: "Free and paid models",
    key: "OpenRouter API key",
    text: "Make a free account and a key at openrouter.ai/keys. The free models need no credit, but some of them keep the questions that they receive.",
  },
  ollama: {
    name: "Ollama",
    price: "Free, on this computer",
    text: "The model runs on this computer. No data leaves it.",
  },
  anthropic: {
    name: "Claude",
    price: "Paid",
    key: "Anthropic API key",
    text: "Make a key in the Claude Console. Anthropic bills each question to your account.",
  },
};

/** The provider and the model that the user selected. All AI tools share the selection. */
export function useAiChoice() {
  const status = useAiStatus();
  const isPrivate = useWorkspace().project.private;
  const [selected, setProvider] = useState<Provider>(() => {
    const saved = localStorage.getItem(PROVIDER_KEY);
    return saved && saved in INFO ? (saved as Provider) : "openrouter";
  });
  // The backend refuses the other providers for a private project.
  const provider = isPrivate ? "ollama" : selected;
  const current = status.data?.find((p) => p.id === provider);
  const ready = current !== undefined && (!current.needs_key || current.has_key);
  const list = useAiModels(provider, ready);
  const modelKey = `${MODEL_KEY}.${provider}`;
  const [chosen, setChosen] = useState<Partial<Record<Provider, string>>>({});
  const wanted = chosen[provider] ?? localStorage.getItem(modelKey) ?? "";
  const models = list.data ?? [];
  return {
    status,
    isPrivate,
    provider,
    current,
    /** `true` if the provider has the key that it needs. */
    ready,
    list,
    /** The selected model, or an empty text while there is none. */
    model: models.some((m) => m.id === wanted) ? wanted : (models[0]?.id ?? ""),
    setProvider: (id: Provider) => {
      setProvider(id);
      localStorage.setItem(PROVIDER_KEY, id);
    },
    setModel: (id: string) => {
      setChosen((all) => ({ ...all, [provider]: id }));
      localStorage.setItem(modelKey, id);
    },
  };
}

export type AiChoice = ReturnType<typeof useAiChoice>;

/** The list of providers, and the form for the key of the selected one. */
export function ProviderPicker({ choice }: { choice: AiChoice }) {
  const { status, isPrivate, provider, current, ready, setProvider } = choice;
  return (
    <>
      <div role="radiogroup" aria-label="AI provider" className="grid gap-2 sm:grid-cols-3">
        {status.data?.filter((p) => !isPrivate || !p.needs_key).map(({ id }) => (
          <label
            key={id}
            className={cn(
              "flex cursor-pointer flex-col rounded-md border px-3 py-2 has-[:focus-visible]:outline-2",
              id === provider ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-raised",
            )}
          >
            <input type="radio" name="ai-provider" className="sr-only" aria-label={INFO[id].name} checked={id === provider} onChange={() => setProvider(id)} />
            <span className="font-medium">{INFO[id].name}</span>
            <span className="text-xs text-text-muted">{INFO[id].price}</span>
          </label>
        ))}
      </div>
      {isPrivate && <p className="text-xs">This project is private, so only a model on this computer can read its data.</p>}
      <p className="text-xs text-text-muted">{INFO[provider].text}</p>
      {status.error && <ErrorText message={status.error.message} />}
      {current && !ready && <KeyForm key={provider} provider={provider} />}
    </>
  );
}

/** The list of models of the selected provider. */
export function ModelSelect({ choice }: { choice: AiChoice }) {
  const { list, model, setModel } = choice;
  const models = list.data ?? [];
  const free = models.filter((m) => m.free);
  const paid = models.filter((m) => !m.free);
  const options = (items: typeof models) =>
    items.map((m) => (
      <option key={m.id} value={m.id}>
        {m.name}
      </option>
    ));
  return (
    <Select label="Model" value={model} disabled={models.length === 0} className="w-64" onChange={setModel}>
      {list.isPending && <option value="">Loading the models</option>}
      {free.length > 0 && paid.length > 0 ? (
        <>
          <optgroup label="Free">{options(free)}</optgroup>
          <optgroup label="Paid">{options(paid)}</optgroup>
        </>
      ) : (
        options(models)
      )}
    </Select>
  );
}

/** The error of the list of models, with a button to read it again. */
export function ModelError({ choice: { list } }: { choice: AiChoice }) {
  if (!list.error) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <ErrorText message={list.error.message} />
      <Button variant="secondary" size="sm" disabled={list.isFetching} onClick={() => void list.refetch()}>
        Try again
      </Button>
    </div>
  );
}

export function RemoveKey({ choice }: { choice: AiChoice }) {
  const deleteKey = useDeleteKey();
  if (!choice.current?.has_key) return null;
  return (
    <Button type="button" variant="ghost" size="sm" onClick={() => deleteKey.mutate(choice.provider)}>
      Remove key
    </Button>
  );
}

export function ErrorText({ message }: { message: string }) {
  return (
    <p role="alert" className="text-danger-text">
      {message}
    </p>
  );
}

function KeyForm({ provider }: { provider: Provider }) {
  const setKey = useSetKey();
  const [key, setKeyText] = useState("");

  function saveKey(event: FormEvent) {
    event.preventDefault();
    setKey.mutate({ provider, key });
  }

  return (
    <div>
      <form onSubmit={saveKey} aria-label="Add an API key" className="flex flex-wrap items-end gap-3">
        <TextField
          label={INFO[provider].key ?? "API key"}
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKeyText(e.target.value)}
          className="w-80"
        />
        <Button type="submit" variant="secondary" disabled={!key.trim() || setKey.isPending}>
          Save key
        </Button>
      </form>
      <p className="mt-2 text-xs text-text-muted">Datara keeps the key in the credential store of the operating system.</p>
      {setKey.error && <ErrorText message={setKey.error.message} />}
    </div>
  );
}
