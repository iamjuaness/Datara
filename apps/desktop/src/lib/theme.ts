import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
/** `system` follows Windows. */
export type ThemeChoice = Theme | "system";

const KEY = "datara.theme";
const listeners = new Set<() => void>();

// jsdom has no `matchMedia`.
const system = window.matchMedia?.("(prefers-color-scheme: dark)");

function read(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function readChoice(): ThemeChoice {
  const saved = localStorage.getItem(KEY);
  return saved === "dark" || saved === "system" ? saved : "light";
}

const themeOf = (choice: ThemeChoice): Theme => (choice === "system" ? (system?.matches ? "dark" : "light") : choice);

/** Changes the theme. `keep` is `false` for a temporary theme, for example on paper. */
export function setTheme(choice: ThemeChoice, keep = true) {
  document.documentElement.dataset.theme = themeOf(choice);
  if (keep) localStorage.setItem(KEY, choice);
  listeners.forEach((listener) => listener());
}

/** Shows the theme of the last session. Light is the default, like Power BI and Tableau. */
export function loadTheme() {
  document.documentElement.dataset.theme = themeOf(readChoice());
  system?.addEventListener("change", () => readChoice() === "system" && setTheme("system"));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The theme that shows now. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, read);
}

/** What the user selected. */
export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribe, readChoice);
}
