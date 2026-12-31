import mammoth from "mammoth";
import JSZip from "jszip";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ParagraphChild,
  ShadingType,
  TabStopPosition,
  TabStopType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { sanitizeHtml } from "./htmlSanitize";

export type WordPageNumPos = "footer-right" | "footer-center" | "footer-left" | "header-right";
export type WordPageNumFormat = "page-of" | "page-only" | "number-only";

export interface WordHeaderFooterConfig {
  enabled: boolean;
  headerLeft: string;
  headerCenter: string;
  headerRight: string;
  footerLeft: string;
  footerCenter: string;
  footerRight: string;
  showPageNumbers: boolean;
  pageNumberPosition: WordPageNumPos;
  pageNumberFormat: WordPageNumFormat;
  differentFirstPage: boolean;
  showDividerLine: boolean;
}

export const DEFAULT_WORD_HEADER_FOOTER: WordHeaderFooterConfig = {
  enabled: false,
  headerLeft: "",
  headerCenter: "",
  headerRight: "",
  footerLeft: "",
  footerCenter: "",
  footerRight: "",
  showPageNumbers: true,
  pageNumberPosition: "footer-right",
  pageNumberFormat: "page-of",
  differentFirstPage: false,
  showDividerLine: true,
};

export function formatWordPageNumber(
  pageNum: number,
  totalPages: number,
  format: WordPageNumFormat
): string {
  if (format === "number-only") return String(pageNum);
  if (format === "page-only") return `Page ${pageNum}`;
  return `Page ${pageNum} of ${totalPages}`;
}

export function resolveHeaderFooterSlotText(
  raw: string,
  pageNum: number,
  totalPages: number
): string {
  if (!raw) return "";
  return raw
    .replace(/\{page\}/gi, String(pageNum))
    .replace(/\{total\}/gi, String(totalPages));
}

function getPageNumberTokenString(format: WordPageNumFormat): string {
  if (format === "number-only") return "{page}";
  if (format === "page-only") return "Page {page}";
  return "Page {page} of {total}";
}

export function getEffectiveHeaderFooterSlots(cfg: WordHeaderFooterConfig): {
  header: [string, string, string];
  footer: [string, string, string];
} {
  const header: [string, string, string] = [
    cfg.headerLeft.trim(),
    cfg.headerCenter.trim(),
    cfg.headerRight.trim(),
  ];
  const footer: [string, string, string] = [
    cfg.footerLeft.trim(),
    cfg.footerCenter.trim(),
    cfg.footerRight.trim(),
  ];

  if (cfg.showPageNumbers) {
    const token = getPageNumberTokenString(cfg.pageNumberFormat);
    const appendSlot = (arr: [string, string, string], idx: 0 | 1 | 2) => {
      arr[idx] = arr[idx] ? `${arr[idx]}  •  ${token}` : token;
    };
    if (cfg.pageNumberPosition === "header-right") appendSlot(header, 2);
    else if (cfg.pageNumberPosition === "footer-left") appendSlot(footer, 0);
    else if (cfg.pageNumberPosition === "footer-center") appendSlot(footer, 1);
    else appendSlot(footer, 2);
  }
  return { header, footer };
}

function parseXmlHeaderFooterSlots(xml: string): {
  slots: [string, string, string];
  hasPageField: boolean;
  hasNumPagesField: boolean;
} {
  const hasPageField = /<w:instrText[^>]*>[^<]*\bPAGE\b[^<]*<\/w:instrText>/i.test(xml);
  const hasNumPagesField = /<w:instrText[^>]*>[^<]*\bNUMPAGES\b[^<]*<\/w:instrText>/i.test(xml);

  // Extract inline text segments and tab breaks inside the first header/footer paragraph(s)
  const slots: [string, string, string] = ["", "", ""];
  let slotIdx = 0;
  const tokenRe = /<w:tab\s*\/?>|<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    if (m[0].toLowerCase().startsWith("<w:tab")) {
      if (slotIdx < 2) slotIdx++;
    } else if (m[1]) {
      const decoded = m[1]
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
      slots[slotIdx] += decoded;
    }
  }
  slots[0] = slots[0].trim();
  slots[1] = slots[1].trim();
  slots[2] = slots[2].trim();
  return { slots, hasPageField, hasNumPagesField };
}

