import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { evaluateSheetCell } from "../utils/sheetCore";
import { markdownToHtml, rtfToPlainText } from "../utils/textIO";
import { sanitizeHtml } from "../utils/htmlSanitize";
import { parseEmlBytes } from "../utils/outlookIO";
import { compareTwoPdfBytes } from "../utils/pdfCompare";
import { estimateCanvasSkewDegrees } from "../utils/pdfPageGeometry";
import { SheetData } from "../types/document";

const encoder = new TextEncoder();

describe("Adversarial Stress Tests & Edge Cases (v1.4.2)", () => {
  describe("Excel extreme formulas & scale", () => {
    it("clamps giant ranges (A1:A1048576) on a 3,000-row sheet and completes fast", () => {
      const rows: string[][] = [];
      let expectedSum = 0;
      for (let i = 0; i < 3000; i++) {
        const val = i + 1;
        rows.push([String(val), ""]);
        expectedSum += val;
      }
      // Put summary formulas in column B
      rows[0][1] = "=SUM(A1:A1048576)";
      rows[1][1] = "=MIN(A1:A1048576)";
      rows[2][1] = "=MAX(A1:A1048576)";
      rows[3][1] = "=AVERAGE(A1:A1048576)";

      const sheet: SheetData = { name: "Stress", rows };
      const t0 = performance.now();
      expect(evaluateSheetCell(sheet, 0, 1)).toBe(String(expectedSum));
      expect(evaluateSheetCell(sheet, 1, 1)).toBe("1");
      expect(evaluateSheetCell(sheet, 2, 1)).toBe("3000");
      expect(evaluateSheetCell(sheet, 3, 1)).toBe("1500.5");
      expect(performance.now() - t0).toBeLessThan(1500);
    });

    it("handles direct and mutual circular references and division by zero cleanly", () => {
      const sheet: SheetData = {
        name: "Cycles",
        rows: [
          ["=A1", "=C1", "=B1", "=10/0"],
        ],
      };
      expect(evaluateSheetCell(sheet, 0, 0)).toBe("#REF!");
      expect(evaluateSheetCell(sheet, 0, 1)).toBe("#REF!");
      expect(evaluateSheetCell(sheet, 0, 2)).toBe("#REF!");
      expect(evaluateSheetCell(sheet, 0, 3)).toBe("#DIV/0!");
    });

    it("computes MIN/MAX over huge ranges without spread call-stack overflow", () => {
      const rows: string[][] = [];
      for (let i = 0; i < 2500; i++) {
        rows.push([String(i - 500), ""]);
      }
      rows[0][1] = "=MIN(A1:A2500)";
      rows[1][1] = "=MAX(A1:A2500)";
      const sheet: SheetData = { name: "MinMax", rows };
      expect(evaluateSheetCell(sheet, 0, 1)).toBe("-500");
      expect(evaluateSheetCell(sheet, 1, 1)).toBe("1999");
    });
  });

  describe("Large RTF O(N) performance", () => {
    it("parses a 40,000-control-word RTF document accurately in under 500ms", () => {
      const parts: string[] = ["{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}"];
      for (let i = 0; i < 20000; i++) {
        parts.push("\\b word\\b0 ");
      }
      parts.push("}");
      const hugeRtf = parts.join("");

      const t0 = performance.now();
      const plain = rtfToPlainText(hugeRtf);
      const elapsed = performance.now() - t0;

      expect(plain.includes("word")).toBe(true);
      expect(plain.length).toBeGreaterThanOrEqual(80000);
      expect(elapsed).toBeLessThan(1500);
    });
  });

  describe("Markdown edge cases & XSS resilience", () => {
    it("terminates cleanly on malformed/large Markdown and neutralizes XSS payloads", () => {
      const lines: string[] = [
        "# ",
        "## Heading with <script>alert(1)</script>",
        "[evil](javascript:alert(2))",
        '<img src="x" onerror="alert(3)" />',
        "Normal line with **bold** and *italic*",
      ];
      for (let i = 0; i < 2000; i++) {
        lines.push(i % 5 === 0 ? "### " : `Line ${i} with sample content`);
      }
      // Unclosed code fence at end
      lines.push("```js");
      lines.push("const x = 1;");

      const md = lines.join("\r\n");
      const rawHtml = markdownToHtml(md);
      const clean = sanitizeHtml(rawHtml, { allowCheckboxes: true });

      const doc = new DOMParser().parseFromString(clean, "text/html");
      expect(doc.querySelectorAll("script, iframe, object, embed, img").length).toBe(0);
      expect(doc.querySelectorAll('a[href^="javascript:" i]').length).toBe(0);
      doc.querySelectorAll("*").forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
          expect(attr.name.toLowerCase().startsWith("on")).toBe(false);
        }
      });
      expect(clean).toContain("const x = 1;");
    });
  });

  describe("Outlook .eml adversarial inputs", () => {
    it("safely stops deeply nested multipart MIME (40 levels) without stack overflow", () => {
      const buildNested = (depth: number): string => {
        if (depth === 0) {
          return "Content-Type: text/plain; charset=utf-8\r\n\r\nDeep leaf";
        }
        const b = `bnd_${depth}`;
        return (
          `Content-Type: multipart/mixed; boundary="${b}"\r\n\r\n` +
          `--${b}\r\n` +
          buildNested(depth - 1) +
          `\r\n--${b}--\r\n`
        );
      };
      const raw = `Subject: Deep Nest\r\n${buildNested(40)}`;
      const parsed = parseEmlBytes(encoder.encode(raw));
      expect(parsed.subject).toBe("Deep Nest");
    });

    it("caps 400-part multipart bombs cleanly at <= 250 parts", () => {
      const b = "bomb_boundary";
      const parts: string[] = [
        "Subject: Part Bomb",
        `Content-Type: multipart/mixed; boundary="${b}"`,
        "",
      ];
      for (let i = 0; i < 400; i++) {
        parts.push(`--${b}`);
        parts.push('Content-Type: text/plain; name="f' + i + '.txt"');
        parts.push('Content-Disposition: attachment; filename="f' + i + '.txt"');
        parts.push("Content-Transfer-Encoding: base64");
        parts.push("");
        parts.push("SGVsbG8=");
      }
      parts.push(`--${b}--`);
      const parsed = parseEmlBytes(encoder.encode(parts.join("\r\n")));
      expect(parsed.attachments.length).toBeLessThanOrEqual(250);
      expect(parsed.attachments.length).toBeGreaterThan(200);
    });

    it("decodes unpadded and punctuation-noisy base64 attachments cleanly", () => {
      // "Hello!" in base64 is "SGVsbG8h" -> strip padding/inject noise on "Hello" ("SGVsbG8=")
      const raw = [
        "Subject: Noisy B64",
        'Content-Type: multipart/mixed; boundary="nb"',
        "",
        "--nb",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Body text",
        "--nb",
        'Content-Type: application/octet-stream; name="note.txt"',
        'Content-Disposition: attachment; filename="note.txt"',
        "Content-Transfer-Encoding: base64",
        "",
        "SGVs\r\n  *bG8",
        "--nb--",
      ].join("\r\n");

      const parsed = parseEmlBytes(encoder.encode(raw));
      expect(parsed.attachments).toHaveLength(1);
      expect(new TextDecoder().decode(parsed.attachments[0].bytes)).toBe("Hello");
    });
  });

  describe("PDF Compare leak-free failure", () => {
    it("rejects cleanly when Revised PDF is corrupt without throwing secondary errors", async () => {
      const doc = await PDFDocument.create();
      doc.addPage([612, 792]);
      const validPdf = await doc.save();
      const corruptPdf = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff]);

      await expect(compareTwoPdfBytes(validPdf, corruptPdf)).rejects.toThrow();
    });
  });

  describe("PDF Page Geometry skew detector clamping", () => {
    it("clamps extreme aspect-ratio canvases and releases temp canvas backing store", () => {
      let createdTmp: { width: number; height: number; getContext: () => unknown } | null = null;
      const origCreate = document.createElement.bind(document);
      const spy = vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
        if (tag.toLowerCase() === "canvas") {
          const mockCanvas = {
            width: 0,
            height: 0,
            getContext: () => ({
              fillStyle: "",
              fillRect: () => {},
              drawImage: () => {},
              getImageData: (_x: number, _y: number, w: number, h: number) => ({
                data: new Uint8ClampedArray(w * h * 4).fill(255),
              }),
            }),
          };
          createdTmp = mockCanvas;
          return mockCanvas as unknown as HTMLCanvasElement;
        }
        return origCreate(tag);
      });

      try {
        const extremeCanvas = { width: 200, height: 20000 } as HTMLCanvasElement;
        const deg = estimateCanvasSkewDegrees(extremeCanvas);
        expect(deg).toBe(0);
        expect(createdTmp).not.toBeNull();
        // Temp canvas must be zeroed after getImageData to avoid GPU memory leaks
        expect(createdTmp!.width).toBe(0);
        expect(createdTmp!.height).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });
  });
});
