import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  computeSplitGroupsByBlankSeparators,
  computeSplitGroupsByBookmarks,
  isCanvasBlankPage,
} from "../utils/scanCleanup";
import { buildBookletSheets, chunkPagesIntoSheets } from "../utils/printEngine";
import {
  evaluateAndFormatSheetCell,
  evaluateCondFormatForCell,
  evaluateSheetCell,
  extractChartSeries,
} from "../utils/sheetCore";
import { sheetsToPdfBytes } from "../utils/pdfExport";
import {
  buildPptxBytes,
  createBlankPptxSlide,
  createStarterPresentation,
  parsePptxBytes,
} from "../utils/pptxIO";
import {
  DEFAULT_APPEARANCE,
  applyAppearanceToDom,
  loadAppearance,
  resolveThemeMode,
  saveAppearance,
} from "../utils/themeEngine";
import { SheetData } from "../types/document";

describe("v1.6.0 Scan Cleanup & Smart Split (#2)", () => {
  it("detects blank vs ink-filled canvases cleanly and zeroes temp canvas", () => {
    let createdTmp: { width: number; height: number } | null = null;
    const origCreate = document.createElement.bind(document);

    const makeMockCanvas = (fillByte: number) => ({
      width: 200,
      height: 260,
      fillByte,
    });

    const spy = vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      if (tag.toLowerCase() === "canvas") {
        let drawnFill = 255;
        const mock = {
          width: 0,
          height: 0,
          getContext: () => ({
            fillStyle: "",
            fillRect: () => {},
            drawImage: (src: { fillByte?: number }) => {
              drawnFill = src.fillByte ?? 255;
            },
            getImageData: (_x: number, _y: number, w: number, h: number) => ({
              data: new Uint8ClampedArray(w * h * 4).fill(drawnFill),
            }),
          }),
        };
        createdTmp = mock;
        return mock as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    });

    try {
      expect(isCanvasBlankPage(makeMockCanvas(255) as unknown as HTMLCanvasElement)).toBe(true);
      expect(createdTmp!.width).toBe(0);
      expect(isCanvasBlankPage(makeMockCanvas(40) as unknown as HTMLCanvasElement)).toBe(false);
      expect(createdTmp!.height).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("splits pages cleanly by blank separators and top-level bookmarks", () => {
    expect(computeSplitGroupsByBlankSeparators(7, new Set([2, 5]))).toEqual([
      { label: "doc_1", indices: [0, 1] },
      { label: "doc_2", indices: [3, 4] },
      { label: "doc_3", indices: [6] },
    ]);

    const groups = computeSplitGroupsByBookmarks(6, [
      { title: "Invoice A/B", pageIndex: 1, items: [] },
      { title: "Appendix", pageIndex: 4, items: [] },
    ]);
    expect(groups).toEqual([
      { label: "Front_Matter", indices: [0] },
      { label: "Invoice A_B", indices: [1, 2, 3] },
      { label: "Appendix", indices: [4, 5] },
    ]);
  });
});

describe("v1.6.0 Booklet Printing (#3)", () => {
  it("builds correct folded saddle-stitch spreads for 4, 5, and 8 pages", () => {
    expect(buildBookletSheets([0, 1, 2, 3])).toEqual([
      [3, 0],
      [1, 2],
    ]);
    expect(buildBookletSheets([0, 1, 2, 3, 4])).toEqual([
      [null, 0],
      [1, null],
      [null, 2],
      [3, 4],
    ]);
    expect(chunkPagesIntoSheets([0, 1, 2, 3, 4, 5, 6, 7], 2, true)).toEqual([
      [7, 0],
      [1, 6],
      [5, 2],
      [3, 4],
    ]);
  });
});

describe("v1.6.0 Excel Lookups, Conditional Formatting & Charts (#4)", () => {
  it("evaluates VLOOKUP, XLOOKUP, INDEX/MATCH, IFERROR, SUMIFS, COUNTIFS, DAYS, EDATE & ROUNDUP", () => {
    const sheet: SheetData = {
      name: "Sales",
      rows: [
        ["SKU", "Category", "Region", "Price", "FormulaTest"],
        ["A1", "Paper", "East", "10", '=VLOOKUP("B2",A2:D4,4,FALSE)'],
        ["B2", "Ink", "West", "45", '=VLOOKUP("Z9",A2:D4,4,FALSE)'],
        ["C3", "Ink", "East", "60", '=IFERROR(VLOOKUP("Z9",A2:D4,4,FALSE),"Missing")'],
        ["", "", "", "", '=XLOOKUP("C3",A2:A4,B2:B4,"None")'],
        ["", "", "", "", '=INDEX(D2:D4,MATCH("B2",A2:A4,0))'],
        ["", "", "", "", '=SUMIFS(D2:D4,B2:B4,"Ink",C2:C4,"East")'],
        ["", "", "", "", '=COUNTIFS(B2:B4,"Ink")'],
        ["", "", "", "", '=DAYS("2027-01-31","2027-01-01")'],
        ["", "", "", "", '=EDATE("2027-01-15",3)'],
        ["", "", "", "", "=ROUNDUP(3.1415,2)"],
        ["", "", "", "", "=ROUNDDOWN(3.1499,2)"],
      ],
      condFormats: [
        { id: "cf1", range: "D2:D4", op: "gt", value: "40", bg: "#dcfce7", color: "#166534", bold: true },
        { id: "cf2", range: "A2:A4", op: "contains", value: "A", bg: "#dbeafe", color: "#1e40af" },
      ],
      charts: [
        { id: "ch1", title: "Prices", kind: "bar", labelRange: "A2:A4", valueRange: "D2:D4" },
        { id: "ch2", title: "Trend", kind: "line", labelRange: "A2:A4", valueRange: "D2:D4" },
        { id: "ch3", title: "Share", kind: "pie", labelRange: "A2:A4", valueRange: "D2:D4" },
      ],
    };

    expect(evaluateSheetCell(sheet, 1, 4)).toBe("45");
    expect(evaluateSheetCell(sheet, 2, 4)).toBe("#N/A");
    expect(evaluateSheetCell(sheet, 3, 4)).toBe("Missing");
    expect(evaluateSheetCell(sheet, 4, 4)).toBe("Ink");
    expect(evaluateSheetCell(sheet, 5, 4)).toBe("45");
    expect(evaluateSheetCell(sheet, 6, 4)).toBe("60");
    expect(evaluateSheetCell(sheet, 7, 4)).toBe("2");
    expect(evaluateSheetCell(sheet, 8, 4)).toBe("30");
    expect(evaluateSheetCell(sheet, 9, 4)).toBe("2027-04-15");
    expect(evaluateSheetCell(sheet, 10, 4)).toBe("3.15");
    expect(evaluateSheetCell(sheet, 11, 4)).toBe("3.14");

    expect(evaluateCondFormatForCell(sheet, 1, 3, "10")).toBeNull();
    expect(evaluateCondFormatForCell(sheet, 2, 3, "45")?.bg).toBe("#dcfce7");
    expect(evaluateCondFormatForCell(sheet, 1, 0, "A1")?.bg).toBe("#dbeafe");

    expect(extractChartSeries(sheet, sheet.charts![0])).toEqual([
      { label: "A1", value: 10 },
      { label: "B2", value: 45 },
      { label: "C3", value: 60 },
    ]);
  });

  it("exports spreadsheets with Bar, Line & Pie vector charts to PDF cleanly", async () => {
    const sheet: SheetData = {
      name: "Budget",
      rows: [
        ["Quarter", "Revenue"],
        ["Q1", "1200"],
        ["Q2", "1850"],
        ["Q3", "1600"],
      ],
      charts: [
        { id: "c1", title: "Bar Revenue", kind: "bar", labelRange: "A2:A4", valueRange: "B2:B4" },
        { id: "c2", title: "Line Revenue", kind: "line", labelRange: "A2:A4", valueRange: "B2:B4" },
        { id: "c3", title: "Pie Revenue", kind: "pie", labelRange: "A2:A4", valueRange: "B2:B4" },
      ],
    };
    const pdfBytes = await sheetsToPdfBytes([sheet], "Annual Budget", (s, r, c) =>
      evaluateAndFormatSheetCell(s, r, c)
    );
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
  });
});

describe("v1.6.0 Editable PowerPoint Round-Trip (#6)", () => {
  it("serializes starter + edited slides with text, bullets, background, PNG image & speaker notes back into readable .pptx", async () => {
    const pres = createStarterPresentation("Q4 Office Review");
    const customSlide = createBlankPptxSlide(2, "content");
    customSlide.bgColor = "#f8fafc";
    customSlide.notes = "Remind team about deadline.";
    // 1x1 transparent PNG
    customSlide.elements.push({
      kind: "image",
      x: 0.7,
      y: 0.6,
      w: 0.2,
      h: 0.2,
      dataUrl:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    });
    pres.slides.push(customSlide);

    const bytes = await buildPptxBytes(pres);
    expect(bytes.length).toBeGreaterThan(500);

    const parsed = await parsePptxBytes(bytes);
    expect(parsed.slides).toHaveLength(3);

    const titleText =
      parsed.slides[0].elements[0].kind === "shape"
        ? parsed.slides[0].elements[0].paragraphs[0].runs.map((r) => r.text).join("")
        : "";
    expect(titleText).toBe("Q4 Office Review");

    expect(parsed.slides[2].notes).toBe("Remind team about deadline.");
    expect(parsed.slides[2].elements.some((el) => el.kind === "image")).toBe(true);
    expect(parsed.slides[2].bgColor.toLowerCase()).toBe("#f8fafc");
  });
});

describe("v1.6.1 System Theme, Contrast & UI Scale", () => {
  it("supports light, dark, system modes, clamps uiScale, and sets high-contrast --accent-on", () => {
    localStorage.clear();
    saveAppearance({ ...DEFAULT_APPEARANCE, mode: "system", uiScale: 5 });
    const loaded = loadAppearance();
    expect(loaded.mode).toBe("system");
    expect(loaded.uiScale).toBe(1.35);

    saveAppearance({ ...DEFAULT_APPEARANCE, mode: "dark", paletteId: "ink", uiScale: 0.2 });
    const loadedLow = loadAppearance();
    expect(loadedLow.uiScale).toBe(0.8);

    // Bright Swiss Ink Dark accent (#f4f4f5) must pick dark text on accent buttons
    applyAppearanceToDom(loadedLow);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--accent-on")).toBe("#111827");

    // Deep Ruby Light accent (#e11d48) must pick white text on accent buttons
    applyAppearanceToDom({ ...DEFAULT_APPEARANCE, mode: "light", paletteId: "ruby" });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--accent-on")).toBe("#ffffff");

    expect(["light", "dark"]).toContain(resolveThemeMode("system"));
  });
});
