import { PdfDefaultZoom, loadDefaultPdfZoom, saveDefaultPdfZoom } from "./dropPrefs";
import { TextSnippet, loadSnippets, saveSnippets } from "./snippetsVault";
import {
  SavedCustomStamp,
  clampStampScale,
  loadCustomStamps,
  loadStampScale,
  saveCustomStampsList,
  saveStampScale,
} from "./stampLibrary";
import {
  CustomSavedTemplate,
  DEFAULT_AUTOFILL_PROFILE,
  OfficeAutoFillProfile,
  loadAutoFillProfile,
  loadCustomTemplates,
  saveAutoFillProfile,
  saveCustomTemplatesList,
} from "./templatesAndAutofill";
import {
  AppearanceConfig,
  DEFAULT_APPEARANCE,
  loadAppearance,
  saveAppearance,
} from "./themeEngine";

export const OFFICE_PACK_FORMAT = "snappypdf-office-pack";
export const OFFICE_PACK_VERSION = 1;

export interface OfficePackSelection {
  appearance: boolean;
  profile: boolean;
  stamps: boolean;
  snippets: boolean;
  templates: boolean;
}

export interface OfficePackFile {
  format: typeof OFFICE_PACK_FORMAT;
  version: typeof OFFICE_PACK_VERSION;
  exportedAt: string;
  packName?: string;
  appearance?: AppearanceConfig;
  defaultPdfZoom?: PdfDefaultZoom;
  stampScale?: number;
  autoFillProfile?: OfficeAutoFillProfile;
  customStamps?: SavedCustomStamp[];
  snippets?: TextSnippet[];
  customTemplates?: CustomSavedTemplate[];
}

export interface OfficePackSummary {
  packName: string;
  exportedAt: string;
  hasAppearance: boolean;
  hasProfile: boolean;
  stampsCount: number;
  snippetsCount: number;
  templatesCount: number;
}

const VALID_ZOOMS = new Set<PdfDefaultZoom>(["fit-width", "fit-page", "100", "115"]);
const VALID_MODES = new Set(["light", "dark", "system"]);
const VALID_SURFACES = new Set(["atelier", "obsidian", "nordic", "minimal"]);
const VALID_BACKDROPS = new Set(["dots", "solid", "paper"]);
const VALID_DENSITIES = new Set(["comfortable", "compact"]);
const VALID_TPL_KINDS = new Set(["pdf", "docx", "xlsx", "text"]);
const VALID_SNIP_CATS = new Set(["legal", "billing", "email", "notes", "custom"]);

function hasAnyProfileData(profile: OfficeAutoFillProfile): boolean {
  return Object.values(profile).some((v) => typeof v === "string" && v.trim().length > 0);
}

export function buildOfficePack(
  selection: OfficePackSelection,
  packName?: string
): OfficePackFile {
  const pack: OfficePackFile = {
    format: OFFICE_PACK_FORMAT,
    version: OFFICE_PACK_VERSION,
    exportedAt: new Date().toISOString(),
  };
  const trimmedName = (packName || "").trim();
  if (trimmedName) pack.packName = trimmedName.slice(0, 80);

  if (selection.appearance) {
    pack.appearance = loadAppearance();
    pack.defaultPdfZoom = loadDefaultPdfZoom();
    pack.stampScale = loadStampScale();
  }
  if (selection.profile) {
    pack.autoFillProfile = loadAutoFillProfile();
  }
  if (selection.stamps) {
    pack.customStamps = loadCustomStamps();
  }
  if (selection.snippets) {
    pack.snippets = loadSnippets();
  }
  if (selection.templates) {
    pack.customTemplates = loadCustomTemplates();
  }

  return pack;
}

export function serializeOfficePack(pack: OfficePackFile): Uint8Array {
  const json = JSON.stringify(pack, null, 2);
  return new TextEncoder().encode(json);
}

function sanitizeAppearance(raw: unknown): AppearanceConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const mode = typeof r.mode === "string" && VALID_MODES.has(r.mode) ? r.mode : DEFAULT_APPEARANCE.mode;
  const surface =
    typeof r.surface === "string" && VALID_SURFACES.has(r.surface)
      ? r.surface
      : DEFAULT_APPEARANCE.surface;
  const backdrop =
    typeof r.backdrop === "string" && VALID_BACKDROPS.has(r.backdrop)
      ? r.backdrop
      : DEFAULT_APPEARANCE.backdrop;
  const density =
    typeof r.density === "string" && VALID_DENSITIES.has(r.density)
      ? r.density
      : DEFAULT_APPEARANCE.density;
  const paletteId =
    typeof r.paletteId === "string" && r.paletteId.trim()
      ? r.paletteId.trim().slice(0, 32)
      : DEFAULT_APPEARANCE.paletteId;
  const customAccent =
    typeof r.customAccent === "string" && /^#[0-9a-fA-F]{6}$/.test(r.customAccent.trim())
      ? r.customAccent.trim()
      : DEFAULT_APPEARANCE.customAccent;
  const rawScale = typeof r.uiScale === "number" ? r.uiScale : DEFAULT_APPEARANCE.uiScale;
  const uiScale = Math.max(0.8, Math.min(1.35, Number.isFinite(rawScale) ? rawScale : 1));

  return {
    mode: mode as AppearanceConfig["mode"],
    surface: surface as AppearanceConfig["surface"],
    paletteId,
    customAccent,
    backdrop: backdrop as AppearanceConfig["backdrop"],
    density: density as AppearanceConfig["density"],
    uiScale,
  };
}

