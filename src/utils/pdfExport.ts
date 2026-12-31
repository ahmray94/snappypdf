import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFFont,
  PDFName,
  PDFOptionList,
  PDFPage,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  rgb,
  degrees,
  LineCapStyle,
} from "pdf-lib";
import {
  Annotation,
  BatesNumberConfig,
  CustomFormFieldSpec,
  FontFamily,
  OcrLineResult,
  PageNumberConfig,
  PageSpec,
  PdfOutlineNode,
  SheetData,
  WatermarkConfig,
} from "../types/document";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PptxPresentation } from "./pptxIO";
import { canvasToImageBytes, dataUrlToBytes as decodeDataUrlBytes } from "./binaryUtils";
import { sanitizeHtml } from "./htmlSanitize";
import { embedCustomFormFields } from "./pdfFormBuilder";
import { drawBatesNumberOnPage, embedPdfOutlines } from "./pdfBookmarksAndBates";
import {
  WordHeaderFooterConfig,
  getEffectiveHeaderFooterSlots,
  resolveHeaderFooterSlotText,
} from "./docxIO";
import { extractChartSeries } from "./sheetCore";

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return { r, g, b };
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return { r, g, b };
  }
  return { r: 0, g: 0, b: 0 };
}

function pdfColor(hex: string) {
  const { r, g, b } = hexToRgb(hex);
  return rgb(r, g, b);
}

function sanitizeWinAnsi(text: string): string {
  // Standard PDF Type1 fonts support WinAnsi (Latin-1 + common punctuation).
  // Replace unsupported glyphs cleanly so pdf-lib never crashes on save.
  return text
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2013|\u2014/g, "-")
    .replace(/\u2022/g, "*")
    .replace(/\u2026/g, "...")
    .replace(/\t/g, "    ")
    .replace(/[^\x0A\x0D\x20-\x7E\xA0-\xFF]/g, "?");
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; isPng: boolean } {
  return {
    bytes: decodeDataUrlBytes(dataUrl),
    isPng: dataUrl.startsWith("data:image/png"),
  };
}

async function getEmbeddedFont(
  pdfDoc: PDFDocument,
  cache: Map<string, PDFFont>,
  family: FontFamily,
  bold: boolean,
  italic: boolean
): Promise<PDFFont> {
  const key = `${family}-${bold ? "B" : ""}${italic ? "I" : ""}`;
  const cached = cache.get(key);
  if (cached) return cached;

  let std = StandardFonts.Helvetica;
  if (family === "Helvetica") {
    if (bold && italic) std = StandardFonts.HelveticaBoldOblique;
    else if (bold) std = StandardFonts.HelveticaBold;
    else if (italic) std = StandardFonts.HelveticaOblique;
    else std = StandardFonts.Helvetica;
  } else if (family === "Times") {
    if (bold && italic) std = StandardFonts.TimesRomanBoldItalic;
    else if (bold) std = StandardFonts.TimesRomanBold;
    else if (italic) std = StandardFonts.TimesRomanItalic;
    else std = StandardFonts.TimesRoman;
  } else if (family === "Courier") {
    if (bold && italic) std = StandardFonts.CourierBoldOblique;
    else if (bold) std = StandardFonts.CourierBold;
    else if (italic) std = StandardFonts.CourierOblique;
    else std = StandardFonts.Courier;
  }

  const font = await pdfDoc.embedFont(std);
  cache.set(key, font);
  return font;
}

function wrapTextLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safe = sanitizeWinAnsi(text);
  const paragraphs = safe.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push("");
      continue;
    }
    const words = para.split(" ");
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (maxWidth > 10 && font.widthOfTextAtSize(candidate, fontSize) > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

async function drawAnnotationsOnPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  annotations: Annotation[],
  fontCache: Map<string, PDFFont>
) {
  const { width, height } = page.getSize();

  for (const ann of annotations) {
    if (ann.kind === "pen" || ann.kind === "highlighter") {
      if (ann.points.length < 2) continue;
      const color = pdfColor(ann.color);
      const opacity = ann.kind === "highlighter" ? Math.min(ann.opacity, 0.35) : ann.opacity;
      const thickness = Math.max(1, ann.strokeWidth);

      for (let i = 1; i < ann.points.length; i++) {
        const p0 = ann.points[i - 1];
        const p1 = ann.points[i];
        page.drawLine({
          start: { x: p0.x * width, y: (1 - p0.y) * height },
          end: { x: p1.x * width, y: (1 - p1.y) * height },
          thickness,
          color,
          opacity,
          lineCap: LineCapStyle.Round,
        });
      }
    } else if (ann.kind === "whiteout" || ann.kind === "redact") {
      const x = Math.min(ann.x, ann.x + ann.width) * width;
      const w = Math.abs(ann.width) * width;
      const yTop = Math.min(ann.y, ann.y + ann.height) * height;
      const h = Math.abs(ann.height) * height;
      page.drawRectangle({
        x,
        y: height - yTop - h,
        width: w,
        height: h,
        color: ann.kind === "whiteout" ? rgb(1, 1, 1) : rgb(0, 0, 0),
        opacity: 1,
      });
    } else if (ann.kind === "rect") {
      const x = Math.min(ann.x, ann.x + ann.width) * width;
      const w = Math.abs(ann.width) * width;
      const yTop = Math.min(ann.y, ann.y + ann.height) * height;
      const h = Math.abs(ann.height) * height;
      page.drawRectangle({
        x,
        y: height - yTop - h,
        width: w,
        height: h,
        borderColor: pdfColor(ann.color),
        borderWidth: ann.strokeWidth,
        borderOpacity: ann.opacity,
        color: ann.fillColor !== "transparent" ? pdfColor(ann.fillColor) : undefined,
        opacity: ann.fillColor !== "transparent" ? ann.opacity * 0.35 : undefined,
      });
    } else if (ann.kind === "ellipse") {
      const x = Math.min(ann.x, ann.x + ann.width) * width;
      const w = Math.abs(ann.width) * width;
      const yTop = Math.min(ann.y, ann.y + ann.height) * height;
      const h = Math.abs(ann.height) * height;
      page.drawEllipse({
        x: x + w / 2,
        y: height - yTop - h / 2,
        xScale: w / 2,
        yScale: h / 2,
        borderColor: pdfColor(ann.color),
        borderWidth: ann.strokeWidth,
        borderOpacity: ann.opacity,
        color: ann.fillColor !== "transparent" ? pdfColor(ann.fillColor) : undefined,
        opacity: ann.fillColor !== "transparent" ? ann.opacity * 0.35 : undefined,
      });
    } else if (ann.kind === "line" || ann.kind === "arrow") {
      const sx = ann.x * width;
      const sy = (1 - ann.y) * height;
      const ex = (ann.x + ann.width) * width;
      const ey = (1 - (ann.y + ann.height)) * height;
      const color = pdfColor(ann.color);
      page.drawLine({
        start: { x: sx, y: sy },
        end: { x: ex, y: ey },
        thickness: ann.strokeWidth,
        color,
        opacity: ann.opacity,
        lineCap: LineCapStyle.Round,
      });
      if (ann.kind === "arrow") {
        const angle = Math.atan2(ey - sy, ex - sx);
        const headLen = Math.max(10, ann.strokeWidth * 4);
        const a1 = angle + Math.PI * 0.82;
        const a2 = angle - Math.PI * 0.82;
        page.drawLine({
          start: { x: ex, y: ey },
          end: { x: ex + Math.cos(a1) * headLen, y: ey + Math.sin(a1) * headLen },
          thickness: ann.strokeWidth,
          color,
          opacity: ann.opacity,
          lineCap: LineCapStyle.Round,
        });
        page.drawLine({
          start: { x: ex, y: ey },
          end: { x: ex + Math.cos(a2) * headLen, y: ey + Math.sin(a2) * headLen },
          thickness: ann.strokeWidth,
          color,
          opacity: ann.opacity,
          lineCap: LineCapStyle.Round,
        });
      }
    } else if (ann.kind === "text") {
      const font = await getEmbeddedFont(pdfDoc, fontCache, ann.fontFamily, ann.bold, ann.italic);
      const x = ann.x * width;
      const yTop = ann.y * height;
      const boxW = Math.max(40, ann.width * width);
      const boxH = Math.max(ann.fontSize * 1.4, ann.height * height);

      if (ann.backgroundColor && ann.backgroundColor !== "transparent") {
        page.drawRectangle({
          x,
          y: height - yTop - boxH,
          width: boxW,
          height: boxH,
          color: pdfColor(ann.backgroundColor),
          opacity: 1,
        });
      }

      const lines = wrapTextLines(ann.text, font, ann.fontSize, boxW - 6);
      const lineHeight = ann.fontSize * 1.25;
      let cursorY = height - yTop - ann.fontSize * 1.05;
      for (const line of lines) {
        if (line) {
          page.drawText(line, {
            x: x + 3,
            y: cursorY,
            size: ann.fontSize,
            font,
            color: pdfColor(ann.color),
            opacity: ann.opacity,
          });
        }
        cursorY -= lineHeight;
      }
    } else if (ann.kind === "signature" || ann.kind === "imageStamp") {
      try {
        const { bytes, isPng } = dataUrlToBytes(ann.dataUrl);
        const embedded = isPng
          ? await pdfDoc.embedPng(bytes)
          : await pdfDoc.embedJpg(bytes);
        const x = ann.x * width;
        const w = ann.width * width;
        const h = ann.height * height;
        const yTop = ann.y * height;
        page.drawImage(embedded, {
          x,
          y: height - yTop - h,
          width: w,
          height: h,
          opacity: ann.opacity,
        });
      } catch {
        // Skip invalid image bytes cleanly
      }
    } else if (ann.kind === "stickyNote") {
      // Draw crisp colored note pin badge + compact comment callout if text is present
      const pinSize = 16;
      const px = Math.max(4, Math.min(width - pinSize - 4, ann.x * width));
      const pyTop = Math.max(4, Math.min(height - pinSize - 4, ann.y * height));
      const py = height - pyTop - pinSize;
      const pinColor = pdfColor(ann.color || "#f59e0b");

      page.drawRectangle({
        x: px,
        y: py,
        width: pinSize,
        height: pinSize,
        color: pinColor,
        borderColor: rgb(1, 1, 1),
        borderWidth: 1.2,
        opacity: ann.resolved ? 0.6 : 0.96,
      });

      const cleanText = sanitizeWinAnsi((ann.text || "").trim());
      if (cleanText) {
        const font = await getEmbeddedFont(pdfDoc, fontCache, "Helvetica", false, false);
        const fontSize = 8.5;
        const maxBoxW = Math.min(180, width * 0.34);
        const lines = wrapTextLines(cleanText, font, fontSize, maxBoxW - 12).slice(0, 6);
        const lineH = fontSize * 1.28;
        const boxW = Math.max(
          72,
          Math.min(
            maxBoxW,
            Math.max(...lines.map((l) => font.widthOfTextAtSize(l, fontSize))) + 14
          )
        );
        const boxH = Math.max(20, lines.length * lineH + 10);
        let bx = px + pinSize + 4;
        if (bx + boxW > width - 8) bx = Math.max(8, px - boxW - 4);
        const by = Math.max(8, Math.min(height - boxH - 8, py + pinSize - boxH));

        page.drawRectangle({
          x: bx,
          y: by,
          width: boxW,
          height: boxH,
          color: rgb(1, 0.98, 0.88),
          borderColor: pinColor,
          borderWidth: 1,
          opacity: 0.96,
        });

        let cy = by + boxH - 11;
        for (const line of lines) {
          page.drawText(line, {
            x: bx + 6,
            y: cy,
            size: fontSize,
            font,
            color: rgb(0.12, 0.14, 0.18),
          });
          cy -= lineH;
        }
      }
    }
  }
}

