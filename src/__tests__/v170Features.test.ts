import { describe, expect, it, beforeEach } from "vitest";
import { PDFDocument, PDFName } from "pdf-lib";
import * as XLSX from "xlsx";
import { parseMsgBytes } from "../utils/msgParser";
import { outlookItemToHtml, parseOutlookBytes } from "../utils/outlookIO";
import { detectDocKind } from "../utils/tauriBridge";
import { xlsxBytesToSheets } from "../utils/xlsxIO";
import {
  applyOfficePack,
  buildOfficePack,
  parseOfficePack,
  serializeOfficePack,
  summarizeOfficePack,
} from "../utils/officePack";
import { saveAppearance, loadAppearance, DEFAULT_APPEARANCE } from "../utils/themeEngine";
import { saveAutoFillProfile, loadAutoFillProfile, saveCustomTemplatesList, loadCustomTemplates } from "../utils/templatesAndAutofill";
import { saveCustomStampsList, loadCustomStamps } from "../utils/stampLibrary";
import { saveSnippets, loadSnippets } from "../utils/snippetsVault";
import {
  buildMatchSnippet,
  searchDocumentBytes,
  searchDocumentSources,
} from "../utils/folderSearch";
import {
  createTableOfContentsPdfBytes,
  embedPdfOutlines,
  shiftOutlinePageIndices,
} from "../utils/pdfBookmarksAndBates";
import { htmlToDocxBytes } from "../utils/docxIO";
import { saveDefaultPdfZoom, loadDefaultPdfZoom } from "../utils/dropPrefs";
import { saveStampScale, loadStampScale } from "../utils/stampLibrary";

const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;
const NOSTREAM = 0xffffffff;

function utf16LeBytes(str: string): Uint8Array {
  const buf = new Uint8Array((str.length + 1) * 2);
  const dv = new DataView(buf.buffer);
  for (let i = 0; i < str.length; i++) {
    dv.setUint16(i * 2, str.charCodeAt(i), true);
  }
  dv.setUint16(str.length * 2, 0, true);
  return buf;
}

function writeDirEntry(
  buf: Uint8Array,
  index: number,
  name: string,
  objectType: number,
  leftId: number,
  rightId: number,
  childId: number,
  startSector: number,
  streamSize: number
) {
  const base = index * 128;
  const dv = new DataView(buf.buffer, buf.byteOffset + base, 128);
  const nameBytes = name ? utf16LeBytes(name) : new Uint8Array(0);
  const copyLen = Math.min(64, nameBytes.byteLength);
  buf.set(nameBytes.subarray(0, copyLen), base);
  dv.setUint16(64, name ? copyLen : 0, true);
  dv.setUint8(66, objectType);
  dv.setUint8(67, 1); // black node
  dv.setUint32(68, leftId, true);
  dv.setUint32(72, rightId, true);
  dv.setUint32(76, childId, true);
  dv.setUint32(116, startSector, true);
  dv.setUint32(120, streamSize, true);
}

/**
 * Builds a minimal valid CFB v3 (512-byte sector) Outlook .msg binary
 * storing all streams as regular FAT sectors (with streamSize >= 4096 cutoff bypassed by setting cutoff = 0).
 */
