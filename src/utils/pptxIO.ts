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

function escapeXmlText(str: string): string {
  return (str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function hexNoHash(color: string | undefined, fallback = "111827"): string {
  if (!color) return fallback;
  const clean = color.trim().replace(/^#/, "");
  if (/^[0-9a-f]{6}$/i.test(clean)) return clean.toUpperCase();
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return (clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]).toUpperCase();
  }
  return fallback;
}

function dataUrlToBinary(dataUrl: string): { bytes: Uint8Array; ext: string; mime: string } | null {
  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|bmp|webp);base64,(.+)$/i);
  if (!m) return null;
  const rawExt = m[1].toLowerCase();
  const ext = rawExt === "jpeg" ? "jpg" : rawExt;
  const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
  try {
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, ext, mime };
  } catch {
    return null;
  }
}

export function createBlankPptxSlide(
  index: number,
  layout: "title" | "content" | "blank" = "content"
): PptxSlide {
  if (layout === "blank") {
    return { index, bgColor: "#ffffff", elements: [], notes: "" };
  }
  if (layout === "title") {
    return {
      index,
      bgColor: "#0f172a",
      elements: [
        {
          kind: "shape",
          x: 0.08,
          y: 0.3,
          w: 0.84,
          h: 0.22,
          presetGeom: "rect",
          vAlign: "middle",
          isTitle: true,
          paragraphs: [
            {
              align: "center",
              runs: [{ text: "Presentation Title", bold: true, fontSizePt: 40, color: "#ffffff" }],
            },
          ],
        },
        {
          kind: "shape",
          x: 0.14,
          y: 0.54,
          w: 0.72,
          h: 0.14,
          presetGeom: "rect",
          vAlign: "top",
          paragraphs: [
            {
              align: "center",
              runs: [{ text: "Subtitle or presenter name", fontSizePt: 20, color: "#cbd5e1" }],
            },
          ],
        },
      ],
      notes: "",
    };
  }
  return {
    index,
    bgColor: "#ffffff",
    elements: [
      {
        kind: "shape",
        x: 0.07,
        y: 0.08,
        w: 0.86,
        h: 0.14,
        presetGeom: "rect",
        vAlign: "middle",
        isTitle: true,
        paragraphs: [
          {
            align: "left",
            runs: [{ text: `Slide ${index + 1} Title`, bold: true, fontSizePt: 28, color: "#0f172a" }],
          },
        ],
      },
      {
        kind: "shape",
        x: 0.07,
        y: 0.25,
        w: 0.86,
        h: 0.62,
        presetGeom: "rect",
        vAlign: "top",
        paragraphs: [
          {
            bullet: "•",
            align: "left",
            runs: [{ text: "First key point", fontSizePt: 18, color: "#334155" }],
          },
          {
            bullet: "•",
            align: "left",
            runs: [{ text: "Second key point", fontSizePt: 18, color: "#334155" }],
          },
          {
            bullet: "•",
            align: "left",
            runs: [{ text: "Click Edit in the toolbar to customize", fontSizePt: 18, color: "#334155" }],
          },
        ],
      },
    ],
    notes: "",
  };
}

export function createStarterPresentation(title = "New Presentation"): PptxPresentation {
  const titleSlide = createBlankPptxSlide(0, "title");
  if (titleSlide.elements[0]?.kind === "shape") {
    titleSlide.elements[0].paragraphs[0].runs[0].text = title;
  }
  return {
    widthPt: 960,
    heightPt: 540,
    logicalWidth: 960,
    logicalHeight: 540,
    slides: [titleSlide, createBlankPptxSlide(1, "content")],
  };
}

function serializeParagraphsXml(paragraphs: PptxParagraph[]): string {
  const alignMap: Record<string, string> = {
    left: "l",
    center: "ctr",
    right: "r",
    justify: "just",
  };
  const body = (paragraphs.length > 0 ? paragraphs : [{ runs: [{ text: "" }] }]).map((p) => {
    const algn = p.align ? ` algn="${alignMap[p.align] || "l"}"` : "";
    const bulletXml = p.bullet ? `<a:buChar char="${escapeXmlText(p.bullet)}"/>` : "<a:buNone/>";
    const runsXml = (p.runs.length > 0 ? p.runs : [{ text: "" }])
      .map((r) => {
        if (r.text === "\n") return "<a:br/>";
        const sz = Math.round((r.fontSizePt || 14) * 100);
        const b = r.bold ? ' b="1"' : "";
        const it = r.italic ? ' i="1"' : "";
        const u = r.underline ? ' u="sng"' : "";
        const strike = r.strike ? ' strike="sngStrike"' : "";
        const colorHex = hexNoHash(r.color, "111827");
        const face = r.fontFamily ? `<a:latin typeface="${escapeXmlText(r.fontFamily)}"/>` : "";
        return `<a:r><a:rPr lang="en-US" sz="${sz}"${b}${it}${u}${strike}><a:solidFill><a:srgbClr val="${colorHex}"/></a:solidFill>${face}</a:rPr><a:t>${escapeXmlText(r.text)}</a:t></a:r>`;
      })
      .join("");
    return `<a:p><a:pPr${algn}>${bulletXml}</a:pPr>${runsXml}</a:p>`;
  });
  return body.join("");
}