export async function createBlankPdfBytes(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]); // US Letter
  return await doc.save();
}

async function drawInvisibleOcrLayer(
  pdfDoc: PDFDocument,
  page: PDFPage,
  ocrLines: OcrLineResult[],
  fontCache: Map<string, PDFFont>
) {
  if (!ocrLines.length) return;
  const font = await getEmbeddedFont(pdfDoc, fontCache, "Helvetica", false, false);
  const { width, height } = page.getSize();

  for (const line of ocrLines) {
    const clean = sanitizeWinAnsi(line.text.trim());
    if (!clean) continue;
    const boxW = Math.max(8, line.width * width);
    const boxH = Math.max(6, line.height * height);
    let size = Math.max(6, Math.min(48, boxH * 0.85));
    const measured = font.widthOfTextAtSize(clean, size);
    if (measured > boxW * 1.15 && measured > 0) {
      size = Math.max(5, size * (boxW / measured));
    }
    page.drawText(clean, {
      x: line.x * width,
      y: height - (line.y + line.height) * height + boxH * 0.12,
      size,
      font,
      color: rgb(0, 0, 0),
      opacity: 0, // Invisible searchable/selectable text layer!
    });
  }
}

function applyFormValuesToPdfDoc(
  doc: PDFDocument,
  formValues: Record<string, string | boolean>,
  flatten: boolean
) {
  const entries = Object.entries(formValues);
  if (entries.length === 0 && !flatten) return;
  try {
    const form = doc.getForm();
    for (const [fieldName, val] of entries) {
      try {
        const field = form.getFieldMaybe(fieldName);
        if (!field) continue;
        if (field instanceof PDFTextField) {
          field.setText(String(val ?? ""));
        } else if (field instanceof PDFCheckBox) {
          if (val === true || val === "true" || val === "Yes" || val === "On") field.check();
          else field.uncheck();
        } else if (field instanceof PDFDropdown) {
          const s = String(val ?? "");
          if (s) field.select(s);
        } else if (field instanceof PDFOptionList) {
          const s = String(val ?? "");
          if (s) field.select(s);
        } else if (field instanceof PDFRadioGroup) {
          const s = String(val ?? "");
          if (s) field.select(s);
        }
      } catch {
        // Ignore individual field mismatches gracefully
      }
    }
    if (flatten) {
      form.flatten();
    }
  } catch {
    // Document has no AcroForm
  }
}

async function drawWatermarkOnPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  wm: WatermarkConfig,
  fontCache: Map<string, PDFFont>
) {
  if (!wm.enabled || !wm.text.trim()) return;
  const font = await getEmbeddedFont(pdfDoc, fontCache, "Helvetica", true, false);
  const { width, height } = page.getSize();
  const clean = sanitizeWinAnsi(wm.text.trim());
  const textW = font.widthOfTextAtSize(clean, wm.fontSize);
  const rad = (wm.angle * Math.PI) / 180;
  // Center the rotated text cleanly on the page
  const cx = width / 2;
  const cy = height / 2;
  const x = cx - (textW / 2) * Math.cos(rad) + (wm.fontSize / 3) * Math.sin(rad);
  const y = cy - (textW / 2) * Math.sin(rad) - (wm.fontSize / 3) * Math.cos(rad);

  page.drawText(clean, {
    x,
    y,
    size: wm.fontSize,
    font,
    color: pdfColor(wm.color),
    opacity: wm.opacity,
    rotate: degrees(wm.angle),
  });
}

async function drawPageNumberOnPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  pageIndex: number,
  totalPages: number,
  cfg: PageNumberConfig,
  fontCache: Map<string, PDFFont>
) {
  if (!cfg.enabled) return;
  if (cfg.skipFirstPage && pageIndex === 0) return;

  const font = await getEmbeddedFont(pdfDoc, fontCache, "Helvetica", false, false);
  const { width, height } = page.getSize();
  const num = pageIndex + cfg.startNumber;
  const total = totalPages + cfg.startNumber - 1;
  const numPart =
    cfg.format === "page-of"
      ? `Page ${num} of ${total}`
      : cfg.format === "page-only"
      ? `Page ${num}`
      : `${num}`;
  const label = sanitizeWinAnsi(cfg.prefix.trim() ? `${cfg.prefix.trim()}  •  ${numPart}` : numPart);
  const textW = font.widthOfTextAtSize(label, cfg.fontSize);
  const marginX = 36;
  const marginY = 22;

  let x = (width - textW) / 2;
  if (cfg.position === "bottom-left") x = marginX;
  else if (cfg.position === "bottom-right" || cfg.position === "top-right") x = width - marginX - textW;

  const y = cfg.position.startsWith("top") ? height - marginY - cfg.fontSize : marginY;

  page.drawText(label, {
    x,
    y,
    size: cfg.fontSize,
    font,
    color: pdfColor(cfg.color),
    opacity: 0.9,
  });
}

