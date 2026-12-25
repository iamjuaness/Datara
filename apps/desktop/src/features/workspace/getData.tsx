import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useState } from "react";
import { usePlugins } from "../plugins/api";

// Keep in sync with BUILT_IN_EXTENSIONS in crates/domain/src/plugin.rs.
const FILE_TYPES = ["csv", "tsv", "xlsx", "xls", "parquet", "sqlite", "sqlite3", "db"];

/** The files that wait for the import dialog. The user selects them or drops them on the window. */
export function useFiles(initial: string[] = []) {
  const [paths, setPaths] = useState(initial);
  const [dragging, setDragging] = useState(false);
  const plugins = usePlugins().data;
  const extensions = useMemo(() => [...FILE_TYPES, ...(plugins ?? []).flatMap((p) => p.extensions)], [plugins]);

  useEffect(() => {
    const known = (path: string) => extensions.includes(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
    let stop: Promise<() => void>;
    try {
      stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type === "enter") setDragging(payload.paths.some(known));
        if (payload.type === "leave" || payload.type === "drop") setDragging(false);
        if (payload.type === "drop") {
          const files = payload.paths.filter(known);
          setPaths((current) => [...current, ...files]);
        }
      });
    } catch {
      // There is no webview in a browser or a test. The file dialog still works.
      return;
    }
    return () => void stop.then((unlisten) => unlisten()).catch(() => undefined);
  }, [extensions]);

  return {
    paths,
    /** The file that the import dialog shows. */
    path: paths[0] ?? null,
    next: () => setPaths((current) => current.slice(1)),
    dragging,
    select: async () => {
      const selected = await open({
        multiple: true,
        directory: false,
        filters: [{ name: "Data files", extensions }],
      });
      if (selected) setPaths((current) => [...current, ...selected]);
    },
  };
}
