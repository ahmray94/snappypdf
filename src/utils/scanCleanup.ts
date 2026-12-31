import type { pdfjsLib } from "./pdfjsInit";
import { PdfOutlineNode } from "../types/document";

export interface SplitRangeGroup {
  label: string;
  indices: number[];
}

/**
 * Checks whether a canvas represents a blank / nearly-empty scanned page.
 * Ignores outer 4% border margin so dark edge shadows from flatbed/ADF scanners do not trigger false ink.
 */
export function isCanvasBlankPage(
  canvas: HTMLCanvasElement,
  maxInkRatio = 0.0045
): boolean {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return true;

  const scale = Math.min(200 / Math.max(1, canvas.width), 260 / Math.max(1, canvas.height), 1);
  const w = Math.max(16, Math.round(canvas.width * scale));
  const h = Math.max(16, Math.round(canvas.height * scale));

  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  let data: Uint8ClampedArray;
  try {
    const ctx = tmp.getContext("2d", { willReadFrequently: true });
    if (!ctx) return false;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(canvas, 0, 0, w, h);
    data = ctx.getImageData(0, 0, w, h).data;
  } finally {
    tmp.width = 0;
    tmp.height = 0;
  }

  const padX = Math.max(1, Math.floor(w * 0.04));
  const padY = Math.max(1, Math.floor(h * 0.04));
  let sampled = 0;
  let ink = 0;

  for (let y = padY; y < h - padY; y++) {
    for (let x = padX; x < w - padX; x++) {
      const idx = (y * w + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      sampled++;
      if (lum < 185) ink++;
    }
  }

  if (sampled === 0) return true;
  return ink / sampled <= maxInkRatio;
}

/**
 * Scans every page of a pdf.js document proxy at low resolution (0.5x) and returns
 * sorted 0-based indices of blank pages. Releases each temporary canvas immediately.
 */
export async function detectBlankPdfPageIndices(
  proxy: pdfjsLib.PDFDocumentProxy,
  maxInkRatio = 0.0045,
  onProgress?: (page: number, total: number) => void
): Promise<number[]> {
  const blanks: number[] = [];
  const total = proxy.numPages;

  for (let p = 0; p < total; p++) {
    onProgress?.(p + 1, total);
    const page = await proxy.getPage(p + 1);
    const vp = page.getViewport({ scale: 0.5 });
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(vp.width));
    c.height = Math.max(1, Math.round(vp.height));
    try {
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) continue;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      if (isCanvasBlankPage(c, maxInkRatio)) {
        blanks.push(p);
      }
    } finally {
      c.width = 0;
      c.height = 0;
    }
  }

  return blanks;
}

/**
 * Splits pages [0..totalPages-1] using blank pages as separators (omitting the blank separator pages).
 */
export function computeSplitGroupsByBlankSeparators(
  totalPages: number,
  blankIndices: Set<number>
): SplitRangeGroup[] {
  const groups: SplitRangeGroup[] = [];
  let current: number[] = [];

  for (let i = 0; i < totalPages; i++) {
    if (blankIndices.has(i)) {
      if (current.length > 0) {
        groups.push({ label: `doc_${groups.length + 1}`, indices: current });
        current = [];
      }
    } else {
      current.push(i);
    }
  }
  if (current.length > 0) {
    groups.push({ label: `doc_${groups.length + 1}`, indices: current });
  }
  return groups;
}

function safeBookmarkLabel(raw: string, fallback: string): string {
  const clean = (raw || "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return clean || fallback;
}

/**
 * Splits a PDF into one section per top-level Bookmark/Outline entry.
 */
export function computeSplitGroupsByBookmarks(
  totalPages: number,
  outlines: PdfOutlineNode[]
): SplitRangeGroup[] {
  if (totalPages <= 0 || !outlines || outlines.length === 0) return [];

  const starts: Array<{ pageIndex: number; title: string }> = [];
  const seen = new Set<number>();

  for (const node of outlines) {
    if (node.pageIndex === null || node.pageIndex === undefined) continue;
    const clamped = Math.max(0, Math.min(totalPages - 1, node.pageIndex));
    if (seen.has(clamped)) continue;
    seen.add(clamped);
    starts.push({ pageIndex: clamped, title: node.title });
  }

  starts.sort((a, b) => a.pageIndex - b.pageIndex);
  if (starts.length === 0) return [];

  const groups: SplitRangeGroup[] = [];
  if (starts[0].pageIndex > 0) {
    const lead: number[] = [];
    for (let i = 0; i < starts[0].pageIndex; i++) lead.push(i);
    groups.push({ label: "Front_Matter", indices: lead });
  }

  for (let s = 0; s < starts.length; s++) {
    const start = starts[s].pageIndex;
    const end = s + 1 < starts.length ? starts[s + 1].pageIndex : totalPages;
    if (end <= start) continue;
    const indices: number[] = [];
    for (let i = start; i < end; i++) indices.push(i);
    groups.push({
      label: safeBookmarkLabel(starts[s].title, `Section_${s + 1}`),
      indices,
    });
  }

  return groups;
}
