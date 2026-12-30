import { describe, expect, it } from "vitest";
import { detectDocKind } from "../utils/tauriBridge";
import {
  decodeMimeHeaderValue,
  parseEmlBytes,
  parseIcsBytes,
  parseVcfBytes,
} from "../utils/outlookIO";
import { convertFileToPdfBytes } from "../utils/fileToPdf";

const encoder = new TextEncoder();

describe("Expanded Office & Outlook File Detection (v1.4.1)", () => {
  it("detects Word, Excel, PowerPoint variants and Outlook items", () => {
    expect(detectDocKind("contract.dotx")).toBe("docx");
    expect(detectDocKind("macro_memo.docm")).toBe("docx");
    expect(detectDocKind("template.dotm")).toBe("docx");

    expect(detectDocKind("budget.xlsm")).toBe("xlsx");
    expect(detectDocKind("ledger.xlsb")).toBe("xlsx");
    expect(detectDocKind("invoice.xltx")).toBe("xlsx");
    expect(detectDocKind("template.xltm")).toBe("xlsx");

    expect(detectDocKind("show.ppsx")).toBe("pptx");
    expect(detectDocKind("deck.potx")).toBe("pptx");
    expect(detectDocKind("slides.pptm")).toBe("pptx");
    expect(detectDocKind("kiosk.ppsm")).toBe("pptx");

    expect(detectDocKind("message.eml")).toBe("outlook");
    expect(detectDocKind("meeting.ics")).toBe("outlook");
    expect(detectDocKind("contact.vcf")).toBe("outlook");
  });
});

describe("Outlook Parser & PDF Export (.eml, .ics, .vcf)", () => {
  it("decodes RFC 2047 UTF-8 headers cleanly", () => {
    const raw = "=?UTF-8?B?SW52b2ljZSAjNDIg4oCUIFJlYWR5?=";
    expect(decodeMimeHeaderValue(raw)).toBe("Invoice #42 — Ready");
  });

  it("parses multipart .eml with quoted-printable text, sanitized HTML, and base64 attachment", () => {
    const attBytes = encoder.encode("%PDF-1.4\nhello");
    const attB64 = btoa(String.fromCharCode(...attBytes));
    const eml = [
      "From: Billing <billing@example.com>",
      "To: Office <office@example.com>",
      "Subject: =?UTF-8?Q?Monthly_Statement_=2310?=",
      "Date: Mon, 12 Jan 2026 09:30:00 -0700",
      'Content-Type: multipart/mixed; boundary="BOUNDARY123"',
      "",
      "--BOUNDARY123",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Hello team,=0ATotal due is $125.00.",
      "--BOUNDARY123",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<div><p>Hello <b>team</b></p><script>alert(1)</script></div>",
      "--BOUNDARY123",
      'Content-Type: application/pdf; name="statement.pdf"',
      'Content-Disposition: attachment; filename="statement.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      attB64,
      "--BOUNDARY123--",
    ].join("\r\n");

    const parsed = parseEmlBytes(encoder.encode(eml));
    expect(parsed.subject).toBe("Monthly Statement #10");
    expect(parsed.from).toBe("Billing <billing@example.com>");
    expect(parsed.textBody).toContain("Total due is $125.00.");
    expect(parsed.htmlBody).toContain("<b>team</b>");
    expect(parsed.htmlBody).not.toContain("<script");
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0].filename).toBe("statement.pdf");
    expect(new TextDecoder().decode(parsed.attachments[0].bytes)).toBe("%PDF-1.4\nhello");
  });

  it("parses folded RFC 5545 .ics calendar events", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "SUMMARY:Quarterly Budget Rev",
      " iew Meeting",
      "DTSTART:20260415T143000Z",
      "DTEND:20260415T153000Z",
      "LOCATION:Conference Room B\\, 2nd Floor",
      "ORGANIZER;CN=Alex Manager:mailto:alex@example.com",
      "ATTENDEE;CN=Jordan Lee:mailto:jordan@example.com",
      "STATUS:CONFIRMED",
      "DESCRIPTION:Agenda:\\n1. Review invoices\\n2. Finalize Q2 budget",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsed = parseIcsBytes(encoder.encode(ics));
    expect(parsed.events).toHaveLength(1);
    const ev = parsed.events[0];
    expect(ev.summary).toBe("Quarterly Budget Review Meeting");
    expect(ev.location).toBe("Conference Room B, 2nd Floor");
    expect(ev.organizer).toBe("Alex Manager <alex@example.com>");
    expect(ev.attendees).toEqual(["Jordan Lee <jordan@example.com>"]);
    expect(ev.status).toBe("CONFIRMED");
    expect(ev.description).toContain("\n1. Review invoices");
  });

  it("parses .vcf contact cards with multiple phones, emails, and structured address", () => {
    const vcf = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN:Taylor Brooks",
      "ORG:Horizon Supplies LLC",
      "TITLE:Account Director",
      "TEL;TYPE=WORK,VOICE:(555) 333-0100",
      "TEL;TYPE=CELL:(555) 333-0199",
      "EMAIL;TYPE=WORK:taylor@horizon.example",
      "ADR;TYPE=WORK:;;742 Evergreen Ter;Austin;TX;78701;USA",
      "URL:https://horizon.example",
      "NOTE:Preferred vendor for paper & toner",
      "END:VCARD",
    ].join("\r\n");

    const parsed = parseVcfBytes(encoder.encode(vcf));
    expect(parsed.contacts).toHaveLength(1);
    const c = parsed.contacts[0];
    expect(c.fullName).toBe("Taylor Brooks");
    expect(c.organization).toBe("Horizon Supplies LLC");
    expect(c.phones).toHaveLength(2);
    expect(c.emails[0].value).toBe("taylor@horizon.example");
    expect(c.addresses[0]).toContain("742 Evergreen Ter");
    expect(c.website).toBe("https://horizon.example");
  });

  it("converts .eml, .ics, and .vcf directly into valid PDF bytes", async () => {
    const sampleEml = encoder.encode("Subject: Test\r\nFrom: a@example.com\r\n\r\nHello PDF");
    const sampleIcs = encoder.encode("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Sync\r\nEND:VEVENT\r\nEND:VCALENDAR");
    const sampleVcf = encoder.encode("BEGIN:VCARD\r\nFN:Sam Doe\r\nEMAIL:sam@example.com\r\nEND:VCARD");

    const emlPdf = await convertFileToPdfBytes("test.eml", "outlook", sampleEml);
    const icsPdf = await convertFileToPdfBytes("invite.ics", "outlook", sampleIcs);
    const vcfPdf = await convertFileToPdfBytes("card.vcf", "outlook", sampleVcf);

    for (const out of [emlPdf, icsPdf, vcfPdf]) {
      expect(out.byteLength).toBeGreaterThan(500);
      expect(String.fromCharCode(...out.slice(0, 5))).toBe("%PDF-");
    }
  });
});
