import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { invokeCommand } from "../../lib/ipc";

// Keep in sync with `AppInfo` in src-tauri/src/commands/app.rs.
const appInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  tauri_version: z.string(),
});

export type AppInfo = z.infer<typeof appInfoSchema>;

export function useAppInfo() {
  return useQuery({
    queryKey: ["app", "info"],
    queryFn: () => invokeCommand("app_get_info", appInfoSchema),
    staleTime: Infinity,
  });
}
