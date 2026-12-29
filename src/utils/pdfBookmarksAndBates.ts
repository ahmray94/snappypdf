import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRef,
  StandardFonts,
  rgb,
} from "pdf-lib";
import { BatesNumberConfig, PdfOutlineNode } from "../types/document";

function hexToRgbTuple(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || "#1e293b").replace("#", "").trim();
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16) / 255,
      g: parseInt(clean.slice(2, 4), 16) / 255,
      b: parseInt(clean.slice(4, 6), 16) / 255,
    };
  }
  return { r: 0.12, g: 0.16, b: 0.23 };
}

function sanitizeWinAnsi(text: string): string {
  return text
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2013|\u2014/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

export function formatBatesNumber(cfg: BatesNumberConfig, pageIndex0Based: number): string {
  const offset = cfg.skipFirstPage ? pageIndex0Based - 1 : pageIndex0Based;
  const num = Math.max(0, cfg.startNumber + offset);
  const digits = Math.max(1, Math.min(10, Math.round(cfg.digits || 5)));
  const padded = String(num).padStart(digits, "0");
  return `${cfg.prefix || ""}${padded}${cfg.suffix || ""}`;
}

export async function drawBatesNumberOnPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  pageIndex: number,
  cfg: BatesNumberConfig,
  fontCache: Map<string, PDFFont>
): Promise<void> {
  if (!cfg.enabled) return;
  if (cfg.skipFirstPage && pageIndex === 0) return;

  let font = fontCache.get("Courier-B");
  if (!font) {
    font = await pdfDoc.embedFont(StandardFonts.CourierBold);
    fontCache.set("Courier-B", font);
  }

  const label = sanitizeWinAnsi(formatBatesNumber(cfg, pageIndex));
  const size = Math.max(7, Math.min(24, cfg.fontSize || 10));
  const { width, height } = page.getSize();
  const textW = font.widthOfTextAtSize(label, size);
  const marginX = 32;
  const marginY = 18;

  let x = width - marginX - textW;
  if (cfg.position === "bottom-left") x = marginX;
  else if (cfg.position === "bottom-center" || cfg.position === "top-center") {
    x = (width - textW) / 2;
  }
  const y = cfg.position.startsWith("top") ? height - marginY - size : marginY;

  const { r, g, b } = hexToRgbTuple(cfg.color);
  page.drawText(label, {
    x,
    y,
    size,
    font,
    color: rgb(r, g, b),
    opacity: 0.95,
  });
}

function utf16BeHex(str: string): PDFHexString {
  // PDF UTF-16BE string with BOM (FEFF) supports full Unicode bookmark titles
  let hex = "FEFF";
  for (let i = 0; i < str.length; i++) {
    hex += str.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  }
  return PDFHexString.of(hex);
}

/**
 * Writes a standard ISO 32000 PDF /Outlines tree into `pdfDoc.catalog` so bookmarks
 * appear natively in Adobe Acrobat, Chrome, Edge, macOS Preview, and SnappyPDF.
 */
export function embedPdfOutlines(pdfDoc: PDFDocument, nodes: PdfOutlineNode[]): void {
  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();

  if (!nodes || nodes.length === 0) {
    pdfDoc.catalog.delete(PDFName.of("Outlines"));
    return;
  }

  const outlinesDict = context.obj({
    Type: PDFName.of("Outlines"),
  });
  const outlinesRef = context.register(outlinesDict);

  function buildLevel(
    items: PdfOutlineNode[],
    parentRef: PDFRef
  ): { first: PDFRef; last: PDFRef; totalVisible: number } | null {
    if (!items.length) return null;

    const refs: PDFRef[] = [];
    const dicts: PDFDict[] = [];
    let totalVisible = 0;

    for (const item of items) {
      const d = context.obj({
        Title: utf16BeHex(item.title || "Untitled Bookmark"),
        Parent: parentRef,
      });
      if (item.pageIndex !== null && item.pageIndex >= 0 && item.pageIndex < pages.length) {
        const destArr = PDFArray.withContext(context);
        destArr.push(pages[item.pageIndex].ref);
        destArr.push(PDFName.of("Fit"));
        d.set(PDFName.of("Dest"), destArr);
      }
      const r = context.register(d);
      refs.push(r);
      dicts.push(d);
      totalVisible += 1;

      if (item.items && item.items.length > 0) {
        const childInfo = buildLevel(item.items, r);
        if (childInfo) {
          d.set(PDFName.of("First"), childInfo.first);
          d.set(PDFName.of("Last"), childInfo.last);
          d.set(PDFName.of("Count"), PDFNumber.of(childInfo.totalVisible));
          totalVisible += childInfo.totalVisible;
        }
      }
    }

    for (let i = 0; i < dicts.length; i++) {
      if (i > 0) dicts[i].set(PDFName.of("Prev"), refs[i - 1]);
      if (i < dicts.length - 1) dicts[i].set(PDFName.of("Next"), refs[i + 1]);
    }

    return { first: refs[0], last: refs[refs.length - 1], totalVisible };
  }

  const rootLevel = buildLevel(nodes, outlinesRef);
  if (rootLevel) {
    outlinesDict.set(PDFName.of("First"), rootLevel.first);
    outlinesDict.set(PDFName.of("Last"), rootLevel.last);
    outlinesDict.set(PDFName.of("Count"), PDFNumber.of(rootLevel.totalVisible));
    pdfDoc.catalog.set(PDFName.of("Outlines"), outlinesRef);
    pdfDoc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
  }
}

