import { DocKind } from "../types/document";
import { getExtension } from "./tauriBridge";

export {
  loadDropAutoMerge,
  loadDropInsertPosition,
  naturalSortByName,
  saveDropAutoMerge,
  saveDropInsertPosition,
} from "./dropPrefs";
export type { DropInsertPosition } from "./dropPrefs";

/**
 * Converts any SnappyPDF-supported file into PDF bytes.
 * Dynamically imports only the format codec needed for the given file kind
 * to keep startup bundle size and memory overhead minimal.
 */
export async function convertFileToPdfBytes(
  name: string,
  kind: DocKind,
  bytes: Uint8Array
): Promise<Uint8Array> {
  if (kind === "pdf") return bytes;

  if (kind === "tiff") {
    const {
      DEFAULT_FAX_SETTINGS,
      canvasesToMultiPagePdfBytes,
      decodeTiffBytes,
      getEffectivePageDims,
      renderFaxPageToCanvas,
    } = await import("./tiffIO");
    const pages = decodeTiffBytes(bytes);
    const canvases: HTMLCanvasElement[] = pages.map((p) => {
      const eff = getEffectivePageDims(p, DEFAULT_FAX_SETTINGS);
      const c = document.createElement("canvas");
      renderFaxPageToCanvas(p, DEFAULT_FAX_SETTINGS, c, eff.width, eff.height);
      return c;
    });
    try {
      return await canvasesToMultiPagePdfBytes(canvases);
    } finally {
      for (const c of canvases) {
        c.width = 0;
        c.height = 0;
      }
      for (const p of pages) {
        p.canvas.width = 0;
        p.canvas.height = 0;
      }
    }
  }

  if (kind === "image") {
    const { canvasesToMultiPagePdfBytes, imageBytesToTiffPage } = await import("./tiffIO");
    const p = await imageBytesToTiffPage(bytes, name);
    try {
      return await canvasesToMultiPagePdfBytes([p.canvas]);
    } finally {
      p.canvas.width = 0;
      p.canvas.height = 0;
    }
  }

  if (kind === "docx") {
    const [{ docxBytesToHtml }, { wordHtmlToPdfBytes }] = await Promise.all([
      import("./docxIO"),
      import("./pdfExport"),
    ]);
    const html = await docxBytesToHtml(bytes);
    const base = name.replace(/\.(docx|dotx|docm|dotm)$/i, "");
    return await wordHtmlToPdfBytes(html, base);
  }

  if (kind === "xlsx") {
    const [{ xlsxBytesToSheets }, { evaluateAndFormatSheetCell }, { sheetsToPdfBytes }] =
      await Promise.all([
        import("./xlsxIO"),
        import("./sheetCore"),
        import("./pdfExport"),
      ]);
    const sheets = xlsxBytesToSheets(bytes, getExtension(name) === "csv");
    const base = name.replace(/\.(xlsx|xls|xlsm|xlsb|xltx|xltm|csv)$/i, "");
    return await sheetsToPdfBytes(sheets, base, evaluateAndFormatSheetCell);
  }

  if (kind === "outlook") {
    const [{ outlookItemToHtml, parseOutlookBytes }, { wordHtmlToPdfBytes }] = await Promise.all([
      import("./outlookIO"),
      import("./pdfExport"),
    ]);
    const parsed = parseOutlookBytes(bytes, name);
    const html = outlookItemToHtml(parsed);
    const base = name.replace(/\.(eml|msg|ics|vcf)$/i, "");
    return await wordHtmlToPdfBytes(html, base);
  }

  if (kind === "text") {
    const [{ decodeTextBytes, markdownToHtml }, { plainTextToPdfBytes, wordHtmlToPdfBytes }] =
      await Promise.all([import("./textIO"), import("./pdfExport")]);
    const text = decodeTextBytes(bytes, name);
    const ext = getExtension(name);
    const base = name.replace(/\.[^.]+$/, "");
    if (ext === "md" || ext === "markdown") {
      return await wordHtmlToPdfBytes(markdownToHtml(text), base);
    }
    return await plainTextToPdfBytes(text, base, ext === "json" || ext === "log");
  }

  if (kind === "pptx") {
    const [{ parsePptxBytes }, { pptxSlidesToPdfBytes }] = await Promise.all([
      import("./pptxIO"),
      import("./pdfExport"),
    ]);
    const pres = await parsePptxBytes(bytes);
    return await pptxSlidesToPdfBytes(pres);
  }

  throw new Error(`Unsupported file: ${name}`);
}