function sanitizeProfile(raw: unknown): OfficeAutoFillProfile | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: OfficeAutoFillProfile = { ...DEFAULT_AUTOFILL_PROFILE };
  for (const key of Object.keys(DEFAULT_AUTOFILL_PROFILE) as Array<keyof OfficeAutoFillProfile>) {
    if (typeof r[key] === "string") {
      out[key] = (r[key] as string).slice(0, 300);
    }
  }
  return out;
}

function sanitizeStamps(raw: unknown): SavedCustomStamp[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SavedCustomStamp[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.id !== "string" || typeof s.label !== "string") continue;
    if (s.kind !== "text" && s.kind !== "image") continue;
    if (s.kind === "image" && (typeof s.dataUrl !== "string" || !s.dataUrl.startsWith("data:image/"))) {
      continue;
    }
    out.push({
      id: s.id.slice(0, 80),
      kind: s.kind,
      label: s.label.slice(0, 80),
      color: typeof s.color === "string" ? s.color.slice(0, 24) : undefined,
      includeDate: Boolean(s.includeDate),
      dataUrl: typeof s.dataUrl === "string" ? s.dataUrl : undefined,
      aspectRatio:
        typeof s.aspectRatio === "number" && Number.isFinite(s.aspectRatio) && s.aspectRatio > 0
          ? s.aspectRatio
          : 2.5,
      widthFraction:
        typeof s.widthFraction === "number" && Number.isFinite(s.widthFraction)
          ? Math.max(0.03, Math.min(0.6, s.widthFraction))
          : 0.22,
      createdAt: typeof s.createdAt === "number" && Number.isFinite(s.createdAt) ? s.createdAt : Date.now(),
    });
    if (out.length >= 30) break;
  }
  return out;
}

function sanitizeSnippets(raw: unknown): TextSnippet[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: TextSnippet[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.id !== "string" || typeof s.title !== "string" || typeof s.body !== "string") {
      continue;
    }
    const category =
      typeof s.category === "string" && VALID_SNIP_CATS.has(s.category) ? s.category : "custom";
    out.push({
      id: s.id.slice(0, 80),
      title: s.title.slice(0, 120),
      category: category as TextSnippet["category"],
      shortcut: typeof s.shortcut === "string" ? s.shortcut.slice(0, 24) : undefined,
      body: s.body.slice(0, 20000),
      updatedAt: typeof s.updatedAt === "number" && Number.isFinite(s.updatedAt) ? s.updatedAt : Date.now(),
    });
    if (out.length >= 200) break;
  }
  return out;
}

function sanitizeTemplates(raw: unknown): CustomSavedTemplate[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CustomSavedTemplate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    if (typeof t.id !== "string" || typeof t.name !== "string") continue;
    if (typeof t.kind !== "string" || !VALID_TPL_KINDS.has(t.kind)) continue;
    out.push({
      id: t.id.slice(0, 80),
      name: t.name.slice(0, 120),
      kind: t.kind as CustomSavedTemplate["kind"],
      createdAt: typeof t.createdAt === "number" && Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
      html: typeof t.html === "string" ? t.html : undefined,
      sheets: Array.isArray(t.sheets) ? (t.sheets as CustomSavedTemplate["sheets"]) : undefined,
      text: typeof t.text === "string" ? t.text : undefined,
      pdfBase64: typeof t.pdfBase64 === "string" ? t.pdfBase64 : undefined,
    });
    if (out.length >= 20) break;
  }
  return out;
}

export function parseOfficePack(input: Uint8Array | string): OfficePackFile {
  let rawText: string;
  if (typeof input === "string") {
    rawText = input;
  } else {
    rawText = new TextDecoder("utf-8").decode(input);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("This file is not a valid JSON / .snappypack Office Pack.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid Office Pack structure.");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== OFFICE_PACK_FORMAT) {
    throw new Error("Unrecognized file format — expected a SnappyPDF .snappypack file.");
  }
  if (obj.version !== OFFICE_PACK_VERSION) {
    throw new Error(`Unsupported Office Pack version (${String(obj.version)}). Please update SnappyPDF.`);
  }

  const out: OfficePackFile = {
    format: OFFICE_PACK_FORMAT,
    version: OFFICE_PACK_VERSION,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : new Date().toISOString(),
  };

  if (typeof obj.packName === "string" && obj.packName.trim()) {
    out.packName = obj.packName.trim().slice(0, 80);
  }
  const appearance = sanitizeAppearance(obj.appearance);
  if (appearance) out.appearance = appearance;
  if (typeof obj.defaultPdfZoom === "string" && VALID_ZOOMS.has(obj.defaultPdfZoom as PdfDefaultZoom)) {
    out.defaultPdfZoom = obj.defaultPdfZoom as PdfDefaultZoom;
  }
  if (typeof obj.stampScale === "number" && Number.isFinite(obj.stampScale)) {
    out.stampScale = clampStampScale(obj.stampScale);
  }
  const profile = sanitizeProfile(obj.autoFillProfile);
  if (profile) out.autoFillProfile = profile;
  const stamps = sanitizeStamps(obj.customStamps);
  if (stamps) out.customStamps = stamps;
  const snippets = sanitizeSnippets(obj.snippets);
  if (snippets) out.snippets = snippets;
  const templates = sanitizeTemplates(obj.customTemplates);
  if (templates) out.customTemplates = templates;

  return out;
}

