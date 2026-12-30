import { pdfjsLib } from "./pdfjsInit";
import { PDFDocument } from "pdf-lib";
import { dataUrlToBytes } from "./binaryUtils";

export interface TextDiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

export interface PageCompareResult {
  pageNumber: number; // 1-based
  existsInA: boolean;
  existsInB: boolean;
  changedPercent: number; // 0..100 visual pixel difference percentage
  hasChanges: boolean;
  addedCount: number;
  removedCount: number;
  textDiff: TextDiffLine[];
  previewAUrl: string | null;
  previewBUrl: string | null;
  overlayUrl: string;
}

/**
 * Computes a clean line-by-line diff using LCS (Longest Common Subsequence).
 * Caps very large pages cleanly so performance stays instant on 50+ page packets.
 */
export function diffTextLines(oldLinesRaw: string[], newLinesRaw: string[]): TextDiffLine[] {
  const oldLines = oldLinesRaw.map((l) => l.trim()).filter(Boolean);
  const newLines = newLinesRaw.map((l) => l.trim()).filter(Boolean);

  if (oldLines.length === 0 && newLines.length === 0) return [];
  if (oldLines.length === 0) {
    return newLines.map((text) => ({ kind: "added", text }));
  }
  if (newLines.length === 0) {
    return oldLines.map((text) => ({ kind: "removed", text }));
  }

  // Fallback for unusually huge line counts (>350 lines on one page)
  if (oldLines.length * newLines.length > 120000) {
    const setOld = new Set(oldLines);
    const setNew = new Set(newLines);
    const out: TextDiffLine[] = [];
    for (const l of oldLines) {
      out.push({ kind: setNew.has(l) ? "same" : "removed", text: l });
    }
    for (const l of newLines) {
      if (!setOld.has(l)) out.push({ kind: "added", text: l });
    }
    return out;
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out: TextDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      out.push({ kind: "same", text: oldLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "removed", text: oldLines[i] });
      i++;
    } else {
      out.push({ kind: "added", text: newLines[j] });
      j++;
    }
  }
  while (i < m) {
    out.push({ kind: "removed", text: oldLines[i++] });
  }
  while (j < n) {
    out.push({ kind: "added", text: newLines[j++] });
  }
  return out;
}

async function extractPageLines(
  proxy: pdfjsLib.PDFDocumentProxy,
  pageNumber1Based: number
): Promise<string[]> {
  try {
    const page = await proxy.getPage(pageNumber1Based);
    const content = await page.getTextContent();
    const rows = new Map<number, Array<{ x: number; str: string }>>();
    for (const raw of content.items) {
      const it = raw as { str?: string; transform?: number[] };
      if (!it.str || !it.str.trim() || !it.transform) continue;
      const yBucket = Math.round(it.transform[5] / 4) * 4;
      const list = rows.get(yBucket) || [];
      list.push({ x: it.transform[4], str: it.str });
      rows.set(yBucket, list);
    }
    const sortedYs = Array.from(rows.keys()).sort((a, b) => b - a);
    return sortedYs.map((y) =>
      rows
        .get(y)!
        .sort((a, b) => a.x - b.x)
        .map((r) => r.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
    );
  } catch {
    return [];
  }
}

async function renderPageToCanvas(
  proxy: pdfjsLib.PDFDocumentProxy,
  pageNumber1Based: number,
  targetScale = 1.25
): Promise<HTMLCanvasElement> {
  const page = await proxy.getPage(pageNumber1Based);
  const vp = page.getViewport({ scale: targetScale });
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(vp.width));
  c.height = Math.max(1, Math.round(vp.height));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c;
}

/**
 * Generates a high-clarity visual diff overlay canvas:
 * - Unchanged content: calm muted grayscale reference
 * - Removed (present in A only): vibrant Red
 * - Added (present in B only): vibrant Blue
 */