function buildSyntheticMsgBytes(opts: {
  subject: string;
  senderName: string;
  senderEmail: string;
  to: string;
  textBody: string;
  htmlBody?: string;
  filetime?: bigint;
  attachment?: { filename: string; contentType: string; bytes: Uint8Array };
}): Uint8Array {
  const SECTOR_SIZE = 512;
  const streams: Array<{ name: string; data: Uint8Array; parent: "root" | "attach" }> = [
    { name: "__substg1.0_0037001F", data: utf16LeBytes(opts.subject), parent: "root" },
    { name: "__substg1.0_0C1A001F", data: utf16LeBytes(opts.senderName), parent: "root" },
    { name: "__substg1.0_5D01001F", data: utf16LeBytes(opts.senderEmail), parent: "root" },
    { name: "__substg1.0_0E04001F", data: utf16LeBytes(opts.to), parent: "root" },
    { name: "__substg1.0_1000001F", data: utf16LeBytes(opts.textBody), parent: "root" },
  ];

  if (opts.htmlBody) {
    streams.push({
      name: "__substg1.0_10130102",
      data: new TextEncoder().encode(opts.htmlBody),
      parent: "root",
    });
  }

  if (opts.filetime !== undefined) {
    const props = new Uint8Array(48);
    const pdv = new DataView(props.buffer);
    pdv.setUint16(32, 0x0040, true); // PT_SYSTIME
    pdv.setUint16(34, 0x0039, true); // PR_CLIENT_SUBMIT_TIME
    pdv.setUint32(40, Number(opts.filetime & 0xffffffffn), true);
    pdv.setUint32(44, Number((opts.filetime >> 32n) & 0xffffffffn), true);
    streams.push({ name: "__properties_version1.0", data: props, parent: "root" });
  }

  if (opts.attachment) {
    streams.push(
      { name: "__substg1.0_3707001F", data: utf16LeBytes(opts.attachment.filename), parent: "attach" },
      { name: "__substg1.0_370E001F", data: utf16LeBytes(opts.attachment.contentType), parent: "attach" },
      { name: "__substg1.0_37010102", data: opts.attachment.bytes, parent: "attach" }
    );
  }

  const rootStreams = streams.filter((s) => s.parent === "root");
  const attachStreams = streams.filter((s) => s.parent === "attach");

  // Layout sectors: 0 = FAT, 1..dirCount = Directory, then stream sectors
  const totalDirEntries = 1 + rootStreams.length + (attachStreams.length > 0 ? 1 + attachStreams.length : 0);
  const dirSectors = Math.ceil((totalDirEntries * 128) / SECTOR_SIZE);

  const sectorChunks: Uint8Array[] = [];
  const fat: number[] = [];

  const fatSectorIdx = 0;
  sectorChunks.push(new Uint8Array(SECTOR_SIZE)); // placeholder for FAT
  fat.push(FATSECT);

  const firstDirSector = sectorChunks.length;
  for (let i = 0; i < dirSectors; i++) {
    sectorChunks.push(new Uint8Array(SECTOR_SIZE));
    fat.push(i === dirSectors - 1 ? ENDOFCHAIN : firstDirSector + i + 1);
  }

  const allocStream = (data: Uint8Array): number => {
    if (data.byteLength === 0) return ENDOFCHAIN;
    const startSec = sectorChunks.length;
    const nSec = Math.ceil(data.byteLength / SECTOR_SIZE);
    for (let i = 0; i < nSec; i++) {
      const sec = new Uint8Array(SECTOR_SIZE);
      sec.set(data.subarray(i * SECTOR_SIZE, Math.min(data.byteLength, (i + 1) * SECTOR_SIZE)));
      sectorChunks.push(sec);
      fat.push(i === nSec - 1 ? ENDOFCHAIN : startSec + i + 1);
    }
    return startSec;
  };

  // Build directory table linearly via right-sibling chains for simplicity
  const dirBuf = new Uint8Array(dirSectors * SECTOR_SIZE);
  const rootChildId = 1;
  writeDirEntry(dirBuf, 0, "Root Entry", 5, NOSTREAM, NOSTREAM, rootChildId, ENDOFCHAIN, 0);

  let nextIdx = 1;
  const attachDirIdx = attachStreams.length > 0 ? 1 + rootStreams.length : -1;

  for (let i = 0; i < rootStreams.length; i++) {
    const s = rootStreams[i];
    const startSec = allocStream(s.data);
    const rightSibling =
      i < rootStreams.length - 1 ? nextIdx + 1 : attachDirIdx >= 0 ? attachDirIdx : NOSTREAM;
    writeDirEntry(dirBuf, nextIdx, s.name, 2, NOSTREAM, rightSibling, NOSTREAM, startSec, s.data.byteLength);
    nextIdx++;
  }

  if (attachDirIdx >= 0) {
    const firstAttChildIdx = attachDirIdx + 1;
    writeDirEntry(
      dirBuf,
      attachDirIdx,
      "__attach_version1.0_#00000000",
      1,
      NOSTREAM,
      NOSTREAM,
      firstAttChildIdx,
      ENDOFCHAIN,
      0
    );
    nextIdx++;
    for (let i = 0; i < attachStreams.length; i++) {
      const s = attachStreams[i];
      const startSec = allocStream(s.data);
      const rightSibling = i < attachStreams.length - 1 ? nextIdx + 1 : NOSTREAM;
      writeDirEntry(dirBuf, nextIdx, s.name, 2, NOSTREAM, rightSibling, NOSTREAM, startSec, s.data.byteLength);
      nextIdx++;
    }
  }

  // Copy directory bytes into directory sectors
  for (let i = 0; i < dirSectors; i++) {
    sectorChunks[firstDirSector + i].set(dirBuf.subarray(i * SECTOR_SIZE, (i + 1) * SECTOR_SIZE));
  }

  // Write FAT sector
  const fatBuf = new Uint8Array(SECTOR_SIZE);
  const fdv = new DataView(fatBuf.buffer);
  for (let i = 0; i < SECTOR_SIZE / 4; i++) {
    fdv.setUint32(i * 4, i < fat.length ? fat[i] : FREESECT, true);
  }
  sectorChunks[fatSectorIdx] = fatBuf;

  // Header
  const header = new Uint8Array(SECTOR_SIZE);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  const hdv = new DataView(header.buffer);
  hdv.setUint16(24, 0x003e, true); // minor version
  hdv.setUint16(26, 0x0003, true); // major version 3
  hdv.setUint16(28, 0xfffe, true); // little-endian
  hdv.setUint16(30, 9, true); // 512-byte sectors
  hdv.setUint16(32, 6, true); // 64-byte mini sectors
  hdv.setUint32(44, 1, true); // num FAT sectors
  hdv.setUint32(48, firstDirSector, true);
  hdv.setUint32(56, 0, true); // mini stream cutoff 0 so all streams use regular FAT
  hdv.setUint32(60, ENDOFCHAIN, true);
  hdv.setUint32(64, 0, true);
  hdv.setUint32(68, ENDOFCHAIN, true);
  hdv.setUint32(72, 0, true);
  for (let i = 0; i < 109; i++) {
    hdv.setUint32(76 + i * 4, i === 0 ? fatSectorIdx : FREESECT, true);
  }

  const total = new Uint8Array((1 + sectorChunks.length) * SECTOR_SIZE);
  total.set(header, 0);
  sectorChunks.forEach((sec, idx) => total.set(sec, (idx + 1) * SECTOR_SIZE));
  return total;
}

