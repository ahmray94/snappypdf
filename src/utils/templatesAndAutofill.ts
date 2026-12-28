import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { DocKind, SheetData } from "../types/document";
import { padColWidths, padSheetRows } from "./xlsxIO";

export interface OfficeAutoFillProfile {
  fullName: string;
  jobTitle: string;
  company: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  fax: string;
  email: string;
  website: string;
  initials: string;
}

export const DEFAULT_AUTOFILL_PROFILE: OfficeAutoFillProfile = {
  fullName: "",
  jobTitle: "",
  company: "",
  address: "",
  city: "",
  state: "",
  zip: "",
  phone: "",
  fax: "",
  email: "",
  website: "",
  initials: "",
};

const PROFILE_KEY = "snappypdf_autofill_profile_v1";
const TEMPLATES_KEY = "snappypdf_custom_templates_v1";

export function loadAutoFillProfile(): OfficeAutoFillProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return { ...DEFAULT_AUTOFILL_PROFILE };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_AUTOFILL_PROFILE, ...(parsed || {}) };
  } catch {
    return { ...DEFAULT_AUTOFILL_PROFILE };
  }
}

export function saveAutoFillProfile(profile: OfficeAutoFillProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore quota errors
  }
}

export function formatTodayLong(): string {
  return new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function formatTodayShort(): string {
  return new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export function formatFullAddress(profile: OfficeAutoFillProfile): string {
  const csz = [profile.city, profile.state].filter(Boolean).join(", ");
  const line2 = [csz, profile.zip].filter(Boolean).join(" ").trim();
  return [profile.address.trim(), line2].filter(Boolean).join(", ");
}

/**
 * Matches a PDF AcroForm field name (e.g. "Full_Name", "CompanyName", "Phone_Number", "Date1")
 * to the corresponding value in the user's saved Office Auto-Fill Profile.
 */
export function matchFormFieldToProfile(
  fieldName: string,
  profile: OfficeAutoFillProfile
): string | null {
  const norm = fieldName.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!norm) return null;

  const parts = profile.fullName.trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] || "";
  const lastName = parts.length > 1 ? parts[parts.length - 1] : "";

  if (norm.includes("email") || norm.includes("mail")) {
    return profile.email.trim() || null;
  }
  if (norm.includes("fax")) {
    return profile.fax.trim() || null;
  }
  if (norm.includes("phone") || norm.includes("tel") || norm.includes("mobile") || norm.includes("cell")) {
    return profile.phone.trim() || null;
  }
  if (norm.includes("website") || norm.includes("url") || norm.includes("web")) {
    return profile.website.trim() || null;
  }
  if (norm.includes("initial")) {
    if (profile.initials.trim()) return profile.initials.trim();
    if (firstName && lastName) return `${firstName[0]}${lastName[0]}`.toUpperCase();
    return null;
  }
  if (norm.includes("company") || norm.includes("organization") || norm.includes("business") || norm.includes("firm") || norm.includes("employer")) {
    return profile.company.trim() || null;
  }
  if (norm.includes("title") || norm.includes("position") || norm.includes("role")) {
    return profile.jobTitle.trim() || null;
  }
  if (norm.includes("zip") || norm.includes("postal")) {
    return profile.zip.trim() || null;
  }
  if (norm === "state" || norm.endsWith("state") || norm.includes("province")) {
    return profile.state.trim() || null;
  }
  if (norm === "city" || norm.endsWith("city")) {
    return profile.city.trim() || null;
  }
  if (norm.includes("street") || norm.includes("address1") || norm === "address" || norm.endsWith("address")) {
    const fullAddr = norm === "address" || norm.includes("fulladdress")
      ? formatFullAddress(profile)
      : profile.address.trim() || formatFullAddress(profile);
    return fullAddr || null;
  }
  if (norm.includes("firstname") || norm === "first") {
    return firstName || null;
  }
  if (norm.includes("lastname") || norm === "last" || norm.includes("surname")) {
    return lastName || null;
  }
  if (norm.includes("name") || norm.includes("printedby") || norm.includes("preparedby") || norm.includes("contact")) {
    return profile.fullName.trim() || null;
  }
  if (norm === "date" || norm.endsWith("date") || norm.includes("today")) {
    return formatTodayShort();
  }
  return null;
}

