import {
  OfficeAutoFillProfile,
  formatFullAddress,
  formatTodayLong,
  loadAutoFillProfile,
} from "./templatesAndAutofill";

export type SnippetCategory = "legal" | "billing" | "email" | "notes" | "custom";

export interface TextSnippet {
  id: string;
  title: string;
  category: SnippetCategory;
  shortcut?: string;
  body: string;
  updatedAt: number;
}

export const SNIPPETS_VAULT_EVENT = "snappypdf-snippets-updated";
const SNIPPETS_STORAGE_KEY = "snappypdf_snippets_vault_v1";

export const SNIPPET_CATEGORIES: Array<{ id: SnippetCategory; label: string }> = [
  { id: "legal", label: "Legal" },
  { id: "billing", label: "Billing" },
  { id: "email", label: "Email" },
  { id: "notes", label: "Notes" },
  { id: "custom", label: "Custom" },
];

export const SNIPPET_TOKENS: Array<{ token: string; label: string }> = [
  { token: "{{Today}}", label: "Today's Date" },
  { token: "{{Name}}", label: "Your Name" },
  { token: "{{Title}}", label: "Job Title" },
  { token: "{{Company}}", label: "Company" },
  { token: "{{Email}}", label: "Email" },
  { token: "{{Phone}}", label: "Phone" },
  { token: "{{Address}}", label: "Address" },
];

export const DEFAULT_SNIPPETS: TextSnippet[] = [
  {
    id: "snip-confidential",
    title: "Confidentiality Notice",
    category: "legal",
    shortcut: "/conf",
    body: "CONFIDENTIALITY NOTICE: This document and any attachments contain privileged and confidential information intended solely for the named recipient(s). Unauthorized review, use, disclosure, or distribution is strictly prohibited. If received in error, please notify the sender immediately and delete all copies.",
    updatedAt: 0,
  },
  {
    id: "snip-net30",
    title: "Net 30 Payment Terms",
    category: "billing",
    shortcut: "/net30",
    body: "Payment Terms: Net 30 days from invoice date ({{Today}}). Please include the invoice number on all checks or ACH transfers and remit payment to {{Company}}.",
    updatedAt: 0,
  },
  {
    id: "snip-latefee",
    title: "Late Fee & Interest Clause",
    category: "billing",
    shortcut: "/latefee",
    body: "Past-Due Balances: Accounts remaining unpaid after the due date may be subject to a late fee of 1.5% per month (or the maximum rate permitted by applicable law), plus any reasonable collection costs incurred.",
    updatedAt: 0,
  },
  {
    id: "snip-approval",
    title: "Approval & Sign-Off Block",
    category: "legal",
    shortcut: "/approve",
    body: "Approved By: ___________________________\nPrinted Name & Title: ___________________\nDate: {{Today}}",
    updatedAt: 0,
  },
  {
    id: "snip-asis",
    title: "As-Is / No Warranty Disclaimer",
    category: "legal",
    shortcut: "/asis",
    body: "DISCLAIMER: All materials and information are provided \"as is\" without warranty of any kind, either express or implied, including but not limited to implied warranties of merchantability or fitness for a particular purpose.",
    updatedAt: 0,
  },
  {
    id: "snip-email-close",
    title: "Professional Closing",
    category: "email",
    shortcut: "/thanks",
    body: "Thank you for your prompt attention to this matter. Please let us know if you have any questions or need additional documentation.\n\nBest regards,\n{{Name}}\n{{Company}}",
    updatedAt: 0,
  },
  {
    id: "snip-contact-sig",
    title: "Office Contact Signature",
    category: "email",
    shortcut: "/sig",
    body: "{{Name}} — {{Title}}\n{{Company}}\nPhone: {{Phone}}  |  Email: {{Email}}\n{{Address}}",
    updatedAt: 0,
  },
  {
    id: "snip-review-checklist",
    title: "Document Review Checklist",
    category: "notes",
    shortcut: "/check",
    body: "Review Checklist ({{Today}}):\n☐ Verify names, dates, and reference numbers\n☐ Confirm dollar amounts and totals\n☐ Check signatures and initials on all pages\n☐ Save final copy and archive",
    updatedAt: 0,
  },
];

