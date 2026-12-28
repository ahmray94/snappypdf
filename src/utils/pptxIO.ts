import JSZip from "jszip";

export interface PptxTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSizePt?: number;
  color?: string; // "#RRGGBB"
  fontFamily?: string;
}

export interface PptxParagraph {
  runs: PptxTextRun[];
  align?: "left" | "center" | "right" | "justify";
  bullet?: string; // e.g. "•" or "1."
  level?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
}

export interface PptxShapeElement {
  kind: "shape";
  x: number; // 0..1 relative to slide width
  y: number; // 0..1 relative to slide height
  w: number; // 0..1
  h: number; // 0..1
  rot?: number; // degrees
  presetGeom?: string; // rect, roundRect, ellipse, triangle, rightArrow, line, etc.
  fillColor?: string;
  fillGradient?: string; // CSS linear-gradient(...)
  fillOpacity?: number;
  borderColor?: string;
  borderWidthPt?: number;
  vAlign?: "top" | "middle" | "bottom";
  paragraphs: PptxParagraph[];
  isTitle?: boolean;
}

export interface PptxImageElement {
  kind: "image";
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  dataUrl: string;
}

export interface PptxTableCell {
  paragraphs: PptxParagraph[];
  fillColor?: string;
  colSpan?: number;
  rowSpan?: number;
  merged?: boolean;
}

export interface PptxTableElement {
  kind: "table";
  x: number;
  y: number;
  w: number;
  h: number;
  colFractions: number[];
  rows: PptxTableCell[][];
}

export interface PptxLineElement {
  kind: "line";
  x: number;
  y: number;
  w: number;
  h: number;
  flipH?: boolean;
  flipV?: boolean;
  color: string;
  widthPt: number;
  hasEndArrow?: boolean;
}

export type PptxElement =
  | PptxShapeElement
  | PptxImageElement
  | PptxTableElement
  | PptxLineElement;

export interface PptxSlide {
  index: number;
  bgColor: string;
  bgGradient?: string;
  bgImageUrl?: string;
  elements: PptxElement[];
  notes: string;
}

export interface PptxPresentation {
  widthPt: number; // e.g. 720 (10in) or 960 (13.33in)
  heightPt: number; // e.g. 540 (7.5in)
  logicalWidth: number; // canonical px width for rendering (960)
  logicalHeight: number; // canonical px height proportional to aspect ratio
  slides: PptxSlide[];
}

const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: "#111827",
  lt1: "#ffffff",
  dk2: "#1f2937",
  lt2: "#f3f4f6",
  tx1: "#111827",
  tx2: "#374151",
  bg1: "#ffffff",
  bg2: "#f3f4f6",
  accent1: "#2563eb",
  accent2: "#e11d48",
  accent3: "#16a34a",
  accent4: "#7c3aed",
  accent5: "#0891b2",
  accent6: "#ea580c",
  hlink: "#2563eb",
  folHlink: "#7c3aed",
};

const SAFE_IMAGE_MIMES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  webp: "image/webp",
};

const MAX_SLIDES = 250;
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

function parseXml(xmlText: string): Document | null {
  try {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.querySelector("parsererror")) return null;
    return doc;
  } catch {
    return null;
  }
}

function localName(el: Element): string {
  const n = el.localName || el.tagName;
  const idx = n.indexOf(":");
  return idx >= 0 ? n.slice(idx + 1) : n;
}

function childByLocal(parent: Element | Document, name: string): Element | null {
  const children = parent.children;
  for (let i = 0; i < children.length; i++) {
    if (localName(children[i]) === name) return children[i];
  }
  return null;
}

function childrenByLocal(parent: Element, name: string): Element[] {
  const out: Element[] = [];
  const children = parent.children;
  for (let i = 0; i < children.length; i++) {
    if (localName(children[i]) === name) out.push(children[i]);
  }
  return out;
}

function findDescendantByLocal(parent: Element | Document, name: string): Element | null {
  const all = parent.getElementsByTagName("*");
  for (let i = 0; i < all.length; i++) {
    if (localName(all[i]) === name) return all[i];
  }
  return null;
}

function findDescendantsByLocal(parent: Element | Document, name: string): Element[] {
  const out: Element[] = [];
  const all = parent.getElementsByTagName("*");
  for (let i = 0; i < all.length; i++) {
    if (localName(all[i]) === name) out.push(all[i]);
  }
  return out;
}