interface FlatTocRow {
  title: string;
  pageNumber: number; // 1-based after TOC page insertion
  depth: number;
}

function flattenOutlineForToc(nodes: PdfOutlineNode[], depth = 0, pageShift = 1): FlatTocRow[] {
  const rows: FlatTocRow[] = [];
  for (const n of nodes) {
    rows.push({
      title: n.title || "Untitled",
      pageNumber: (n.pageIndex ?? 0) + 1 + pageShift,
      depth,
    });
    if (n.items && n.items.length > 0) {
      rows.push(...flattenOutlineForToc(n.items, depth + 1, pageShift));
    }
  }
  return rows;
}

export function shiftOutlinePageIndices(nodes: PdfOutlineNode[], delta: number): PdfOutlineNode[] {
  return nodes.map((n) => ({
    title: n.title,
    pageIndex: n.pageIndex !== null ? Math.max(0, n.pageIndex + delta) : null,
    items: shiftOutlinePageIndices(n.items || [], delta),
  }));
}

/**
 * Creates a standalone Table of Contents PDF page (1+ pages if many bookmarks)
 * that can be prepended to a document or merged packet.
 */
export async function createTableOfContentsPdfBytes(
  nodes: PdfOutlineNode[],
  documentTitle = "Table of Contents"
): Promise<{ tocBytes: Uint8Array; tocPageCount: number }> {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  const pageW = 612;
  const pageH = 792;
  const marginX = 56;
  const marginTop = 64;
  const marginBottom = 56;
  const lineH = 22;

  // Estimate TOC page count first so listed page numbers account for multi-page TOCs
  const maxFirstPageRows = Math.floor((pageH - marginTop - 44 - marginBottom) / lineH);
  const maxNextPageRows = Math.floor((pageH - marginTop - marginBottom) / lineH);
  const rawFlat = flattenOutlineForToc(nodes, 0, 0);
  const tocPageCount =
    rawFlat.length <= maxFirstPageRows
      ? 1
      : 1 + Math.ceil((rawFlat.length - maxFirstPageRows) / Math.max(1, maxNextPageRows));

  const rows = flattenOutlineForToc(nodes, 0, tocPageCount);

  let page = doc.addPage([pageW, pageH]);
  let y = pageH - marginTop;

  page.drawText(sanitizeWinAnsi(documentTitle || "Table of Contents"), {
    x: marginX,
    y,
    size: 20,
    font: bold,
    color: rgb(0.08, 0.11, 0.18),
  });
  y -= 14;
  page.drawLine({
    start: { x: marginX, y },
    end: { x: pageW - marginX, y },
    thickness: 1.2,
    color: rgb(0.82, 0.85, 0.9),
  });
  y -= 28;

  for (const row of rows) {
    if (y < marginBottom) {
      page = doc.addPage([pageW, pageH]);
      y = pageH - marginTop;
    }

    const indent = Math.min(4, row.depth) * 18;
    const font = row.depth === 0 ? bold : regular;
    const size = row.depth === 0 ? 11.5 : 10.5;
    const pageStr = String(row.pageNumber);
    const numW = regular.widthOfTextAtSize(pageStr, size);
    const maxTitleW = pageW - marginX * 2 - indent - numW - 24;

    let label = sanitizeWinAnsi(row.title);
    while (label.length > 4 && font.widthOfTextAtSize(label, size) > maxTitleW) {
      label = label.slice(0, -2) + "...";
    }

    const startX = marginX + indent;
    page.drawText(label, {
      x: startX,
      y,
      size,
      font,
      color: rgb(0.12, 0.15, 0.22),
    });

    // Subtle dot leaders between title and page number
    const titleW = font.widthOfTextAtSize(label, size);
    const dotsStart = startX + titleW + 8;
    const dotsEnd = pageW - marginX - numW - 10;
    if (dotsEnd - dotsStart > 12) {
      const dotW = regular.widthOfTextAtSize(". ", 9);
      const count = Math.floor((dotsEnd - dotsStart) / Math.max(1, dotW));
      if (count > 0) {
        page.drawText(". ".repeat(count), {
          x: dotsStart,
          y,
          size: 9,
          font: regular,
          color: rgb(0.65, 0.69, 0.75),
        });
      }
    }

    page.drawText(pageStr, {
      x: pageW - marginX - numW,
      y,
      size,
      font: regular,
      color: rgb(0.25, 0.3, 0.38),
    });

    y -= lineH;
  }

  return { tocBytes: await doc.save(), tocPageCount: doc.getPageCount() };
}