export function loadSnippets(): TextSnippet[] {
  try {
    const raw = localStorage.getItem(SNIPPETS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SNIPPETS.map((s) => ({ ...s }));
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return DEFAULT_SNIPPETS.map((s) => ({ ...s }));
    }
    return parsed.filter(
      (it): it is TextSnippet =>
        it && typeof it.id === "string" && typeof it.title === "string" && typeof it.body === "string"
    );
  } catch {
    return DEFAULT_SNIPPETS.map((s) => ({ ...s }));
  }
}

export function saveSnippets(items: TextSnippet[]): void {
  try {
    localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(items));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(SNIPPETS_VAULT_EVENT, { detail: items }));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function upsertSnippet(
  draft: Omit<TextSnippet, "id" | "updatedAt"> & { id?: string }
): TextSnippet[] {
  const existing = loadSnippets();
  const cleanTitle = draft.title.trim() || "Untitled Snippet";
  const cleanBody = draft.body;
  const cleanShortcut = draft.shortcut?.trim() || undefined;
  const now = Date.now();

  let updated: TextSnippet[];
  if (draft.id && existing.some((s) => s.id === draft.id)) {
    updated = existing.map((s) =>
      s.id === draft.id
        ? {
            ...s,
            title: cleanTitle,
            category: draft.category,
            shortcut: cleanShortcut,
            body: cleanBody,
            updatedAt: now,
          }
        : s
    );
  } else {
    const next: TextSnippet = {
      id: `snip-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      category: draft.category,
      shortcut: cleanShortcut,
      body: cleanBody,
      updatedAt: now,
    };
    updated = [next, ...existing];
  }
  saveSnippets(updated);
  return updated;
}

export function deleteSnippet(id: string): TextSnippet[] {
  const updated = loadSnippets().filter((s) => s.id !== id);
  saveSnippets(updated);
  return updated;
}

export function resetDefaultSnippets(): TextSnippet[] {
  const defaults = DEFAULT_SNIPPETS.map((s) => ({ ...s, updatedAt: Date.now() }));
  saveSnippets(defaults);
  return defaults;
}

/**
 * Replaces {{Token}} and [Token] placeholders in a snippet using the saved Office Profile + today's date.
 * Empty profile fields are left intact so users notice anything missing.
 */
export function expandSnippetTokens(body: string, profile?: OfficeAutoFillProfile): string {
  const p = profile ?? loadAutoFillProfile();
  const today = formatTodayLong();
  const fullAddr = formatFullAddress(p);

  const map: Record<string, string> = {
    today,
    date: today,
    name: p.fullName.trim(),
    fullname: p.fullName.trim(),
    title: p.jobTitle.trim(),
    jobtitle: p.jobTitle.trim(),
    company: p.company.trim(),
    email: p.email.trim(),
    phone: p.phone.trim(),
    fax: p.fax.trim(),
    website: p.website.trim(),
    address: fullAddr,
  };

  return body.replace(/\{\{\s*([a-zA-Z0-9_ ]+?)\s*\}\}|\[\s*(Today|Date|Name|Full Name|Title|Job Title|Company|Email|Phone|Fax|Website|Address)\s*\]/gi, (match, braceKey?: string, bracketKey?: string) => {
    const rawKey = (braceKey || bracketKey || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const val = map[rawKey];
    return val ? val : match;
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Converts plain multi-line snippet text into safe HTML paragraphs for insertion into Word.
 */
export function snippetTextToHtml(text: string): string {
  const normalized = (text || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  const paragraphs = normalized.split(/\n{2,}/);
  return paragraphs
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br />")}</p>`)
    .join("");
}