export function renderPixelDiffOverlay(
  canvasA: HTMLCanvasElement | null,
  canvasB: HTMLCanvasElement | null
): { canvas: HTMLCanvasElement; changedPercent: number } {
  const w = Math.max(canvasA?.width || 0, canvasB?.width || 0, 1);
  const h = Math.max(canvasA?.height || 0, canvasB?.height || 0, 1);

  const readPixels = (src: HTMLCanvasElement | null): Uint8ClampedArray => {
    if (src && src.width === w && src.height === h) {
      return src.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
    }
    const norm = document.createElement("canvas");
    norm.width = w;
    norm.height = h;
    const ctx = norm.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    if (src) ctx.drawImage(src, 0, 0);
    const data = ctx.getImageData(0, 0, w, h).data;
    norm.width = 0;
    norm.height = 0;
    return data;
  };

  const dataA = readPixels(canvasA);
  const dataB = readPixels(canvasB);

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const outCtx = out.getContext("2d")!;
  const outImg = outCtx.createImageData(w, h);
  const d = outImg.data;

  let diffPixels = 0;
  let inkPixels = 0;
  const totalPixels = w * h;

  for (let i = 0; i < dataA.length; i += 4) {
    const lumA = 0.299 * dataA[i] + 0.587 * dataA[i + 1] + 0.114 * dataA[i + 2];
    const lumB = 0.299 * dataB[i] + 0.587 * dataB[i + 1] + 0.114 * dataB[i + 2];

    const dr = Math.abs(dataA[i] - dataB[i]);
    const dg = Math.abs(dataA[i + 1] - dataB[i + 1]);
    const db = Math.abs(dataA[i + 2] - dataB[i + 2]);
    const colorDiff = Math.max(dr, dg, db);

    if (lumA < 245 || lumB < 245) inkPixels++;

    if (colorDiff > 24) {
      diffPixels++;
      if (lumA < lumB - 12) {
        // Darker in Original A -> Removed content -> Vibrant Red
        d[i] = 225;
        d[i + 1] = 29;
        d[i + 2] = 72;
        d[i + 3] = 255;
      } else if (lumB < lumA - 12) {
        // Darker in Revised B -> Added content -> Vibrant Blue
        d[i] = 37;
        d[i + 1] = 99;
        d[i + 2] = 235;
        d[i + 3] = 255;
      } else {
        // Color/tint change -> Vivid Purple
        d[i] = 147;
        d[i + 1] = 51;
        d[i + 2] = 234;
        d[i + 3] = 255;
      }
    } else {
      // Unchanged -> soft faded grayscale reference so Red/Blue pops unmistakably
      const muted = Math.round(255 - (255 - lumB) * 0.35);
      d[i] = muted;
      d[i + 1] = muted;
      d[i + 2] = muted;
      d[i + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);

  const denom = Math.max(inkPixels, Math.round(totalPixels * 0.02), 1);
  const changedPercent = Math.min(100, Number(((diffPixels / denom) * 100).toFixed(2)));
  return { canvas: out, changedPercent };
}

export async function compareTwoPdfBytes(
  bytesA: Uint8Array,
  bytesB: Uint8Array,
  onProgress?: (msg: string) => void
): Promise<PageCompareResult[]> {
  let proxyA: pdfjsLib.PDFDocumentProxy | null = null;
  let proxyB: pdfjsLib.PDFDocumentProxy | null = null;
  const results: PageCompareResult[] = [];

  try {
    onProgress?.("Loading Original PDF...");
    proxyA = await pdfjsLib.getDocument({ data: bytesA.slice() }).promise;
    onProgress?.("Loading Revised PDF...");
    proxyB = await pdfjsLib.getDocument({ data: bytesB.slice() }).promise;

    const maxPages = Math.max(proxyA.numPages, proxyB.numPages);

    for (let p = 1; p <= maxPages; p++) {
      onProgress?.(`Comparing page ${p} of ${maxPages}...`);
      const existsInA = p <= proxyA.numPages;
      const existsInB = p <= proxyB.numPages;

      const [canvasA, canvasB, linesA, linesB] = await Promise.all([
        existsInA ? renderPageToCanvas(proxyA, p, 1.2) : Promise.resolve(null),
        existsInB ? renderPageToCanvas(proxyB, p, 1.2) : Promise.resolve(null),
        existsInA ? extractPageLines(proxyA, p) : Promise.resolve([]),
        existsInB ? extractPageLines(proxyB, p) : Promise.resolve([]),
      ]);

      const { canvas: overlayCanvas, changedPercent } = renderPixelDiffOverlay(canvasA, canvasB);
      const textDiff = diffTextLines(linesA, linesB);
      const addedCount = textDiff.filter((t) => t.kind === "added").length;
      const removedCount = textDiff.filter((t) => t.kind === "removed").length;
      const hasChanges =
        !existsInA || !existsInB || changedPercent >= 0.15 || addedCount > 0 || removedCount > 0;

      const previewAUrl = canvasA ? canvasA.toDataURL("image/jpeg", 0.86) : null;
      const previewBUrl = canvasB ? canvasB.toDataURL("image/jpeg", 0.86) : null;
      const overlayUrl = overlayCanvas.toDataURL("image/jpeg", 0.9);

      // Release intermediate GPU canvas backing stores immediately after encoding each page
      if (canvasA) {
        canvasA.width = 0;
        canvasA.height = 0;
      }
      if (canvasB) {
        canvasB.width = 0;
        canvasB.height = 0;
      }
      overlayCanvas.width = 0;
      overlayCanvas.height = 0;

      results.push({
        pageNumber: p,
        existsInA,
        existsInB,
        changedPercent,
        hasChanges,
        addedCount,
        removedCount,
        textDiff,
        previewAUrl,
        previewBUrl,
        overlayUrl,
      });
    }
  } finally {
    proxyA?.destroy().catch(() => {});
    proxyB?.destroy().catch(() => {});
  }

  return results;
}

export async function buildCompareReportPdfBytes(
  results: PageCompareResult[]
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const r of results) {
    const bytes = dataUrlToBytes(r.overlayUrl);
    const img = await doc.embedJpg(bytes);
    const isLandscape = img.width > img.height;
    const pageW = isLandscape ? 792 : 612;
    const pageH = isLandscape ? 612 : 792;
    const margin = 18;
    const scale = Math.min((pageW - margin * 2) / img.width, (pageH - margin * 2) / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const page = doc.addPage([pageW, pageH]);
    page.drawImage(img, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }
  if (doc.getPageCount() === 0) doc.addPage([612, 792]);
  return await doc.save();
}