export interface BuildPdfOptions {
  /**
   * When true (default), any page containing `redact` annotations is permanently
   * rasterized to destroy underlying text, images, and form widgets, and document
   * metadata (Info + XMP) is scrubbed. Set false for non-destructive session checkpoints.
   */
  permanentRedaction?: boolean;
  /** Explicitly scrub document metadata (Title, Author, Subject, Keywords, XMP) even without redactions. */
  sanitizeMetadata?: boolean;
  /** DPI used when permanently burning in redactions (default: 250). */
  redactionDpi?: number;
  /** Already-unlocked pdf.js proxies by sourceId so password-protected PDFs save cleanly without stream corruption. */
  unlockedProxies?: Map<string, PDFDocumentProxy>;
  /** Sequential Bates numbering overlay configuration. */
  batesNumbers?: BatesNumberConfig;
  /** Newly designed AcroForm fields to embed as real fillable PDF form controls. */
  customFormFields?: CustomFormFieldSpec[];
  /** Custom or edited PDF outlines/bookmarks to write into /Outlines (when outlinesModified is true). */
  outlines?: PdfOutlineNode[];
  outlinesModified?: boolean;
  /** Optional custom page renderer (used in automated tests or headless environments). */
  renderRedactedPageToPng?: (
    pdfBytes: Uint8Array,
    pageIndex: number,
    dpi: number
  ) => Promise<{ pngBytes: Uint8Array; widthPt: number; heightPt: number }>;
}

/**
 * Strips document metadata (Info fields, XMP /Metadata stream, /PieceInfo)
 * so author names, edit history, and hidden application metadata cannot leak.
 */
export function sanitizePdfMetadata(doc: PDFDocument): void {
  try {
    doc.setTitle("");
    doc.setAuthor("");
    doc.setSubject("");
    doc.setKeywords([]);
    doc.setCreator("");
    doc.setProducer("");
  } catch {
    // Ignore if Info dictionary cannot be updated
  }
  try {
    doc.catalog.delete(PDFName.of("Metadata"));
    doc.catalog.delete(PDFName.of("PieceInfo"));
    doc.catalog.delete(PDFName.of("SpiderInfo"));
    for (const page of doc.getPages()) {
      page.node.delete(PDFName.of("Metadata"));
      page.node.delete(PDFName.of("PieceInfo"));
    }
  } catch {
    // Ignore catalog cleanup edge cases
  }
}

export async function sanitizePdfBytesMetadata(pdfBytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  sanitizePdfMetadata(doc);
  return await doc.save();
}

function getRedactionBoxes(pageAnns?: Annotation[]): Array<{ x: number; y: number; w: number; h: number }> {
  if (!pageAnns) return [];
  const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const ann of pageAnns) {
    if (ann.kind === "redact") {
      boxes.push({
        x: Math.min(ann.x, ann.x + ann.width),
        y: Math.min(ann.y, ann.y + ann.height),
        w: Math.abs(ann.width),
        h: Math.abs(ann.height),
      });
    }
  }
  return boxes;
}

function filterOcrLinesOutsideRedactions(
  ocrLines: OcrLineResult[] | undefined,
  redactBoxes: Array<{ x: number; y: number; w: number; h: number }>
): OcrLineResult[] {
  if (!ocrLines || ocrLines.length === 0) return [];
  if (redactBoxes.length === 0) return ocrLines;
  const pad = 0.002;
  return ocrLines.filter((line) => {
    const lx1 = line.x;
    const ly1 = line.y;
    const lx2 = line.x + line.width;
    const ly2 = line.y + line.height;
    for (const b of redactBoxes) {
      const bx1 = b.x - pad;
      const by1 = b.y - pad;
      const bx2 = b.x + b.w + pad;
      const by2 = b.y + b.h + pad;
      const overlaps = lx1 < bx2 && lx2 > bx1 && ly1 < by2 && ly2 > by1;
      if (overlaps) return false;
    }
    return true;
  });
}

