import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, StandardFonts, rgb } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { buildEditedPdfBytes, sanitizePdfBytesMetadata } from "../utils/pdfExport";
import { Annotation, OcrLineResult, PageSpec } from "../types/document";

// Valid 1x1 solid black PNG for deterministic headless permanent-redaction testing
const ONE_PX_BLACK_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0x60, 0x60, 0x60, 0x00,
  0x00, 0x00, 0x04, 0x00, 0x01, 0x27, 0x34, 0x27,
  0x0a, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

async function createTwoPageConfidentialPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Secret HR File");
  doc.setAuthor("Jane Confidential");
  doc.setSubject("Payroll SSN");
  doc.setKeywords(["classified", "ssn"]);
  doc.setCreator("InternalHRApp");
  doc.setProducer("InternalProducer");

  const font = await doc.embedFont(StandardFonts.Helvetica);

  const p1 = doc.addPage([612, 792]);
  p1.drawText("TOP SECRET SSN: 123-45-6789", { x: 72, y: 700, size: 16, font, color: rgb(0, 0, 0) });

  const p2 = doc.addPage([612, 792]);
  p2.drawText("Public Summary Page Two", { x: 72, y: 700, size: 16, font, color: rgb(0, 0, 0) });

  return await doc.save();
}

async function extractTextByPage(bytes: Uint8Array): Promise<string[]> {
  const task = pdfjsLib.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
    isEvalSupported: false,
  });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((it) => ("str" in it && typeof it.str === "string" ? it.str : ""))
        .join(" ");
      pages.push(text);
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}

describe("True Permanent Redaction & Metadata Sanitization", () => {
  it("permanently destroys redacted page text, drops overlapping OCR, keeps unredacted pages vector, and scrubs metadata", async () => {
    const srcBytes = await createTwoPageConfidentialPdf();
    const sources = new Map<string, Uint8Array>([["main", srcBytes]]);
    const pageSpecs: PageSpec[] = [
      { id: "p1", sourceId: "main", sourcePageIndex: 0, rotation: 0, width: 612, height: 792 },
      { id: "p2", sourceId: "main", sourcePageIndex: 1, rotation: 0, width: 612, height: 792 },
    ];
    const annotations: Annotation[] = [
      {
        id: "red-1",
        pageId: "p1",
        kind: "redact",
        x: 0.1,
        y: 0.08,
        width: 0.6,
        height: 0.08,
        color: "#000000",
        fillColor: "#000000",
        strokeWidth: 1,
        opacity: 1,
      },
    ];
    const ocrLayers: Record<string, OcrLineResult[]> = {
      p1: [
        { text: "123-45-6789", x: 0.2, y: 0.1, width: 0.25, height: 0.03 },
        { text: "SAFE FOOTER LINE", x: 0.1, y: 0.85, width: 0.3, height: 0.03 },
      ],
    };

    const redactedBytes = await buildEditedPdfBytes(
      sources,
      pageSpecs,
      annotations,
      {},
      false,
      ocrLayers,
      undefined,
      undefined,
      {
        permanentRedaction: true,
        renderRedactedPageToPng: async () => ({
          pngBytes: ONE_PX_BLACK_PNG,
          widthPt: 612,
          heightPt: 792,
        }),
      }
    );

    const extracted = await extractTextByPage(redactedBytes);
    expect(extracted).toHaveLength(2);

    // Page 1: sensitive vector text AND overlapping OCR text MUST be completely gone
    expect(extracted[0]).not.toContain("123-45-6789");
    expect(extracted[0]).not.toContain("TOP SECRET");
    // Non-overlapping OCR line is preserved
    expect(extracted[0]).toContain("SAFE FOOTER LINE");

    // Page 2: unredacted page remains intact vector text
    expect(extracted[1]).toContain("Public Summary Page Two");

    // Metadata scrubbed
    const loaded = await PDFDocument.load(redactedBytes);
    expect(loaded.getTitle() || "").toBe("");
    expect(loaded.getAuthor() || "").toBe("");
    expect(loaded.getSubject() || "").toBe("");
    expect(loaded.getKeywords() || "").toBe("");
    expect(loaded.getCreator() || "").toBe("");
    expect(loaded.catalog.get(PDFName.of("Metadata"))).toBeUndefined();
  });

  it("keeps vector text intact when permanentRedaction is false (session checkpoint)", async () => {
    const srcBytes = await createTwoPageConfidentialPdf();
    const sources = new Map<string, Uint8Array>([["main", srcBytes]]);
    const pageSpecs: PageSpec[] = [
      { id: "p1", sourceId: "main", sourcePageIndex: 0, rotation: 0, width: 612, height: 792 },
    ];
    const annotations: Annotation[] = [
      {
        id: "red-1",
        pageId: "p1",
        kind: "redact",
        x: 0.1,
        y: 0.08,
        width: 0.6,
        height: 0.08,
        color: "#000000",
        fillColor: "#000000",
        strokeWidth: 1,
        opacity: 1,
      },
    ];

    const draftBytes = await buildEditedPdfBytes(
      sources,
      pageSpecs,
      annotations,
      {},
      false,
      {},
      undefined,
      undefined,
      { permanentRedaction: false }
    );
    const extracted = await extractTextByPage(draftBytes);
    expect(extracted[0]).toContain("123-45-6789");
  });

  it("sanitizePdfBytesMetadata strips Info fields cleanly", async () => {
    const srcBytes = await createTwoPageConfidentialPdf();
    const cleaned = await sanitizePdfBytesMetadata(srcBytes);
    const loaded = await PDFDocument.load(cleaned);
    expect(loaded.getAuthor() || "").toBe("");
    expect(loaded.getTitle() || "").toBe("");
    expect(loaded.getSubject() || "").toBe("");
  });
});
