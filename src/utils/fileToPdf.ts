import { DocKind } from "../types/document";
import { getExtension } from "./tauriBridge";
import {
  DEFAULT_FAX_SETTINGS,
  canvasesToMultiPagePdfBytes,
  decodeTiffBytes,
  getEffectivePageDims,
  imageBytesToTiffPage,
  renderFaxPageToCanvas,
} from "./tiffIO";
import { docxBytesToHtml } from "./docxIO";
import { evaluateAndFormatSheetCell, xlsxBytesToSheets } from "./xlsxIO";
import {
  plainTextToPdfBytes,
  pptxSlidesToPdfBytes,
  sheetsToPdfBytes,
  wordHtmlToPdfBytes,
} from "./pdfExport";
import { decodeTextBytes, markdownToHtml } from "./textIO";
import { parsePptxBytes } from "./pptxIO";

export type DropInsertPosition = "end" | "afterCurrent";

const AUTO_MERGE_KEY = "snappypdf_drop_merge_auto";
const INSERT_POS_KEY = "snappypdf_drop_merge_pos";

/**
 * Sorts files in human-friendly natural numeric order (e.g. 1.pdf, 2.pdf, ..., 10.pdf).
 */
export function naturalSortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );
}

/**
 * Converts any SnappyPDF-supported file into PDF bytes.
 * For PDFs this returns the original bytes directly with zero re-encoding.
 */
export async function convertFileToPdfBytes(
  name: string,
  kind: DocKind,
  bytes: Uint8Array
): Promise<Uint8Array> {
  if (kind === "pdf") return bytes;

  if (kind === "tiff") {
    const pages = decodeTiffBytes(bytes);
    const canvases: HTMLCanvasElement[] = pages.map((p) => {
      const eff = getEffectivePageDims(p, DEFAULT_FAX_SETTINGS);
      const c = document.createElement("canvas");
      renderFaxPageToCanvas(p, DEFAULT_FAX_SETTINGS, c, eff.width, eff.height);
      return c;
    });
    return await canvasesToMultiPagePdfBytes(canvases);
  }

  if (kind === "image") {
    const p = await imageBytesToTiffPage(bytes, name);
    return await canvasesToMultiPagePdfBytes([p.canvas]);
  }

  if (kind === "docx") {
    const html = await docxBytesToHtml(bytes);
    const base = name.replace(/\.docx$/i, "");
    return await wordHtmlToPdfBytes(html, base);
  }

  if (kind === "xlsx") {
    const sheets = xlsxBytesToSheets(bytes, getExtension(name) === "csv");
    const base = name.replace(/\.(xlsx|xls|csv)$/i, "");
    return await sheetsToPdfBytes(sheets, base, evaluateAndFormatSheetCell);
  }

  if (kind === "text") {
    const text = decodeTextBytes(bytes, name);
    const ext = getExtension(name);
    const base = name.replace(/\.[^.]+$/, "");
    if (ext === "md" || ext === "markdown") {
      return await wordHtmlToPdfBytes(markdownToHtml(text), base);
    }
    return await plainTextToPdfBytes(text, base, ext === "json" || ext === "log");
  }

  if (kind === "pptx") {
    const pres = await parsePptxBytes(bytes);
    return await pptxSlidesToPdfBytes(pres);
  }

  throw new Error(`Unsupported file: ${name}`);
}

export function loadDropAutoMerge(): boolean {
  try {
    return localStorage.getItem(AUTO_MERGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveDropAutoMerge(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_MERGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors
  }
}

export function loadDropInsertPosition(): DropInsertPosition {
  try {
    const v = localStorage.getItem(INSERT_POS_KEY);
    return v === "afterCurrent" ? "afterCurrent" : "end";
  } catch {
    return "end";
  }
}

export function saveDropInsertPosition(pos: DropInsertPosition): void {
  try {
    localStorage.setItem(INSERT_POS_KEY, pos);
  } catch {
    // Ignore storage errors
  }
}