async function applyPermanentRedactionsToPdf(
  intermediateBytes: Uint8Array,
  pageSpecs: PageSpec[],
  redactedPageIndices: Set<number>,
  ocrLayersByPageId: Record<string, OcrLineResult[]>,
  annsByPage: Map<string, Annotation[]>,
  dpi: number,
  customRenderer?: BuildPdfOptions["renderRedactedPageToPng"]
): Promise<Uint8Array> {
  const srcDoc = await PDFDocument.load(intermediateBytes, { ignoreEncryption: true });
  const finalDoc = await PDFDocument.create();
  const fontCache = new Map<string, PDFFont>();

  let pdfjsProxy: Awaited<ReturnType<(typeof import("./pdfjsInit"))["pdfjsLib"]["getDocument"]>["promise"]> | null =
    null;

  try {
    if (!customRenderer) {
      const { pdfjsLib } = await import("./pdfjsInit");
      pdfjsProxy = await pdfjsLib.getDocument({ data: intermediateBytes.slice() }).promise;
    }

    const renderScale = dpi / 72;

    for (let i = 0; i < pageSpecs.length; i++) {
      if (!redactedPageIndices.has(i)) {
        const [copied] = await finalDoc.copyPages(srcDoc, [i]);
        finalDoc.addPage(copied);
        continue;
      }

      let pngBytes: Uint8Array;
      let widthPt: number;
      let heightPt: number;

      if (customRenderer) {
        const res = await customRenderer(intermediateBytes, i, dpi);
        pngBytes = res.pngBytes;
        widthPt = res.widthPt;
        heightPt = res.heightPt;
      } else {
        const pdfPage = await pdfjsProxy!.getPage(i + 1);
        const baseVp = pdfPage.getViewport({ scale: 1 });
        const vp = pdfPage.getViewport({ scale: renderScale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        try {
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Canvas 2D context unavailable for permanent redaction");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
          pngBytes = await canvasToImageBytes(canvas, "image/png");
          widthPt = baseVp.width;
          heightPt = baseVp.height;
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      }

      const embeddedPng = await finalDoc.embedPng(pngBytes);
      const cleanPage = finalDoc.addPage([widthPt, heightPt]);
      cleanPage.drawImage(embeddedPng, {
        x: 0,
        y: 0,
        width: widthPt,
        height: heightPt,
      });

      // Re-attach only OCR lines that do NOT overlap any redaction box
      const spec = pageSpecs[i];
      const safeOcr = filterOcrLinesOutsideRedactions(
        ocrLayersByPageId[spec.id],
        getRedactionBoxes(annsByPage.get(spec.id))
      );
      if (safeOcr.length > 0) {
        await drawInvisibleOcrLayer(finalDoc, cleanPage, safeOcr, fontCache);
      }
    }
  } finally {
    if (pdfjsProxy) {
      await pdfjsProxy.destroy().catch(() => {});
    }
  }

  if (finalDoc.getPageCount() === 0) {
    finalDoc.addPage([612, 792]);
  }

  sanitizePdfMetadata(finalDoc);
  return await finalDoc.save();
}

export async function buildEditedPdfBytes(
  sources: Map<string, Uint8Array>,
  pageSpecs: PageSpec[],
  annotations: Annotation[],
  formValues: Record<string, string | boolean> = {},
  flattenForms = false,
  ocrLayersByPageId: Record<string, OcrLineResult[]> = {},
  watermark?: WatermarkConfig,
  pageNumbers?: PageNumberConfig,
  options: BuildPdfOptions = {}
): Promise<Uint8Array> {
  const fontCache = new Map<string, PDFFont>();
  const mainBytes = sources.get("main");
  const totalPages = pageSpecs.length;
  const annsByPage = new Map<string, Annotation[]>();
  for (const ann of annotations) {
    const list = annsByPage.get(ann.pageId);
    if (list) list.push(ann);
    else annsByPage.set(ann.pageId, [ann]);
  }

  const permanentRedaction = options.permanentRedaction !== false;
  const redactedPageIndices = new Set<number>();
  if (permanentRedaction) {
    for (let i = 0; i < pageSpecs.length; i++) {
      const pageAnns = annsByPage.get(pageSpecs[i].id);
      if (pageAnns && pageAnns.some((a) => a.kind === "redact")) {
        redactedPageIndices.add(i);
      }
    }
  }
  const hasPermanentRedactions = redactedPageIndices.size > 0;
  const effectiveFlattenForms = flattenForms || hasPermanentRedactions;

  // Fast path: if all pages come from "main" in original order and we want to keep editable AcroForms intact
  const isUnmodifiedMainOrder =
    mainBytes !== undefined &&
    !effectiveFlattenForms &&
    pageSpecs.length > 0 &&
    pageSpecs.every((s, idx) => s.sourceId === "main" && s.sourcePageIndex === idx);

  if (isUnmodifiedMainOrder && mainBytes) {
    const doc = await PDFDocument.load(mainBytes, { ignoreEncryption: true });
    if (!doc.isEncrypted && doc.getPageCount() === pageSpecs.length) {
      applyFormValuesToPdfDoc(doc, formValues, false);
      const pdfPages = doc.getPages();
      for (let i = 0; i < pageSpecs.length; i++) {
        const spec = pageSpecs[i];
        const page = pdfPages[i];
        if (spec.rotation % 360 !== 0) {
          const existingAngle = page.getRotation().angle;
          page.setRotation(degrees((existingAngle + spec.rotation) % 360));
        }
        const ocrLines = ocrLayersByPageId[spec.id];
        if (ocrLines && ocrLines.length > 0) {
          await drawInvisibleOcrLayer(doc, page, ocrLines, fontCache);
        }
        if (watermark?.enabled) {
          await drawWatermarkOnPage(doc, page, watermark, fontCache);
        }
        if (pageNumbers?.enabled) {
          await drawPageNumberOnPage(doc, page, i, totalPages, pageNumbers, fontCache);
        }
        if (options.batesNumbers?.enabled) {
          await drawBatesNumberOnPage(doc, page, i, options.batesNumbers, fontCache);
        }
        const pageAnns = annsByPage.get(spec.id);
        if (pageAnns && pageAnns.length > 0) {
          await drawAnnotationsOnPage(doc, page, pageAnns, fontCache);
        }
      }
      if (options.customFormFields && options.customFormFields.length > 0) {
        await embedCustomFormFields(doc, pageSpecs, options.customFormFields);
      }
      if (options.outlinesModified && options.outlines) {
        embedPdfOutlines(doc, options.outlines);
      }
      if (options.sanitizeMetadata) {
        sanitizePdfMetadata(doc);
      }
      return await doc.save();
    }
  }

  const outDoc = await PDFDocument.create();
  const loadedSources = new Map<string, PDFDocument>();
  const encryptedSourceIds = new Set<string>();

  for (const [id, bytes] of sources.entries()) {
    const loaded = await PDFDocument.load(bytes, { ignoreEncryption: true });
    if (loaded.isEncrypted) {
      if (!options.unlockedProxies?.get(id)) {
        throw new Error(
          "This PDF is encrypted and must be unlocked before saving edits so content streams are not corrupted."
        );
      }
      encryptedSourceIds.add(id);
      continue;
    }
    if (id === "main" && (Object.keys(formValues).length > 0 || effectiveFlattenForms)) {
      applyFormValuesToPdfDoc(loaded, formValues, true);
    }
    loadedSources.set(id, loaded);
  }

  for (let i = 0; i < pageSpecs.length; i++) {
    const spec = pageSpecs[i];
    let page: PDFPage;
    if (spec.sourceId === "blank" || spec.sourcePageIndex < 0) {
      page = outDoc.addPage([spec.width || 612, spec.height || 792]);
    } else if (encryptedSourceIds.has(spec.sourceId)) {
      const proxy = options.unlockedProxies!.get(spec.sourceId)!;
      const pdfPage = await proxy.getPage(spec.sourcePageIndex + 1);
      const baseVp = pdfPage.getViewport({ scale: 1 });
      const vp = pdfPage.getViewport({ scale: 200 / 72 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      let pngBytes: Uint8Array;
      try {
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas 2D context unavailable while saving unlocked PDF");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
        pngBytes = await canvasToImageBytes(canvas, "image/png");
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
      const embedded = await outDoc.embedPng(pngBytes);
      page = outDoc.addPage([baseVp.width, baseVp.height]);
      page.drawImage(embedded, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
    } else {
      const srcDoc = loadedSources.get(spec.sourceId);
      if (!srcDoc) continue;
      const [copied] = await outDoc.copyPages(srcDoc, [spec.sourcePageIndex]);
      page = outDoc.addPage(copied);
    }

    if (spec.rotation % 360 !== 0) {
      const existingAngle = page.getRotation().angle;
      page.setRotation(degrees((existingAngle + spec.rotation) % 360));
    }

    // Defer OCR drawing on redacted pages until after destructive rasterization
    if (!redactedPageIndices.has(i)) {
      const ocrLines = ocrLayersByPageId[spec.id];
      if (ocrLines && ocrLines.length > 0) {
        await drawInvisibleOcrLayer(outDoc, page, ocrLines, fontCache);
      }
    }

    if (watermark?.enabled) {
      await drawWatermarkOnPage(outDoc, page, watermark, fontCache);
    }

    if (pageNumbers?.enabled) {
      await drawPageNumberOnPage(outDoc, page, i, totalPages, pageNumbers, fontCache);
    }

    if (options.batesNumbers?.enabled) {
      await drawBatesNumberOnPage(outDoc, page, i, options.batesNumbers, fontCache);
    }

    const pageAnns = annsByPage.get(spec.id);
    if (pageAnns && pageAnns.length > 0) {
      await drawAnnotationsOnPage(outDoc, page, pageAnns, fontCache);
    }
  }

  if (outDoc.getPageCount() === 0) {
    outDoc.addPage([612, 792]);
  }

  if (options.customFormFields && options.customFormFields.length > 0 && !hasPermanentRedactions) {
    await embedCustomFormFields(outDoc, pageSpecs, options.customFormFields);
  }

  if (options.outlinesModified && options.outlines) {
    embedPdfOutlines(outDoc, options.outlines);
  }

  if (options.sanitizeMetadata && !hasPermanentRedactions) {
    sanitizePdfMetadata(outDoc);
  }

  const intermediateBytes = await outDoc.save();
  if (!hasPermanentRedactions) {
    return intermediateBytes;
  }

  const redactedBytes = await applyPermanentRedactionsToPdf(
    intermediateBytes,
    pageSpecs,
    redactedPageIndices,
    ocrLayersByPageId,
    annsByPage,
    options.redactionDpi ?? 250,
    options.renderRedactedPageToPng
  );
  if (
    (options.customFormFields && options.customFormFields.length > 0) ||
    (options.outlinesModified && options.outlines)
  ) {
    const postDoc = await PDFDocument.load(redactedBytes, { ignoreEncryption: true });
    if (options.customFormFields && options.customFormFields.length > 0) {
      await embedCustomFormFields(postDoc, pageSpecs, options.customFormFields);
    }
    if (options.outlinesModified && options.outlines) {
      embedPdfOutlines(postDoc, options.outlines);
    }
    sanitizePdfMetadata(postDoc);
    return await postDoc.save();
  }
  return redactedBytes;
}

export interface ParsedPageRange {
  label: string;
  indices: number[]; // 0-based indices
}

export function parsePageRanges(input: string, totalPages: number): ParsedPageRange[] {
  const parts = input
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const results: ParsedPageRange[] = [];

  for (const part of parts) {
    const dash = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (dash) {
      const a = Math.max(1, Math.min(totalPages, parseInt(dash[1], 10)));
      const b = Math.max(1, Math.min(totalPages, parseInt(dash[2], 10)));
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      const indices: number[] = [];
      for (let p = start; p <= end; p++) indices.push(p - 1);
      results.push({ label: `p${start}-${end}`, indices });
    } else if (/^\d+$/.test(part)) {
      const n = Math.max(1, Math.min(totalPages, parseInt(part, 10)));
      results.push({ label: `p${n}`, indices: [n - 1] });
    }
  }
  return results;
}

export async function compressCanvasesToPdfBytes(
  items: Array<{
    canvas: HTMLCanvasElement;
    pageWidthPt: number;
    pageHeightPt: number;
    ocrLines?: OcrLineResult[];
  }>,
  jpegQuality: number
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontCache = new Map<string, PDFFont>();

  for (const item of items) {
    const bytes = await canvasToImageBytes(item.canvas, "image/jpeg", jpegQuality);
    const img = await pdfDoc.embedJpg(bytes);
    const page = pdfDoc.addPage([item.pageWidthPt, item.pageHeightPt]);
    page.drawImage(img, {
      x: 0,
      y: 0,
      width: item.pageWidthPt,
      height: item.pageHeightPt,
    });
    if (item.ocrLines && item.ocrLines.length > 0) {
      await drawInvisibleOcrLayer(pdfDoc, page, item.ocrLines, fontCache);
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([612, 792]);
  }
  return await pdfDoc.save({ useObjectStreams: true });
}

/**
 * Streaming PDF compression: renders and embeds one page at a time, releasing
 * each canvas immediately so peak RAM stays flat even on 100+ page documents.
 */
export async function streamCompressPdfToBytes(
  pageCount: number,
  renderNextPage: (pageIndex: number) => Promise<{
    canvas: HTMLCanvasElement;
    pageWidthPt: number;
    pageHeightPt: number;
    ocrLines?: OcrLineResult[];
  }>,
  jpegQuality: number
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontCache = new Map<string, PDFFont>();

  for (let i = 0; i < pageCount; i++) {
    const item = await renderNextPage(i);
    try {
      const bytes = await canvasToImageBytes(item.canvas, "image/jpeg", jpegQuality);
      const img = await pdfDoc.embedJpg(bytes);
      const page = pdfDoc.addPage([item.pageWidthPt, item.pageHeightPt]);
      page.drawImage(img, {
        x: 0,
        y: 0,
        width: item.pageWidthPt,
        height: item.pageHeightPt,
      });
      if (item.ocrLines && item.ocrLines.length > 0) {
        await drawInvisibleOcrLayer(pdfDoc, page, item.ocrLines, fontCache);
      }
    } finally {
      item.canvas.width = 0;
      item.canvas.height = 0;
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([612, 792]);
  }
  return await pdfDoc.save({ useObjectStreams: true });
}

export async function canvasesWithOcrToSearchablePdfBytes(
  items: Array<{ canvas: HTMLCanvasElement; ocrLines?: OcrLineResult[] }>
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontCache = new Map<string, PDFFont>();

  for (const item of items) {
    const bytes = await canvasToImageBytes(item.canvas, "image/png");
    const img = await pdfDoc.embedPng(bytes);

    const isLandscape = img.width > img.height;
    const pageW = isLandscape ? 792 : 612;
    const pageH = isLandscape ? 612 : 792;
    const margin = 18;
    const scale = Math.min((pageW - margin * 2) / img.width, (pageH - margin * 2) / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const offsetX = (pageW - drawW) / 2;
    const offsetY = (pageH - drawH) / 2;

    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawImage(img, {
      x: offsetX,
      y: offsetY,
      width: drawW,
      height: drawH,
    });

    if (item.ocrLines && item.ocrLines.length > 0) {
      const font = await getEmbeddedFont(pdfDoc, fontCache, "Helvetica", false, false);
      for (const line of item.ocrLines) {
        const clean = sanitizeWinAnsi(line.text.trim());
        if (!clean) continue;
        const boxW = Math.max(8, line.width * drawW);
        const boxH = Math.max(6, line.height * drawH);
        let size = Math.max(6, Math.min(48, boxH * 0.85));
        const measured = font.widthOfTextAtSize(clean, size);
        if (measured > boxW * 1.15 && measured > 0) {
          size = Math.max(5, size * (boxW / measured));
        }
        page.drawText(clean, {
          x: offsetX + line.x * drawW,
          y: offsetY + drawH - (line.y + line.height) * drawH + boxH * 0.12,
          size,
          font,
          color: rgb(0, 0, 0),
          opacity: 0,
        });
      }
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([612, 792]);
  }
  return await pdfDoc.save();
}

export async function imageCanvasToPdfBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const dataUrl = canvas.toDataURL("image/png");
  const { bytes } = dataUrlToBytes(dataUrl);
  const img = await pdfDoc.embedPng(bytes);

  // Fit inside standard US Letter/A4 orientation cleanly while preserving crisp aspect ratio
  const isLandscape = img.width > img.height;
  const pageW = isLandscape ? 792 : 612;
  const pageH = isLandscape ? 612 : 792;
  const margin = 24;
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

  return await pdfDoc.save();
}

export async function wordHtmlToPdfBytes(
  html: string,
  docTitle: string,
  headerFooter?: WordHeaderFooterConfig
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const hfActive = Boolean(headerFooter?.enabled);
  const pageW = 612;
  const pageH = 792;
  const marginX = 54;
  const marginTop = hfActive ? 72 : 58;
  const marginBottom = hfActive ? 64 : 54;
  const maxW = pageW - marginX * 2;

  let page = pdfDoc.addPage([pageW, pageH]);
  let y = pageH - marginTop;

  const ensureSpace = (needed: number) => {
    if (y - needed < marginBottom) {
      page = pdfDoc.addPage([pageW, pageH]);
      y = pageH - marginTop;
    }
  };

  const container = document.createElement("div");
  container.innerHTML = sanitizeHtml(html);

  const drawBlock = (
    text: string,
    size: number,
    font: PDFFont,
    indent = 0,
    spaceBefore = 0,
    spaceAfter = 8,
    align: "left" | "center" | "right" = "left",
    colorHex?: string
  ) => {
    const clean = sanitizeWinAnsi(text.trim());
    if (!clean) {
      y -= spaceAfter;
      return;
    }
    y -= spaceBefore;
    const lines = wrapTextLines(clean, font, size, maxW - indent);
    const lineH = size * 1.38;
    const drawCol = colorHex ? pdfColor(colorHex) : rgb(0.11, 0.12, 0.15);
    for (const line of lines) {
      ensureSpace(lineH);
      if (line) {
        let x = marginX + indent;
        if (align === "center" || align === "right") {
          const w = font.widthOfTextAtSize(line, size);
          x = align === "center" ? marginX + (maxW - w) / 2 : marginX + maxW - w;
        }
        page.drawText(line, {
          x,
          y: y - size,
          size,
          font,
          color: drawCol,
        });
      }
      y -= lineH;
    }
    y -= spaceAfter;
  };

  const drawImageEl = async (imgEl: HTMLImageElement) => {
    const src = imgEl.getAttribute("src") || "";
    if (!src.startsWith("data:image/")) return;
    try {
      const { bytes, isPng } = dataUrlToBytes(src);
      const embedded = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
      const scale = Math.min(1, maxW / embedded.width, 320 / embedded.height);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      ensureSpace(drawH + 10);
      page.drawImage(embedded, {
        x: marginX,
        y: y - drawH,
        width: drawW,
        height: drawH,
      });
      y -= drawH + 10;
    } catch {
      // Skip unsupported image encoding gracefully
    }
  };

  const getAlign = (el: HTMLElement): "left" | "center" | "right" => {
    const a = (el.style?.textAlign || el.getAttribute("align") || "").toLowerCase();
    if (a === "center") return "center";
    if (a === "right") return "right";
    return "left";
  };

  const walk = async (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent || "";
      if (txt.trim()) drawBlock(txt, 11, regular);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const align = getAlign(el);

    if (tag === "hr") {
      if (el.classList.contains("word-page-break")) {
        page = pdfDoc.addPage([pageW, pageH]);
        y = pageH - marginTop;
      } else {
        ensureSpace(14);
        page.drawLine({
          start: { x: marginX, y: y - 6 },
          end: { x: pageW - marginX, y: y - 6 },
          thickness: 0.7,
          color: rgb(0.8, 0.82, 0.86),
        });
        y -= 14;
      }
      return;
    }

    if (tag === "img") {
      await drawImageEl(el as HTMLImageElement);
      return;
    }

    if (tag === "h1") {
      drawBlock(el.innerText, 20, bold, 0, 8, 10, align);
    } else if (tag === "h2") {
      drawBlock(el.innerText, 16, bold, 0, 6, 8, align);
    } else if (tag === "h3") {
      drawBlock(el.innerText, 13, bold, 0, 4, 6, align);
    } else if (tag === "p" || tag === "div") {
      const imgs = Array.from(el.querySelectorAll("img"));
      if (
        el.children.length > 0 &&
        Array.from(el.children).some((c) =>
          ["P", "DIV", "H1", "H2", "H3", "UL", "OL", "TABLE", "HR", "BLOCKQUOTE"].includes(c.tagName)
        )
      ) {
        for (const child of Array.from(el.childNodes)) {
          await walk(child);
        }
      } else {
        const text = el.innerText.trim();
        if (text) {
          const isBold =
            el.querySelector("strong, b") !== null &&
            text === (el.querySelector("strong, b") as HTMLElement)?.innerText?.trim();
          const isItalic =
            el.querySelector("em, i") !== null &&
            text === (el.querySelector("em, i") as HTMLElement)?.innerText?.trim();
          drawBlock(text, 11, isBold ? bold : isItalic ? italic : regular, 0, 0, 8, align);
        }
        for (const img of imgs) {
          await drawImageEl(img);
        }
      }
    } else if (tag === "ul" || tag === "ol") {
      const items = Array.from(el.children).filter((c) => c.tagName.toLowerCase() === "li");
      items.forEach((li, idx) => {
        const prefix = tag === "ol" ? `${idx + 1}. ` : "* ";
        drawBlock(prefix + (li as HTMLElement).innerText, 11, regular, 16, 0, 4, align);
      });
      y -= 4;
    } else if (tag === "table") {
      const rows = Array.from(el.querySelectorAll("tr"));
      for (let r = 0; r < rows.length; r++) {
        const cells = Array.from(rows[r].querySelectorAll("th, td"));
        if (cells.length === 0) continue;
        const colW = maxW / cells.length;
        const rowH = 22;
        ensureSpace(rowH + 4);
        cells.forEach((cell, c) => {
          const cx = marginX + c * colW;
          page.drawRectangle({
            x: cx,
            y: y - rowH,
            width: colW,
            height: rowH,
            borderColor: rgb(0.78, 0.8, 0.84),
            borderWidth: 0.6,
            color: r === 0 ? rgb(0.94, 0.95, 0.97) : undefined,
          });
          const val = sanitizeWinAnsi((cell as HTMLElement).innerText.trim());
          const clipped =
            val.length > Math.floor(colW / 5.5)
              ? val.slice(0, Math.max(1, Math.floor(colW / 5.5) - 1)) + ".."
              : val;
          page.drawText(clipped, {
            x: cx + 5,
            y: y - 14,
            size: 9.5,
            font: r === 0 ? bold : regular,
            color: rgb(0.12, 0.13, 0.16),
          });
        });
        y -= rowH;
      }
      y -= 10;
    } else if (tag === "blockquote") {
      drawBlock(el.innerText, 11, italic, 20, 4, 8, align);
    } else {
      for (const child of Array.from(el.childNodes)) {
        await walk(child);
      }
    }
  };

  for (const child of Array.from(container.childNodes)) {
    await walk(child);
  }

  // Subtle headers, footers & page numbers
  const pages = pdfDoc.getPages();
  const totalPages = pages.length;
  const hfColor = rgb(0.38, 0.41, 0.46);
  const hfRuleColor = rgb(0.82, 0.84, 0.88);
  const hfSize = 8.5;

  const drawSlotRow = (
    p: PDFPage,
    slots: [string, string, string],
    yPos: number,
    pageNum: number
  ) => {
    const left = sanitizeWinAnsi(resolveHeaderFooterSlotText(slots[0], pageNum, totalPages));
    const center = sanitizeWinAnsi(resolveHeaderFooterSlotText(slots[1], pageNum, totalPages));
    const right = sanitizeWinAnsi(resolveHeaderFooterSlotText(slots[2], pageNum, totalPages));
    if (left) {
      p.drawText(left, { x: marginX, y: yPos, size: hfSize, font: regular, color: hfColor });
    }
    if (center) {
      const cw = regular.widthOfTextAtSize(center, hfSize);
      p.drawText(center, {
        x: marginX + (maxW - cw) / 2,
        y: yPos,
        size: hfSize,
        font: regular,
        color: hfColor,
      });
    }
    if (right) {
      const rw = regular.widthOfTextAtSize(right, hfSize);
      p.drawText(right, {
        x: marginX + maxW - rw,
        y: yPos,
        size: hfSize,
        font: regular,
        color: hfColor,
      });
    }
  };

  if (headerFooter?.enabled) {
    const { header, footer } = getEffectiveHeaderFooterSlots(headerFooter);
    const hasHeader = header.some(Boolean);
    const hasFooter = footer.some(Boolean);
    pages.forEach((p, idx) => {
      if (headerFooter.differentFirstPage && idx === 0) return;
      const pageNum = idx + 1;
      if (hasHeader) {
        drawSlotRow(p, header, pageH - 36, pageNum);
        if (headerFooter.showDividerLine) {
          p.drawLine({
            start: { x: marginX, y: pageH - 46 },
            end: { x: pageW - marginX, y: pageH - 46 },
            thickness: 0.5,
            color: hfRuleColor,
          });
        }
      }
      if (hasFooter) {
        if (headerFooter.showDividerLine) {
          p.drawLine({
            start: { x: marginX, y: 42 },
            end: { x: pageW - marginX, y: 42 },
            thickness: 0.5,
            color: hfRuleColor,
          });
        }
        drawSlotRow(p, footer, 26, pageNum);
      }
    });
  } else {
    pages.forEach((p, idx) => {
      const label = sanitizeWinAnsi(`${docTitle}  |  Page ${idx + 1} of ${totalPages}`);
      p.drawText(label, {
        x: marginX,
        y: 26,
        size: 8.5,
        font: regular,
        color: rgb(0.5, 0.52, 0.56),
      });
    });
  }

  return await pdfDoc.save();
}

export async function plainTextToPdfBytes(
  text: string,
  docTitle: string,
  monospace = false
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(
    monospace ? StandardFonts.Courier : StandardFonts.Helvetica
  );
  const metaFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const pageW = 612;
  const pageH = 792;
  const marginX = 48;
  const marginTop = 52;
  const marginBottom = 46;
  const maxW = pageW - marginX * 2;
  const fontSize = monospace ? 9.5 : 10.5;
  const lineH = fontSize * 1.42;

  let page = pdfDoc.addPage([pageW, pageH]);
  let y = pageH - marginTop;

  const lines = wrapTextLines(text || "", font, fontSize, maxW);
  for (const line of lines) {
    if (y - lineH < marginBottom) {
      page = pdfDoc.addPage([pageW, pageH]);
      y = pageH - marginTop;
    }
    if (line) {
      page.drawText(line, {
        x: marginX,
        y: y - fontSize,
        size: fontSize,
        font,
        color: rgb(0.11, 0.12, 0.15),
      });
    }
    y -= lineH;
  }

  const pages = pdfDoc.getPages();
  pages.forEach((p, idx) => {
    const label = sanitizeWinAnsi(`${docTitle}  |  Page ${idx + 1} of ${pages.length}`);
    p.drawText(label, {
      x: marginX,
      y: 24,
      size: 8.5,
      font: metaFont,
      color: rgb(0.5, 0.52, 0.56),
    });
  });

  return await pdfDoc.save();
}

export async function sheetsToPdfBytes(
  sheets: SheetData[],
  docTitle: string,
  evaluateCell: (sheet: SheetData, r: number, c: number) => string
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const boldItalic = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);

  const pageW = 792; // Landscape Letter for spreadsheets
  const pageH = 612;
  const marginX = 36;
  const marginTop = 52;
  const marginBottom = 40;
  const usableW = pageW - marginX * 2;

  for (const sheet of sheets) {
    // Trim trailing empty rows/cols so exported PDF stays super crisp
    let maxRow = 0;
    let maxCol = 0;
    sheet.rows.forEach((row, rIdx) => {
      row.forEach((cell, cIdx) => {
        if (cell !== undefined && String(cell).trim() !== "") {
          if (rIdx + 1 > maxRow) maxRow = rIdx + 1;
          if (cIdx + 1 > maxCol) maxCol = cIdx + 1;
        }
      });
    });
    maxRow = Math.max(maxRow, 1);
    maxCol = Math.max(maxCol, 1);

    const visibleCols = Math.min(maxCol, 14);
    const rawWidths = Array.from(
      { length: visibleCols },
      (_, c) => sheet.colWidths?.[c] || 112
    );
    const totalRawW = rawWidths.reduce((a, b) => a + b, 0) || 1;
    const colWidths = rawWidths.map((w) => (w / totalRawW) * usableW);
    const colStarts: number[] = [];
    let runningX = marginX;
    for (let c = 0; c < visibleCols; c++) {
      colStarts.push(runningX);
      runningX += colWidths[c];
    }

    const rowH = 20;

    let page = pdfDoc.addPage([pageW, pageH]);
    let y = pageH - marginTop;

    const drawSheetHeader = () => {
      page.drawText(sanitizeWinAnsi(`${docTitle} — ${sheet.name}`), {
        x: marginX,
        y: pageH - 32,
        size: 12,
        font: bold,
        color: rgb(0.12, 0.14, 0.18),
      });
    };
    drawSheetHeader();

    for (let r = 0; r < maxRow; r++) {
      if (y - rowH < marginBottom) {
        page = pdfDoc.addPage([pageW, pageH]);
        y = pageH - marginTop;
        drawSheetHeader();
      }
      for (let c = 0; c < visibleCols; c++) {
        const cx = colStarts[c];
        const colW = colWidths[c];
        const cellStyle = sheet.styles?.[`${r}:${c}`];
        const bgColor = cellStyle?.bg
          ? pdfColor(cellStyle.bg)
          : r === 0
          ? rgb(0.93, 0.94, 0.97)
          : r % 2 === 1
          ? rgb(1, 1, 1)
          : rgb(0.985, 0.988, 0.992);

        page.drawRectangle({
          x: cx,
          y: y - rowH,
          width: colW,
          height: rowH,
          borderColor: rgb(0.82, 0.84, 0.88),
          borderWidth: 0.5,
          color: bgColor,
        });

        const display = sanitizeWinAnsi(evaluateCell(sheet, r, c));
        const maxChars = Math.max(3, Math.floor((colW - 8) / 5.2));
        const clipped = display.length > maxChars ? display.slice(0, maxChars - 1) + "…" : display;
        const isBold = cellStyle?.bold ?? r === 0;
        const isItalic = cellStyle?.italic ?? false;
        const cellFont = isBold && isItalic ? boldItalic : isBold ? bold : isItalic ? italic : regular;
        const textCol = cellStyle?.color ? pdfColor(cellStyle.color) : rgb(0.12, 0.13, 0.16);
        const safeClipped = sanitizeWinAnsi(clipped);
        const textW = cellFont.widthOfTextAtSize(safeClipped, 8.5);
        const defaultAlign =
          display !== "" && !isNaN(Number(display.replace(/[$,%]/g, ""))) ? "right" : "left";
        const align = cellStyle?.align || defaultAlign;
        let tx = cx + 4;
        if (align === "center") tx = cx + Math.max(4, (colW - textW) / 2);
        else if (align === "right") tx = cx + Math.max(4, colW - textW - 4);

        page.drawText(safeClipped, {
          x: tx,
          y: y - 13.5,
          size: 8.5,
          font: cellFont,
          color: textCol,
        });
      }
      y -= rowH;
    }

    // Vector charts embedded beneath sheet data (or on next page if tight)
    if (sheet.charts && sheet.charts.length > 0) {
      const palette = ["#2563eb", "#e11d48", "#16a34a", "#f59e0b", "#7c3aed", "#0891b2"];
      for (const spec of sheet.charts) {
        const series = extractChartSeries(sheet, spec);
        if (series.length === 0) continue;
        const chartH = 175;
        if (y - chartH - 24 < marginBottom) {
          page = pdfDoc.addPage([pageW, pageH]);
          y = pageH - marginTop;
          drawSheetHeader();
        }
        y -= 18;
        const boxX = marginX;
        const boxY = y - chartH;
        const boxW = Math.min(480, usableW);
        page.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxW,
          height: chartH,
          borderColor: rgb(0.82, 0.84, 0.88),
          borderWidth: 0.7,
          color: rgb(0.99, 0.99, 1),
        });
        page.drawText(sanitizeWinAnsi(spec.title), {
          x: boxX + 12,
          y: boxY + chartH - 18,
          size: 10.5,
          font: bold,
          color: rgb(0.1, 0.12, 0.16),
        });

        const plotX = boxX + 34;
        const plotY = boxY + 26;
        const plotW = boxW - 52;
        const plotH = chartH - 58;
        const maxV = Math.max(0, ...series.map((s) => s.value)) || 1;

        if (spec.kind === "line") {
          const stepX = series.length > 1 ? plotW / (series.length - 1) : 0;
          page.drawLine({
            start: { x: plotX, y: plotY },
            end: { x: plotX + plotW, y: plotY },
            thickness: 0.7,
            color: rgb(0.7, 0.73, 0.78),
          });
          for (let i = 0; i < series.length; i++) {
            const px = plotX + (series.length > 1 ? i * stepX : plotW / 2);
            const py = plotY + (Math.max(0, series[i].value) / maxV) * plotH;
            if (i > 0) {
              const prevX = plotX + (i - 1) * stepX;
              const prevY = plotY + (Math.max(0, series[i - 1].value) / maxV) * plotH;
              page.drawLine({
                start: { x: prevX, y: prevY },
                end: { x: px, y: py },
                thickness: 2,
                color: pdfColor("#2563eb"),
              });
            }
            page.drawCircle({ x: px, y: py, size: 3, color: pdfColor("#2563eb") });
            page.drawText(sanitizeWinAnsi(series[i].label.slice(0, 8)), {
              x: px - 12,
              y: boxY + 10,
              size: 7,
              font: regular,
              color: rgb(0.35, 0.38, 0.44),
            });
          }
        } else if (spec.kind === "pie") {
          // Clean horizontal proportional stacked legend bar (Crisp, universally PDF-compatible)
          const pos = series.map((s) => ({ ...s, value: Math.max(0, s.value) }));
          const total = pos.reduce((a, b) => a + b.value, 0) || 1;
          let curX = plotX;
          pos.forEach((pt, i) => {
            const segW = (pt.value / total) * plotW;
            page.drawRectangle({
              x: curX,
              y: plotY + plotH * 0.55,
              width: Math.max(1, segW),
              height: 28,
              color: pdfColor(palette[i % palette.length]),
            });
            curX += segW;
          });
          pos.slice(0, 8).forEach((pt, i) => {
            const col = i % 2;
            const row = Math.floor(i / 2);
            const lx = plotX + col * (plotW / 2);
            const ly = plotY + plotH * 0.35 - row * 14;
            page.drawRectangle({
              x: lx,
              y: ly,
              width: 8,
              height: 8,
              color: pdfColor(palette[i % palette.length]),
            });
            page.drawText(
              sanitizeWinAnsi(`${pt.label.slice(0, 14)} (${Math.round((pt.value / total) * 100)}%)`),
              { x: lx + 12, y: ly + 1, size: 7.5, font: regular, color: rgb(0.2, 0.22, 0.26) }
            );
          });
        } else {
          // Bar chart
          page.drawLine({
            start: { x: plotX, y: plotY },
            end: { x: plotX + plotW, y: plotY },
            thickness: 0.7,
            color: rgb(0.7, 0.73, 0.78),
          });
          const slotW = plotW / series.length;
          const barW = Math.max(8, Math.min(34, slotW * 0.68));
          series.forEach((pt, i) => {
            const bx = plotX + i * slotW + (slotW - barW) / 2;
            const bh = Math.max(2, (Math.max(0, pt.value) / maxV) * plotH);
            page.drawRectangle({
              x: bx,
              y: plotY,
              width: barW,
              height: bh,
              color: pdfColor(palette[i % palette.length]),
            });
            page.drawText(sanitizeWinAnsi(pt.label.slice(0, 8)), {
              x: bx,
              y: boxY + 10,
              size: 7,
              font: regular,
              color: rgb(0.35, 0.38, 0.44),
            });
          });
        }

        y = boxY - 12;
      }
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([pageW, pageH]);
  }

  return await pdfDoc.save();
}

export async function pptxSlidesToPdfBytes(pres: PptxPresentation): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontCache = new Map<string, PDFFont>();

  const pageW = Math.max(360, pres.widthPt);
  const pageH = Math.max(240, pres.heightPt);

  for (const slide of pres.slides) {
    const page = pdfDoc.addPage([pageW, pageH]);

    // Slide background color
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageW,
      height: pageH,
      color: pdfColor(slide.bgColor || "#ffffff"),
    });

    // Slide background image (if present)
    if (slide.bgImageUrl) {
      try {
        const { bytes, isPng } = dataUrlToBytes(slide.bgImageUrl);
        const img = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
        page.drawImage(img, { x: 0, y: 0, width: pageW, height: pageH });
      } catch {
        // fallback to solid background
      }
    }

    for (const el of slide.elements) {
      const ex = el.x * pageW;
      const ew = el.w * pageW;
      const eh = el.h * pageH;
      const eyBottom = pageH - el.y * pageH - eh;

      if (el.kind === "image") {
        try {
          const { bytes, isPng } = dataUrlToBytes(el.dataUrl);
          const img = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
          page.drawImage(img, { x: ex, y: eyBottom, width: ew, height: eh });
        } catch {
          // skip unsupported image format (e.g. webp/gif) cleanly
        }
        continue;
      }

      if (el.kind === "line") {
        const sx = (el.flipH ? el.x + el.w : el.x) * pageW;
        const sy = pageH - (el.flipV ? el.y + el.h : el.y) * pageH;
        const dx = (el.flipH ? el.x : el.x + el.w) * pageW;
        const dy = pageH - (el.flipV ? el.y : el.y + el.h) * pageH;
        const col = pdfColor(el.color);
        const thick = Math.max(1, el.widthPt);
        page.drawLine({
          start: { x: sx, y: sy },
          end: { x: dx, y: dy },
          thickness: thick,
          color: col,
          lineCap: LineCapStyle.Round,
        });
        if (el.hasEndArrow) {
          const angle = Math.atan2(dy - sy, dx - sx);
          const headLen = Math.max(8, thick * 4);
          page.drawLine({
            start: { x: dx, y: dy },
            end: {
              x: dx + Math.cos(angle + Math.PI * 0.82) * headLen,
              y: dy + Math.sin(angle + Math.PI * 0.82) * headLen,
            },
            thickness: thick,
            color: col,
            lineCap: LineCapStyle.Round,
          });
          page.drawLine({
            start: { x: dx, y: dy },
            end: {
              x: dx + Math.cos(angle - Math.PI * 0.82) * headLen,
              y: dy + Math.sin(angle - Math.PI * 0.82) * headLen,
            },
            thickness: thick,
            color: col,
            lineCap: LineCapStyle.Round,
          });
        }
        continue;
      }

      if (el.kind === "table") {
        const rowCount = Math.max(1, el.rows.length);
        const rowH = Math.max(18, eh / rowCount);
        const colWidths = el.colFractions.map((f) => f * ew);
        let curYTop = pageH - el.y * pageH;

        for (let r = 0; r < el.rows.length; r++) {
          let curX = ex;
          for (let c = 0; c < el.rows[r].length; c++) {
            const cell = el.rows[r][c];
            const cw = colWidths[c] || ew / Math.max(1, el.rows[r].length);
            if (!cell.merged) {
              const spanW =
                cell.colSpan && cell.colSpan > 1
                  ? colWidths.slice(c, c + cell.colSpan).reduce((a, b) => a + b, 0) || cw
                  : cw;
              const bg = cell.fillColor
                ? pdfColor(cell.fillColor)
                : r === 0
                ? rgb(0.9, 0.92, 0.95)
                : rgb(1, 1, 1);
              page.drawRectangle({
                x: curX,
                y: curYTop - rowH,
                width: spanW,
                height: rowH,
                color: bg,
                borderColor: rgb(0.78, 0.81, 0.86),
                borderWidth: 0.6,
              });
              const cellText = sanitizeWinAnsi(
                cell.paragraphs
                  .map((p) => p.runs.map((run) => run.text).join(""))
                  .join(" ")
                  .trim()
              );
              if (cellText) {
                const firstRun = cell.paragraphs[0]?.runs[0];
                const font = await getEmbeddedFont(
                  pdfDoc,
                  fontCache,
                  "Helvetica",
                  Boolean(firstRun?.bold || r === 0),
                  Boolean(firstRun?.italic)
                );
                const sz = Math.min(11, firstRun?.fontSizePt || 10);
                const wrapped = wrapTextLines(cellText, font, sz, spanW - 8);
                const line = wrapped[0] || "";
                if (line) {
                  page.drawText(line, {
                    x: curX + 4,
                    y: curYTop - rowH / 2 - sz * 0.35,
                    size: sz,
                    font,
                    color: pdfColor(firstRun?.color || "#111827"),
                  });
                }
              }
            }
            curX += cw;
          }
          curYTop -= rowH;
        }
        continue;
      }

      // Shape / Text box
      if (el.fillColor || (el.borderColor && el.borderWidthPt)) {
        if (el.presetGeom === "ellipse" || el.presetGeom === "oval") {
          page.drawEllipse({
            x: ex + ew / 2,
            y: eyBottom + eh / 2,
            xScale: ew / 2,
            yScale: eh / 2,
            color: el.fillColor ? pdfColor(el.fillColor) : undefined,
            opacity: el.fillOpacity !== undefined ? el.fillOpacity : 1,
            borderColor: el.borderColor ? pdfColor(el.borderColor) : undefined,
            borderWidth: el.borderWidthPt || 0,
          });
        } else {
          page.drawRectangle({
            x: ex,
            y: eyBottom,
            width: ew,
            height: eh,
            color: el.fillColor ? pdfColor(el.fillColor) : undefined,
            opacity: el.fillOpacity !== undefined ? el.fillOpacity : 1,
            borderColor: el.borderColor ? pdfColor(el.borderColor) : undefined,
            borderWidth: el.borderWidthPt || 0,
          });
        }
      }

      // Draw text paragraphs inside the shape
      const padX = 8;
      const padY = 6;
      const innerW = Math.max(20, ew - padX * 2);
      let cursorY = pageH - el.y * pageH - padY;

      for (const p of el.paragraphs) {
        const rawText = p.runs.map((r) => r.text).join("");
        const fullText = p.bullet ? `${p.bullet} ${rawText}` : rawText;
        const firstRun = p.runs.find((r) => r.text.trim()) || p.runs[0];
        const sz = Math.max(7, Math.min(64, firstRun?.fontSizePt || (el.isTitle ? 30 : 14)));
        const font = await getEmbeddedFont(
          pdfDoc,
          fontCache,
          "Helvetica",
          Boolean(firstRun?.bold),
          Boolean(firstRun?.italic)
        );
        const color = pdfColor(firstRun?.color || "#111827");
        const indent = (p.level || 0) * 14;
        const lines = wrapTextLines(fullText, font, sz, Math.max(20, innerW - indent));
        const lineH = sz * 1.26;

        for (const line of lines) {
          if (cursorY - sz < eyBottom - 4) break;
          if (line.trim()) {
            let drawX = ex + padX + indent;
            if (p.align === "center" || p.align === "right") {
              const lw = font.widthOfTextAtSize(line, sz);
              drawX =
                p.align === "center"
                  ? ex + padX + (innerW - lw) / 2
                  : ex + ew - padX - lw;
            }
            page.drawText(line, {
              x: drawX,
              y: cursorY - sz,
              size: sz,
              font,
              color,
            });
          }
          cursorY -= lineH;
        }
        cursorY -= sz * 0.22;
      }
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([pageW, pageH]);
  }
  return await pdfDoc.save();
}
