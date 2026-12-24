import UTIF, { IFD } from "utif";
import { PDFDocument } from "pdf-lib";

export interface DecodedTiffPage {
  id: string;
  width: number;
  height: number;
  xDpi: number;
  yDpi: number;
  isFaxNonSquare: boolean;
  compressionLabel: string;
  bitsPerSample: number;
  canvas: HTMLCanvasElement; // Raw decoded pixels
}

export interface FaxPageSettings {
  rotation: number; // 0, 90, 180, 270
  deskewDeg: number; // -10 .. +10
  flipH: boolean;
  flipV: boolean;
  fixFaxAspect: boolean;
  invert: boolean;
  despeckle: boolean;
  bwClean: boolean;
  bwThreshold: number; // 0..255
  brightness: number; // 50..150
  contrast: number; // 50..150
  grayscale: boolean;
}

export const DEFAULT_FAX_SETTINGS: FaxPageSettings = {
  rotation: 0,
  deskewDeg: 0,
  flipH: false,
  flipV: false,
  fixFaxAspect: true,
  invert: false,
  despeckle: false,
  bwClean: false,
  bwThreshold: 165,
  brightness: 100,
  contrast: 100,
  grayscale: false,
};

function parseRationalDpi(tag: unknown): number {
  if (!Array.isArray(tag) || tag.length === 0) return 200;
  if (tag.length >= 2 && typeof tag[0] === "number" && typeof tag[1] === "number" && tag[1] !== 0) {
    return tag[0] / tag[1];
  }
  if (typeof tag[0] === "number" && tag[0] > 0) return tag[0];
  return 200;
}

function compressionName(code?: number): string {
  switch (code) {
    case 1:
      return "Uncompressed";
    case 2:
      return "CCITT RLE";
    case 3:
      return "CCITT G3 Fax";
    case 4:
      return "CCITT G4 Fax";
    case 5:
      return "LZW";
    case 6:
    case 7:
      return "JPEG";
    case 8:
    case 32946:
      return "Deflate";
    case 32773:
      return "PackBits";
    default:
      return "TIFF";
  }
}

