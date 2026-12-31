import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import {
  DEFAULT_WORD_HEADER_FOOTER,
  WordHeaderFooterConfig,
  extractDocxHeaderFooter,
  htmlToDocxBytes,
} from "../utils/docxIO";
import { wordHtmlToPdfBytes } from "../utils/pdfExport";
import {
  DEFAULT_SNIPPETS,
  deleteSnippet,
  expandSnippetTokens,
  loadSnippets,
  resetDefaultSnippets,
  snippetTextToHtml,
  upsertSnippet,
} from "../utils/snippetsVault";
import {
  SAMPLE_MERGE_CSV,
  buildMergedCombinedPdfBytes,
  extractMergeFields,
  parseMergeSpreadsheetBytes,
  renderMergedHtml,
  resolveMergeFilename,
  sheetToMergeRows,
} from "../utils/mailMerge";
import { DEFAULT_AUTOFILL_PROFILE } from "../utils/templatesAndAutofill";
import { SheetData } from "../types/document";

describe("v1.5.0 Word Headers, Footers & Page Numbers", () => {
  it("writes header/footer XML with dynamic PAGE/NUMPAGES fields into .docx and extracts them back", async () => {
    const hf: WordHeaderFooterConfig = {
      ...DEFAULT_WORD_HEADER_FOOTER,
      enabled: true,
      headerLeft: "Acme Office LLC",
      headerRight: "2026-12-30",
      footerLeft: "Confidential",
      showPageNumbers: true,
      pageNumberPosition: "footer-right",
      pageNumberFormat: "page-of",
      differentFirstPage: true,
      showDividerLine: true,
    };

    const bytes = await htmlToDocxBytes("<h1>Quarterly Report</h1><p>Executive summary body.</p>", hf);
    const zip = await JSZip.loadAsync(bytes);
    const headerEntry = Object.keys(zip.files).find((k) => /^word\/header\d+\.xml$/i.test(k));
    const footerEntry = Object.keys(zip.files).find((k) => /^word\/footer\d+\.xml$/i.test(k));
    expect(headerEntry).toBeDefined();
    expect(footerEntry).toBeDefined();

    const headerXml = await zip.files[headerEntry!].async("string");
    const footerXml = await zip.files[footerEntry!].async("string");
    expect(headerXml).toContain("Acme Office LLC");
    expect(footerXml).toContain("Confidential");
    expect(footerXml).toContain("PAGE");
    expect(footerXml).toContain("NUMPAGES");

    const extracted = await extractDocxHeaderFooter(bytes);
    expect(extracted).not.toBeNull();
    expect(extracted!.enabled).toBe(true);
    expect(extracted!.headerLeft).toContain("Acme Office LLC");
    expect(extracted!.footerLeft).toContain("Confidential");
    expect(extracted!.showPageNumbers).toBe(true);
  });

  it("exports multi-page PDF with headers/footers and differentFirstPage cleanly", async () => {
    const hf: WordHeaderFooterConfig = {
      ...DEFAULT_WORD_HEADER_FOOTER,
      enabled: true,
      headerLeft: "Board Memo",
      footerLeft: "Internal Use Only",
      showPageNumbers: true,
      differentFirstPage: true,
    };
    const html = '<p>Page 1 content</p><hr class="word-page-break" /><p>Page 2 content</p>';
    const pdfBytes = await wordHtmlToPdfBytes(html, "Memo", hf);
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBe(2);
  });
});

describe("v1.5.0 Reusable Snippets Vault", () => {
  it("seeds default snippets, supports upsert/delete/reset, and escapes HTML", () => {
    localStorage.clear();
    const initial = loadSnippets();
    expect(initial.length).toBe(DEFAULT_SNIPPETS.length);
    expect(initial.length).toBeGreaterThanOrEqual(8);

    const afterAdd = upsertSnippet({
      title: "Warranty Note",
      category: "legal",
      shortcut: "/war",
      body: "1-year limited warranty for {{Company}}.",
    });
    expect(afterAdd.length).toBe(DEFAULT_SNIPPETS.length + 1);
    const createdId = afterAdd[0].id;

    const afterEdit = upsertSnippet({
      id: createdId,
      title: "Updated Warranty Note",
      category: "billing",
      shortcut: "/war2",
      body: "2-year limited warranty.",
    });
    expect(afterEdit.find((s) => s.id === createdId)?.title).toBe("Updated Warranty Note");

    const afterDel = deleteSnippet(createdId);
    expect(afterDel.some((s) => s.id === createdId)).toBe(false);

    const restored = resetDefaultSnippets();
    expect(restored.length).toBe(DEFAULT_SNIPPETS.length);

    const expanded = expandSnippetTokens("From {{Name}} at {{Company}} on {{Today}}", {
      ...DEFAULT_AUTOFILL_PROFILE,
      fullName: "Sam Lee",
      company: "Peak Systems",
    });
    expect(expanded).toContain("Sam Lee");
    expect(expanded).toContain("Peak Systems");
    expect(expanded).not.toContain("{{Today}}");

    const safeHtml = snippetTextToHtml("<script>alert(1)</script>\nLine 2\n\nParagraph 2");
    expect(safeHtml).not.toContain("<script>");
    expect(safeHtml).toContain("&lt;script&gt;");
    expect(safeHtml).toContain("<br />");
    expect(safeHtml).toContain("</p><p>");
  });
});

describe("v1.5.0 Mail Merge Engine", () => {
  it("extracts fields, evaluates formulas, escapes XSS payloads, and sanitizes filenames", () => {
    const tpl = "<p>Hi {{Client Name}}, total for {{Client Name}} is {{Total}} ({{RowNumber}})</p>";
    expect(extractMergeFields(tpl)).toEqual(["Client Name", "Total", "RowNumber"]);

    const sheet: SheetData = {
      name: "Invoices",
      rows: [
        ["Client Name", "Qty", "Price", "Total"],
        ["AT&T <Corp>", "3", "100", "=B2*C2"],
        ["", "", "", ""],
        ["Harbor Co", "2", "50", "=B3*C3"],
      ],
      styles: {
        "1:3": { numFormat: "currency" },
        "3:3": { numFormat: "currency" },
      },
    };
    const { headers, rows } = sheetToMergeRows(sheet);
    expect(headers).toEqual(["Client Name", "Qty", "Price", "Total"]);
    expect(rows).toHaveLength(2);
    expect(rows[0].Total).toBe("$300.00");

    const merged = renderMergedHtml(tpl, { client_name: '<img src=x onerror=alert(1)>', total: "$300.00" }, 0, 2);
    expect(merged.toLowerCase()).not.toContain("<img");
    expect(merged).toContain("&lt;img");
    expect(merged).toContain("$300.00");

    const safeName = resolveMergeFilename('Inv_{{Client Name}}:2026/Q4?*{{RowNumber}}', { "Client Name": "Acme/Co" }, 0, 2);
    expect(safeName).not.toMatch(/[<>:"/\\|?*]/);
    expect(safeName).toContain("Acme_Co");
  });

  it("parses sample CSV and builds a combined multi-recipient PDF packet", async () => {
    const ds = parseMergeSpreadsheetBytes(new TextEncoder().encode(SAMPLE_MERGE_CSV), "clients.csv", 0);
    expect(ds.rows).toHaveLength(4);
    expect(ds.headers).toContain("InvoiceNumber");

    const pdfBytes = await buildMergedCombinedPdfBytes(
      "<h1>Notice for {{Name}}</h1><p>Company: {{Company}} | Due: {{Amount}}</p>",
      ds.rows.slice(0, 3),
      "Notice Packet"
    );
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBe(3);
  });
});
