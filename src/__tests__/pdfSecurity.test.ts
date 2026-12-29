import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { encryptPdfBytes } from "../utils/pdfSecurity";
import { buildEditedPdfBytes } from "../utils/pdfExport";

async function createSamplePdf(text: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Confidential Proposal");
  doc.setAuthor("SnappyPDF QA");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText(text, { x: 72, y: 700, size: 18, font, color: rgb(0, 0, 0) });
  return await doc.save();
}

async function extractPdfTextWithPassword(
  bytes: Uint8Array,
  password?: string
): Promise<string> {
  const task = pdfjsLib.getDocument({
    data: bytes.slice(),
    password,
    useWorkerFetch: false,
    isEvalSupported: false,
  });
  const doc = await task.promise;
  try {
    const parts: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      for (const item of tc.items) {
        if ("str" in item && typeof item.str === "string") {
          parts.push(item.str);
        }
      }
    }
    return parts.join(" ");
  } finally {
    await doc.destroy();
  }
}

describe("AES-256 PDF 2.0 (V=5, R=6) Encryption", () => {
  it("encrypts with V=5, R=6, AESV3, Perms and decrypts cleanly in pdf.js", async () => {
    const secretText = "SnappyPDF AES-256 Commercial Verification 987654";
    const plainBytes = await createSamplePdf(secretText);

    const encrypted = await encryptPdfBytes(plainBytes, {
      userPassword: "UserPass!2026",
      ownerPassword: "OwnerMaster#2026",
      allowPrint: true,
      allowCopy: false,
      allowModify: false,
    });

    // Verify PDF 2.0 AES-256 encryption dictionary markers
    const ascii = new TextDecoder("latin1").decode(encrypted);
    expect(ascii).toContain("/V 5");
    expect(ascii).toContain("/R 6");
    expect(ascii).toContain("/Length 256");
    expect(ascii).toContain("/AESV3");
    expect(ascii).toContain("/Perms");
    // Plaintext content must NOT appear in raw encrypted bytes
    expect(ascii).not.toContain(secretText);

    // 1. Opening without password must fail with NEED_PASSWORD
    await expect(extractPdfTextWithPassword(encrypted)).rejects.toMatchObject({
      name: "PasswordException",
      code: 1,
    });

    // 2. Opening with wrong password must fail with INCORRECT_PASSWORD
    await expect(extractPdfTextWithPassword(encrypted, "WrongPassword")).rejects.toMatchObject({
      name: "PasswordException",
      code: 2,
    });

    // 3. Opening with user password succeeds and decrypts exact text
    const userDecrypted = await extractPdfTextWithPassword(encrypted, "UserPass!2026");
    expect(userDecrypted).toContain(secretText);

    // 4. Opening with owner password succeeds and decrypts exact text
    const ownerDecrypted = await extractPdfTextWithPassword(encrypted, "OwnerMaster#2026");
    expect(ownerDecrypted).toContain(secretText);
  });

  it("supports UTF-8 / Unicode passwords in Revision 6", async () => {
    const plainBytes = await createSamplePdf("Unicode Password Payload");
    const unicodePass = "P@sswörd-日本語-2026!";

    const encrypted = await encryptPdfBytes(plainBytes, {
      userPassword: unicodePass,
      ownerPassword: unicodePass,
    });

    const text = await extractPdfTextWithPassword(encrypted, unicodePass);
    expect(text).toContain("Unicode Password Payload");
  });

  it("refuses to silently corrupt encrypted PDFs when saving without an unlocked proxy", async () => {
    const plainBytes = await createSamplePdf("Protected Statement");
    const encrypted = await encryptPdfBytes(plainBytes, { userPassword: "secret" });
    const sources = new Map<string, Uint8Array>([["main", encrypted]]);
    await expect(
      buildEditedPdfBytes(
        sources,
        [{ id: "p1", sourceId: "main", sourcePageIndex: 0, rotation: 0 }],
        []
      )
    ).rejects.toThrow(/encrypted/i);
  });
});