/**
 * Extracts basic header/footer text and page-number presence from an existing .docx file.
 */
export async function extractDocxHeaderFooter(
  bytes: Uint8Array
): Promise<WordHeaderFooterConfig | null> {
  if (!bytes || bytes.length === 0) return null;
  try {
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.keys(zip.files);
    const headerName = names.find((n) => /^word\/header\d+\.xml$/i.test(n));
    const footerName = names.find((n) => /^word\/footer\d+\.xml$/i.test(n));
    if (!headerName && !footerName) return null;

    const hParsed = headerName
      ? parseXmlHeaderFooterSlots(await zip.files[headerName].async("string"))
      : { slots: ["", "", ""] as [string, string, string], hasPageField: false, hasNumPagesField: false };
    const fParsed = footerName
      ? parseXmlHeaderFooterSlots(await zip.files[footerName].async("string"))
      : { slots: ["", "", ""] as [string, string, string], hasPageField: false, hasNumPagesField: false };

    const hasText =
      hParsed.slots.some(Boolean) ||
      fParsed.slots.some(Boolean) ||
      hParsed.hasPageField ||
      fParsed.hasPageField;
    if (!hasText) return null;

    const showPageNumbers = hParsed.hasPageField || fParsed.hasPageField;
    const pageNumberPosition: WordPageNumPos = hParsed.hasPageField
      ? "header-right"
      : fParsed.slots[1] && !fParsed.slots[2]
      ? "footer-center"
      : "footer-right";
    const pageNumberFormat: WordPageNumFormat =
      hParsed.hasNumPagesField || fParsed.hasNumPagesField ? "page-of" : "page-only";

    return {
      ...DEFAULT_WORD_HEADER_FOOTER,
      enabled: true,
      headerLeft: hParsed.slots[0],
      headerCenter: hParsed.slots[1],
      headerRight: hParsed.slots[2],
      footerLeft: fParsed.slots[0],
      footerCenter: fParsed.slots[1],
      footerRight: fParsed.slots[2],
      showPageNumbers,
      pageNumberPosition,
      pageNumberFormat,
    };
  } catch {
    return null;
  }
}

export function sanitizeDocumentHtml(rawHtml: string): string {
  return sanitizeHtml(rawHtml);
}

export async function docxBytesToHtml(bytes: Uint8Array): Promise<string> {
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const nodeBufferCtor = (globalThis as unknown as { Buffer?: { from: (b: Uint8Array) => unknown } })
    .Buffer;
  const input = nodeBufferCtor
    ? ({ arrayBuffer, buffer: nodeBufferCtor.from(bytes) } as unknown as { arrayBuffer: ArrayBuffer })
    : { arrayBuffer };
  const result = await mammoth.convertToHtml(input);
  return sanitizeDocumentHtml(result.value || "<p></p>");
}

interface RunStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color?: string;
  bg?: string;
  font?: string;
  sizeHalfPt?: number; // Word uses half-points (e.g. 24 = 12pt)
}

function cssColorToHex(color: string | null | undefined): string | undefined {
  if (!color) return undefined;
  const c = color.trim().toLowerCase();
  if (!c || c === "transparent" || c === "inherit" || c === "initial" || c === "rgba(0, 0, 0, 0)") {
    return undefined;
  }
  if (c.startsWith("#")) {
    const raw = c.slice(1);
    if (raw.length === 3) {
      return (raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]).toUpperCase();
    }
    if (raw.length === 6 && /^[0-9a-f]{6}$/i.test(raw)) {
      return raw.toUpperCase();
    }
    return undefined;
  }
  const rgbMatch = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
    return (
      toHex(parseInt(rgbMatch[1], 10)) +
      toHex(parseInt(rgbMatch[2], 10)) +
      toHex(parseInt(rgbMatch[3], 10))
    ).toUpperCase();
  }
  const named: Record<string, string> = {
    black: "000000",
    white: "FFFFFF",
    red: "DC2626",
    blue: "2563EB",
    green: "16A34A",
    yellow: "FEF08A",
    orange: "EA580C",
    purple: "7C3AED",
    gray: "6B7280",
    grey: "6B7280",
  };
  return named[c];
}

