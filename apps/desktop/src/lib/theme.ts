import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const KEY = "datara.theme";
const listeners = new Set<() => void>();

function read(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

/** Changes the theme. `keep` is `false` for a temporary theme, for example on paper. */
export function setTheme(theme: Theme, keep = true) {
  document.documentElement.dataset.theme = theme;
  if (keep) localStorage.setItem(KEY, theme);
  listeners.forEach((listener) => listener());
}

/** Shows the theme of the last session. Light is the default, like Power BI and Tableau. */
export function loadTheme() {
  document.documentElement.dataset.theme = localStorage.getItem(KEY) === "dark" ? "dark" : "light";
}

export function useTheme(): Theme {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
}
