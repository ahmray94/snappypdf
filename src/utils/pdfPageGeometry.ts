import { PDFDocument } from "pdf-lib";
import { parsePageRanges } from "./pdfExport";

export interface CropMargins {
  top: number; // 0..0.45 normalized
  right: number;
  bottom: number;
  left: number;
}

export type PageApplyScope = "current" | "all" | "odd" | "even" | "custom";
export type UniformPaperSize = "letter" | "legal" | "a4";

export const UNIFORM_PAPER_DIMS: Record<
  UniformPaperSize,
  { label: string; width: number; height: number }
> = {
  letter: { label: "Letter (8.5 × 11 in)", width: 612, height: 792 },
  legal: { label: "Legal (8.5 × 14 in)", width: 612, height: 1008 },
  a4: { label: "A4 (210 × 297 mm)", width: 595.28, height: 841.89 },
};

export function resolveScopedPageIndices(
  totalPages: number,
  currentIdx: number,
  scope: PageApplyScope,
  customRange = ""
): number[] {
  if (totalPages <= 0) return [];
  if (scope === "current") {
    return [Math.max(0, Math.min(totalPages - 1, currentIdx))];
  }
  if (scope === "odd") {
    const out: number[] = [];
    for (let i = 0; i < totalPages; i++) {
      if ((i + 1) % 2 === 1) out.push(i);
    }
    return out;
  }
  if (scope === "even") {
    const out: number[] = [];
    for (let i = 0; i < totalPages; i++) {
      if ((i + 1) % 2 === 0) out.push(i);
    }
    return out;
  }
  if (scope === "custom") {
    const groups = parsePageRanges(customRange, totalPages);
    const seen = new Set<number>();
    const out: number[] = [];
    for (const g of groups) {
      for (const idx of g.indices) {
        if (!seen.has(idx)) {
          seen.add(idx);
          out.push(idx);
        }
      }
    }
    return out;
  }
  return Array.from({ length: totalPages }, (_, i) => i);
}

function clampMargin(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(0.45, val));
}

/**
 * Losslessly crops vector PDF pages by adjusting CropBox & MediaBox.
 * Guarantees remaining width and height stay at least 15% of the original page.
 */
export async function cropPdfPagesBytes(
  pdfBytes: Uint8Array,
  margins: CropMargins,
  pageIndices: number[]
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const total = doc.getPageCount();
  const targetSet = new Set(pageIndices.filter((i) => i >= 0 && i < total));

  let top = clampMargin(margins.top);
  let right = clampMargin(margins.right);
  let bottom = clampMargin(margins.bottom);
  let left = clampMargin(margins.left);

  if (left + right > 0.85) {
    const scale = 0.85 / (left + right);
    left *= scale;
    right *= scale;
  }
  if (top + bottom > 0.85) {
    const scale = 0.85 / (top + bottom);
    top *= scale;
    bottom *= scale;
  }

  for (const idx of targetSet) {
    const page = doc.getPage(idx);
    const box = page.getCropBox() || page.getMediaBox();
    const nx = box.x + box.width * left;
    const ny = box.y + box.height * bottom;
    const nw = Math.max(box.width * 0.15, box.width * (1 - left - right));
    const nh = Math.max(box.height * 0.15, box.height * (1 - top - bottom));
    page.setCropBox(nx, ny, nw, nh);
    page.setMediaBox(nx, ny, nw, nh);
  }

  return await doc.save({ useObjectStreams: true });
}

/**
 * Losslessly normalizes mixed-size PDF pages (e.g. merged receipts, scans, A4 + Letter)
 * onto uniform Letter, Legal, or A4 vector pages while optionally preserving orientation.
 */