function normalizeZipPath(baseDir: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (baseDir ? baseDir.split("/") : []).concat(target.split("/"));
  const resolved: string[] = [];
  for (const p of parts) {
    if (!p || p === ".") continue;
    if (p === "..") resolved.pop();
    else resolved.push(p);
  }
  return resolved.join("/");
}

function dirOf(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(0, idx) : "";
}

function relsPathFor(partPath: string): string {
  const idx = partPath.lastIndexOf("/");
  if (idx < 0) return `_rels/${partPath}.rels`;
  return `${partPath.slice(0, idx)}/_rels/${partPath.slice(idx + 1)}.rels`;
}

interface RelEntry {
  id: string;
  target: string;
  type: string;
}

async function readRels(zip: JSZip, partPath: string): Promise<Map<string, RelEntry>> {
  const map = new Map<string, RelEntry>();
  const file = zip.file(relsPathFor(partPath));
  if (!file) return map;
  const text = await file.async("string");
  const doc = parseXml(text);
  if (!doc) return map;
  const base = dirOf(partPath);
  for (const rel of findDescendantsByLocal(doc, "Relationship")) {
    const id = rel.getAttribute("Id") || "";
    const target = rel.getAttribute("Target") || "";
    const type = rel.getAttribute("Type") || "";
    const mode = rel.getAttribute("TargetMode") || "";
    if (!id || !target || mode === "External") continue;
    map.set(id, { id, target: normalizeZipPath(base, target), type });
  }
  return map;
}

function applyColorMod(hex: string, el: Element): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  let r = parseInt(clean.slice(0, 2), 16);
  let g = parseInt(clean.slice(2, 4), 16);
  let b = parseInt(clean.slice(4, 6), 16);

  const lumMod = childByLocal(el, "lumMod");
  const lumOff = childByLocal(el, "lumOff");
  const tint = childByLocal(el, "tint");
  const shade = childByLocal(el, "shade");

  if (tint) {
    const pct = parseInt(tint.getAttribute("val") || "100000", 10) / 100000;
    r = Math.round(r * pct + 255 * (1 - pct));
    g = Math.round(g * pct + 255 * (1 - pct));
    b = Math.round(b * pct + 255 * (1 - pct));
  }
  if (shade) {
    const pct = parseInt(shade.getAttribute("val") || "100000", 10) / 100000;
    r = Math.round(r * pct);
    g = Math.round(g * pct);
    b = Math.round(b * pct);
  }
  if (lumMod || lumOff) {
    const mod = lumMod ? parseInt(lumMod.getAttribute("val") || "100000", 10) / 100000 : 1;
    const off = lumOff ? parseInt(lumOff.getAttribute("val") || "0", 10) / 100000 : 0;
    r = Math.max(0, Math.min(255, Math.round(r * mod + 255 * off)));
    g = Math.max(0, Math.min(255, Math.round(g * mod + 255 * off)));
    b = Math.max(0, Math.min(255, Math.round(b * mod + 255 * off)));
  }

  const toH = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
  return `#${toH(r)}${toH(g)}${toH(b)}`;
}

function parseColorElement(
  container: Element | null,
  themeColors: Record<string, string>
): { color?: string; alpha?: number } {
  if (!container) return {};
  const srgb = childByLocal(container, "srgbClr");
  if (srgb) {
    const val = srgb.getAttribute("val");
    if (val && /^[0-9a-f]{6}$/i.test(val)) {
      const alphaEl = childByLocal(srgb, "alpha");
      const alpha = alphaEl ? parseInt(alphaEl.getAttribute("val") || "100000", 10) / 100000 : 1;
      return { color: applyColorMod(`#${val}`, srgb), alpha };
    }
  }
  const scheme = childByLocal(container, "schemeClr");
  if (scheme) {
    const val = scheme.getAttribute("val") || "";
    const base = themeColors[val] || DEFAULT_THEME_COLORS[val];
    if (base) {
      const alphaEl = childByLocal(scheme, "alpha");
      const alpha = alphaEl ? parseInt(alphaEl.getAttribute("val") || "100000", 10) / 100000 : 1;
      return { color: applyColorMod(base, scheme), alpha };
    }
  }
  const sys = childByLocal(container, "sysClr");
  if (sys) {
    const last = sys.getAttribute("lastClr");
    if (last && /^[0-9a-f]{6}$/i.test(last)) {
      return { color: `#${last}`, alpha: 1 };
    }
  }
  return {};
}

