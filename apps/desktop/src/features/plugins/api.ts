import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";

// Keep in sync with src-tauri/src/commands/plugins.rs.
const pluginSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  extensions: z.array(z.string()),
  content_hash: z.string(),
});

const pluginsKey = ["plugins"] as const;

export function usePlugins() {
  return useQuery({
    queryKey: pluginsKey,
    queryFn: () => invokeCommand("plugin_list", z.array(pluginSchema)),
    retry: false,
  });
}

export function useInstallPlugin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => invokeCommand("plugin_install", pluginSchema, { path }),
    onSuccess: () => client.invalidateQueries({ queryKey: pluginsKey }),
  });
}

export function useRemovePlugin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (pluginId: string) => invokeCommand("plugin_remove", z.null(), { pluginId }),
    onSuccess: () => client.invalidateQueries({ queryKey: pluginsKey }),
  });
}
