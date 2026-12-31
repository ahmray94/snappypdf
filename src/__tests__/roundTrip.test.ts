import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  generateSelfSignedPfx,
  parsePfxCertificate,
  signPdfWithPfx,
  verifyPdfDigitalSignature,
} from "../utils/pdfDigitalSign";
import { docxBytesToHtml, htmlToDocxBytes } from "../utils/docxIO";
import { sheetsToXlsxBytes, xlsxBytesToSheets } from "../utils/xlsxIO";
import { buildEditedPdfBytes, createBlankPdfBytes } from "../utils/pdfExport";
import { PageSpec, SheetData } from "../types/document";

describe("Digital Certificate Signing (PFX / PKCS#7)", () => {
  it("generates a self-signed PFX, signs a PDF, verifies it, and detects tampering", async () => {
    const pfxBytes = generateSelfSignedPfx({
      commonName: "Jane QA Signer",
      organization: "SnappyPDF LLC",
      email: "qa@snappypdf.test",
      password: "CertPassword123!",
      validYears: 2,
    });

    const parsed = parsePfxCertificate(pfxBytes, "CertPassword123!");
    expect(parsed.commonName).toBe("Jane QA Signer");
    expect(parsed.organization).toBe("SnappyPDF LLC");

    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([612, 792]).drawText("Binding Commercial Agreement", { x: 72, y: 700, size: 16, font });
    const rawPdf = await doc.save();

    const { signedBytes, signer } = await signPdfWithPfx(rawPdf, pfxBytes, "CertPassword123!", {
      reason: "Contract Approval",
      location: "Denver, CO",
      addVisibleSeal: true,
      sealPageIndex: 0,
    });
    expect(signer.commonName).toBe("Jane QA Signer");

    const verified = verifyPdfDigitalSignature(signedBytes);
    expect(verified.hasSignature).toBe(true);
    expect(verified.valid).toBe(true);
    expect(verified.signerName).toBe("Jane QA Signer");
    expect(verified.message).toContain("Certificate trust has not been verified");

    const appended = new Uint8Array(signedBytes.length + 1);
    appended.set(signedBytes);
    expect(verifyPdfDigitalSignature(appended).valid).toBe(false);

    // Flip a byte inside the signed document body (outside /Contents) and confirm tamper detection
    const tampered = signedBytes.slice();
    tampered[20] ^= 0xff;
    const tamperedVerify = verifyPdfDigitalSignature(tampered);
    expect(tamperedVerify.hasSignature).toBe(true);
    expect(tamperedVerify.valid).toBe(false);
  }, 15000);
});

describe("Office Document Round-Trips (DOCX & XLSX/CSV)", () => {
  it("round-trips HTML through .docx while preserving structure and stripping XSS", async () => {
    const html = `<h1>Quarterly Report</h1><p>Revenue grew <b>24%</b>.</p><script>alert(1)</script><table><tr><td>Q1</td><td>$10,000</td></tr></table>`;
    const docxBytes = await htmlToDocxBytes(html);
    expect(docxBytes.length).toBeGreaterThan(500);

    const roundTripped = await docxBytesToHtml(docxBytes);
    expect(roundTripped).toContain("Quarterly Report");
    expect(roundTripped).toContain("24%");
    expect(roundTripped).toContain("$10,000");
    expect(roundTripped.toLowerCase()).not.toContain("<script");
  });

  it("round-trips multi-sheet Excel workbooks with formulas and CSV", () => {
    const sheets: SheetData[] = [
      {
        name: "Invoices",
        rows: [
          ["Client", "Total"],
          ["Acme", "500"],
          ["Globex", "750"],
          ["Sum", "=SUM(B2:B3)"],
        ],
      },
      {
        name: "Notes",
        rows: [["Status", "Ready"]],
      },
    ];

    const xlsxBytes = sheetsToXlsxBytes(sheets, false);
    const decoded = xlsxBytesToSheets(xlsxBytes, false);
    expect(decoded.length).toBe(2);
    expect(decoded[0].name).toBe("Invoices");
    expect(decoded[0].rows[1][0]).toBe("Acme");
    expect(decoded[0].rows[3][1]).toBe("=SUM(B2:B3)");
    expect(decoded[1].name).toBe("Notes");

    const csvBytes = sheetsToXlsxBytes([sheets[0]], true);
    const decodedCsv = xlsxBytesToSheets(csvBytes, true);
    expect(decodedCsv[0].rows[1][0]).toBe("Acme");
  });

  it("merges multiple PDF sources and blank pages cleanly", async () => {
    const blankA = await createBlankPdfBytes();
    const blankB = await createBlankPdfBytes();
    const sources = new Map<string, Uint8Array>([
      ["main", blankA],
      ["extra", blankB],
    ]);
    const specs: PageSpec[] = [
      { id: "p1", sourceId: "main", sourcePageIndex: 0, rotation: 0, width: 612, height: 792 },
      { id: "p2", sourceId: "blank", sourcePageIndex: -1, rotation: 0, width: 612, height: 792 },
      { id: "p3", sourceId: "extra", sourcePageIndex: 0, rotation: 180, width: 612, height: 792 },
    ];
    const merged = await buildEditedPdfBytes(sources, specs, []);
    const doc = await PDFDocument.load(merged);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getPage(2).getRotation().angle).toBe(180);
  });
});