export async function normalizePdfPageSizesBytes(
  pdfBytes: Uint8Array,
  paperSize: UniformPaperSize,
  preserveOrientation = true
): Promise<Uint8Array> {
  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();
  const basePaper = UNIFORM_PAPER_DIMS[paperSize] || UNIFORM_PAPER_DIMS.letter;
  const srcPages = srcDoc.getPages();
  const pad = 12;

  for (const srcPage of srcPages) {
    const srcSize = srcPage.getSize();
    const srcW = Math.max(1, srcSize.width);
    const srcH = Math.max(1, srcSize.height);
    const isLandscape = preserveOrientation && srcW > srcH * 1.02;
    const tw = isLandscape ? basePaper.height : basePaper.width;
    const th = isLandscape ? basePaper.width : basePaper.height;

    const newPage = outDoc.addPage([tw, th]);
    try {
      const embedded = await outDoc.embedPage(srcPage);
      const fitScale = Math.min((tw - pad * 2) / srcW, (th - pad * 2) / srcH);
      const dw = srcW * fitScale;
      const dh = srcH * fitScale;
      newPage.drawPage(embedded, {
        x: (tw - dw) / 2,
        y: (th - dh) / 2,
        width: dw,
        height: dh,
      });
    } catch {
      // Blank/empty content stream pages stay cleanly as uniform blank pages
    }
  }

  if (outDoc.getPageCount() === 0) {
    outDoc.addPage([basePaper.width, basePaper.height]);
  }
  return await outDoc.save({ useObjectStreams: true });
}

/**
 * Fast horizontal-projection skew detector for scanned PDF pages.
 * Tests angles from -6° to +6° in 0.5° increments and returns the estimated tilt in degrees.
 */
export function estimateCanvasSkewDegrees(canvas: HTMLCanvasElement): number {
  const scale = Math.min(320 / Math.max(1, canvas.width), 480 / Math.max(1, canvas.height), 1);
  const w = Math.max(32, Math.round(canvas.width * scale));
  const h = Math.max(32, Math.round(canvas.height * scale));

  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  let imgData: Uint8ClampedArray;
  try {
    const ctx = tmp.getContext("2d", { willReadFrequently: true });
    if (!ctx) return 0;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(canvas, 0, 0, w, h);
    imgData = ctx.getImageData(0, 0, w, h).data;
  } finally {
    tmp.width = 0;
    tmp.height = 0;
  }

  // Build binary ink coordinate list (sampled sparsely for speed)
  const inkPts: Array<[number, number]> = [];
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 2; y < h - 2; y += 2) {
    for (let x = 2; x < w - 2; x += 2) {
      const idx = (y * w + x) * 4;
      const lum = 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
      if (lum < 170) {
        inkPts.push([x - cx, y - cy]);
      }
    }
  }
  if (inkPts.length < 40) return 0;

  let bestAngle = 0;
  let bestScore = -1;
  const rowCounts = new Int32Array(h);

  for (let deg = -6; deg <= 6.01; deg += 0.5) {
    const rad = (-deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    rowCounts.fill(0);

    for (let i = 0; i < inkPts.length; i++) {
      const [dx, dy] = inkPts[i];
      const ry = Math.round(dx * sin + dy * cos + cy);
      if (ry >= 0 && ry < h) {
        rowCounts[ry]++;
      }
    }

    // Sum of squared row ink densities peaks sharply when text baselines are perfectly horizontal
    let score = 0;
    for (let r = 0; r < h; r++) {
      const c = rowCounts[r];
      score += c * c;
    }
    if (score > bestScore) {
      bestScore = score;
      bestAngle = deg;
    }
  }

  return Number(bestAngle.toFixed(1));
}

/**
 * Renders a deskewed canvas rotated by -angleDeg and optionally whitens dingy scanned paper backgrounds.
 */
export function renderDeskewedCleanedCanvas(
  srcCanvas: HTMLCanvasElement,
  angleDeg: number,
  cleanBackground: boolean
): HTMLCanvasElement {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d", { willReadFrequently: true });
  if (!ctx) return srcCanvas;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((-angleDeg * Math.PI) / 180);
  ctx.drawImage(srcCanvas, -w / 2, -h / 2, w, h);
  ctx.restore();

  if (cleanBackground) {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (lum >= 208) {
        d[i] = 255;
        d[i + 1] = 255;
        d[i + 2] = 255;
      } else if (lum <= 125) {
        const boost = Math.round(lum * 0.78);
        d[i] = Math.min(d[i], boost + 20);
        d[i + 1] = Math.min(d[i + 1], boost + 20);
        d[i + 2] = Math.min(d[i + 2], boost + 20);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  return out;
}