function parseFontSizeToHalfPt(el: HTMLElement): number | undefined {
  const fs = el.style?.fontSize;
  if (fs) {
    const px = fs.match(/^([\d.]+)px$/i);
    if (px) return Math.round(parseFloat(px[1]) * 0.75 * 2);
    const pt = fs.match(/^([\d.]+)pt$/i);
    if (pt) return Math.round(parseFloat(pt[1]) * 2);
  }
  if (el.tagName.toLowerCase() === "font") {
    const sz = el.getAttribute("size");
    const map: Record<string, number> = {
      "1": 16,
      "2": 20,
      "3": 24,
      "4": 28,
      "5": 36,
      "6": 48,
      "7": 72,
    };
    if (sz && map[sz]) return map[sz];
  }
  return undefined;
}

function parseAlignment(el: HTMLElement): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const align = (el.style?.textAlign || el.getAttribute("align") || "").toLowerCase();
  if (align === "center") return AlignmentType.CENTER;
  if (align === "right") return AlignmentType.RIGHT;
  if (align === "justify") return AlignmentType.JUSTIFIED;
  if (align === "left") return AlignmentType.LEFT;
  return undefined;
}

function dataUrlToImageRun(imgEl: HTMLImageElement): ImageRun | null {
  const src = imgEl.getAttribute("src") || "";
  const match = src.match(/^data:image\/(png|jpeg|jpg|gif|bmp|webp);base64,(.+)$/i);
  if (!match) return null;
  const rawType = match[1].toLowerCase();
  if (rawType === "webp") return null; // docx ImageRun supports png/jpg/gif/bmp
  const imgType: "png" | "jpg" | "gif" | "bmp" =
    rawType === "jpeg" ? "jpg" : (rawType as "png" | "jpg" | "gif" | "bmp");
  try {
    const bin = atob(match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    let w = imgEl.naturalWidth || parseInt(imgEl.getAttribute("width") || "0", 10) || 360;
    let h = imgEl.naturalHeight || parseInt(imgEl.getAttribute("height") || "0", 10) || 240;
    const styleW = parseFloat(imgEl.style?.width || "");
    if (!isNaN(styleW) && styleW > 10 && w > 0) {
      const ratio = h / w;
      w = styleW;
      h = Math.round(styleW * ratio);
    }
    const maxW = 540;
    if (w > maxW) {
      const ratio = maxW / w;
      w = maxW;
      h = Math.round(h * ratio);
    }
    return new ImageRun({
      data: bytes,
      type: imgType,
      transformation: { width: Math.max(24, Math.round(w)), height: Math.max(24, Math.round(h)) },
    });
  } catch {
    return null;
  }
}

function extractParagraphChildren(
  node: Node,
  style: RunStyle = { bold: false, italic: false, underline: false, strike: false }
): ParagraphChild[] {
  const children: ParagraphChild[] = [];
  if (node.nodeType === Node.TEXT_NODE) {
    const txt = node.textContent || "";
    if (txt) {
      children.push(
        new TextRun({
          text: txt,
          bold: style.bold || undefined,
          italics: style.italic || undefined,
          underline: style.underline ? {} : undefined,
          strike: style.strike || undefined,
          color: style.color,
          font: style.font,
          size: style.sizeHalfPt,
          shading: style.bg
            ? { type: ShadingType.CLEAR, fill: style.bg, color: "auto" }
            : undefined,
        })
      );
    }
    return children;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return children;
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === "br") {
    children.push(new TextRun({ break: 1 }));
    return children;
  }

  if (tag === "img") {
    const imgRun = dataUrlToImageRun(el as HTMLImageElement);
    if (imgRun) children.push(imgRun);
    return children;
  }

  const fontWeight = el.style?.fontWeight || "";
  const textDec = (el.style?.textDecoration || el.style?.textDecorationLine || "").toLowerCase();
  const fontAttr = el.style?.fontFamily || el.getAttribute("face") || undefined;
  const cleanFont = fontAttr ? fontAttr.split(",")[0].replace(/['"]/g, "").trim() : undefined;
  const parsedColor = cssColorToHex(el.style?.color || el.getAttribute("color"));
  const parsedBg = cssColorToHex(el.style?.backgroundColor);
  const parsedSize = parseFontSizeToHalfPt(el);

  const nextStyle: RunStyle = {
    bold:
      style.bold ||
      tag === "strong" ||
      tag === "b" ||
      fontWeight === "bold" ||
      parseInt(fontWeight, 10) >= 600,
    italic: style.italic || tag === "em" || tag === "i" || el.style?.fontStyle === "italic",
    underline: style.underline || tag === "u" || textDec.includes("underline"),
    strike:
      style.strike ||
      tag === "s" ||
      tag === "strike" ||
      tag === "del" ||
      textDec.includes("line-through"),
    color: parsedColor ?? style.color,
    bg: parsedBg ?? style.bg,
    font: cleanFont || style.font,
    sizeHalfPt: parsedSize ?? style.sizeHalfPt,
  };

  if (tag === "a") {
    const href = el.getAttribute("href");
    const linkText = el.textContent || href || "";
    if (href && linkText) {
      children.push(
        new ExternalHyperlink({
          link: href,
          children: [
            new TextRun({
              text: linkText,
              color: nextStyle.color || "2563EB",
              underline: {},
              bold: nextStyle.bold || undefined,
              italics: nextStyle.italic || undefined,
              font: nextStyle.font,
              size: nextStyle.sizeHalfPt,
            }),
          ],
        })
      );
      return children;
    }
  }

  el.childNodes.forEach((child) => {
    children.push(...extractParagraphChildren(child, nextStyle));
  });
  return children;
}

function buildWordSlotRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  if (!text) return runs;
  const parts = text.split(/(\{page\}|\{total\})/gi);
  for (const part of parts) {
    if (!part) continue;
    const lower = part.toLowerCase();
    if (lower === "{page}") {
      runs.push(new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "6B7280" }));
    } else if (lower === "{total}") {
      runs.push(new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 18, color: "6B7280" }));
    } else {
      runs.push(new TextRun({ text: part, size: 18, color: "6B7280" }));
    }
  }
  return runs;
}

