export type ThemeMode = "light" | "dark" | "system";
export type UiSurfaceStyle = "atelier" | "obsidian" | "nordic" | "minimal";
export type CanvasBackdrop = "dots" | "solid" | "paper";
export type UiDensity = "comfortable" | "compact";

export const UI_SCALE_PRESETS = [0.85, 0.9, 1, 1.1, 1.2] as const;

export interface PalettePreset {
  id: string;
  name: string;
  tagline: string;
  lightAccent: string;
  lightHover: string;
  darkAccent: string;
  darkHover: string;
  swatch: string;
}

export interface SurfaceStyleInfo {
  id: UiSurfaceStyle;
  name: string;
  description: string;
  previewLight: [string, string, string]; // [chrome, desk, paper]
  previewDark: [string, string, string];
}

export interface AppearanceConfig {
  mode: ThemeMode;
  surface: UiSurfaceStyle;
  paletteId: string;
  customAccent: string;
  backdrop: CanvasBackdrop;
  density: UiDensity;
  uiScale: number;
}

export const PALETTE_PRESETS: PalettePreset[] = [
  {
    id: "ruby",
    name: "Snappy Ruby",
    tagline: "Signature crimson",
    lightAccent: "#e11d48",
    lightHover: "#be123c",
    darkAccent: "#f43f5e",
    darkHover: "#e11d48",
    swatch: "#e11d48",
  },
  {
    id: "clay",
    name: "Terracotta Clay",
    tagline: "Warm editorial amber",
    lightAccent: "#c2410c",
    lightHover: "#9a3412",
    darkAccent: "#fb923c",
    darkHover: "#f97316",
    swatch: "#ea580c",
  },
  {
    id: "slate",
    name: "Nordic Indigo",
    tagline: "Cool Scandinavian slate",
    lightAccent: "#4f46e5",
    lightHover: "#4338ca",
    darkAccent: "#818cf8",
    darkHover: "#6366f1",
    swatch: "#4f46e5",
  },
  {
    id: "sage",
    name: "Sage Atelier",
    tagline: "Calm botanical emerald",
    lightAccent: "#15803d",
    lightHover: "#166534",
    darkAccent: "#4ade80",
    darkHover: "#22c55e",
    swatch: "#16a34a",
  },
  {
    id: "cobalt",
    name: "Midnight Cobalt",
    tagline: "Crisp office sapphire",
    lightAccent: "#2563eb",
    lightHover: "#1d4ed8",
    darkAccent: "#60a5fa",
    darkHover: "#3b82f6",
    swatch: "#2563eb",
  },
  {
    id: "plum",
    name: "Editorial Plum",
    tagline: "Refined amethyst",
    lightAccent: "#7c3aed",
    lightHover: "#6d28d9",
    darkAccent: "#a78bfa",
    darkHover: "#8b5cf6",
    swatch: "#7c3aed",
  },
  {
    id: "brass",
    name: "Espresso Brass",
    tagline: "Brushed warm gold",
    lightAccent: "#b45309",
    lightHover: "#92400e",
    darkAccent: "#fbbf24",
    darkHover: "#f59e0b",
    swatch: "#d97706",
  },
  {
    id: "ink",
    name: "Swiss Ink",
    tagline: "Pure monochrome focus",
    lightAccent: "#18181b",
    lightHover: "#27272a",
    darkAccent: "#f4f4f5",
    darkHover: "#d4d4d8",
    swatch: "#27272a",
  },
];

export const SURFACE_STYLES: SurfaceStyleInfo[] = [
  {
    id: "atelier",
    name: "Atelier Paper",
    description: "Warm ivory & espresso stationery feel",
    previewLight: ["#fbf9f5", "#f2efe9", "#ffffff"],
    previewDark: ["#1c1a18", "#131210", "#262320"],
  },
  {
    id: "obsidian",
    name: "Obsidian Precision",
    description: "Sleek slate glass & crisp hairline chrome",
    previewLight: ["#f8fafc", "#eef2f7", "#ffffff"],
    previewDark: ["#151821", "#0c0e14", "#1e2230"],
  },
  {
    id: "nordic",
    name: "Nordic Studio",
    description: "Adaptive palette-tinted outer frame",
    previewLight: ["#f3f4fa", "#ebedf5", "#ffffff"],
    previewDark: ["#1a1b26", "#11121a", "#232534"],
  },
  {
    id: "minimal",
    name: "Swiss Minimal",
    description: "Pure architectural high-contrast calm",
    previewLight: ["#ffffff", "#f5f5f5", "#ffffff"],
    previewDark: ["#141414", "#0a0a0a", "#1f1f1f"],
  },
];