describe("v1.7.0 Outlook .msg & Legacy .xls Support", () => {
  it("parses synthetic OLE2/CFB .msg with sender, FILETIME date, sanitized HTML, text, and attachments", () => {
    const attachmentBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    // 2026-05-15T14:30:00Z in Windows FILETIME
    const unixMs = BigInt(Date.UTC(2026, 4, 15, 14, 30, 0));
    const filetime = unixMs * 10000n + 116444736000000000n;

    const msgBytes = buildSyntheticMsgBytes({
      subject: "Quarterly Invoice #8842",
      senderName: "Alex Rivera",
      senderEmail: "alex@acme.example",
      to: "billing@office.example",
      textBody: "Please see attached invoice for May.",
      htmlBody: '<p>Please see <b>attached invoice</b>.<script>alert(1)</script></p>',
      filetime,
      attachment: {
        filename: "Invoice_8842.pdf",
        contentType: "application/pdf",
        bytes: attachmentBytes,
      },
    });

    expect(detectDocKind("Invoice_8842.msg")).toBe("outlook");
    const parsed = parseOutlookBytes(msgBytes, "Invoice_8842.msg");
    expect(parsed.kind).toBe("eml");
    if (parsed.kind !== "eml") return;

    expect(parsed.sourceFormat).toBe("msg");
    expect(parsed.subject).toBe("Quarterly Invoice #8842");
    expect(parsed.from).toBe("Alex Rivera <alex@acme.example>");
    expect(parsed.to).toBe("billing@office.example");
    expect(parsed.date).toContain("2026");
    expect(parsed.textBody).toContain("attached invoice");
    expect(parsed.htmlBody).toContain("attached invoice");
    expect(parsed.htmlBody).not.toContain("<script");
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0].filename).toBe("Invoice_8842.pdf");
    expect(parsed.attachments[0].contentType).toBe("application/pdf");
    expect(Array.from(parsed.attachments[0].bytes)).toEqual(Array.from(attachmentBytes));

    const html = outlookItemToHtml(parsed);
    expect(html).toContain("Quarterly Invoice #8842");
    expect(html).toContain("Invoice_8842.pdf");
    expect(html).not.toContain("<script");
  });

  it("throws a descriptive error on corrupt or non-OLE2 .msg buffers", () => {
    expect(() => parseMsgBytes(new Uint8Array([1, 2, 3]))).toThrow(/valid Outlook .msg/i);
    expect(() => parseMsgBytes(new Uint8Array(600))).toThrow(/OLE2 signature/i);
  });

  it("detects and reads legacy BIFF8 .xls spreadsheets", () => {
    expect(detectDocKind("legacy_report.xls")).toBe("xlsx");
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ["Vendor", "Amount"],
      ["Paper Supply", 142.5],
      ["Total", { t: "n", f: "SUM(B2:B2)", v: 142.5 }],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, "Expenses");
    const xlsBytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "biff8" }) as ArrayBuffer);

    const sheets = xlsxBytesToSheets(xlsBytes, false);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].name).toBe("Expenses");
    expect(sheets[0].rows[1][0]).toBe("Paper Supply");
    expect(sheets[0].rows[1][1]).toBe("142.5");
  });
});