function parseGradFill(
  gradEl: Element | null,
  themeColors: Record<string, string>
): { css?: string; fallbackColor?: string } {
  if (!gradEl) return {};
  const gsLst = childByLocal(gradEl, "gsLst");
  if (!gsLst) return {};
  const stops: Array<{ pos: number; color: string }> = [];
  for (const gs of childrenByLocal(gsLst, "gs")) {
    const pos = Math.round(parseInt(gs.getAttribute("pos") || "0", 10) / 1000);
    const parsed = parseColorElement(gs, themeColors);
    if (parsed.color) stops.push({ pos, color: parsed.color });
  }
  if (stops.length === 0) return {};
  stops.sort((a, b) => a.pos - b.pos);
  const lin = childByLocal(gradEl, "lin");
  const angRaw = lin ? parseInt(lin.getAttribute("ang") || "5400000", 10) : 5400000;
  const deg = Math.round((angRaw / 60000 + 90) % 360);
  const css = `linear-gradient(${deg}deg, ${stops.map((s) => `${s.color} ${s.pos}%`).join(", ")})`;
  return { css, fallbackColor: stops[0].color };
}

async function loadThemeColors(zip: JSZip): Promise<Record<string, string>> {
  const colors = { ...DEFAULT_THEME_COLORS };
  const themeFile = zip.file("ppt/theme/theme1.xml");
  if (!themeFile) return colors;
  const doc = parseXml(await themeFile.async("string"));
  if (!doc) return colors;
  const clrScheme = findDescendantByLocal(doc, "clrScheme");
  if (!clrScheme) return colors;
  for (let i = 0; i < clrScheme.children.length; i++) {
    const item = clrScheme.children[i];
    const name = localName(item);
    const parsed = parseColorElement(item, colors);
    if (parsed.color) colors[name] = parsed.color;
  }
  colors.tx1 = colors.dk1;
  colors.tx2 = colors.dk2;
  colors.bg1 = colors.lt1;
  colors.bg2 = colors.lt2;
  return colors;
}

interface RawBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  flipH?: boolean;
  flipV?: boolean;
}

function readXfrm(xfrm: Element | null): RawBox | null {
  if (!xfrm) return null;
  const off = childByLocal(xfrm, "off");
  const ext = childByLocal(xfrm, "ext");
  if (!off || !ext) return null;
  const x = parseInt(off.getAttribute("x") || "0", 10);
  const y = parseInt(off.getAttribute("y") || "0", 10);
  const w = parseInt(ext.getAttribute("cx") || "0", 10);
  const h = parseInt(ext.getAttribute("cy") || "0", 10);
  const rotAttr = xfrm.getAttribute("rot");
  const rot = rotAttr ? Math.round(parseInt(rotAttr, 10) / 60000) : 0;
  const flipH = xfrm.getAttribute("flipH") === "1";
  const flipV = xfrm.getAttribute("flipV") === "1";
  return { x, y, w, h, rot, flipH, flipV };
}

function placeholderKey(ph: Element | null): string | null {
  if (!ph) return null;
  const type = ph.getAttribute("type") || "";
  const idx = ph.getAttribute("idx") || "";
  if (idx) return `idx:${idx}`;
  if (type) return `type:${type}`;
  return null;
}

function extractPlaceholders(doc: Document): Map<string, RawBox> {
  const map = new Map<string, RawBox>();
  for (const sp of findDescendantsByLocal(doc, "sp")) {
    const ph = findDescendantByLocal(sp, "ph");
    const spPr = childByLocal(sp, "spPr");
    const xfrm = spPr ? childByLocal(spPr, "xfrm") : null;
    const box = readXfrm(xfrm);
    if (!ph || !box || box.w <= 0 || box.h <= 0) continue;
    const key = placeholderKey(ph);
    if (key) map.set(key, box);
    const type = ph.getAttribute("type");
    if (type && !map.has(`type:${type}`)) map.set(`type:${type}`, box);
  }
  return map;
}

async function loadMediaDataUrl(
  zip: JSZip,
  targetPath: string,
  cache: Map<string, string>
): Promise<string | null> {
  const cached = cache.get(targetPath);
  if (cached) return cached;
  const ext = targetPath.split(".").pop()?.toLowerCase() || "";
  const mime = SAFE_IMAGE_MIMES[ext];
  if (!mime) return null;
  const entry = zip.file(targetPath);
  if (!entry) return null;
  const bytes = await entry.async("uint8array");
  if (bytes.length === 0 || bytes.length > MAX_MEDIA_BYTES) return null;
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const url = `data:${mime};base64,${btoa(binary)}`;
  cache.set(targetPath, url);
  return url;
}