export function summarizeOfficePack(pack: OfficePackFile): OfficePackSummary {
  return {
    packName: pack.packName || "Office Setup Pack",
    exportedAt: pack.exportedAt,
    hasAppearance: Boolean(pack.appearance || pack.defaultPdfZoom || pack.stampScale !== undefined),
    hasProfile: Boolean(pack.autoFillProfile && hasAnyProfileData(pack.autoFillProfile)),
    stampsCount: pack.customStamps?.length ?? 0,
    snippetsCount: pack.snippets?.length ?? 0,
    templatesCount: pack.customTemplates?.length ?? 0,
  };
}

export function applyOfficePack(
  pack: OfficePackFile,
  selection: OfficePackSelection,
  mode: "merge" | "replace"
): { appliedAppearance?: AppearanceConfig; appliedParts: string[] } {
  const appliedParts: string[] = [];
  let appliedAppearance: AppearanceConfig | undefined;

  if (selection.appearance) {
    if (pack.appearance) {
      saveAppearance(pack.appearance);
      appliedAppearance = pack.appearance;
    }
    if (pack.defaultPdfZoom) {
      saveDefaultPdfZoom(pack.defaultPdfZoom);
    }
    if (pack.stampScale !== undefined) {
      saveStampScale(pack.stampScale);
    }
    if (pack.appearance || pack.defaultPdfZoom || pack.stampScale !== undefined) {
      appliedParts.push("Appearance & Defaults");
    }
  }

  if (selection.profile && pack.autoFillProfile) {
    if (mode === "replace") {
      saveAutoFillProfile(pack.autoFillProfile);
    } else {
      const current = loadAutoFillProfile();
      const merged: OfficeAutoFillProfile = { ...current };
      for (const key of Object.keys(DEFAULT_AUTOFILL_PROFILE) as Array<keyof OfficeAutoFillProfile>) {
        const incoming = pack.autoFillProfile[key]?.trim();
        if (incoming) merged[key] = incoming;
      }
      saveAutoFillProfile(merged);
    }
    appliedParts.push("Auto-Fill Profile");
  }

  if (selection.stamps && pack.customStamps) {
    if (mode === "replace") {
      saveCustomStampsList(pack.customStamps);
    } else {
      const current = loadCustomStamps();
      const seenIds = new Set(current.map((s) => s.id));
      const seenKeys = new Set(current.map((s) => `${s.kind}:${s.label.toLowerCase()}`));
      const additions = pack.customStamps.filter((s) => {
        const key = `${s.kind}:${s.label.toLowerCase()}`;
        if (seenIds.has(s.id) || seenKeys.has(key)) return false;
        seenIds.add(s.id);
        seenKeys.add(key);
        return true;
      });
      saveCustomStampsList([...additions, ...current]);
    }
    appliedParts.push(`Stamps (${pack.customStamps.length})`);
  }

  if (selection.snippets && pack.snippets) {
    if (mode === "replace") {
      saveSnippets(pack.snippets);
    } else {
      const current = loadSnippets();
      const seenIds = new Set(current.map((s) => s.id));
      const seenTitles = new Set(current.map((s) => s.title.trim().toLowerCase()));
      const additions = pack.snippets.filter((s) => {
        const titleKey = s.title.trim().toLowerCase();
        if (seenIds.has(s.id) || seenTitles.has(titleKey)) return false;
        seenIds.add(s.id);
        seenTitles.add(titleKey);
        return true;
      });
      saveSnippets([...additions, ...current]);
    }
    appliedParts.push(`Snippets (${pack.snippets.length})`);
  }

  if (selection.templates && pack.customTemplates) {
    if (mode === "replace") {
      saveCustomTemplatesList(pack.customTemplates);
    } else {
      const current = loadCustomTemplates();
      const seenIds = new Set(current.map((t) => t.id));
      const seenKeys = new Set(current.map((t) => `${t.kind}:${t.name.trim().toLowerCase()}`));
      const additions = pack.customTemplates.filter((t) => {
        const key = `${t.kind}:${t.name.trim().toLowerCase()}`;
        if (seenIds.has(t.id) || seenKeys.has(key)) return false;
        seenIds.add(t.id);
        seenKeys.add(key);
        return true;
      });
      saveCustomTemplatesList([...additions, ...current]);
    }
    appliedParts.push(`Templates (${pack.customTemplates.length})`);
  }

  return { appliedAppearance, appliedParts };
}