function buildHeaderFooterParagraph(
  slots: [string, string, string],
  kind: "header" | "footer",
  showDividerLine: boolean
): Paragraph {
  const [left, center, right] = slots;
  const children: TextRun[] = [
    ...buildWordSlotRuns(left),
    new TextRun({ text: "\t", size: 18 }),
    ...buildWordSlotRuns(center),
    new TextRun({ text: "\t", size: 18 }),
    ...buildWordSlotRuns(right),
  ];

  return new Paragraph({
    tabStops: [
      { type: TabStopType.CENTER, position: 4680 },
      { type: TabStopType.RIGHT, position: TabStopPosition.MAX },
    ],
    border: showDividerLine
      ? kind === "header"
        ? { bottom: { color: "D1D5DB", space: 4, style: BorderStyle.SINGLE, size: 4 } }
        : { top: { color: "D1D5DB", space: 4, style: BorderStyle.SINGLE, size: 4 } }
      : undefined,
    children,
  });
}

export async function htmlToDocxBytes(
  html: string,
  headerFooter?: WordHeaderFooterConfig
): Promise<Uint8Array> {
  const container = document.createElement("div");
  container.innerHTML = sanitizeDocumentHtml(html);

  const docChildren: Array<Paragraph | Table> = [];

  const handleElement = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || "").trim();
      if (txt) docChildren.push(new Paragraph({ children: [new TextRun(txt)] }));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const alignment = parseAlignment(el);

    if (tag === "hr") {
      if (el.classList.contains("word-page-break")) {
        docChildren.push(new Paragraph({ children: [new PageBreak()] }));
      } else {
        docChildren.push(
          new Paragraph({
            border: {
              bottom: { color: "D1D5DB", space: 1, style: BorderStyle.SINGLE, size: 6 },
            },
            children: [],
          })
        );
      }
      return;
    }

    if (tag === "img") {
      const imgRun = dataUrlToImageRun(el as HTMLImageElement);
      if (imgRun) {
        docChildren.push(new Paragraph({ alignment, children: [imgRun] }));
      }
      return;
    }

    if (tag === "h1") {
      docChildren.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          alignment,
          children: extractParagraphChildren(el),
        })
      );
    } else if (tag === "h2") {
      docChildren.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          alignment,
          children: extractParagraphChildren(el),
        })
      );
    } else if (tag === "h3") {
      docChildren.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_3,
          alignment,
          children: extractParagraphChildren(el),
        })
      );
    } else if (tag === "ul" || tag === "ol") {
      const lis = Array.from(el.children).filter((c) => c.tagName.toLowerCase() === "li");
      lis.forEach((li, idx) => {
        const prefix = tag === "ol" ? `${idx + 1}. ` : "• ";
        docChildren.push(
          new Paragraph({
            alignment: parseAlignment(li as HTMLElement) || alignment,
            indent: { left: 360 },
            children: [new TextRun(prefix), ...extractParagraphChildren(li)],
          })
        );
      });
    } else if (tag === "table") {
      const trs = Array.from(el.querySelectorAll("tr"));
      const tableRows = trs.map((tr) => {
        const cells = Array.from(tr.querySelectorAll("th, td"));
        return new TableRow({
          children: cells.map((cell) => {
            const isHeader = cell.tagName.toLowerCase() === "th";
            const cellEl = cell as HTMLElement;
            return new TableCell({
              shading: isHeader
                ? { type: ShadingType.CLEAR, fill: "F3F4F6", color: "auto" }
                : undefined,
              children: [
                new Paragraph({
                  alignment: parseAlignment(cellEl),
                  children: extractParagraphChildren(cellEl, {
                    bold: isHeader,
                    italic: false,
                    underline: false,
                    strike: false,
                  }),
                }),
              ],
            });
          }),
        });
      });
      if (tableRows.length > 0) {
        docChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
          })
        );
      }
    } else if (tag === "blockquote") {
      docChildren.push(
        new Paragraph({
          alignment,
          indent: { left: 480 },
          border: {
            left: { color: "E11D48", space: 10, style: BorderStyle.SINGLE, size: 18 },
          },
          children: extractParagraphChildren(el, {
            bold: false,
            italic: true,
            underline: false,
            strike: false,
            color: "4B5563",
          }),
        })
      );
    } else if (tag === "p" || tag === "div") {
      const hasBlockChildren = Array.from(el.children).some((c) =>
        ["P", "DIV", "H1", "H2", "H3", "UL", "OL", "TABLE", "HR", "BLOCKQUOTE"].includes(c.tagName)
      );
      if (hasBlockChildren) {
        el.childNodes.forEach(handleElement);
      } else {
        docChildren.push(
          new Paragraph({
            alignment,
            children: extractParagraphChildren(el),
          })
        );
      }
    } else {
      el.childNodes.forEach(handleElement);
    }
  };

  container.childNodes.forEach(handleElement);
  if (docChildren.length === 0) {
    docChildren.push(new Paragraph({ children: [new TextRun("")] }));
  }

  let sectionHeaders: { default: Header; first?: Header } | undefined;
  let sectionFooters: { default: Footer; first?: Footer } | undefined;
  let sectionProperties: { titlePage?: boolean } | undefined;

  if (headerFooter?.enabled) {
    const { header, footer } = getEffectiveHeaderFooterSlots(headerFooter);
    const hasHeader = header.some(Boolean);
    const hasFooter = footer.some(Boolean);
    if (hasHeader) {
      sectionHeaders = {
        default: new Header({
          children: [buildHeaderFooterParagraph(header, "header", headerFooter.showDividerLine)],
        }),
        ...(headerFooter.differentFirstPage ? { first: new Header({ children: [] }) } : {}),
      };
    }
    if (hasFooter) {
      sectionFooters = {
        default: new Footer({
          children: [buildHeaderFooterParagraph(footer, "footer", headerFooter.showDividerLine)],
        }),
        ...(headerFooter.differentFirstPage ? { first: new Footer({ children: [] }) } : {}),
      };
    }
    if (headerFooter.differentFirstPage && (hasHeader || hasFooter)) {
      sectionProperties = { titlePage: true };
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: sectionProperties,
        headers: sectionHeaders,
        footers: sectionFooters,
        children: docChildren,
      },
    ],
  });
  const blob = await Packer.toBlob(doc);
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}
