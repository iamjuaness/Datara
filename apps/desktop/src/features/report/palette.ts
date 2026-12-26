import type { Theme } from "../../lib/theme";

/**
 * The colors of the visuals. The order of the series colors keeps neighbors apart for users with color
 * blindness, so a chart never sorts or repeats them. The first three also work for scattered points.
 */
export type Colors = {
  series: string[];
  /** The ramp for a value, from small to large. */
  ramp: string[];
  text: string;
  muted: string;
  surface: string;
  grid: string;
  axis: string;
  /** The color of the marks that are not in the selection, and of the "Other" group. */
  quiet: string;
  good: string;
  bad: string;
};

export const COLORS: Record<Theme, Colors> = {
  light: {
    series: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
    ramp: ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"],
    text: "#201f1e",
    muted: "#605e5c",
    surface: "#ffffff",
    grid: "#e7e7e7",
    axis: "#c2c2c2",
    quiet: "#b9b6b3",
    good: "#0aac23",
    bad: "#dc3c3d",
  },
  dark: {
    series: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
    ramp: ["#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#9dc8f7", "#cce3fd"],
    text: "#e6e9ef",
    muted: "#9aa3b2",
    surface: "#161a20",
    grid: "#2a313b",
    axis: "#474f5b",
    quiet: "#525b68",
    good: "#0aac23",
    bad: "#eb6263",
  },
};

/** The number of series with their own color. More series go to "Other". */
export const MAX_SERIES = 8;
/** Points of different series can be neighbors in any order, so fewer colors stay clear. */
export const MAX_POINT_SERIES = 3;