describe("v1.7.0 Office Pack (.snappypack)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("exports, validates, merges, and replaces office configurations safely", () => {
    saveAppearance({ ...DEFAULT_APPEARANCE, mode: "dark", paletteId: "cobalt", uiScale: 1.1 });
    saveDefaultPdfZoom("115");
    saveStampScale(1.25);
    saveAutoFillProfile({
      fullName: "Jordan Lee",
      jobTitle: "Office Manager",
      company: "Acme Corp",
      address: "100 Main St",
      city: "Austin",
      state: "TX",
      zip: "78701",
      phone: "555-0100",
      fax: "555-0101",
      email: "jordan@acme.example",
      website: "acme.example",
      initials: "JL",
    });
    saveCustomStampsList([
      {
        id: "st-1",
        kind: "text",
        label: "PAID",
        color: "#16a34a",
        includeDate: true,
        aspectRatio: 3,
        widthFraction: 0.2,
        createdAt: 1000,
      },
    ]);
    saveSnippets([
      {
        id: "sn-1",
        title: "Net 30 Clause",
        category: "billing",
        body: "Due in 30 days.",
        updatedAt: 1000,
      },
    ]);
    saveCustomTemplatesList([
      {
        id: "tp-1",
        name: "Standard Fax",
        kind: "docx",
        html: "<p>Fax</p>",
        createdAt: 1000,
      },
    ]);

    const sel = { appearance: true, profile: true, stamps: true, snippets: true, templates: true };
    const pack = buildOfficePack(sel, "HQ Standard Pack");
    const serialized = serializeOfficePack(pack);
    const parsed = parseOfficePack(serialized);
    const summary = summarizeOfficePack(parsed);

    expect(summary.packName).toBe("HQ Standard Pack");
    expect(summary.hasAppearance).toBe(true);
    expect(summary.hasProfile).toBe(true);
    expect(summary.stampsCount).toBe(1);
    expect(summary.snippetsCount).toBe(1);
    expect(summary.templatesCount).toBe(1);

    // Seed different local state, then MERGE
    localStorage.clear();
    saveCustomStampsList([
      {
        id: "st-local",
        kind: "text",
        label: "RECEIVED",
        aspectRatio: 3,
        widthFraction: 0.2,
        createdAt: 2000,
      },
    ]);
    const mergeRes = applyOfficePack(parsed, sel, "merge");
    expect(mergeRes.appliedAppearance?.paletteId).toBe("cobalt");
    expect(loadAppearance().mode).toBe("dark");
    expect(loadDefaultPdfZoom()).toBe("115");
    expect(loadStampScale()).toBe(1.25);
    expect(loadAutoFillProfile().company).toBe("Acme Corp");
    expect(loadCustomStamps().map((s) => s.label).sort()).toEqual(["PAID", "RECEIVED"]);
    expect(loadSnippets().map((s) => s.title)).toContain("Net 30 Clause");
    expect(loadCustomTemplates().map((t) => t.name)).toContain("Standard Fax");

    // REPLACE mode overwrites local stamp list cleanly
    applyOfficePack(parsed, { ...sel, appearance: false }, "replace");
    expect(loadCustomStamps().map((s) => s.label)).toEqual(["PAID"]);
  });

  it("rejects malformed or wrong-format Office Packs", () => {
    expect(() => parseOfficePack("not json")).toThrow(/not a valid JSON/i);
    expect(() => parseOfficePack(JSON.stringify({ format: "other", version: 1 }))).toThrow(
      /Unrecognized file format/i
    );
    expect(() =>
      parseOfficePack(JSON.stringify({ format: "snappypdf-office-pack", version: 99 }))
    ).toThrow(/Unsupported Office Pack version/i);
  });
});