export interface CustomSavedTemplate {
  id: string;
  name: string;
  kind: "pdf" | "docx" | "xlsx" | "text";
  createdAt: number;
  html?: string;
  sheets?: SheetData[];
  text?: string;
  pdfBase64?: string;
}

export function loadCustomTemplates(): CustomSavedTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomTemplate(
  tpl: Omit<CustomSavedTemplate, "id" | "createdAt">
): CustomSavedTemplate[] {
  const existing = loadCustomTemplates();
  const next: CustomSavedTemplate = {
    ...tpl,
    id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  const updated = [next, ...existing].slice(0, 20);
  localStorage.setItem(TEMPLATES_KEY, JSON.stringify(updated));
  return updated;
}

export function deleteCustomTemplate(id: string): CustomSavedTemplate[] {
  const updated = loadCustomTemplates().filter((t) => t.id !== id);
  try {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export interface BuiltInTemplateMeta {
  id: "fax-cover" | "invoice" | "checklist-pdf" | "memo" | "expense-log";
  title: string;
  subtitle: string;
  kind: DocKind;
  accent: string;
}

export const BUILTIN_TEMPLATES: BuiltInTemplateMeta[] = [
  {
    id: "fax-cover",
    title: "Fax Cover Sheet",
    subtitle: "Pre-filled with your office sender details & urgency checkboxes",
    kind: "docx",
    accent: "#2563eb",
  },
  {
    id: "invoice",
    title: "Business Invoice",
    subtitle: "Auto-calculating Excel invoice with line totals, tax & grand total",
    kind: "xlsx",
    accent: "#16a34a",
  },
  {
    id: "checklist-pdf",
    title: "Office Task Checklist",
    subtitle: "Printable PDF ready for [✓], [✗], and In Progress stamps",
    kind: "pdf",
    accent: "#e11d48",
  },
  {
    id: "memo",
    title: "Company Memo / Letterhead",
    subtitle: "Clean office header pre-populated from your Auto-Fill Profile",
    kind: "docx",
    accent: "#7c3aed",
  },
  {
    id: "expense-log",
    title: "Expense & Mileage Log",
    subtitle: "Spreadsheet tracker with automatic SUM totals & currency formatting",
    kind: "xlsx",
    accent: "#0d9488",
  },
];

export function buildFaxCoverHtml(profile: OfficeAutoFillProfile): string {
  const company = escapeHtml(profile.company || "YOUR COMPANY NAME");
  const from = escapeHtml(profile.fullName || "Sender Name");
  const phone = escapeHtml(profile.phone || "(555) 000-0000");
  const fax = escapeHtml(profile.fax || "(555) 000-0001");
  const addr = escapeHtml(formatFullAddress(profile) || "123 Office Park Dr, Suite 100");
  const date = escapeHtml(formatTodayLong());

  return `
    <h1>FAX COVER SHEET</h1>
    <p><strong>${company}</strong> &nbsp;|&nbsp; ${addr}</p>
    <table>
      <tr><th>TO:</th><td>Recipient Name</td><th>FROM:</th><td>${from}</td></tr>
      <tr><th>COMPANY:</th><td>Recipient Company</td><th>DATE:</th><td>${date}</td></tr>
      <tr><th>FAX NUMBER:</th><td>(555) 000-0000</td><th>PHONE:</th><td>${phone}</td></tr>
      <tr><th>RE:</th><td>Subject / Reference #</td><th>RETURN FAX:</th><td>${fax}</td></tr>
      <tr><th>PAGES:</th><td>1 (including cover)</td><th>PRIORITY:</th><td>☐ Urgent &nbsp; ☐ For Review &nbsp; ☐ Please Reply</td></tr>
    </table>
    <h3>Comments / Notes:</h3>
    <p>Please find the attached documents for your review. Contact our office at ${phone} if any pages are missing or unclear.</p>
    <blockquote><strong>Confidentiality Notice:</strong> This facsimile transmission may contain privileged and confidential information intended solely for the named recipient.</blockquote>
  `;
}

export function buildMemoHtml(profile: OfficeAutoFillProfile): string {
  const company = escapeHtml(profile.company || "COMPANY MEMORANDUM");
  const from = escapeHtml(
    [profile.fullName, profile.jobTitle].filter(Boolean).join(" — ") || "Your Name"
  );
  const contact = escapeHtml(
    [profile.phone, profile.email, profile.website].filter(Boolean).join("  •  ") ||
      "office@company.com"
  );
  const date = escapeHtml(formatTodayLong());

  return `
    <h1>${company}</h1>
    <p>${contact}</p>
    <table>
      <tr><th>TO:</th><td>All Office Staff / Recipient</td></tr>
      <tr><th>FROM:</th><td>${from}</td></tr>
      <tr><th>DATE:</th><td>${date}</td></tr>
      <tr><th>SUBJECT:</th><td>Office Update / Action Required</td></tr>
    </table>
    <h2>Summary</h2>
    <p>Write a concise summary of the update or decision here.</p>
    <h2>Action Items</h2>
    <ul>
      <li>First action item and target completion date</li>
      <li>Second action item and responsible person</li>
      <li>Follow-up review scheduled for next week</li>
    </ul>
  `;
}

export function buildInvoiceSheets(profile: OfficeAutoFillProfile): SheetData[] {
  const company = profile.company || "Your Company Name";
  const contact =
    [formatFullAddress(profile), profile.phone, profile.email].filter(Boolean).join(" • ") ||
    "123 Business St • (555) 000-0000";
  const today = formatTodayShort();
  const invNo = `INV-${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}01`;

  const rows = padSheetRows([
    [company, "", "", "INVOICE", ""],
    [contact, "", "", `Invoice #: ${invNo}`, ""],
    ["Bill To: Client Name / Company", "", "", `Date: ${today}`, ""],
    ["", "", "", "", ""],
    ["Description", "Qty", "Unit Price", "Taxable", "Line Total"],
    ["Professional Services", "2", "150.00", "Yes", "=B6*C6"],
    ["Document Processing & Filing", "1", "75.00", "Yes", "=B7*C7"],
    ["Courier / Postage", "1", "18.50", "No", "=B8*C8"],
    ["", "", "", "", ""],
    ["", "", "", "Subtotal", "=SUM(E6:E8)"],
    ["", "", "", "Tax (7%)", "=ROUND(E10*0.07, 2)"],
    ["", "", "", "TOTAL DUE", "=E10+E11"],
  ]);

  return [
    {
      name: "Invoice",
      rows,
      colWidths: padColWidths([260, 64, 110, 110, 120], rows[0].length),
      styles: {
        "0:0": { bold: true },
        "0:3": { bold: true, align: "right" },
        "4:0": { bold: true, bg: "#eef2ff" },
        "4:1": { bold: true, bg: "#eef2ff", align: "center" },
        "4:2": { bold: true, bg: "#eef2ff", align: "right" },
        "4:3": { bold: true, bg: "#eef2ff", align: "center" },
        "4:4": { bold: true, bg: "#eef2ff", align: "right" },
        "5:2": { numFormat: "currency" },
        "5:4": { numFormat: "currency" },
        "6:2": { numFormat: "currency" },
        "6:4": { numFormat: "currency" },
        "7:2": { numFormat: "currency" },
        "7:4": { numFormat: "currency" },
        "9:3": { bold: true, align: "right" },
        "9:4": { bold: true, numFormat: "currency" },
        "10:3": { align: "right" },
        "10:4": { numFormat: "currency" },
        "11:3": { bold: true, align: "right", bg: "#dcfce7" },
        "11:4": { bold: true, numFormat: "currency", bg: "#dcfce7" },
      },
      freezeHeader: false,
    },
  ];
}

export function buildExpenseLogSheets(profile: OfficeAutoFillProfile): SheetData[] {
  const preparedBy = profile.fullName || "Employee Name";
  const today = formatTodayShort();
  const rows = padSheetRows([
    ["OFFICE EXPENSE & MILEAGE LOG", "", "", "", ""],
    [`Prepared By: ${preparedBy}`, "", "", `Date: ${today}`, ""],
    ["", "", "", "", ""],
    ["Date", "Category", "Description", "Miles", "Amount"],
    [today, "Office Supplies", "Printer paper & toner", "0", "48.50"],
    [today, "Travel / Mileage", "Client site visit (round trip)", "24", "=D6*0.67"],
    [today, "Postage", "Certified mail", "0", "9.25"],
    ["", "", "", "", ""],
    ["", "", "TOTALS", "=SUM(D5:D7)", "=SUM(E5:E7)"],
  ]);

  return [
    {
      name: "Expenses",
      rows,
      colWidths: padColWidths([105, 135, 240, 75, 115], rows[0].length),
      styles: {
        "0:0": { bold: true },
        "3:0": { bold: true, bg: "#f0fdf4" },
        "3:1": { bold: true, bg: "#f0fdf4" },
        "3:2": { bold: true, bg: "#f0fdf4" },
        "3:3": { bold: true, bg: "#f0fdf4", align: "right" },
        "3:4": { bold: true, bg: "#f0fdf4", align: "right" },
        "4:4": { numFormat: "currency" },
        "5:4": { numFormat: "currency" },
        "6:4": { numFormat: "currency" },
        "8:2": { bold: true, align: "right" },
        "8:3": { bold: true, align: "right" },
        "8:4": { bold: true, numFormat: "currency", bg: "#dcfce7" },
      },
      freezeHeader: false,
    },
  ];
}

export async function buildChecklistPdfBytes(
  profile: OfficeAutoFillProfile
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);

  const company = profile.company.trim() || "OFFICE TASK CHECKLIST";
  const metaLine = [
    profile.fullName ? `Prepared by: ${profile.fullName}` : "",
    `Date: ${formatTodayLong()}`,
  ]
    .filter(Boolean)
    .join("   |   ");

  page.drawText(company.toUpperCase().slice(0, 60), {
    x: 48,
    y: 734,
    size: 18,
    font: fontBold,
    color: rgb(0.11, 0.14, 0.2),
  });

  page.drawText(metaLine.slice(0, 85), {
    x: 48,
    y: 712,
    size: 10.5,
    font: fontReg,
    color: rgb(0.4, 0.45, 0.52),
  });

  page.drawLine({
    start: { x: 48, y: 700 },
    end: { x: 564, y: 700 },
    thickness: 1.5,
    color: rgb(0.88, 0.11, 0.28),
  });

  page.drawText("Status", { x: 48, y: 678, size: 10, font: fontBold, color: rgb(0.35, 0.4, 0.48) });
  page.drawText("Task / Item Description", {
    x: 98,
    y: 678,
    size: 10,
    font: fontBold,
    color: rgb(0.35, 0.4, 0.48),
  });
  page.drawText("Owner / Notes", {
    x: 418,
    y: 678,
    size: 10,
    font: fontBold,
    color: rgb(0.35, 0.4, 0.48),
  });

  const rowCount = 15;
  let y = 648;
  for (let i = 0; i < rowCount; i++) {
    // Crisp empty square ready for SnappyPDF [✓] or [✗] stamps!
    page.drawRectangle({
      x: 52,
      y: y - 4,
      width: 18,
      height: 18,
      borderColor: rgb(0.65, 0.7, 0.78),
      borderWidth: 1.1,
    });

    page.drawText(`${i + 1}.`, {
      x: 80,
      y: y + 1,
      size: 10,
      font: fontReg,
      color: rgb(0.45, 0.5, 0.58),
    });

    page.drawLine({
      start: { x: 98, y: y - 4 },
      end: { x: 564, y: y - 4 },
      thickness: 0.7,
      color: rgb(0.82, 0.85, 0.9),
    });

    y -= 39;
  }

  page.drawText("Tip: Use SnappyPDF [Check], [X], or In Progress stamps in the top toolbar to mark items off.", {
    x: 48,
    y: 34,
    size: 8.5,
    font: fontReg,
    color: rgb(0.5, 0.55, 0.62),
  });

  return await doc.save();
}
