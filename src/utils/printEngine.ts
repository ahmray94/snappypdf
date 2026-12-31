import { pdfjsLib } from "./pdfjsInit";
import { PDFDocument } from "pdf-lib";
import { PageSpec } from "../types/document";
import { parsePageRanges } from "./pdfExport";
import { canvasToImageBytes } from "./binaryUtils";

export type PaperSizeKey = "letter" | "legal" | "a4";
export type PrintRangeMode = "all" | "current" | "selected" | "custom";
export type PrintSubset = "all" | "odd" | "even";
export type PrintOrientation = "auto" | "portrait" | "landscape";
export type PrintFitMode = "fit" | "actual";
export type PrintColorMode = "color" | "grayscale" | "bw";

export interface PrintSettings {
  rangeMode: PrintRangeMode;
  customRange: string;
  subset: PrintSubset;
  reverseOrder: boolean;
  paperSize: PaperSizeKey;
  orientation: PrintOrientation;
  fitMode: PrintFitMode;
  pagesPerSheet: 1 | 2 | 4;
  bookletMode: boolean;
  sheetBorders: boolean;
  colorMode: PrintColorMode;
  includeAnnotations: boolean;
  includeStickyNotes: boolean;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  rangeMode: "all",
  customRange: "",
  subset: "all",
  reverseOrder: false,
  paperSize: "letter",
  orientation: "auto",
  fitMode: "fit",
  pagesPerSheet: 1,
  bookletMode: false,
  sheetBorders: true,
  colorMode: "color",
  includeAnnotations: true,
  includeStickyNotes: true,
};

export const PAPER_SIZES: Record<
  PaperSizeKey,
  { label: string; wIn: number; hIn: number; wPt: number; hPt: number }
> = {
  letter: { label: "Letter (8.5 × 11 in)", wIn: 8.5, hIn: 11, wPt: 612, hPt: 792 },
  legal: { label: "Legal (8.5 × 14 in)", wIn: 8.5, hIn: 14, wPt: 612, hPt: 1008 },
  a4: { label: "A4 (210 × 297 mm)", wIn: 8.27, hIn: 11.69, wPt: 595.28, hPt: 841.89 },
};

const PRINT_PREFS_KEY = "snappypdf_print_studio_prefs_v1";

