import { PDFDocument } from "pdf-lib";
import { SheetData } from "../types/document";
import { WordHeaderFooterConfig } from "./docxIO";
import { sanitizeHtml } from "./htmlSanitize";
import { wordHtmlToPdfBytes } from "./pdfExport";
import { colIndexToLetter, evaluateAndFormatSheetCell } from "./sheetCore";
import { formatTodayLong } from "./templatesAndAutofill";
import { xlsxBytesToSheets } from "./xlsxIO";

export interface MailMergeDataset {
  sourceName: string;
  sheetNames: string[];
  activeSheetIndex: number;
  headers: string[];
  rows: Array<Record<string, string>>;
}

export interface StarterMergeTemplate {
  id: string;
  title: string;
  subtitle: string;
  filenamePattern: string;
  html: string;
}

export function normalizeMergeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Extracts unique {{FieldName}} placeholders in order of appearance.
 */
export function extractMergeFields(html: string): string[] {
  if (!html) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const re = /\{\{\s*([^{}]+?)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const raw = m[1].trim();
    if (!raw) continue;
    const norm = normalizeMergeKey(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(raw);
  }
  return out;
}

/**
 * Converts a SheetData object into mail merge headers + evaluated row dictionaries.
 * Formulas and formatted currencies/percentages are evaluated cleanly!
 */
export function sheetToMergeRows(sheet: SheetData): {
  headers: string[];
  rows: Array<Record<string, string>>;
} {
  if (!sheet || !sheet.rows || sheet.rows.length === 0) {
    return { headers: [], rows: [] };
  }
  const cache = new Map<string, string>();
  const headerRow = sheet.rows[0] || [];
  let maxCol = headerRow.length;
  for (let r = 1; r < sheet.rows.length; r++) {
    if (sheet.rows[r].length > maxCol) maxCol = sheet.rows[r].length;
  }

  const colIndices: number[] = [];
  const headers: string[] = [];
  const usedNames = new Set<string>();

  for (let c = 0; c < maxCol; c++) {
    const rawHdr = (headerRow[c] ?? "").trim();
    let hasData = false;
    if (!rawHdr) {
      for (let r = 1; r < sheet.rows.length; r++) {
        if ((sheet.rows[r]?.[c] ?? "").trim() !== "") {
          hasData = true;
          break;
        }
      }
      if (!hasData) continue;
    }
    let name = rawHdr || `Column ${colIndexToLetter(c)}`;
    let suffix = 2;
    while (usedNames.has(name.toLowerCase())) {
      name = `${rawHdr || `Column ${colIndexToLetter(c)}`} (${suffix++})`;
    }
    usedNames.add(name.toLowerCase());
    colIndices.push(c);
    headers.push(name);
  }

  const rows: Array<Record<string, string>> = [];
  for (let r = 1; r < sheet.rows.length; r++) {
    const record: Record<string, string> = {};
    let anyNonEmpty = false;
    for (let i = 0; i < colIndices.length; i++) {
      const c = colIndices[i];
      const val = evaluateAndFormatSheetCell(sheet, r, c, cache).trim();
      if (val !== "") anyNonEmpty = true;
      record[headers[i]] = val;
    }
    if (anyNonEmpty) {
      rows.push(record);
    }
  }

  return { headers, rows };
}

export function parseMergeSpreadsheetBytes(
  bytes: Uint8Array,
  filename: string,
  sheetIndex = 0
): MailMergeDataset {
  const isCsv = /\.csv$/i.test(filename);
  const sheets = xlsxBytesToSheets(bytes, isCsv);
  const safeIdx = Math.max(0, Math.min(sheets.length - 1, sheetIndex));
  const sheetNames = sheets.map((s, i) => s.name || `Sheet${i + 1}`);
  const { headers, rows } = sheetToMergeRows(sheets[safeIdx]);
  return {
    sourceName: filename,
    sheetNames,
    activeSheetIndex: safeIdx,
    headers,
    rows,
  };
}

function buildNormalizedLookup(
  row: Record<string, string>,
  rowIndex: number,
  totalRows: number,
  todayStr: string
): Map<string, string> {
  const lookup = new Map<string, string>();
  lookup.set("today", todayStr);
  lookup.set("date", todayStr);
  lookup.set("rownumber", String(rowIndex + 1));
  lookup.set("row", String(rowIndex + 1));
  lookup.set("totalrows", String(totalRows));

  for (const [k, v] of Object.entries(row)) {
    const norm = normalizeMergeKey(k);
    if (norm && !lookup.has(norm)) {
      lookup.set(norm, v ?? "");
    }
  }
  return lookup;
}

/**
 * Replaces {{FieldName}} tokens with HTML-escaped cell values and sanitizes the result.
 */
export function renderMergedHtml(
  templateHtml: string,
  row: Record<string, string>,
  rowIndex: number,
  totalRows: number,
  todayStr = formatTodayLong()
): string {
  const lookup = buildNormalizedLookup(row, rowIndex, totalRows, todayStr);
  const replaced = (templateHtml || "<p></p>").replace(
    /\{\{\s*([^{}]+?)\s*\}\}/g,
    (match, rawKey: string) => {
      const norm = normalizeMergeKey(rawKey);
      if (lookup.has(norm)) {
        return escapeHtml(lookup.get(norm) || "");
      }
      return match;
    }
  );
  return sanitizeHtml(replaced);
}

/**
 * Resolves an output filename pattern like "Invoice_{{ClientName}}_{{RowNumber}}"
 * and strips Windows-illegal filename characters.
 */
export function resolveMergeFilename(
  pattern: string,
  row: Record<string, string>,
  rowIndex: number,
  totalRows = 1
): string {
  const lookup = buildNormalizedLookup(row, rowIndex, totalRows, formatTodayLong());
  const raw = (pattern || "Merged_{{RowNumber}}").replace(
    /\{\{\s*([^{}]+?)\s*\}\}/g,
    (_match, rawKey: string) => {
      const norm = normalizeMergeKey(rawKey);
      return lookup.get(norm) ?? "";
    }
  );
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/, "")
    .trim()
    .slice(0, 120);
  return cleaned || `Merged_${rowIndex + 1}`;
}

/**
 * Merges every selected record into one combined, print-ready PDF packet.
 */
export async function buildMergedCombinedPdfBytes(
  templateHtml: string,
  rows: Array<Record<string, string>>,
  docTitle: string,
  headerFooter?: WordHeaderFooterConfig,
  onProgress?: (done: number, total: number) => void
): Promise<Uint8Array> {
  const combined = await PDFDocument.create();
  const todayStr = formatTodayLong();

  for (let i = 0; i < rows.length; i++) {
    const mergedHtml = renderMergedHtml(templateHtml, rows[i], i, rows.length, todayStr);
    const singleBytes = await wordHtmlToPdfBytes(mergedHtml, docTitle, headerFooter);
    const singleDoc = await PDFDocument.load(singleBytes, { ignoreEncryption: true });
    const copied = await combined.copyPages(singleDoc, singleDoc.getPageIndices());
    for (const p of copied) {
      combined.addPage(p);
    }
    onProgress?.(i + 1, rows.length);
  }

  if (combined.getPageCount() === 0) {
    combined.addPage([612, 792]);
  }
  return await combined.save({ useObjectStreams: true });
}

export const STARTER_MERGE_TEMPLATES: StarterMergeTemplate[] = [
  {
    id: "merge-invoice-notice",
    title: "Client Invoice Notice",
    subtitle: "Account balance reminder with due date & amount",
    filenamePattern: "Invoice_{{InvoiceNumber}}_{{Name}}",
    html: `<h1>Invoice &amp; Payment Notice</h1>
<p><strong>Date:</strong> {{Today}}<br /><strong>Invoice #:</strong> {{InvoiceNumber}}</p>
<p>Dear {{Name}},</p>
<p>This notice is a friendly reminder regarding the open balance for <strong>{{Company}}</strong>. Please review the summary below:</p>
<table>
  <thead><tr><th>Account / Client</th><th>Invoice #</th><th>Amount Due</th><th>Due Date</th></tr></thead>
  <tbody><tr><td>{{Company}}</td><td>{{InvoiceNumber}}</td><td>{{Amount}}</td><td>{{DueDate}}</td></tr></tbody>
</table>
<p>Please remit payment by <strong>{{DueDate}}</strong>. If payment has already been sent, kindly disregard this notice.</p>
<p>Thank you for your business!</p>
<p><strong>Billing Department</strong><br />Accounts Receivable</p>`,
  },
  {
    id: "merge-formal-letter",
    title: "Formal Client Letter",
    subtitle: "Personalized office announcement or update letter",
    filenamePattern: "Letter_{{Name}}_{{Company}}",
    html: `<p style="text-align:right;">{{Today}}</p>
<p><strong>{{Name}}</strong><br />{{Company}}<br />{{Address}}</p>
<h2>Important Account Update</h2>
<p>Dear {{Name}},</p>
<p>We are writing to share an important update regarding your account with our office (Reference: <strong>{{InvoiceNumber}}</strong>). Our records list your contact email as <strong>{{Email}}</strong>.</p>
<p>Please review the details above and reply if any contact information needs to be updated. Your scheduled date is <strong>{{DueDate}}</strong>.</p>
<p>Sincerely,</p>
<p><strong>Customer Operations Team</strong></p>`,
  },
  {
    id: "merge-certificate",
    title: "Certificate of Completion",
    subtitle: "Clean training or workshop completion certificate",
    filenamePattern: "Certificate_{{Name}}",
    html: `<hr />
<h1 style="text-align:center;">Certificate of Completion</h1>
<p style="text-align:center;">This certifies that</p>
<h2 style="text-align:center;">{{Name}}</h2>
<p style="text-align:center;">of <strong>{{Company}}</strong></p>
<p style="text-align:center;">has successfully completed all program requirements as of <strong>{{Today}}</strong>.</p>
<p style="text-align:center;">Reference #: {{InvoiceNumber}}</p>
<hr />
<p style="text-align:center;">Authorized Signature: ___________________________ &nbsp;&nbsp; Date: {{Today}}</p>`,
  },
];

export const SAMPLE_MERGE_CSV = [
  "Name,Company,Email,Address,InvoiceNumber,Amount,DueDate",
  'Alex Rivera,Northstar Logistics,alex@northstar.example,"410 Oak Ave, Suite 200",INV-1041,$1250.00,2027-01-15',
  'Jordan Patel,Summit Dental Group,jpatel@summit.example,"88 Pine St, Floor 3",INV-1042,$840.50,2027-01-20',
  'Morgan Ellis,Harborview Consulting,morgan@harbor.example,"1520 Bay Blvd",INV-1043,$2310.00,2027-01-25',
  'Taylor Kim,Greenleaf Interiors,tkim@greenleaf.example,"75 Maple Rd",INV-1044,$495.00,2027-01-31',
].join("\n");