/**
 * Serializes an edited or newly created PptxPresentation into a valid OOXML .pptx file.
 */
export async function buildPptxBytes(pres: PptxPresentation): Promise<Uint8Array> {
  const zip = new JSZip();
  const slideW = Math.round(Math.max(360, pres.widthPt) * 12700);
  const slideH = Math.round(Math.max(240, pres.heightPt) * 12700);
  const slideCount = Math.max(1, pres.slides.length);

  const mediaExts = new Map<string, string>();
  let mediaSeq = 0;

  const contentOverrides: string[] = [
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
  ];

  const presRels: string[] = [
    '<Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    '<Relationship Id="rIdTheme1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>',
  ];
  const sldIdLst: string[] = [];

  for (let i = 0; i < slideCount; i++) {
    const slideNum = i + 1;
    const slide = pres.slides[i] || createBlankPptxSlide(i, "blank");
    contentOverrides.push(
      `<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    );
    presRels.push(
      `<Relationship Id="rIdSlide${slideNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideNum}.xml"/>`
    );
    sldIdLst.push(`<p:sldId id="${256 + i}" r:id="rIdSlide${slideNum}"/>`);

    const slideRels: string[] = [
      '<Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>',
    ];

    const shapeXmlParts: string[] = [];
    let elId = 2;

    for (const el of slide.elements) {
      const x = Math.round(el.x * slideW);
      const y = Math.round(el.y * slideH);
      const cx = Math.max(12700, Math.round(el.w * slideW));
      const cy = Math.max(12700, Math.round(el.h * slideH));
      const rotAttr = el.kind !== "table" && el.kind !== "line" && el.rot ? ` rot="${Math.round(el.rot * 60000)}"` : "";

      if (el.kind === "shape") {
        const fill = el.fillColor
          ? `<a:solidFill><a:srgbClr val="${hexNoHash(el.fillColor, "FFFFFF")}"/></a:solidFill>`
          : "<a:noFill/>";
        const border =
          el.borderColor && el.borderWidthPt
            ? `<a:ln w="${Math.round(el.borderWidthPt * 12700)}"><a:solidFill><a:srgbClr val="${hexNoHash(el.borderColor, "CBD5E1")}"/></a:solidFill></a:ln>`
            : "<a:ln><a:noFill/></a:ln>";
        const anchor = el.vAlign === "middle" ? "ctr" : el.vAlign === "bottom" ? "b" : "t";
        const geom = el.presetGeom && /^[a-z0-9]+$/i.test(el.presetGeom) ? el.presetGeom : "rect";
        shapeXmlParts.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${elId}" name="Shape ${elId}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
            `<p:spPr><a:xfrm${rotAttr}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>${fill}${border}</p:spPr>` +
            `<p:txBody><a:bodyPr wrap="square" anchor="${anchor}"/><a:lstStyle/>${serializeParagraphsXml(el.paragraphs)}</p:txBody></p:sp>`
        );
        elId++;
      } else if (el.kind === "image") {
        const decoded = dataUrlToBinary(el.dataUrl);
        if (!decoded) continue;
        mediaSeq++;
        const mediaFile = `image${mediaSeq}.${decoded.ext}`;
        mediaExts.set(decoded.ext, decoded.mime);
        zip.file(`ppt/media/${mediaFile}`, decoded.bytes);
        const relId = `rIdImg${mediaSeq}`;
        slideRels.push(
          `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaFile}"/>`
        );
        shapeXmlParts.push(
          `<p:pic><p:nvPicPr><p:cNvPr id="${elId}" name="Image ${elId}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
            `<p:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
            `<p:spPr><a:xfrm${rotAttr}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
        );
        elId++;
      } else if (el.kind === "line") {
        const flipH = el.flipH ? ' flipH="1"' : "";
        const flipV = el.flipV ? ' flipV="1"' : "";
        const tailEnd = el.hasEndArrow ? '<a:tailEnd type="triangle"/>' : "";
        shapeXmlParts.push(
          `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${elId}" name="Line ${elId}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
            `<p:spPr><a:xfrm${flipH}${flipV}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
            `<a:ln w="${Math.round(Math.max(1, el.widthPt) * 12700)}"><a:solidFill><a:srgbClr val="${hexNoHash(el.color, "111827")}"/></a:solidFill>${tailEnd}</a:ln></p:spPr></p:cxnSp>`
        );
        elId++;
      } else if (el.kind === "table") {
        const colsXml = el.colFractions
          .map((fr) => `<a:gridCol w="${Math.max(12700, Math.round(fr * cx))}"/>`)
          .join("");
        const rowsXml = el.rows
          .map((row) => {
            const cellsXml = row
              .map((cell) => {
                const bg = cell.fillColor
                  ? `<a:tcPr><a:solidFill><a:srgbClr val="${hexNoHash(cell.fillColor, "FFFFFF")}"/></a:solidFill></a:tcPr>`
                  : "<a:tcPr/>";
                return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${serializeParagraphsXml(cell.paragraphs)}</a:txBody>${bg}</a:tc>`;
              })
              .join("");
            return `<a:tr h="${Math.max(127000, Math.round(cy / Math.max(1, el.rows.length)))}">${cellsXml}</a:tr>`;
          })
          .join("");
        shapeXmlParts.push(
          `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${elId}" name="Table ${elId}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
            `<p:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></p:xfrm>` +
            `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid>${colsXml}</a:tblGrid>${rowsXml}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
        );
        elId++;
      }
    }

    if (slide.notes && slide.notes.trim().length > 0) {
      contentOverrides.push(
        `<Override PartName="/ppt/notesSlides/notesSlide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`
      );
      slideRels.push(
        `<Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${slideNum}.xml"/>`
      );
      const notesXml =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
        '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
        `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${escapeXmlText(slide.notes)}</a:t></a:r></a:p></p:txBody></p:sp>` +
        "</p:spTree></p:cSld></p:notes>";
      zip.file(`ppt/notesSlides/notesSlide${slideNum}.xml`, notesXml);
    }

    const bgHex = hexNoHash(slide.bgColor, "FFFFFF");
    const slideXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
      '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
      shapeXmlParts.join("") +
      "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>";

    zip.file(`ppt/slides/slide${slideNum}.xml`, slideXml);
    zip.file(
      `ppt/slides/_rels/slide${slideNum}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels.join("")}</Relationships>`
    );
  }

  const mediaDefaults = Array.from(mediaExts.entries())
    .map(([ext, mime]) => `<Default Extension="${ext}" ContentType="${mime}"/>`)
    .join("");

  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      mediaDefaults +
      contentOverrides.join("") +
      "</Types>"
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>' +
      "</Relationships>"
  );
  zip.file(
    "ppt/presentation.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster1"/></p:sldMasterIdLst>' +
      `<p:sldIdLst>${sldIdLst.join("")}</p:sldIdLst>` +
      `<p:sldSz cx="${slideW}" cy="${slideH}"/><p:notesSz cx="${slideH}" cy="${slideW}"/></p:presentation>`
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join("")}</Relationships>`
  );
  zip.file(
    "ppt/slideMasters/slideMaster1.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdLayout1"/></p:sldLayoutIdLst></p:sldMaster>'
  );
  zip.file(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rIdTheme1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>'
  );
  zip.file(
    "ppt/slideLayouts/slideLayout1.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>'
  );
  zip.file(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>'
  );
  zip.file(
    "ppt/theme/theme1.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="SnappyPDF"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:srgbClr val="111827"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="E11D48"/></a:accent2><a:accent3><a:srgbClr val="16A34A"/></a:accent3><a:accent4><a:srgbClr val="7C3AED"/></a:accent4><a:accent5><a:srgbClr val="0891B2"/></a:accent5><a:accent6><a:srgbClr val="EA580C"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Segoe UI"/></a:majorFont><a:minorFont><a:latin typeface="Segoe UI"/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst/><a:lnStyleLst/><a:effectStyleLst/><a:bgFillStyleLst/></a:fmtScheme></a:themeElements></a:theme>'
  );

  return await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
