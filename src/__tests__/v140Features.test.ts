import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  cropPdfPagesBytes,
  normalizePdfPageSizesBytes,
  resolveScopedPageIndices,
} from "../utils/pdfPageGeometry";
import {
  SIG_STORAGE_KEY,
  addSignatureVaultItem,
  findSignatureLinesInSpans,
  loadSignatureVault,
  removeSignatureVaultItem,
} from "../utils/signatureVault";
import {
  AUTOCOMPLETE_WORD_FORMS,
  applyProfileToWordHtml,
  buildAutoCompleteWordFormHtml,
} from "../utils/wordForms";
import { htmlToDocxBytes, sanitizeDocumentHtml } from "../utils/docxIO";
import { DEFAULT_AUTOFILL_PROFILE, OfficeAutoFillProfile } from "../utils/templatesAndAutofill";

const TEST_PROFILE: OfficeAutoFillProfile = {
  ...DEFAULT_AUTOFILL_PROFILE,
  fullName: "Jordan Lee",
  jobTitle: "Operations Manager",
  company: "Northstar Office Group",
  address: "500 Oak Ave, Suite 400",
  city: "Denver",
  state: "CO",
  zip: "80202",
  phone: "(555) 201-4400",
  fax: "(555) 201-4401",
  email: "jordan@northstar.example",
  website: "northstar.example",
  initials: "JL",
};

describe("PDF Page Crop, Scope & Uniform Resize (v1.4.0)", () => {
  it("resolves scoped page indices cleanly for odd, even, current, and custom ranges", () => {
    expect(resolveScopedPageIndices(6, 2, "current")).toEqual([2]);
    expect(resolveScopedPageIndices(6, 0, "odd")).toEqual([0, 2, 4]);
    expect(resolveScopedPageIndices(6, 0, "even")).toEqual([1, 3, 5]);
    expect(resolveScopedPageIndices(6, 0, "custom", "1-2, 5, 2")).toEqual([0, 1, 4]);
  });

  it("crops targeted PDF pages losslessly and keeps untouched pages unchanged", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([600, 800]);
    doc.addPage([600, 800]);
    const srcBytes = await doc.save();

    const cropped = await cropPdfPagesBytes(
      srcBytes,
      { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 },
      [0]
    );
    const out = await PDFDocument.load(cropped);
    expect(out.getPageCount()).toBe(2);
    expect(out.getPage(0).getCropBox().width).toBeCloseTo(480, 1);
    expect(out.getPage(0).getCropBox().height).toBeCloseTo(640, 1);
    expect(out.getPage(1).getCropBox().width).toBeCloseTo(600, 1);
    expect(out.getPage(1).getCropBox().height).toBeCloseTo(800, 1);
  });

  it("normalizes mixed-size PDF pages onto uniform Letter preserving landscape orientation", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([300, 420]); // portrait receipt
    p1.drawText("Receipt", { x: 20, y: 380, size: 12, font });
    const p2 = doc.addPage([900, 600]); // wide landscape sheet
    p2.drawText("Wide Sheet", { x: 20, y: 560, size: 12, font });
    const srcBytes = await doc.save();

    const outBytes = await normalizePdfPageSizesBytes(srcBytes, "letter", true);
    const out = await PDFDocument.load(outBytes);
    expect(out.getPageCount()).toBe(2);
    expect(out.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(out.getPage(1).getSize()).toEqual({ width: 792, height: 612 });
  });
});

describe("Signature & Initials Vault + Line Finder (v1.4.0)", () => {
  it("migrates legacy string[] signatures and supports add/remove", () => {
    localStorage.clear();
    localStorage.setItem(
      SIG_STORAGE_KEY,
      JSON.stringify(["data:image/png;base64,AAA=", "data:image/png;base64,BBB="])
    );

    const migrated = loadSignatureVault();
    expect(migrated).toHaveLength(2);
    expect(migrated[0].kind).toBe("signature");
    expect(migrated[0].dataUrl).toBe("data:image/png;base64,AAA=");

    const afterAdd = addSignatureVaultItem({
      label: "JL Initials",
      kind: "initials",
      dataUrl: "data:image/png;base64,INIT==",
    });
    expect(afterAdd[0].kind).toBe("initials");
    expect(afterAdd[0].label).toBe("JL Initials");

    const afterRemove = removeSignatureVaultItem(afterAdd[0].id);
    expect(afterRemove.some((x) => x.label === "JL Initials")).toBe(false);
  });

  it("detects signature and initials lines and deduplicates close hits", () => {
    const hits = findSignatureLinesInSpans("p1", 1, [
      { text: "1. Terms and conditions apply throughout this agreement.", x: 0.1, y: 0.2, width: 0.7, height: 0.02 },
      { text: "Authorized Signature: ______________________", x: 0.1, y: 0.72, width: 0.5, height: 0.02 },
      { text: "Signature", x: 0.12, y: 0.725, width: 0.1, height: 0.02 }, // duplicate close hit
      { text: "Initials Here: _____", x: 0.1, y: 0.85, width: 0.25, height: 0.02 },
    ]);
    expect(hits).toHaveLength(2);
    expect(hits[0].label).toContain("Authorized Signature");
    expect(hits[1].label).toContain("Initials Here");
  });
});

describe("Word Form Builder & Auto-Complete Forms (v1.4.0)", () => {
  it("builds all 6 auto-complete Word forms, preserves checkboxes through sanitization, and exports .docx", async () => {
    expect(AUTOCOMPLETE_WORD_FORMS).toHaveLength(6);
    for (const form of AUTOCOMPLETE_WORD_FORMS) {
      const raw = buildAutoCompleteWordFormHtml(form.id, TEST_PROFILE);
      const clean = sanitizeDocumentHtml(raw);
      expect(clean).toContain("Northstar Office Group");
      expect(clean).not.toContain("<script");
      if (form.id !== "nda-agreement") {
        expect(clean).toContain("☐");
      }
      const docxBytes = await htmlToDocxBytes(clean);
      expect(docxBytes.byteLength).toBeGreaterThan(1000);
    }
  });

  it("auto-fills data-wf-field elements and bracket tokens in existing Word HTML", () => {
    const html = `<p><span class="wf-field" data-wf-field="fullName">[Full Name]</span> — [Company] — [Phone]</p>`;
    const { html: out, filledCount } = applyProfileToWordHtml(html, TEST_PROFILE);
    expect(filledCount).toBe(3);
    expect(out).toContain("Jordan Lee");
    expect(out).toContain("Northstar Office Group");
    expect(out).toContain("(555) 201-4400");
  });
});
