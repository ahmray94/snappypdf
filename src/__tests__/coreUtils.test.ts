import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { buildEditedPdfBytes, parsePageRanges } from "../utils/pdfExport";
import { evaluateSheetGrid, formatCellDisplay } from "../utils/sheetCore";
import { markdownToHtml, plainTextToRtf, rtfToPlainText } from "../utils/textIO";
import { sanitizeHtml } from "../utils/htmlSanitize";
import {
  DEFAULT_STAMP_SCALE,
  STAMP_SCALE_EVENT,
  clampStampScale,
  computeScaledStampWidth,
  loadStampScale,
  saveStampScale,
} from "../utils/stampLibrary";
import { loadDefaultPdfZoom, saveDefaultPdfZoom } from "../utils/dropPrefs";
import { Annotation, PageSpec, SheetData } from "../types/document";

describe("PDF Export & Range Parsing", () => {
  it("parses page ranges including single pages, reversed ranges, and clamping", () => {
    const parsed = parsePageRanges("1-3, 5, 10-8, 99", 10);
    expect(parsed).toEqual([
      { label: "p1-3", indices: [0, 1, 2] },
      { label: "p5", indices: [4] },
      { label: "p8-10", indices: [7, 8, 9] },
      { label: "p10", indices: [9] },
    ]);
  });

  it("saves edited PDFs with annotations, rotation, watermark, page numbers, and fillable forms", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([612, 792]);
    p1.drawText("Invoice #1001", { x: 50, y: 740, size: 14, font });
    const form = doc.getForm();
    const nameField = form.createTextField("customer_name");
    nameField.addToPage(p1, { x: 50, y: 650, width: 200, height: 24 });
    const checkField = form.createCheckBox("paid_box");
    checkField.addToPage(p1, { x: 50, y: 600, width: 16, height: 16 });
    const baseBytes = await doc.save();

    const sources = new Map<string, Uint8Array>([["main", baseBytes]]);
    const pageSpecs: PageSpec[] = [
      { id: "p1", sourceId: "main", sourcePageIndex: 0, rotation: 90, width: 612, height: 792 },
    ];
    const annotations: Annotation[] = [
      {
        id: "t1",
        pageId: "p1",
        kind: "text",
        x: 0.1,
        y: 0.2,
        width: 0.4,
        height: 0.06,
        text: "Approved by Accounting",
        fontSize: 12,
        fontFamily: "Helvetica",
        bold: true,
        italic: false,
        color: "#111827",
        backgroundColor: "transparent",
        opacity: 1,
      },
      {
        id: "n1",
        pageId: "p1",
        kind: "stickyNote",
        x: 0.7,
        y: 0.2,
        width: 0.04,
        height: 0.04,
        text: "Verify PO number",
        color: "#f59e0b",
        opacity: 1,
        createdAt: Date.now(),
      },
    ];

    const out = await buildEditedPdfBytes(
      sources,
      pageSpecs,
      annotations,
      { customer_name: "Acme Corp", paid_box: true },
      false,
      {},
      { enabled: true, text: "CONFIDENTIAL", color: "#ef4444", opacity: 0.25, fontSize: 48, angle: 45 },
      { enabled: true, format: "page-of", position: "bottom-center", startNumber: 1, fontSize: 10, color: "#334155", prefix: "", skipFirstPage: false }
    );

    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(1);
    expect(reloaded.getPage(0).getRotation().angle).toBe(90);
    expect(reloaded.getForm().getTextField("customer_name").getText()).toBe("Acme Corp");
    expect(reloaded.getForm().getCheckBox("paid_box").isChecked()).toBe(true);
  });
});

