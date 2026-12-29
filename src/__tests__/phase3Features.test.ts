import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  findPatternMatchesOnPage,
  isValidLuhn,
  redactionMatchesToAnnotations,
} from "../utils/patternRedact";
import {
  createTableOfContentsPdfBytes,
  formatBatesNumber,
} from "../utils/pdfBookmarksAndBates";
import {
  auditPdfSpace,
  exportPdfA2bBytes,
  losslessOptimizePdfBytes,
} from "../utils/pdfOptimizeAndArchive";
import { buildEditedPdfBytes, createBlankPdfBytes } from "../utils/pdfExport";
import {
  BatesNumberConfig,
  CustomFormFieldSpec,
  PageSpec,
  PdfOutlineNode,
  PdfTextSpan,
} from "../types/document";

async function extractAllPageTexts(bytes: Uint8Array): Promise<string[]> {
  const doc = await pdfjsLib.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
    isEvalSupported: false,
  }).promise;
  try {
    const out: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      out.push(
        tc.items
          .map((it) => ("str" in it && typeof it.str === "string" ? it.str : ""))
          .join(" ")
      );
    }
    return out;
  } finally {
    await doc.destroy();
  }
}

describe("Smart Pattern Redaction (Find & Redact)", () => {
  it("detects SSNs (even split across spans), Luhn-valid credit cards, emails, phones, dates, and custom regex", () => {
    expect(isValidLuhn("4532-0151-1283-0366")).toBe(true);
    expect(isValidLuhn("4532-0151-1283-0367")).toBe(false);

    const spans: PdfTextSpan[] = [
      // Split SSN across adjacent spans on same baseline
      { text: "SSN: 123", x: 0.1, y: 0.1, width: 0.12, height: 0.02, fontSize: 12 },
      { text: "-45-6789", x: 0.22, y: 0.1, width: 0.12, height: 0.02, fontSize: 12 },
      // Valid Luhn card vs invalid card
      { text: "Card 4532-0151-1283-0366 bad 4532-0151-1283-0367", x: 0.1, y: 0.2, width: 0.7, height: 0.02, fontSize: 12 },
      // Email + phone + custom code
      { text: "Contact jane.doe@example.com or (555) 867-5309 ref ACCT-994120", x: 0.1, y: 0.3, width: 0.8, height: 0.02, fontSize: 12 },
    ];

    const matches = findPatternMatchesOnPage("p1", 1, spans, {
      kinds: ["ssn", "credit-card", "email", "phone"],
      customQuery: "ACCT-\\d{6}",
      useRegex: true,
    });

    const texts = matches.map((m) => m.matchedText);
    expect(texts).toContain("123-45-6789");
    expect(texts).toContain("4532-0151-1283-0366");
    expect(texts).not.toContain("4532-0151-1283-0367");
    expect(texts).toContain("jane.doe@example.com");
    expect(texts).toContain("(555) 867-5309");
    expect(texts).toContain("ACCT-994120");

    const anns = redactionMatchesToAnnotations(matches);
    expect(anns.length).toBe(matches.length);
    expect(anns.every((a) => a.kind === "redact" && a.width > 0 && a.height > 0)).toBe(true);
  });
});

describe("Interactive Fillable PDF Form Creator", () => {
  it("embeds genuine AcroForm text, multiline, checkbox, dropdown, date, and signature fields", async () => {
    const blank = await createBlankPdfBytes();
    const sources = new Map<string, Uint8Array>([["main", blank]]);
    const pageSpecs: PageSpec[] = [
      { id: "p1", sourceId: "main", sourcePageIndex: 0, rotation: 0, width: 612, height: 792 },
    ];
    const customFields: CustomFormFieldSpec[] = [
      { id: "f1", pageId: "p1", name: "full_name", fieldType: "text", x: 0.1, y: 0.1, width: 0.3, height: 0.04, defaultValue: "Alice" },
      { id: "f2", pageId: "p1", name: "notes_box", fieldType: "multiline", x: 0.1, y: 0.2, width: 0.4, height: 0.1 },
      { id: "f3", pageId: "p1", name: "agree_terms", fieldType: "checkbox", x: 0.1, y: 0.35, width: 0.03, height: 0.03, defaultValue: "true" },
      { id: "f4", pageId: "p1", name: "dept_select", fieldType: "dropdown", x: 0.1, y: 0.42, width: 0.3, height: 0.04, options: ["Legal", "Finance", "HR"], defaultValue: "Legal" },
      { id: "f5", pageId: "p1", name: "sign_date", fieldType: "date", x: 0.1, y: 0.5, width: 0.2, height: 0.04 },
      { id: "f6", pageId: "p1", name: "client_sig", fieldType: "signature", x: 0.1, y: 0.6, width: 0.35, height: 0.07 },
    ];

    const out = await buildEditedPdfBytes(
      sources,
      pageSpecs,
      [],
      {},
      false,
      {},
      undefined,
      undefined,
      { customFormFields: customFields }
    );

    const doc = await PDFDocument.load(out);
    const form = doc.getForm();
    expect(form.getTextField("full_name").getText()).toBe("Alice");
    expect(form.getTextField("notes_box").isMultiline()).toBe(true);
    expect(form.getCheckBox("agree_terms").isChecked()).toBe(true);
    expect(form.getDropdown("dept_select").getOptions()).toEqual(["Legal", "Finance", "HR"]);
    expect(form.getDropdown("dept_select").getSelected()).toEqual(["Legal"]);
    expect(form.getTextField("sign_date").getText()).toBe("MM/DD/YYYY");
    expect(form.getTextField("client_sig")).toBeDefined();
  });
});