function parseParagraphs(
  txBody: Element | null,
  themeColors: Record<string, string>,
  defaultFontPt: number,
  defaultColor: string
): PptxParagraph[] {
  if (!txBody) return [];
  const paras: PptxParagraph[] = [];
  let autoNumCounter = 1;

  for (const pEl of childrenByLocal(txBody, "p")) {
    const pPr = childByLocal(pEl, "pPr");
    const alignAttr = pPr?.getAttribute("algn") || "";
    const align: PptxParagraph["align"] =
      alignAttr === "ctr"
        ? "center"
        : alignAttr === "r"
        ? "right"
        : alignAttr === "just"
        ? "justify"
        : "left";
    const level = parseInt(pPr?.getAttribute("lvl") || "0", 10) || 0;

    let bullet: string | undefined;
    if (pPr) {
      const buNone = childByLocal(pPr, "buNone");
      const buChar = childByLocal(pPr, "buChar");
      const buAutoNum = childByLocal(pPr, "buAutoNum");
      if (!buNone) {
        if (buChar) {
          const ch = buChar.getAttribute("char") || "•";
          // Replace Wingdings/Symbol private-use glyphs with clean bullets
          bullet = ch.charCodeAt(0) > 0x2600 ? "•" : ch;
        } else if (buAutoNum) {
          bullet = `${autoNumCounter++}.`;
        }
      }
    }

    const defRPr = pPr ? childByLocal(pPr, "defRPr") : null;
    const defSizeAttr = defRPr?.getAttribute("sz");
    const paraFontPt = defSizeAttr ? parseInt(defSizeAttr, 10) / 100 : defaultFontPt;

    const runs: PptxTextRun[] = [];
    for (let i = 0; i < pEl.children.length; i++) {
      const child = pEl.children[i];
      const tag = localName(child);
      if (tag === "br") {
        runs.push({ text: "\n" });
        continue;
      }
      if (tag !== "r" && tag !== "fld") continue;
      const tEl = childByLocal(child, "t");
      const txt = tEl?.textContent || "";
      if (!txt) continue;

      const rPr = childByLocal(child, "rPr");
      const szAttr = rPr?.getAttribute("sz");
      const fontSizePt = szAttr ? parseInt(szAttr, 10) / 100 : paraFontPt;
      const bold = rPr?.getAttribute("b") === "1";
      const italic = rPr?.getAttribute("i") === "1";
      const uAttr = rPr?.getAttribute("u");
      const underline = Boolean(uAttr && uAttr !== "none");
      const sAttr = rPr?.getAttribute("strike");
      const strike = Boolean(sAttr && sAttr !== "noStrike");
      const solidFill = rPr ? childByLocal(rPr, "solidFill") : null;
      const parsedCol = parseColorElement(solidFill, themeColors).color;
      const latin = rPr ? childByLocal(rPr, "latin") : null;
      const typeface = latin?.getAttribute("typeface") || undefined;
      const fontFamily =
        typeface && !typeface.startsWith("+") ? typeface : undefined;

      runs.push({
        text: txt,
        bold,
        italic,
        underline,
        strike,
        fontSizePt,
        color: parsedCol || defaultColor,
        fontFamily,
      });
    }

    paras.push({ runs, align, bullet, level });
  }

  return paras;
}

function getContrastTextColor(bgHex: string): string {
  const clean = bgHex.replace("#", "");
  if (clean.length !== 6) return "#111827";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.48 ? "#ffffff" : "#111827";
}

async function parseBackground(
  doc: Document,
  rels: Map<string, RelEntry>,
  zip: JSZip,
  themeColors: Record<string, string>,
  mediaCache: Map<string, string>
): Promise<{ bgColor?: string; bgGradient?: string; bgImageUrl?: string }> {
  const bg = findDescendantByLocal(doc, "bg");
  if (!bg) return {};
  const bgPr = childByLocal(bg, "bgPr");
  if (bgPr) {
    const solid = childByLocal(bgPr, "solidFill");
    if (solid) {
      const parsed = parseColorElement(solid, themeColors);
      if (parsed.color) return { bgColor: parsed.color };
    }
    const grad = childByLocal(bgPr, "gradFill");
    if (grad) {
      const parsed = parseGradFill(grad, themeColors);
      if (parsed.css) return { bgColor: parsed.fallbackColor, bgGradient: parsed.css };
    }
    const blipFill = childByLocal(bgPr, "blipFill");
    if (blipFill) {
      const blip = childByLocal(blipFill, "blip");
      const rId =
        blip?.getAttribute("r:embed") ||
        blip?.getAttributeNS(
          "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
          "embed"
        );
      if (rId && rels.has(rId)) {
        const url = await loadMediaDataUrl(zip, rels.get(rId)!.target, mediaCache);
        if (url) return { bgImageUrl: url };
      }
    }
  }
  const bgRef = childByLocal(bg, "bgRef");
  if (bgRef) {
    const parsed = parseColorElement(bgRef, themeColors);
    if (parsed.color) return { bgColor: parsed.color };
  }
  return {};
}

