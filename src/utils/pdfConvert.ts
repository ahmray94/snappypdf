import { pdfjsLib } from "./pdfjsInit";
import { CellStyle, OcrLineResult, PageSpec, SheetData } from "../types/document";
import { padColWidths, padSheetRows } from "./sheetCore";

export interface ExtractedSpan {
  text: string;
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  width: number; // 0..1 normalized
  height: number; // 0..1 normalized
  fontSize: number; // pt
  bold?: boolean;
}

export interface PageExtractInput {
  spec: PageSpec;
  pdfProxy: pdfjsLib.PDFDocumentProxy | null;
  ocrLines?: OcrLineResult[];
  runOcrFallback?: (spec: PageSpec) => Promise<OcrLineResult[]>;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function extractSpansFromPdfPage(
  input: PageExtractInput
): Promise<ExtractedSpan[]> {
  const { spec, pdfProxy, ocrLines, runOcrFallback } = input;
  const spans: ExtractedSpan[] = [];

  if (spec.sourceId !== "blank" && spec.sourcePageIndex >= 0 && pdfProxy) {
    try {
      const page = await pdfProxy.getPage(spec.sourcePageIndex + 1);
      const rot = (page.rotate + spec.rotation) % 360;
      const baseVp = page.getViewport({ scale: 1, rotation: rot });
      const textContent = await page.getTextContent();

      for (const item of textContent.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const tx = pdfjsLib.Util.transform(baseVp.transform, item.transform);
        const fontH = Math.max(
          6,
          Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || item.height || 11
        );
        const x = tx[4] / Math.max(1, baseVp.width);
        const y = (tx[5] - fontH * 0.85) / Math.max(1, baseVp.height);
        const w = Math.max(
          (item.width || item.str.length * fontH * 0.5) / Math.max(1, baseVp.width),
          0.005
        );
        const h = (fontH * 1.15) / Math.max(1, baseVp.height);
        const fontName = "fontName" in item ? String(item.fontName || "") : "";
        const bold = /bold|black|heavy|demi/i.test(fontName);
        if (x >= -0.05 && x <= 1.05 && y >= -0.05 && y <= 1.05) {
          spans.push({
            text: item.str,
            x: Math.max(0, x),
            y: Math.max(0, y),
            width: w,
            height: h,
            fontSize: fontH,
            bold,
          });
        }
      }
    } catch {
      // fall through to OCR fallback
    }
  }

  // If page is scanned (very little native text), use existing OCR layer or trigger offline Windows OCR
  const totalChars = spans.reduce((sum, s) => sum + s.text.trim().length, 0);
  if (totalChars < 8) {
    let lines = ocrLines && ocrLines.length > 0 ? ocrLines : [];
    if (lines.length === 0 && runOcrFallback) {
      try {
        lines = await runOcrFallback(spec);
      } catch {
        lines = [];
      }
    }
    if (lines.length > 0) {
      return lines.map((l) => ({
        text: l.text,
        x: l.x,
        y: l.y,
        width: l.width,
        height: l.height,
        fontSize: Math.max(9, Math.min(26, Math.round(l.height * 792 * 0.78))),
        bold: false,
      }));
    }
  }

  return spans;
}

interface VisualLine {
  y: number;
  height: number;
  fontSize: number;
  bold: boolean;
  items: ExtractedSpan[];
}

export function groupSpansIntoVisualLines(spans: ExtractedSpan[]): VisualLine[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: VisualLine[] = [];

  for (const sp of sorted) {
    const spMid = sp.y + sp.height / 2;
    let matched: VisualLine | null = null;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 6); i--) {
      const ln = lines[i];
      const lnMid = ln.y + ln.height / 2;
      const tol = Math.max(ln.height, sp.height) * 0.52;
      if (Math.abs(spMid - lnMid) <= tol) {
        matched = ln;
        break;
      }
    }
    if (matched) {
      matched.items.push(sp);
      matched.y = Math.min(matched.y, sp.y);
      matched.height = Math.max(matched.height, sp.height);
      matched.fontSize = Math.max(matched.fontSize, sp.fontSize);
      if (sp.bold) matched.bold = true;
    } else {
      lines.push({
        y: sp.y,
        height: sp.height,
        fontSize: sp.fontSize,
        bold: Boolean(sp.bold),
        items: [sp],
      });
    }
  }

  lines.sort((a, b) => a.y - b.y);
  for (const ln of lines) {
    ln.items.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function joinLineItemsToCells(items: ExtractedSpan[]): string[] {
  if (items.length === 0) return [];
  const cells: string[] = [];
  let cur = items[0].text;
  let prevEnd = items[0].x + items[0].width;

  for (let i = 1; i < items.length; i++) {
    const it = items[i];
    const gap = it.x - prevEnd;
    // Significant horizontal gap (> 2.6% of page width) separates table columns
    if (gap > 0.026) {
      cells.push(cur.trim());
      cur = it.text;
    } else if (gap > 0.0025 && !cur.endsWith(" ") && !it.text.startsWith(" ")) {
      cur += " " + it.text;
    } else {
      cur += it.text;
    }
    prevEnd = Math.max(prevEnd, it.x + it.width);
  }
  cells.push(cur.trim());
  return cells.filter((c) => c.length > 0);
}

function joinLineText(items: ExtractedSpan[]): string {
  if (items.length === 0) return "";
  let out = items[0].text;
  let prevEnd = items[0].x + items[0].width;
  for (let i = 1; i < items.length; i++) {
    const it = items[i];
    const gap = it.x - prevEnd;
    if (gap > 0.002 && !out.endsWith(" ") && !it.text.startsWith(" ")) {
      out += " " + it.text;
    } else {
      out += it.text;
    }
    prevEnd = Math.max(prevEnd, it.x + it.width);
  }
  return out.replace(/\s+/g, " ").trim();
}

export function spansByPageToWordHtml(pagesSpans: ExtractedSpan[][]): string {
  const allFontSizes = pagesSpans
    .flat()
    .map((s) => s.fontSize)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const medianFont =
    allFontSizes.length > 0 ? allFontSizes[Math.floor(allFontSizes.length * 0.5)] : 11;

  const htmlParts: string[] = [];

  for (let pIdx = 0; pIdx < pagesSpans.length; pIdx++) {
    if (pIdx > 0) {
      htmlParts.push('<hr class="word-page-break" />');
    }
    const lines = groupSpansIntoVisualLines(pagesSpans[pIdx]);
    if (lines.length === 0) {
      htmlParts.push("<p></p>");
      continue;
    }

    let i = 0;
    while (i < lines.length) {
      const ln = lines[i];
      const cells = joinLineItemsToCells(ln.items);

      // Detect table block: 2+ consecutive lines with multiple columns
      if (cells.length >= 2) {
        const tableRows: string[][] = [cells];
        let j = i + 1;
        while (j < lines.length) {
          const nextCells = joinLineItemsToCells(lines[j].items);
          const vGap = lines[j].y - (lines[j - 1].y + lines[j - 1].height);
          if (nextCells.length >= 2 && vGap < Math.max(lines[j - 1].height * 2.2, 0.04)) {
            tableRows.push(nextCells);
            j++;
          } else {
            break;
          }
        }
        if (tableRows.length >= 2) {
          const maxCols = Math.max(...tableRows.map((r) => r.length));
          const rowsHtml = tableRows
            .map((row, rIdx) => {
              const tag = rIdx === 0 ? "th" : "td";
              const padded = Array.from({ length: maxCols }, (_, c) => row[c] || "");
              return `<tr>${padded.map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join("")}</tr>`;
            })
            .join("");
          htmlParts.push(`<table><tbody>${rowsHtml}</tbody></table>`);
          i = j;
          continue;
        }
      }

      const text = joinLineText(ln.items);
      if (!text) {
        i++;
        continue;
      }

      // Detect bullet list
      if (/^[•▪▸◦\-\*]\s+/.test(text)) {
        const items: string[] = [];
        while (i < lines.length) {
          const t = joinLineText(lines[i].items);
          if (!/^[•▪▸◦\-\*]\s+/.test(t)) break;
          items.push(`<li>${escapeHtml(t.replace(/^[•▪▸◦\-\*]\s+/, ""))}</li>`);
          i++;
        }
        htmlParts.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      // Detect numbered list
      if (/^\d+[.)]\s+/.test(text)) {
        const items: string[] = [];
        while (i < lines.length) {
          const t = joinLineText(lines[i].items);
          if (!/^\d+[.)]\s+/.test(t)) break;
          items.push(`<li>${escapeHtml(t.replace(/^\d+[.)]\s+/, ""))}</li>`);
          i++;
        }
        htmlParts.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      // Detect headings by font size ratio
      if (ln.fontSize >= medianFont * 1.45 && text.length <= 120) {
        htmlParts.push(`<h1>${escapeHtml(text)}</h1>`);
        i++;
        continue;
      }
      if (ln.fontSize >= medianFont * 1.2 && text.length <= 140) {
        htmlParts.push(`<h2>${escapeHtml(text)}</h2>`);
        i++;
        continue;
      }
      if (ln.bold && text.length <= 90 && (i + 1 >= lines.length || lines[i + 1].y - (ln.y + ln.height) > ln.height * 0.45)) {
        htmlParts.push(`<h3>${escapeHtml(text)}</h3>`);
        i++;
        continue;
      }

      // Merge contiguous body lines into a clean paragraph
      let paraText = text;
      let j = i + 1;
      while (j < lines.length) {
        const prev = lines[j - 1];
        const next = lines[j];
        const nextText = joinLineText(next.items);
        const vGap = next.y - (prev.y + prev.height);
        const isNextHeading = next.fontSize >= medianFont * 1.2;
        const isNextList = /^[•▪▸◦\-\*]\s+|^\d+[.)]\s+/.test(nextText);
        const isNextTable = joinLineItemsToCells(next.items).length >= 2;
        if (
          !nextText ||
          isNextHeading ||
          isNextList ||
          isNextTable ||
          vGap > Math.max(prev.height * 0.85, 0.016)
        ) {
          break;
        }
        paraText += " " + nextText;
        j++;
      }
      htmlParts.push(`<p>${escapeHtml(paraText)}</p>`);
      i = j;
    }
  }

  return htmlParts.join("\n") || "<p></p>";
}