describe("Bates Numbering, PDF Outlines & Auto-TOC", () => {
  it("stamps sequential Bates numbers and writes readable PDF /Outlines", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([612, 792]).drawText("Exhibit Cover", { x: 72, y: 700, size: 16, font });
    doc.addPage([612, 792]).drawText("Exhibit Body", { x: 72, y: 700, size: 16, font });
    const baseBytes = await doc.save();

    const bates: BatesNumberConfig = {
      enabled: true,
      prefix: "EXH-",
      suffix: "-A",
      startNumber: 1,
      digits: 5,
      position: "bottom-right",
      skipFirstPage: false,
      fontSize: 10,
      color: "#111827",
    };
    expect(formatBatesNumber(bates, 0)).toBe("EXH-00001-A");
    expect(formatBatesNumber(bates, 1)).toBe("EXH-00002-A");

    const outlines: PdfOutlineNode[] = [
      { title: "Cover Sheet", pageIndex: 0, items: [] },
      { title: "Exhibit Body", pageIndex: 1, items: [] },
    ];

    const out = await buildEditedPdfBytes(
      new Map([["main", baseBytes]]),
      [
        { id: "p1", sourceId: "main", sourcePageIndex: 0, rotation: 0 },
        { id: "p2", sourceId: "main", sourcePageIndex: 1, rotation: 0 },
      ],
      [],
      {},
      false,
      {},
      undefined,
      undefined,
      { batesNumbers: bates, outlines, outlinesModified: true }
    );

    const texts = await extractAllPageTexts(out);
    expect(texts[0]).toContain("EXH-00001-A");
    expect(texts[1]).toContain("EXH-00002-A");

    const proxy = await pdfjsLib.getDocument({
      data: out.slice(),
      useWorkerFetch: false,
      isEvalSupported: false,
    }).promise;
    try {
      const parsedOutlines = await proxy.getOutline();
      expect(parsedOutlines?.map((o) => o.title)).toEqual(["Cover Sheet", "Exhibit Body"]);
    } finally {
      await proxy.destroy();
    }

    // Verify Auto-TOC generation
    const { tocBytes, tocPageCount } = await createTableOfContentsPdfBytes(outlines, "Packet Index");
    expect(tocPageCount).toBe(1);
    const tocTexts = await extractAllPageTexts(tocBytes);
    expect(tocTexts[0]).toContain("Packet Index");
    expect(tocTexts[0]).toContain("Cover Sheet");
    expect(tocTexts[0]).toContain("Exhibit Body");
  });
});

describe("Space Audit, Lossless Optimize & PDF/A-2b Export", () => {
  it("audits space, losslessly optimizes vector PDFs, and embeds PDF/A-2b XMP + OutputIntent", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([612, 792]).drawText("Vector Preservation Check 2026", { x: 72, y: 700, size: 16, font });
    const rawBytes = await doc.save();

    const audit = await auditPdfSpace(rawBytes);
    expect(audit.pageCount).toBe(1);
    expect(audit.totalBytes).toBe(rawBytes.length);
    expect(audit.objectCount).toBeGreaterThan(0);

    const optimized = await losslessOptimizePdfBytes(rawBytes);
    const optTexts = await extractAllPageTexts(optimized);
    expect(optTexts[0]).toContain("Vector Preservation Check 2026");

    const pdfa = await exportPdfA2bBytes(rawBytes, { title: "Archival Filing" });
    const ascii = new TextDecoder("latin1").decode(pdfa);
    expect(ascii).toContain("<pdfaid:part>2</pdfaid:part>");
    expect(ascii).toContain("<pdfaid:conformance>B</pdfaid:conformance>");
    expect(ascii).toContain("/GTS_PDFA1");

    const reloaded = await PDFDocument.load(pdfa);
    expect(reloaded.catalog.get(PDFName.of("OutputIntents"))).toBeDefined();
    expect(reloaded.catalog.get(PDFName.of("Metadata"))).toBeDefined();
  });
});
