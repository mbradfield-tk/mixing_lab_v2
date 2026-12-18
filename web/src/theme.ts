import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const KEY = "mixing-lab-theme";
const listeners = new Set<() => void>();

function initial(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // storage blocked: fall through to the OS preference
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

let current: Theme = initial();

/** Apply the stored / OS theme to <html data-theme>; call before the first render. */
export function applyTheme(theme: Theme = current) {
  current = theme;
  document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  applyTheme(theme);
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // not persisted; still applies for this session
  }
  listeners.forEach((l) => l());
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

// viz/theme.py light-theme colours (Takeda palette) -> dark equivalents from the same palette.
const DARK_COLORS: Record<string, string> = {
  // layout
  "#ffffff": "#1b1f24",
  white: "#1b1f24",
  "#edf2f4": "#22272d", // SCENE_BG
  "#27292f": "#d4d6db", // TEXT
  "#576b81": "#90a1b4", // MUTED
  "#b7c2cf": "#576b81", // AXIS
  "#eceff3": "#2c3541", // GRID
  "rgba(255,255,255,0.75)": "rgba(27,31,36,0.85)",
  // SERIES: dark-on-white shades swapped for light-on-dark ones (red base and blue-teal work on both)
  "#34373f": "#a8adb8",
  "#637194": "#576b81",
  "#95918f": "#edf2f4",
  "#671010": "#f3a7aa",
  "#ac181c": "#f9d3d4",
  "#45586d": "#7d8394",
};

const darkColour = (v: string) => DARK_COLORS[v.toLowerCase().replace(/\s+/g, "")] ?? v;

function recolour(v: unknown): unknown {
  if (typeof v === "string") return darkColour(v);
  if (Array.isArray(v)) return v.map(recolour);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, recolour(x)]));
  return v;
}

/** Plotly layout recoloured for the dark theme (figures are built server-side on a white theme). */
export function darkLayout(layout: Record<string, unknown>): Record<string, unknown> {
  const { template: _template, ...rest } = layout; // plotly_white template would re-impose light defaults
  return recolour(rest) as Record<string, unknown>;
}

// Only explicit colour fields: colour scales, text and numeric data are left as built.
const COLOUR_KEYS = new Set(["color", "fillcolor", "bgcolor", "bordercolor"]);

function recolourData(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(recolourData);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [
        k,
        COLOUR_KEYS.has(k) ? (typeof x === "string" ? darkColour(x) : Array.isArray(x) ? x.map(recolour) : x) : recolourData(x),
      ]),
    );
  return v;
}

/** Plotly traces with series / marker colours swapped for their dark-theme equivalents. */
export function darkData(data: unknown[]): unknown[] {
  return data.map(recolourData);
}
