import mammoth from "mammoth";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  Paragraph,
  ParagraphChild,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

export function sanitizeDocumentHtml(rawHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml || "<p></p>", "text/html");
  const blockedTags = ["script", "iframe", "object", "embed", "style", "link", "meta", "form", "base"];
  blockedTags.forEach((tag) => {
    doc.body.querySelectorAll(tag).forEach((el) => el.remove());
  });
  doc.body.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
      } else if (name === "href") {
        if (!/^(https?:\/\/|mailto:|#)/i.test(val)) {
          el.removeAttribute(attr.name);
        }
      } else if (name === "src") {
        if (!/^data:image\/(png|jpeg|jpg|gif|bmp|webp);base64,/i.test(val)) {
          el.removeAttribute(attr.name);
        }
      }
    }
  });
  return doc.body.innerHTML || "<p></p>";
}

export async function docxBytesToHtml(bytes: Uint8Array): Promise<string> {
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const result = await mammoth.convertToHtml({ arrayBuffer });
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

export async function htmlToDocxBytes(html: string): Promise<Uint8Array> {
  const container = document.createElement("div");
  container.innerHTML = html;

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

  const doc = new Document({
    sections: [{ children: docChildren }],
  });
  const blob = await Packer.toBlob(doc);
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}