export function loadSavedPrintPrefs(): Partial<PrintSettings> {
  try {
    const raw = localStorage.getItem(PRINT_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function savePrintPrefs(settings: PrintSettings): void {
  try {
    // Remember sticky printer preferences (paper, color, fit, annotations, borders)
    // without locking the user into an old custom page range next time
    localStorage.setItem(
      PRINT_PREFS_KEY,
      JSON.stringify({
        paperSize: settings.paperSize,
        orientation: settings.orientation,
        fitMode: settings.fitMode,
        pagesPerSheet: settings.pagesPerSheet,
        bookletMode: settings.bookletMode,
        sheetBorders: settings.sheetBorders,
        colorMode: settings.colorMode,
        includeAnnotations: settings.includeAnnotations,
        includeStickyNotes: settings.includeStickyNotes,
      })
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Resolves the exact 0-based PDF page indices to print in order, applying range,
 * odd/even subset, and reverse-order controls.
 */
export function resolvePrintPageIndices(
  totalPages: number,
  currentPageIdx: number,
  selectedPageIndices: number[],
  settings: Pick<PrintSettings, "rangeMode" | "customRange" | "subset" | "reverseOrder">
): number[] {
  if (totalPages <= 0) return [];

  let base: number[] = [];
  if (settings.rangeMode === "current") {
    const idx = Math.max(0, Math.min(totalPages - 1, currentPageIdx));
    base = [idx];
  } else if (settings.rangeMode === "selected" && selectedPageIndices.length > 0) {
    base = [...selectedPageIndices]
      .filter((i) => i >= 0 && i < totalPages)
      .sort((a, b) => a - b);
  } else if (settings.rangeMode === "custom") {
    const groups = parsePageRanges(settings.customRange, totalPages);
    const flat: number[] = [];
    for (const g of groups) {
      for (const idx of g.indices) flat.push(idx);
    }
    base = flat;
  } else {
    for (let i = 0; i < totalPages; i++) base.push(i);
  }

  if (settings.subset === "odd") {
    base = base.filter((idx) => (idx + 1) % 2 === 1);
  } else if (settings.subset === "even") {
    base = base.filter((idx) => (idx + 1) % 2 === 0);
  }

  if (settings.reverseOrder) {
    base = [...base].reverse();
  }

  return base;
}

/**
 * Builds folded saddle-stitch booklet spreads padded with null blanks to a multiple of 4.
 * Sheet 1 front: [last, first], Sheet 1 back: [second, second-to-last], etc.
 */
export function buildBookletSheets(
  pageIndices: number[]
): Array<[number | null, number | null]> {
  if (pageIndices.length === 0) return [];
  const padded: Array<number | null> = [...pageIndices];
  while (padded.length % 4 !== 0) {
    padded.push(null);
  }
  const total = padded.length;
  const spreads: Array<[number | null, number | null]> = [];
  const sheetCount = total / 4;
  for (let s = 0; s < sheetCount; s++) {
    // Front of physical sheet
    spreads.push([padded[total - 1 - 2 * s], padded[2 * s]]);
    // Back of physical sheet
    spreads.push([padded[2 * s + 1], padded[total - 2 - 2 * s]]);
  }
  return spreads;
}

export function chunkPagesIntoSheets(
  pageIndices: number[],
  pagesPerSheet: 1 | 2 | 4,
  bookletMode = false
): Array<Array<number | null>> {
  if (bookletMode) {
    return buildBookletSheets(pageIndices);
  }
  const out: Array<Array<number | null>> = [];
  for (let i = 0; i < pageIndices.length; i += pagesPerSheet) {
    out.push(pageIndices.slice(i, i + pagesPerSheet));
  }
  return out;
}

export function getSheetDimensions(
  paperSize: PaperSizeKey,
  orientation: PrintOrientation,
  pagesPerSheet: 1 | 2 | 4,
  firstPageIsLandscape: boolean
): { widthPt: number; heightPt: number; widthIn: number; heightIn: number; landscape: boolean } {
  const paper = PAPER_SIZES[paperSize] || PAPER_SIZES.letter;
  let landscape = false;
  if (orientation === "landscape") {
    landscape = true;
  } else if (orientation === "portrait") {
    landscape = false;
  } else {
    // Auto orientation: for 2-up portrait pages, landscape puts 2 pages cleanly side-by-side
    landscape = pagesPerSheet === 2 ? !firstPageIsLandscape : firstPageIsLandscape;
  }

  return landscape
    ? {
        widthPt: paper.hPt,
        heightPt: paper.wPt,
        widthIn: paper.hIn,
        heightIn: paper.wIn,
        landscape: true,
      }
    : {
        widthPt: paper.wPt,
        heightPt: paper.hPt,
        widthIn: paper.wIn,
        heightIn: paper.hIn,
        landscape: false,
      };
}

export function applyInkFilter(canvas: HTMLCanvasElement, colorMode: PrintColorMode): void {
  if (colorMode === "color") return;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;

  if (colorMode === "grayscale") {
    for (let i = 0; i < d.length; i += 4) {
      const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      d[i] = lum;
      d[i + 1] = lum;
      d[i + 2] = lum;
    }
  } else if (colorMode === "bw") {
    // Crisp office B&W toner-saver: purifies dingy scan backgrounds to white and sharpens text
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      let v: number;
      if (lum >= 205) v = 255;
      else if (lum <= 135) v = 0;
      else v = Math.round(((lum - 135) / 70) * 255);
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }

  ctx.putImageData(img, 0, 0);
}

export interface PageRenderSource {
  spec: PageSpec;
  proxy: pdfjsLib.PDFDocumentProxy | null;
  pageNumber1Based: number;
}

async function getPageBaseDimensions(src: PageRenderSource): Promise<{ w: number; h: number }> {
  if (src.spec.sourceId === "blank" || src.spec.sourcePageIndex < 0 || !src.proxy) {
    const swapped = Math.abs(src.spec.rotation) % 180 === 90;
    return swapped
      ? { w: src.spec.height || 792, h: src.spec.width || 612 }
      : { w: src.spec.width || 612, h: src.spec.height || 792 };
  }
  const page = await src.proxy.getPage(src.pageNumber1Based);
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + src.spec.rotation) % 360 });
  return { w: vp.width, h: vp.height };
}

async function renderSinglePageOffscreen(
  src: PageRenderSource,
  targetPixelW: number,
  targetPixelH: number
): Promise<HTMLCanvasElement> {
  const c = document.createElement("canvas");
  if (src.spec.sourceId === "blank" || src.spec.sourcePageIndex < 0 || !src.proxy) {
    c.width = Math.max(1, Math.round(targetPixelW));
    c.height = Math.max(1, Math.round(targetPixelH));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    return c;
  }

  const page = await src.proxy.getPage(src.pageNumber1Based);
  const rot = (page.rotate + src.spec.rotation) % 360;
  const baseVp = page.getViewport({ scale: 1, rotation: rot });
  const scale = Math.max(0.2, Math.min(targetPixelW / baseVp.width, targetPixelH / baseVp.height));
  const vp = page.getViewport({ scale, rotation: rot });

  c.width = Math.max(1, Math.round(vp.width));
  c.height = Math.max(1, Math.round(vp.height));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c;
}

export interface RenderedPrintSheet {
  canvas: HTMLCanvasElement;
  widthPt: number;
  heightPt: number;
  widthIn: number;
  heightIn: number;
  landscape: boolean;
}

export interface RenderedPrintSheetImage {
  dataUrl: string;
  widthPt: number;
  heightPt: number;
  widthIn: number;
  heightIn: number;
  landscape: boolean;
}

export function releaseRenderedSheets(sheets: RenderedPrintSheet[]): void {
  for (const s of sheets) {
    s.canvas.width = 0;
    s.canvas.height = 0;
  }
}

/**
 * Renders 1, 2, or 4 pages onto a single formatted print sheet canvas at the specified DPI.
 */
export async function renderPrintSheetToCanvas(
  sheetSources: PageRenderSource[],
  settings: PrintSettings,
  dpi = 170
): Promise<RenderedPrintSheet> {
  const firstDims =
    sheetSources.length > 0
      ? await getPageBaseDimensions(sheetSources[0])
      : { w: 612, h: 792 };
  const firstIsLandscape = firstDims.w > firstDims.h * 1.05;
  const dims = getSheetDimensions(
    settings.paperSize,
    settings.orientation,
    settings.pagesPerSheet,
    firstIsLandscape
  );

  const pxPerPt = dpi / 72;
  const sheetW = Math.max(1, Math.round(dims.widthPt * pxPerPt));
  const sheetH = Math.max(1, Math.round(dims.heightPt * pxPerPt));

  const out = document.createElement("canvas");
  out.width = sheetW;
  out.height = sheetH;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, sheetW, sheetH);

  // Determine N-up grid
  let cols = 1;
  let rows = 1;
  if (settings.pagesPerSheet === 2) {
    if (dims.landscape) {
      cols = 2;
      rows = 1;
    } else {
      cols = 1;
      rows = 2;
    }
  } else if (settings.pagesPerSheet === 4) {
    cols = 2;
    rows = 2;
  }

  const marginPx =
    settings.pagesPerSheet === 1 && settings.fitMode === "actual"
      ? 0
      : Math.round((settings.pagesPerSheet === 1 ? 14 : 22) * pxPerPt);
  const gapPx = settings.pagesPerSheet === 1 ? 0 : Math.round(14 * pxPerPt);

  const availW = sheetW - marginPx * 2 - gapPx * (cols - 1);
  const availH = sheetH - marginPx * 2 - gapPx * (rows - 1);
  const cellW = availW / cols;
  const cellH = availH / rows;

  for (let i = 0; i < sheetSources.length; i++) {
    const src = sheetSources[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cellX = marginPx + col * (cellW + gapPx);
    const cellY = marginPx + row * (cellH + gapPx);

    const pDims = await getPageBaseDimensions(src);
    let drawW: number;
    let drawH: number;
    if (settings.pagesPerSheet === 1 && settings.fitMode === "actual") {
      drawW = pDims.w * pxPerPt;
      drawH = pDims.h * pxPerPt;
    } else {
      const fitScale = Math.min(cellW / pDims.w, cellH / pDims.h);
      drawW = pDims.w * fitScale;
      drawH = pDims.h * fitScale;
    }

    const rendered = await renderSinglePageOffscreen(src, drawW, drawH);
    const dx = cellX + (cellW - drawW) / 2;
    const dy = cellY + (cellH - drawH) / 2;
    try {
      ctx.drawImage(rendered, dx, dy, drawW, drawH);
    } finally {
      rendered.width = 0;
      rendered.height = 0;
    }

    if (settings.pagesPerSheet > 1 && settings.sheetBorders) {
      ctx.save();
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = Math.max(1, pxPerPt * 0.8);
      ctx.strokeRect(dx, dy, drawW, drawH);
      ctx.restore();
    }
  }

  applyInkFilter(out, settings.colorMode);

  return {
    canvas: out,
    widthPt: dims.widthPt,
    heightPt: dims.heightPt,
    widthIn: dims.widthIn,
    heightIn: dims.heightIn,
    landscape: dims.landscape,
  };
}

/**
 * Renders a single print sheet to a JPEG data URL and immediately releases the canvas backing store
 * so large multi-page print jobs keep peak GPU memory to a single sheet.
 */
export async function renderPrintSheetToImage(
  sheetSources: PageRenderSource[],
  settings: PrintSettings,
  dpi = 170
): Promise<RenderedPrintSheetImage> {
  const sheet = await renderPrintSheetToCanvas(sheetSources, settings, dpi);
  try {
    return {
      dataUrl: sheet.canvas.toDataURL("image/jpeg", 0.94),
      widthPt: sheet.widthPt,
      heightPt: sheet.heightPt,
      widthIn: sheet.widthIn,
      heightIn: sheet.heightIn,
      landscape: sheet.landscape,
    };
  } finally {
    sheet.canvas.width = 0;
    sheet.canvas.height = 0;
  }
}

/**
 * Triggers native Windows/WebView2 printing using pre-rendered <img> sheets so every page
 * prints crisply at exact paper dimensions with zero blank-canvas glitches.
 */
export async function executeSheetPrint(
  sheets: Array<RenderedPrintSheet | RenderedPrintSheetImage>
): Promise<void> {
  if (sheets.length === 0) return;

  // Clean up any prior print nodes
  document.getElementById("snappy-print-sheets")?.remove();
  document.getElementById("snappy-print-style")?.remove();

  const first = sheets[0];
  const styleEl = document.createElement("style");
  styleEl.id = "snappy-print-style";
  styleEl.textContent = `
    @page {
      size: ${first.widthIn.toFixed(2)}in ${first.heightIn.toFixed(2)}in;
      margin: 0;
    }
  `;
  document.head.appendChild(styleEl);

  const container = document.createElement("div");
  container.id = "snappy-print-sheets";

  const imgPromises: Promise<void>[] = [];
  for (const s of sheets) {
    const pageWrap = document.createElement("div");
    pageWrap.className = "snappy-print-sheet-page";
    pageWrap.style.width = `${s.widthIn}in`;
    pageWrap.style.height = `${s.heightIn}in`;

    const img = document.createElement("img");
    img.className = "snappy-print-sheet-img";
    if ("dataUrl" in s) {
      img.src = s.dataUrl;
    } else {
      try {
        img.src = s.canvas.toDataURL("image/jpeg", 0.94);
      } finally {
        s.canvas.width = 0;
        s.canvas.height = 0;
      }
    }
    imgPromises.push(
      new Promise<void>((resolve) => {
        if (img.complete) {
          resolve();
        } else {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        }
      })
    );
    pageWrap.appendChild(img);
    container.appendChild(pageWrap);
  }

  document.body.appendChild(container);
  await Promise.all(imgPromises);

  document.body.classList.add("snappy-custom-printing");

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.body.classList.remove("snappy-custom-printing");
    document.getElementById("snappy-print-sheets")?.remove();
    document.getElementById("snappy-print-style")?.remove();
    window.removeEventListener("afterprint", cleanup);
    window.removeEventListener("focus", onFocusCleanup);
  };
  const onFocusCleanup = () => {
    window.setTimeout(cleanup, 300);
  };
  window.addEventListener("afterprint", cleanup);
  window.addEventListener("focus", onFocusCleanup, { once: true });

  // One frame to let WebView2 apply the print stylesheet cleanly
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  window.print();
}

export async function savePrintSheetsAsPdfBytes(sheets: RenderedPrintSheet[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const s of sheets) {
    let bytes: Uint8Array;
    try {
      bytes = await canvasToImageBytes(s.canvas, "image/jpeg", 0.92);
    } finally {
      s.canvas.width = 0;
      s.canvas.height = 0;
    }
    const jpg = await doc.embedJpg(bytes);
    const page = doc.addPage([s.widthPt, s.heightPt]);
    page.drawImage(jpg, { x: 0, y: 0, width: s.widthPt, height: s.heightPt });
  }
  if (doc.getPageCount() === 0) {
    doc.addPage([612, 792]);
  }
  return await doc.save();
}

/**
 * Streams print sheets one at a time directly into a PDFDocument, releasing each sheet canvas
 * immediately after JPEG encoding so peak memory stays at 1 sheet.
 */
export async function savePrintSheetsStreamToPdfBytes(
  sheetCount: number,
  renderSheetAt: (index: number) => Promise<RenderedPrintSheet>
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < sheetCount; i++) {
    const s = await renderSheetAt(i);
    let bytes: Uint8Array;
    try {
      bytes = await canvasToImageBytes(s.canvas, "image/jpeg", 0.92);
    } finally {
      s.canvas.width = 0;
      s.canvas.height = 0;
    }
    const jpg = await doc.embedJpg(bytes);
    const page = doc.addPage([s.widthPt, s.heightPt]);
    page.drawImage(jpg, { x: 0, y: 0, width: s.widthPt, height: s.heightPt });
  }
  if (doc.getPageCount() === 0) {
    doc.addPage([612, 792]);
  }
  return await doc.save();
}