function parseTableCellValue(raw: string): { value: string; style?: CellStyle } {
  const t = raw.trim();
  if (!t) return { value: "" };

  // Currency e.g. $1,234.50 or ($45.00) or -$45.00
  const negParenCurrency = t.match(/^\(\$\s*([\d,]+(?:\.\d+)?)\)$/);
  if (negParenCurrency) {
    const n = parseFloat(negParenCurrency[1].replace(/,/g, ""));
    if (!isNaN(n)) return { value: String(-n), style: { numFormat: "currency" } };
  }
  const currency = t.match(/^(-?)\$\s*([\d,]+(?:\.\d+)?)$/);
  if (currency) {
    const n = parseFloat(currency[2].replace(/,/g, ""));
    if (!isNaN(n)) {
      return { value: String(currency[1] ? -n : n), style: { numFormat: "currency" } };
    }
  }

  // Percentage e.g. 12.5%
  const pct = t.match(/^(-?[\d,]+(?:\.\d+)?)%$/);
  if (pct) {
    const n = parseFloat(pct[1].replace(/,/g, ""));
    if (!isNaN(n)) {
      return { value: String(Number((n / 100).toFixed(6))), style: { numFormat: "percent" } };
    }
  }

  // Comma-formatted number e.g. 1,250.00
  const commaNum = t.match(/^-?[\d]{1,3}(?:,\d{3})+(?:\.\d+)?$/);
  if (commaNum) {
    const n = parseFloat(t.replace(/,/g, ""));
    if (!isNaN(n)) return { value: String(n), style: { numFormat: "number" } };
  }

  return { value: t };
}

