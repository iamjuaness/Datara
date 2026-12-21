import { open } from "@tauri-apps/plugin-dialog";
import { Button, Card } from "../../components/ui";
import { useInstallPlugin, usePlugins, useRemovePlugin } from "./api";

/** Installs and removes the plugins that add file types (spec 11.19). */
export function PluginsCard() {
  const plugins = usePlugins();
  const install = useInstallPlugin();
  const remove = useRemovePlugin();
  const error = install.error ?? remove.error ?? plugins.error;

  async function selectPlugin() {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Datara plugin", extensions: ["wasm"] }],
    });
    if (path) install.mutate(path);
  }

  return (
    <Card
      title="Plugins"
      description="A plugin adds a file type to the import. It sees only the file that you import: no network, no other files."
    >
      <div className="flex flex-col items-start gap-4">
        <Button variant="secondary" disabled={install.isPending} onClick={() => void selectPlugin()}>
          Install plugin
        </Button>
        {error && (
          <p role="alert" className="text-danger-text">
            {error.message}
          </p>
        )}
        {plugins.data?.length === 0 && <p className="text-text-muted">No plugins.</p>}
        {!!plugins.data?.length && (
          <ul className="flex w-full flex-col">
            {plugins.data.map((plugin) => (
              <li key={plugin.id} className="flex items-center gap-4 border-t border-border py-2 first:border-t-0">
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="font-medium">{plugin.name}</span>{" "}
                    <span className="text-text-muted">
                      {plugin.version} · {plugin.extensions.map((e) => `.${e}`).join(", ")}
                    </span>
                  </p>
                  <p className="truncate text-xs text-text-muted" title={plugin.content_hash}>
                    {plugin.content_hash}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={remove.isPending}
                  aria-label={`Remove ${plugin.name}`}
                  onClick={() => remove.mutate(plugin.id)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