describe("v1.7.0 Folder-Wide Search", () => {
  it("builds accurate snippet highlight offsets", () => {
    const text = "The quick brown fox jumps over invoice INV-2026-9941 in the archive.";
    const idx = text.indexOf("INV-2026-9941");
    const res = buildMatchSnippet(text, idx, "INV-2026-9941".length, 15);
    expect(res.snippet.slice(res.matchStart, res.matchStart + res.matchLength)).toBe("INV-2026-9941");
  });

  it("searches across .docx, .xlsx, .eml, .msg, and .txt sources with filters and abort", async () => {
    const docxBytes = await htmlToDocxBytes("<p>Client contract reference INV-7701 signed.</p>");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Ref", "Desc"],
        ["INV-7701", "Annual Maintenance"],
      ]),
      "Invoices"
    );
    const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const emlBytes = new TextEncoder().encode(
      "Subject: Follow-up on INV-7701\r\nFrom: ops@test.example\r\n\r\nHello team."
    );
    const msgBytes = buildSyntheticMsgBytes({
      subject: "Approved inv-7701",
      senderName: "Sam",
      senderEmail: "sam@test.example",
      to: "ap@test.example",
      textBody: "Ready to pay INV-7701.",
    });
    const txtBytes = new TextEncoder().encode("Notes line 1\nSecond line mentions INV-7701 here.");

    const sources = [
      { path: "C:\\docs\\a.docx", name: "a.docx", relativePath: "a.docx", kind: "docx" as const, readBytes: async () => docxBytes },
      { path: "C:\\docs\\b.xlsx", name: "b.xlsx", relativePath: "b.xlsx", kind: "xlsx" as const, readBytes: async () => xlsxBytes },
      { path: "C:\\docs\\c.eml", name: "c.eml", relativePath: "mail\\c.eml", kind: "outlook" as const, readBytes: async () => emlBytes },
      { path: "C:\\docs\\d.msg", name: "d.msg", relativePath: "mail\\d.msg", kind: "outlook" as const, readBytes: async () => msgBytes },
      { path: "C:\\docs\\e.txt", name: "e.txt", relativePath: "e.txt", kind: "text" as const, readBytes: async () => txtBytes },
    ];

    const allRes = await searchDocumentSources(sources, "INV-7701");
    expect(allRes.scannedFiles).toBe(5);
    expect(allRes.matches.length).toBeGreaterThanOrEqual(5);
    expect(allRes.matches.some((m) => m.fileName === "b.xlsx" && m.locationLabel.includes("Invoices"))).toBe(true);
    expect(allRes.matches.some((m) => m.fileName === "d.msg")).toBe(true);
    expect(allRes.matches.some((m) => m.fileName === "e.txt" && m.locationLabel === "Line 2")).toBe(true);

    // Filter by xlsx only
    const xlsxOnly = await searchDocumentSources(sources, "INV-7701", { filterKind: "xlsx" });
    expect(xlsxOnly.scannedFiles).toBe(1);
    expect(xlsxOnly.matches.every((m) => m.kind === "xlsx")).toBe(true);

    // Case-sensitive check on lowercase query inside .msg subject
    const csHit = await searchDocumentBytes(
      { path: "d.msg", name: "d.msg", relativePath: "d.msg", kind: "outlook", bytes: msgBytes },
      "inv-7701",
      { caseSensitive: true }
    );
    expect(csHit).toHaveLength(1);
    expect(csHit[0].snippet.slice(csHit[0].matchStart, csHit[0].matchStart + csHit[0].matchLength)).toBe("inv-7701");

    // AbortSignal stops immediately
    const ctrl = new AbortController();
    ctrl.abort();
    const abortedRes = await searchDocumentSources(sources, "INV-7701", { signal: ctrl.signal });
    expect(abortedRes.aborted).toBe(true);
    expect(abortedRes.matches).toHaveLength(0);
  });
});

describe("v1.7.0 Smart Packet Builder (TOC + Bookmarks)", () => {
  it("prepends TOC cover page and embeds native PDF /Outlines for merged packet files", async () => {
    const packet = await PDFDocument.create();
    packet.addPage([612, 792]); // Doc A (page 0)
    packet.addPage([612, 792]); // Doc B (page 1)
    packet.addPage([612, 792]); // Doc B cont (page 2)

    const rawOutlines = [
      { title: "01 Cover Memo", pageIndex: 0, items: [] },
      { title: "02 Invoice Packet", pageIndex: 1, items: [] },
    ];
    const { tocBytes, tocPageCount } = await createTableOfContentsPdfBytes(
      rawOutlines,
      "Packet Table of Contents"
    );
    const tocDoc = await PDFDocument.load(tocBytes);
    const tocPages = await packet.copyPages(tocDoc, tocDoc.getPageIndices());
    for (let i = tocPages.length - 1; i >= 0; i--) {
      packet.insertPage(0, tocPages[i]);
    }
    embedPdfOutlines(packet, shiftOutlinePageIndices(rawOutlines, tocPageCount));

    const savedBytes = await packet.save();
    const reloaded = await PDFDocument.load(savedBytes);
    expect(reloaded.getPageCount()).toBe(3 + tocPageCount);
    expect(reloaded.catalog.has(PDFName.of("Outlines"))).toBe(true);
  });
});