export function spansByPageToExcelSheets(pagesSpans: ExtractedSpan[][]): SheetData[] {
  const sheets: SheetData[] = [];

  pagesSpans.forEach((spans, pageIdx) => {
    const lines = groupSpansIntoVisualLines(spans);
    if (lines.length === 0) {
      sheets.push({
        name: `Page ${pageIdx + 1}`,
        rows: padSheetRows([]),
        colWidths: padColWidths(undefined, 14),
        styles: {},
        freezeHeader: true,
      });
      return;
    }

    // Build column anchor positions across the page using span start X positions
    const cellSpansByRow: Array<Array<{ x: number; text: string }>> = [];
    for (const ln of lines) {
      const grouped: Array<{ x: number; endX: number; text: string }> = [];
      for (const it of ln.items) {
        const last = grouped[grouped.length - 1];
        if (last && it.x - last.endX <= 0.024) {
          const sep = it.x - last.endX > 0.002 && !last.text.endsWith(" ") && !it.text.startsWith(" ") ? " " : "";
          last.text += sep + it.text;
          last.endX = Math.max(last.endX, it.x + it.width);
        } else {
          grouped.push({ x: it.x, endX: it.x + it.width, text: it.text });
        }
      }
      cellSpansByRow.push(grouped.map((g) => ({ x: g.x, text: g.text.trim() })).filter((g) => g.text));
    }

    // Cluster X-starts into columns (tolerance = 3.2% of page width)
    const allXs = cellSpansByRow
      .flat()
      .map((c) => c.x)
      .sort((a, b) => a - b);
    const colCenters: number[] = [];
    for (const x of allXs) {
      const last = colCenters[colCenters.length - 1];
      if (last === undefined || x - last > 0.032) {
        colCenters.push(x);
      } else {
        colCenters[colCenters.length - 1] = (last + x) / 2;
      }
    }
    const maxCols = Math.max(1, Math.min(24, colCenters.length));

    const styles: Record<string, CellStyle> = {};
    const rawRows: string[][] = [];
    const maxCharLenPerCol: number[] = Array(maxCols).fill(10);

    cellSpansByRow.forEach((rowItems, rIdx) => {
      const rowArr = Array(maxCols).fill("");
      for (const item of rowItems) {
        // Assign to nearest column center
        let bestCol = 0;
        let bestDist = Infinity;
        for (let c = 0; c < maxCols; c++) {
          const d = Math.abs(item.x - colCenters[c]);
          if (d < bestDist) {
            bestDist = d;
            bestCol = c;
          }
        }
        const parsed = parseTableCellValue(item.text);
        if (rowArr[bestCol]) {
          rowArr[bestCol] = `${rowArr[bestCol]} ${parsed.value}`;
        } else {
          rowArr[bestCol] = parsed.value;
          if (parsed.style) {
            styles[`${rIdx}:${bestCol}`] = parsed.style;
          }
        }
        maxCharLenPerCol[bestCol] = Math.max(maxCharLenPerCol[bestCol], rowArr[bestCol].length);
      }
      rawRows.push(rowArr);
    });

    const padded = padSheetRows(rawRows);
    const colCount = padded[0]?.length || 14;
    const computedWidths = maxCharLenPerCol.map((len) =>
      Math.max(82, Math.min(280, Math.round(len * 7.6 + 22)))
    );

    sheets.push({
      name: `Page ${pageIdx + 1}`,
      rows: padded,
      colWidths: padColWidths(computedWidths, colCount),
      styles,
      freezeHeader: true,
    });
  });

  return sheets.length > 0
    ? sheets
    : [{ name: "Page 1", rows: padSheetRows([]), colWidths: padColWidths(undefined, 14), styles: {} }];
}