interface GroupTransform {
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
}

export async function parsePptxBytes(bytes: Uint8Array): Promise<PptxPresentation> {
  const zip = await JSZip.loadAsync(bytes);
  const presFile = zip.file("ppt/presentation.xml");
  if (!presFile) {
    throw new Error("Invalid PowerPoint file: missing ppt/presentation.xml.");
  }
  const presDoc = parseXml(await presFile.async("string"));
  if (!presDoc) {
    throw new Error("Could not parse ppt/presentation.xml.");
  }

  // Read slide dimensions in EMUs (1 pt = 12700 EMU)
  const sldSz = findDescendantByLocal(presDoc, "sldSz");
  const slideCx = parseInt(sldSz?.getAttribute("cx") || "12192000", 10) || 12192000;
  const slideCy = parseInt(sldSz?.getAttribute("cy") || "6858000", 10) || 6858000;
  const widthPt = Math.max(320, Math.round(slideCx / 12700));
  const heightPt = Math.max(200, Math.round(slideCy / 12700));
  const logicalWidth = 960;
  const logicalHeight = Math.round(logicalWidth * (slideCy / slideCx));

  const themeColors = await loadThemeColors(zip);
  const presRels = await readRels(zip, "ppt/presentation.xml");
  const mediaCache = new Map<string, string>();
  const layoutCache = new Map<
    string,
    { placeholders: Map<string, RawBox>; bg: { bgColor?: string; bgGradient?: string; bgImageUrl?: string } }
  >();

  const loadLayoutInfo = async (layoutPath: string) => {
    const cached = layoutCache.get(layoutPath);
    if (cached) return cached;
    const empty = { placeholders: new Map<string, RawBox>(), bg: {} };
    const f = zip.file(layoutPath);
    if (!f) return empty;
    const doc = parseXml(await f.async("string"));
    if (!doc) return empty;
    const rels = await readRels(zip, layoutPath);
    let bg = await parseBackground(doc, rels, zip, themeColors, mediaCache);
    const placeholders = extractPlaceholders(doc);

    // Inherit master background/placeholders if layout doesn't define them
    for (const rel of rels.values()) {
      if (rel.type.endsWith("/slideMaster")) {
        const mf = zip.file(rel.target);
        if (mf) {
          const mDoc = parseXml(await mf.async("string"));
          if (mDoc) {
            const mRels = await readRels(zip, rel.target);
            if (!bg.bgColor && !bg.bgGradient && !bg.bgImageUrl) {
              bg = await parseBackground(mDoc, mRels, zip, themeColors, mediaCache);
            }
            for (const [k, v] of extractPlaceholders(mDoc).entries()) {
              if (!placeholders.has(k)) placeholders.set(k, v);
            }
          }
        }
        break;
      }
    }

    const res = { placeholders, bg };
    layoutCache.set(layoutPath, res);
    return res;
  };

  // Ordered slide list from presentation.xml
  const slidePaths: string[] = [];
  for (const sldId of findDescendantsByLocal(presDoc, "sldId")) {
    const rId =
      sldId.getAttribute("r:id") ||
      sldId.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id"
      );
    if (rId && presRels.has(rId)) {
      slidePaths.push(presRels.get(rId)!.target);
    }
    if (slidePaths.length >= MAX_SLIDES) break;
  }

  // Fallback: discover ppt/slides/slide*.xml sorted numerically if sldIdLst is missing
  if (slidePaths.length === 0) {
    const discovered = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = parseInt(a.match(/(\d+)\.xml$/)?.[1] || "0", 10);
        const nb = parseInt(b.match(/(\d+)\.xml$/)?.[1] || "0", 10);
        return na - nb;
      });
    slidePaths.push(...discovered.slice(0, MAX_SLIDES));
  }

  const slides: PptxSlide[] = [];

  for (let sIdx = 0; sIdx < slidePaths.length; sIdx++) {
    const slidePath = slidePaths[sIdx];
    const slideFile = zip.file(slidePath);
    if (!slideFile) continue;
    const slideDoc = parseXml(await slideFile.async("string"));
    if (!slideDoc) continue;

    const slideRels = await readRels(zip, slidePath);

    // Load linked layout (for background + placeholder box inheritance) & speaker notes
    let layoutInfo: {
      placeholders: Map<string, RawBox>;
      bg: { bgColor?: string; bgGradient?: string; bgImageUrl?: string };
    } = { placeholders: new Map(), bg: {} };
    let notes = "";

    for (const rel of slideRels.values()) {
      if (rel.type.endsWith("/slideLayout")) {
        layoutInfo = await loadLayoutInfo(rel.target);
      } else if (rel.type.endsWith("/notesSlide")) {
        const nf = zip.file(rel.target);
        if (nf) {
          const nDoc = parseXml(await nf.async("string"));
          if (nDoc) {
            const noteLines: string[] = [];
            for (const sp of findDescendantsByLocal(nDoc, "sp")) {
              const ph = findDescendantByLocal(sp, "ph");
              const phType = ph?.getAttribute("type");
              if (phType === "sldNum" || phType === "sldImg") continue;
              const tx = childByLocal(sp, "txBody");
              if (!tx) continue;
              for (const p of childrenByLocal(tx, "p")) {
                const txt = findDescendantsByLocal(p, "t")
                  .map((t) => t.textContent || "")
                  .join("");
                if (txt.trim()) noteLines.push(txt);
              }
            }
            notes = noteLines.join("\n").trim();
          }
        }
      }
    }

    const ownBg = await parseBackground(slideDoc, slideRels, zip, themeColors, mediaCache);
    const bgColor = ownBg.bgColor || layoutInfo.bg.bgColor || "#ffffff";
    const bgGradient = ownBg.bgGradient || (!ownBg.bgColor ? layoutInfo.bg.bgGradient : undefined);
    const bgImageUrl = ownBg.bgImageUrl || (!ownBg.bgColor && !ownBg.bgGradient ? layoutInfo.bg.bgImageUrl : undefined);
    const defaultSlideTextColor = getContrastTextColor(bgColor);

    const elements: PptxElement[] = [];

    const transformBox = (box: RawBox, grp: GroupTransform) => {
      const gx = grp.offsetX + box.x * grp.scaleX;
      const gy = grp.offsetY + box.y * grp.scaleY;
      const gw = box.w * grp.scaleX;
      const gh = box.h * grp.scaleY;
      return {
        x: gx / slideCx,
        y: gy / slideCy,
        w: gw / slideCx,
        h: gh / slideCy,
        rot: box.rot || 0,
        flipH: box.flipH,
        flipV: box.flipV,
      };
    };

    const walkShapeTree = async (container: Element, grp: GroupTransform) => {
      for (let i = 0; i < container.children.length; i++) {
        const node = container.children[i];
        const tag = localName(node);

        if (tag === "grpSp") {
          const grpSpPr = childByLocal(node, "grpSpPr");
          const xfrm = grpSpPr ? childByLocal(grpSpPr, "xfrm") : null;
          let nextGrp = grp;
          if (xfrm) {
            const off = childByLocal(xfrm, "off");
            const ext = childByLocal(xfrm, "ext");
            const chOff = childByLocal(xfrm, "chOff");
            const chExt = childByLocal(xfrm, "chExt");
            if (off && ext && chOff && chExt) {
              const ox = parseInt(off.getAttribute("x") || "0", 10);
              const oy = parseInt(off.getAttribute("y") || "0", 10);
              const cx = parseInt(ext.getAttribute("cx") || "1", 10);
              const cy = parseInt(ext.getAttribute("cy") || "1", 10);
              const chx = parseInt(chOff.getAttribute("x") || "0", 10);
              const chy = parseInt(chOff.getAttribute("y") || "0", 10);
              const chcx = Math.max(1, parseInt(chExt.getAttribute("cx") || "1", 10));
              const chcy = Math.max(1, parseInt(chExt.getAttribute("cy") || "1", 10));
              const sx = grp.scaleX * (cx / chcx);
              const sy = grp.scaleY * (cy / chcy);
              nextGrp = {
                offsetX: grp.offsetX + ox * grp.scaleX - chx * sx,
                offsetY: grp.offsetY + oy * grp.scaleY - chy * sy,
                scaleX: sx,
                scaleY: sy,
              };
            }
          }
          await walkShapeTree(node, nextGrp);
          continue;
        }

        if (tag === "pic") {
          const spPr = childByLocal(node, "spPr");
          const box = readXfrm(spPr ? childByLocal(spPr, "xfrm") : null);
          const blipFill = childByLocal(node, "blipFill");
          const blip = blipFill ? childByLocal(blipFill, "blip") : null;
          const rId =
            blip?.getAttribute("r:embed") ||
            blip?.getAttributeNS(
              "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
              "embed"
            );
          if (box && rId && slideRels.has(rId)) {
            const url = await loadMediaDataUrl(zip, slideRels.get(rId)!.target, mediaCache);
            if (url) {
              const t = transformBox(box, grp);
              elements.push({
                kind: "image",
                x: t.x,
                y: t.y,
                w: t.w,
                h: t.h,
                rot: t.rot,
                dataUrl: url,
              });
            }
          }
          continue;
        }

        if (tag === "cxnSp") {
          const spPr = childByLocal(node, "spPr");
          const box = readXfrm(spPr ? childByLocal(spPr, "xfrm") : null);
          if (!box) continue;
          const ln = spPr ? childByLocal(spPr, "ln") : null;
          const lnFill = ln ? childByLocal(ln, "solidFill") : null;
          const color = parseColorElement(lnFill, themeColors).color || "#374151";
          const widthPt = ln?.getAttribute("w")
            ? Math.max(1, parseInt(ln.getAttribute("w")!, 10) / 12700)
            : 1.5;
          const tailEnd = ln ? childByLocal(ln, "tailEnd") : null;
          const hasEndArrow = Boolean(
            tailEnd && tailEnd.getAttribute("type") && tailEnd.getAttribute("type") !== "none"
          );
          const t = transformBox(box, grp);
          elements.push({
            kind: "line",
            x: t.x,
            y: t.y,
            w: t.w,
            h: t.h,
            flipH: t.flipH,
            flipV: t.flipV,
            color,
            widthPt,
            hasEndArrow,
          });
          continue;
        }

        if (tag === "graphicFrame") {
          const xfrm = childByLocal(node, "xfrm");
          const box = readXfrm(xfrm);
          const tbl = findDescendantByLocal(node, "tbl");
          if (!box || !tbl) continue;

          const gridCols = findDescendantsByLocal(tbl, "gridCol").map((gc) =>
            Math.max(1, parseInt(gc.getAttribute("w") || "1000000", 10))
          );
          const totalGridW = gridCols.reduce((a, b) => a + b, 0) || 1;
          const colFractions = gridCols.map((w) => w / totalGridW);

          const rows: PptxTableCell[][] = [];
          const trEls = childrenByLocal(tbl, "tr");
          for (let r = 0; r < trEls.length; r++) {
            const cells: PptxTableCell[] = [];
            for (const tc of childrenByLocal(trEls[r], "tc")) {
              const hMerge = tc.getAttribute("hMerge") === "1";
              const vMerge = tc.getAttribute("vMerge") === "1";
              const colSpan = parseInt(tc.getAttribute("gridSpan") || "1", 10) || 1;
              const rowSpan = parseInt(tc.getAttribute("rowSpan") || "1", 10) || 1;
              const tcPr = childByLocal(tc, "tcPr");
              const solidFill = tcPr ? childByLocal(tcPr, "solidFill") : null;
              const fillColor = parseColorElement(solidFill, themeColors).color;
              const cellTextCol = fillColor ? getContrastTextColor(fillColor) : "#111827";
              const txBody = childByLocal(tc, "txBody");
              const paragraphs = parseParagraphs(txBody, themeColors, 12, cellTextCol);
              cells.push({
                paragraphs,
                fillColor,
                colSpan,
                rowSpan,
                merged: hMerge || vMerge,
              });
            }
            if (cells.length > 0) rows.push(cells);
          }

          if (rows.length > 0) {
            const t = transformBox(box, grp);
            elements.push({
              kind: "table",
              x: t.x,
              y: t.y,
              w: t.w,
              h: t.h,
              colFractions: colFractions.length > 0 ? colFractions : [1],
              rows,
            });
          }
          continue;
        }

        if (tag === "sp") {
          const spPr = childByLocal(node, "spPr");
          const ph = findDescendantByLocal(node, "ph");
          const phType = ph?.getAttribute("type") || "";
          const isTitle = phType === "title" || phType === "ctrTitle";
          const isSub = phType === "subTitle";

          let box = readXfrm(spPr ? childByLocal(spPr, "xfrm") : null);
          if (!box) {
            const key = placeholderKey(ph);
            if (key && layoutInfo.placeholders.has(key)) {
              box = layoutInfo.placeholders.get(key)!;
            } else if (phType && layoutInfo.placeholders.has(`type:${phType}`)) {
              box = layoutInfo.placeholders.get(`type:${phType}`)!;
            } else if (isTitle) {
              box = {
                x: Math.round(slideCx * 0.06),
                y: Math.round(slideCy * 0.06),
                w: Math.round(slideCx * 0.88),
                h: Math.round(slideCy * 0.16),
              };
            } else if (isSub) {
              box = {
                x: Math.round(slideCx * 0.1),
                y: Math.round(slideCy * 0.48),
                w: Math.round(slideCx * 0.8),
                h: Math.round(slideCy * 0.16),
              };
            } else if (phType === "body" || phType === "obj") {
              box = {
                x: Math.round(slideCx * 0.06),
                y: Math.round(slideCy * 0.24),
                w: Math.round(slideCx * 0.88),
                h: Math.round(slideCy * 0.66),
              };
            }
          }
          if (!box || box.w <= 0 || box.h <= 0) continue;

          // Shape geometry & fill
          const prstGeom = spPr ? childByLocal(spPr, "prstGeom") : null;
          const presetGeom = prstGeom?.getAttribute("prst") || "rect";

          let fillColor: string | undefined;
          let fillGradient: string | undefined;
          let fillOpacity = 1;
          const noFill = spPr ? childByLocal(spPr, "noFill") : null;
          if (!noFill && spPr) {
            const solid = childByLocal(spPr, "solidFill");
            if (solid) {
              const parsed = parseColorElement(solid, themeColors);
              fillColor = parsed.color;
              if (parsed.alpha !== undefined) fillOpacity = parsed.alpha;
            } else {
              const grad = childByLocal(spPr, "gradFill");
              if (grad) {
                const parsed = parseGradFill(grad, themeColors);
                fillGradient = parsed.css;
                fillColor = parsed.fallbackColor;
              }
            }
          }
          // Check style fillRef if no explicit fill or noFill
          if (!noFill && !fillColor && !fillGradient) {
            const styleEl = childByLocal(node, "style");
            const fillRef = styleEl ? childByLocal(styleEl, "fillRef") : null;
            const idxVal = parseInt(fillRef?.getAttribute("idx") || "0", 10);
            if (fillRef && idxVal > 0) {
              const parsed = parseColorElement(fillRef, themeColors);
              fillColor = parsed.color;
            }
          }

          let borderColor: string | undefined;
          let borderWidthPt = 0;
          const ln = spPr ? childByLocal(spPr, "ln") : null;
          if (ln && !childByLocal(ln, "noFill")) {
            const lnFill = childByLocal(ln, "solidFill");
            borderColor = parseColorElement(lnFill, themeColors).color;
            if (borderColor) {
              borderWidthPt = ln.getAttribute("w")
                ? Math.max(0.75, parseInt(ln.getAttribute("w")!, 10) / 12700)
                : 1;
            }
          }

          const txBody = childByLocal(node, "txBody");
          const bodyPr = txBody ? childByLocal(txBody, "bodyPr") : null;
          const anchor = bodyPr?.getAttribute("anchor") || "";
          const vAlign: PptxShapeElement["vAlign"] =
            anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top";

          const defaultPt = isTitle ? 34 : isSub ? 20 : 16;
          const textFallbackColor = fillColor
            ? getContrastTextColor(fillColor)
            : defaultSlideTextColor;
          const paragraphs = parseParagraphs(txBody, themeColors, defaultPt, textFallbackColor);

          const hasText = paragraphs.some((p) => p.runs.some((r) => r.text.trim() !== ""));
          const hasVisual = Boolean(fillColor || fillGradient || borderColor);
          if (!hasText && !hasVisual) continue;

          const t = transformBox(box, grp);
          elements.push({
            kind: "shape",
            x: t.x,
            y: t.y,
            w: t.w,
            h: t.h,
            rot: t.rot,
            presetGeom,
            fillColor,
            fillGradient,
            fillOpacity,
            borderColor,
            borderWidthPt,
            vAlign,
            paragraphs,
            isTitle,
          });
        }
      }
    };

    const spTree = findDescendantByLocal(slideDoc, "spTree");
    if (spTree) {
      await walkShapeTree(spTree, { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 });
    }

    slides.push({
      index: sIdx,
      bgColor,
      bgGradient,
      bgImageUrl,
      elements,
      notes,
    });
  }

  if (slides.length === 0) {
    slides.push({
      index: 0,
      bgColor: "#ffffff",
      elements: [],
      notes: "",
    });
  }

  return {
    widthPt,
    heightPt,
    logicalWidth,
    logicalHeight,
    slides,
  };
}