export const DEFAULT_APPEARANCE: AppearanceConfig = {
  mode: "light",
  surface: "atelier",
  paletteId: "ruby",
  customAccent: "#0ea5e9",
  backdrop: "dots",
  density: "comfortable",
  uiScale: 1,
};

export function resolveThemeMode(mode: ThemeMode): "light" | "dark" {
  if (mode === "dark" || mode === "light") return mode;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

function clampUiScale(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.8, Math.min(1.35, Number(n.toFixed(2))));
}

const APPEARANCE_KEY = "snappypdf_appearance_v1";

export function loadAppearance(): AppearanceConfig {
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearanceConfig>;
      return {
        mode:
          parsed.mode === "dark" || parsed.mode === "light" || parsed.mode === "system"
            ? parsed.mode
            : DEFAULT_APPEARANCE.mode,
        surface:
          parsed.surface && ["atelier", "obsidian", "nordic", "minimal"].includes(parsed.surface)
            ? parsed.surface
            : DEFAULT_APPEARANCE.surface,
        paletteId: typeof parsed.paletteId === "string" ? parsed.paletteId : DEFAULT_APPEARANCE.paletteId,
        customAccent:
          typeof parsed.customAccent === "string" && /^#[0-9a-f]{6}$/i.test(parsed.customAccent)
            ? parsed.customAccent
            : DEFAULT_APPEARANCE.customAccent,
        backdrop:
          parsed.backdrop && ["dots", "solid", "paper"].includes(parsed.backdrop)
            ? parsed.backdrop
            : DEFAULT_APPEARANCE.backdrop,
        density: parsed.density === "compact" ? "compact" : "comfortable",
        uiScale: clampUiScale(parsed.uiScale),
      };
    }
    // Migrate legacy light/dark theme seamlessly
    const legacy = localStorage.getItem("snappypdf_theme");
    if (legacy === "dark" || legacy === "light") {
      return { ...DEFAULT_APPEARANCE, mode: legacy };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_APPEARANCE };
}

export function saveAppearance(cfg: AppearanceConfig): void {
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(cfg));
    localStorage.setItem("snappypdf_theme", cfg.mode);
  } catch {
    // ignore storage errors
  }
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [225, 29, 72];
}

function shadeHex(hex: string, factor: number): string {
  const [r, g, b] = hexToRgbTuple(hex);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const toH = (v: number) => clamp(v).toString(16).padStart(2, "0");
  return `#${toH(r * factor)}${toH(g * factor)}${toH(b * factor)}`;
}

function getContrastOnHex(hex: string): string {
  const [r, g, b] = hexToRgbTuple(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.68 ? "#111827" : "#ffffff";
}

export function applyAppearanceToDom(cfg: AppearanceConfig): void {
  const root = document.documentElement;
  const resolvedMode = resolveThemeMode(cfg.mode);
  root.setAttribute("data-theme", resolvedMode);
  root.setAttribute("data-surface", cfg.surface);
  root.setAttribute("data-backdrop", cfg.backdrop);
  root.setAttribute("data-density", cfg.density);
  root.style.colorScheme = resolvedMode;

  const preset = PALETTE_PRESETS.find((p) => p.id === cfg.paletteId);
  let accent = cfg.customAccent;
  let accentHover = shadeHex(cfg.customAccent, resolvedMode === "dark" ? 1.12 : 0.84);

  if (preset && cfg.paletteId !== "custom") {
    accent = resolvedMode === "dark" ? preset.darkAccent : preset.lightAccent;
    accentHover = resolvedMode === "dark" ? preset.darkHover : preset.lightHover;
  }

  const [r, g, b] = hexToRgbTuple(accent);
  const onAccent = getContrastOnHex(accent);

  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-hover", accentHover);
  root.style.setProperty("--accent-on", onAccent);
  root.style.setProperty("--accent-rgb", `${r}, ${g}, ${b}`);
  root.style.setProperty(
    "--accent-soft",
    `rgba(${r}, ${g}, ${b}, ${resolvedMode === "dark" ? "0.18" : "0.11"})`
  );
  root.style.setProperty(
    "--accent-ring",
    `rgba(${r}, ${g}, ${b}, ${resolvedMode === "dark" ? "0.34" : "0.24"})`
  );
  root.style.setProperty(
    "--accent-tint",
    `rgba(${r}, ${g}, ${b}, ${resolvedMode === "dark" ? "0.09" : "0.055"})`
  );
}