describe("Spreadsheet Formula Engine (sheetCore)", () => {
  it("evaluates SUM, AVERAGE, IF, SUMIF, COUNTIF, and prevents circular reference crashes", () => {
    const sheet: SheetData = {
      name: "Budget",
      rows: [
        ["Item", "Amount", "Category"],
        ["Rent", "1200", "Fixed"],
        ["Internet", "80", "Fixed"],
        ["Coffee", "20", "Variable"],
        ["Total", "=SUM(B2:B4)", "=IF(B5>1000, \"High\", \"Low\")"],
        ["Avg", "=AVERAGE(B2:B4)", "=COUNTIF(C2:C4, \"Fixed\")"],
        ["FixedSum", "=SUMIF(C2:C4, \"Fixed\", B2:B4)", "=C7"],
      ],
    };

    const grid = evaluateSheetGrid(sheet);
    expect(grid[4][1]).toBe("1300");
    expect(grid[4][2]).toBe("High");
    expect(grid[5][2]).toBe("2");
    expect(grid[6][1]).toBe("1280");
    // Circular reference should return an error token rather than overflowing the stack
    expect(grid[6][2]).toMatch(/#CIRC|#REF|ERR/i);
    expect(formatCellDisplay("1300", "currency")).toContain("1,300");
    expect(formatCellDisplay("0.25", "percent")).toBe("25%");
  });
});

describe("Text, RTF & Markdown utilities", () => {
  it("round-trips plain text through RTF cleanly", () => {
    const original = "Hello SnappyPDF\nLine 2 with {braces} & \\slash";
    const rtf = plainTextToRtf(original);
    expect(rtf.startsWith("{\\rtf1")).toBe(true);
    expect(rtfToPlainText(rtf)).toBe(original);
  });

  it("renders safe Markdown and blocks XSS payloads", () => {
    const md = [
      "# Heading",
      "- [x] Done",
      "[Click](https://example.com)",
      "[Bad](javascript:alert(1))",
      "<script>alert('xss')</script>",
    ].join("\n");
    const rendered = sanitizeHtml(markdownToHtml(md), { allowCheckboxes: true });
    expect(rendered).toContain("<h1>Heading</h1>");
    expect(rendered).toContain('type="checkbox"');
    expect(rendered).toContain('href="https://example.com"');
    expect(rendered).not.toContain('href="javascript:');
    expect(rendered).not.toContain("<script");
  });
});

describe("Stamp Scale & Default PDF Zoom Preferences", () => {
  it("clamps, persists, dispatches event, and scales stamp widths safely", () => {
    localStorage.clear();
    expect(loadStampScale()).toBe(DEFAULT_STAMP_SCALE);
    expect(clampStampScale(NaN)).toBe(DEFAULT_STAMP_SCALE);
    expect(clampStampScale(0.1)).toBe(0.4);
    expect(clampStampScale(5)).toBe(1.8);

    let eventDetail: number | null = null;
    const handler = (e: Event) => {
      eventDetail = (e as CustomEvent<number>).detail;
    };
    window.addEventListener(STAMP_SCALE_EVENT, handler);
    try {
      const saved = saveStampScale(0.75);
      expect(saved).toBe(0.75);
      expect(loadStampScale()).toBe(0.75);
      expect(eventDetail).toBe(0.75);
      expect(computeScaledStampWidth(0.2, 0.75)).toBeCloseTo(0.15, 5);
      expect(computeScaledStampWidth(0.01, 0.4)).toBe(0.016);
      expect(computeScaledStampWidth(0.7, 1.8)).toBe(0.85);
    } finally {
      window.removeEventListener(STAMP_SCALE_EVENT, handler);
    }
  });

  it("defaults PDF zoom to fit-width and persists user selection", () => {
    localStorage.clear();
    expect(loadDefaultPdfZoom()).toBe("fit-width");
    saveDefaultPdfZoom("fit-page");
    expect(loadDefaultPdfZoom()).toBe("fit-page");
    saveDefaultPdfZoom("100");
    expect(loadDefaultPdfZoom()).toBe("100");
    localStorage.setItem("snappypdf_default_pdf_zoom_v1", "invalid");
    expect(loadDefaultPdfZoom()).toBe("fit-width");
  });
});