export function decodeTiffBytes(bytes: Uint8Array): DecodedTiffPage[] {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const ifds: IFD[] = UTIF.decode(buf);
  const pages: DecodedTiffPage[] = [];

  for (let i = 0; i < ifds.length; i++) {
    const ifd = ifds[i];
    try {
      UTIF.decodeImage(buf, ifd);
      const rgba = UTIF.toRGBA8(ifd);
      const w = ifd.width;
      const h = ifd.height;
      if (!w || !h) continue;

      const xDpi = parseRationalDpi(ifd.t282);
      const yDpi = parseRationalDpi(ifd.t283);
      const ratio = xDpi / Math.max(yDpi, 1);
      const isFaxNonSquare = ratio > 1.35 || ratio < 0.74;

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      const clamped = new Uint8ClampedArray(rgba.length);
      clamped.set(rgba);
      const imgData = new ImageData(clamped, w, h);
      ctx.putImageData(imgData, 0, 0);

      pages.push({
        id: `tif-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        width: w,
        height: h,
        xDpi: Math.round(xDpi),
        yDpi: Math.round(yDpi),
        isFaxNonSquare,
        compressionLabel: compressionName(Array.isArray(ifd.t259) ? ifd.t259[0] : undefined),
        bitsPerSample: Array.isArray(ifd.t258) ? ifd.t258[0] : 8,
        canvas,
      });
    } catch {
      // Skip malformed sub-IFDs cleanly
    }
  }

  return pages;
}

export async function imageBytesToTiffPage(bytes: Uint8Array, name: string): Promise<DecodedTiffPage> {
  const ext = name.split(".").pop()?.toLowerCase() || "png";
  const mime =
    ext === "jpg" || ext === "jpeg"
      ? "image/jpeg"
      : ext === "webp"
      ? "image/webp"
      : ext === "bmp"
      ? "image/bmp"
      : "image/png";
  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    return {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      width: img.naturalWidth,
      height: img.naturalHeight,
      xDpi: 200,
      yDpi: 200,
      isFaxNonSquare: false,
      compressionLabel: ext.toUpperCase(),
      bitsPerSample: 8,
      canvas,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function getEffectivePageDims(
  page: DecodedTiffPage,
  settings: FaxPageSettings
): { width: number; height: number } {
  const aspectY = settings.fixFaxAspect && page.isFaxNonSquare ? page.xDpi / Math.max(page.yDpi, 1) : 1;
  const rawW = page.width;
  const rawH = Math.round(page.height * aspectY);
  const swapped = Math.abs(settings.rotation) % 180 === 90;
  return swapped ? { width: rawH, height: rawW } : { width: rawW, height: rawH };
}

/**
 * Renders a decoded TIFF/Fax page with IrfanView-style fax filters:
 * Fax aspect ratio correction, rotation, deskew, flip, invert, despeckle, B&W threshold, brightness/contrast.
 */
export function renderFaxPageToCanvas(
  page: DecodedTiffPage,
  settings: FaxPageSettings,
  outCanvas: HTMLCanvasElement,
  targetW?: number,
  targetH?: number
): void {
  const eff = getEffectivePageDims(page, settings);
  const w = targetW || eff.width;
  const h = targetH || eff.height;
  outCanvas.width = w;
  outCanvas.height = h;

  const ctx = outCanvas.getContext("2d", { willReadFrequently: true })!;
  ctx.save();
  ctx.fillStyle = settings.invert ? "#000000" : "#ffffff";
  ctx.fillRect(0, 0, w, h);

  const filterParts: string[] = [];
  if (settings.brightness !== 100) filterParts.push(`brightness(${settings.brightness}%)`);
  if (settings.contrast !== 100) filterParts.push(`contrast(${settings.contrast}%)`);
  if (settings.grayscale || settings.bwClean) filterParts.push("grayscale(100%)");
  ctx.filter = filterParts.length ? filterParts.join(" ") : "none";

  ctx.translate(w / 2, h / 2);
  ctx.rotate(((settings.rotation + settings.deskewDeg) * Math.PI) / 180);
  ctx.scale(settings.flipH ? -1 : 1, settings.flipV ? -1 : 1);

  const swapped = Math.abs(settings.rotation) % 180 === 90;
  const drawW = swapped ? h : w;
  const drawH = swapped ? w : h;
  ctx.drawImage(page.canvas, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  // Pixel-level fax operations (Invert, B&W Threshold, Despeckle)
  if (settings.invert || settings.bwClean || settings.despeckle) {
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;

    if (settings.invert) {
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 255 - d[i];
        d[i + 1] = 255 - d[i + 1];
        d[i + 2] = 255 - d[i + 2];
      }
    }

    if (settings.bwClean) {
      const thr = settings.bwThreshold;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const v = lum >= thr ? 255 : 0;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
      }
    }

    // Fast isolated-dot fax despeckle: removes single-pixel salt/pepper dots without blurring text
    if (settings.despeckle && w > 2 && h > 2) {
      const copy = new Uint8ClampedArray(d);
      const stride = w * 4;
      for (let y = 1; y < h - 1; y++) {
        const rowOff = y * stride;
        for (let x = 1; x < w - 1; x++) {
          const idx = rowOff + x * 4;
          const lum = copy[idx];
          const isDark = lum < 128;
          let darkNeighbors = 0;
          if (copy[idx - stride - 4] < 128) darkNeighbors++;
          if (copy[idx - stride] < 128) darkNeighbors++;
          if (copy[idx - stride + 4] < 128) darkNeighbors++;
          if (copy[idx - 4] < 128) darkNeighbors++;
          if (copy[idx + 4] < 128) darkNeighbors++;
          if (copy[idx + stride - 4] < 128) darkNeighbors++;
          if (copy[idx + stride] < 128) darkNeighbors++;
          if (copy[idx + stride + 4] < 128) darkNeighbors++;

          if (isDark && darkNeighbors <= 1) {
            d[idx] = 255;
            d[idx + 1] = 255;
            d[idx + 2] = 255;
          } else if (!isDark && darkNeighbors >= 7) {
            d[idx] = 0;
            d[idx + 1] = 0;
            d[idx + 2] = 0;
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }
}

// Standards-compliant TIFF PackBits RLE compressor (Compression = 32773)
function packBitsEncode(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    // Check for run of identical bytes (min length 3)
    let runLen = 1;
    while (i + runLen < n && runLen < 128 && src[i + runLen] === src[i]) {
      runLen++;
    }
    if (runLen >= 3) {
      out.push((257 - runLen) & 0xff);
      out.push(src[i]);
      i += runLen;
    } else {
      // Literal sequence until a run of 3+ or max 128 bytes
      const litStart = i;
      let litLen = 0;
      while (i < n && litLen < 128) {
        if (i + 2 < n && src[i] === src[i + 1] && src[i] === src[i + 2]) break;
        i++;
        litLen++;
      }
      out.push((litLen - 1) & 0xff);
      for (let k = 0; k < litLen; k++) {
        out.push(src[litStart + k]);
      }
    }
  }
  return new Uint8Array(out);
}

/**
 * Encodes one or more canvases into a standards-compliant Multi-Page TIFF (.tif)
 * using lossless PackBits compression (compatible with IrfanView, Windows Photos, Acrobat, and Fax tools).
 * - mode="color": 24-bit RGB PackBits (preserves color drawings/highlights/stamps)
 * - mode="bw": 1-bit Monochrome Fax PackBits (super compact fax files)
 */
export function encodeMultiPageTiff(
  canvases: HTMLCanvasElement[],
  mode: "color" | "bw" = "color",
  dpi = 200
): Uint8Array {
  interface EncodedPage {
    w: number;
    h: number;
    strip: Uint8Array;
  }

  const encodedPages: EncodedPage[] = canvases.map((canvas) => {
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = ctx.getImageData(0, 0, w, h).data;

    if (mode === "bw") {
      const rowBytes = Math.ceil(w / 8);
      const raw = new Uint8Array(rowBytes * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const off = (y * w + x) * 4;
          const lum = 0.299 * rgba[off] + 0.587 * rgba[off + 1] + 0.114 * rgba[off + 2];
          // PhotometricInterpretation = 0 (WhiteIsZero): black pixel = bit 1
          if (lum < 160) {
            raw[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
          }
        }
      }
      return { w, h, strip: packBitsEncode(raw) };
    }

    // 24-bit RGB
    const raw = new Uint8Array(w * h * 3);
    let dst = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      raw[dst++] = rgba[i];
      raw[dst++] = rgba[i + 1];
      raw[dst++] = rgba[i + 2];
    }
    return { w, h, strip: packBitsEncode(raw) };
  });

  // Compute exact byte size: Header (8) + per page: IFD + Extra values (BPS + XRes + YRes) + Strip bytes
  const entryCount = 13;
  const ifdSize = 2 + entryCount * 12 + 4;
  const extraSize = (mode === "color" ? 6 : 0) + 16; // BitsPerSample(6 for RGB) + XRes(8) + YRes(8)

  let totalSize = 8;
  for (const p of encodedPages) {
    totalSize += ifdSize + extraSize + p.strip.length;
    if (totalSize % 2 === 1) totalSize++;
  }

  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);

  // Little-endian TIFF header ("II", 42, first IFD offset = 8)
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);

  let cursor = 8;

  for (let pIdx = 0; pIdx < encodedPages.length; pIdx++) {
    const p = encodedPages[pIdx];
    const ifdStart = cursor;
    const extraStart = ifdStart + ifdSize;
    const stripStart = extraStart + extraSize;
    let nextPageOffset = stripStart + p.strip.length;
    if (nextPageOffset % 2 === 1) nextPageOffset++;
    const hasNext = pIdx < encodedPages.length - 1;

    let pos = ifdStart;
    view.setUint16(pos, entryCount, true);
    pos += 2;

    const writeEntry = (tag: number, type: number, count: number, valueOrOffset: number) => {
      view.setUint16(pos, tag, true);
      view.setUint16(pos + 2, type, true);
      view.setUint32(pos + 4, count, true);
      if (type === 3 && count === 1) {
        view.setUint16(pos + 8, valueOrOffset, true);
        view.setUint16(pos + 10, 0, true);
      } else {
        view.setUint32(pos + 8, valueOrOffset, true);
      }
      pos += 12;
    };

    const bpsOffset = extraStart;
    const xResOffset = extraStart + (mode === "color" ? 6 : 0);
    const yResOffset = xResOffset + 8;

    // Tags MUST be in ascending numeric order per TIFF 6.0 spec
    writeEntry(254, 4, 1, 2); // NewSubfileType: multi-page bit
    writeEntry(256, 4, 1, p.w); // ImageWidth
    writeEntry(257, 4, 1, p.h); // ImageLength
    if (mode === "color") {
      writeEntry(258, 3, 3, bpsOffset); // BitsPerSample: [8, 8, 8]
    } else {
      writeEntry(258, 3, 1, 1); // BitsPerSample: 1
    }
    writeEntry(259, 3, 1, 32773); // Compression: PackBits
    writeEntry(262, 3, 1, mode === "color" ? 2 : 0); // PhotometricInterpretation: RGB(2) or WhiteIsZero(0)
    writeEntry(273, 4, 1, stripStart); // StripOffsets
    writeEntry(277, 3, 1, mode === "color" ? 3 : 1); // SamplesPerPixel
    writeEntry(278, 4, 1, p.h); // RowsPerStrip
    writeEntry(279, 4, 1, p.strip.length); // StripByteCounts
    writeEntry(282, 5, 1, xResOffset); // XResolution (RATIONAL)
    writeEntry(283, 5, 1, yResOffset); // YResolution (RATIONAL)
    writeEntry(296, 3, 1, 2); // ResolutionUnit: inch

    // Next IFD pointer
    view.setUint32(pos, hasNext ? nextPageOffset : 0, true);

    // Write extra tag values
    if (mode === "color") {
      view.setUint16(bpsOffset, 8, true);
      view.setUint16(bpsOffset + 2, 8, true);
      view.setUint16(bpsOffset + 4, 8, true);
    }
    view.setUint32(xResOffset, dpi, true);
    view.setUint32(xResOffset + 4, 1, true);
    view.setUint32(yResOffset, dpi, true);
    view.setUint32(yResOffset + 4, 1, true);

    // Copy strip data
    out.set(p.strip, stripStart);
    cursor = nextPageOffset;
  }

  return out;
}

export async function canvasesToMultiPagePdfBytes(canvases: HTMLCanvasElement[]): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();

  for (const canvas of canvases) {
    const dataUrl = canvas.toDataURL("image/png");
    const base64 = dataUrl.split(",")[1] || "";
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    const img = await pdfDoc.embedPng(bytes);
    const isLandscape = img.width > img.height;
    const pageW = isLandscape ? 792 : 612;
    const pageH = isLandscape ? 612 : 792;
    const margin = 18;
    const scale = Math.min((pageW - margin * 2) / img.width, (pageH - margin * 2) / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;

    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawImage(img, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([612, 792]);
  }
  return await pdfDoc.save();
}
