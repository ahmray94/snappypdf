export type SignatureVaultKind = "signature" | "initials" | "date";

export interface SavedSignatureItem {
  id: string;
  label: string;
  kind: SignatureVaultKind;
  dataUrl: string;
  createdAt: number;
}

export const SIG_STORAGE_KEY = "snappypdf_saved_signatures_v1";
const MAX_VAULT_ITEMS = 12;

export function loadSignatureVault(): SavedSignatureItem[] {
  try {
    const raw = localStorage.getItem(SIG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const items: SavedSignatureItem[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const entry = parsed[i];
      if (typeof entry === "string" && entry.startsWith("data:image/")) {
        // Transparent migration from legacy string[] format
        items.push({
          id: `legacy-sig-${i}-${Date.now()}`,
          label: `Saved Signature #${i + 1}`,
          kind: "signature",
          dataUrl: entry,
          createdAt: Date.now() - i * 1000,
        });
      } else if (
        entry &&
        typeof entry === "object" &&
        typeof entry.dataUrl === "string" &&
        entry.dataUrl.startsWith("data:image/")
      ) {
        const kind: SignatureVaultKind =
          entry.kind === "initials" || entry.kind === "date" ? entry.kind : "signature";
        items.push({
          id: typeof entry.id === "string" ? entry.id : `sig-${i}-${Date.now()}`,
          label: typeof entry.label === "string" && entry.label.trim() ? entry.label : "Saved Signature",
          kind,
          dataUrl: entry.dataUrl,
          createdAt: typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
        });
      }
    }
    return items.slice(0, MAX_VAULT_ITEMS);
  } catch {
    return [];
  }
}

export function saveSignatureVault(items: SavedSignatureItem[]): void {
  try {
    localStorage.setItem(SIG_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_VAULT_ITEMS)));
  } catch {
    // Ignore storage quota errors
  }
}

export function addSignatureVaultItem(
  item: Omit<SavedSignatureItem, "id" | "createdAt">
): SavedSignatureItem[] {
  const existing = loadSignatureVault();
  const deduped = existing.filter((s) => s.dataUrl !== item.dataUrl);
  const next: SavedSignatureItem = {
    ...item,
    label: item.label.trim() || (item.kind === "initials" ? "Initials" : "Signature"),
    id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  const updated = [next, ...deduped].slice(0, MAX_VAULT_ITEMS);
  saveSignatureVault(updated);
  return updated;
}

export function removeSignatureVaultItem(id: string): SavedSignatureItem[] {
  const updated = loadSignatureVault().filter((s) => s.id !== id);
  saveSignatureVault(updated);
  return updated;
}

export type TypedSigStyle = "script" | "elegant" | "clean";

export function renderTypedSignatureDataUrl(
  text: string,
  inkColor: string,
  style: TypedSigStyle = "script",
  includeDate = false
): string {
  const off = document.createElement("canvas");
  off.width = 520;
  off.height = includeDate ? 186 : 152;
  try {
    const ctx = off.getContext("2d")!;
    ctx.clearRect(0, 0, off.width, off.height);
    ctx.fillStyle = inkColor;
    ctx.textBaseline = "middle";

    const clean = text.trim();
    const fontSpec =
      style === "elegant"
        ? `italic 600 ${clean.length > 18 ? 40 : 52}px Georgia, "Times New Roman", serif`
        : style === "clean"
        ? `700 ${clean.length > 18 ? 36 : 48}px "Segoe UI", Arial, sans-serif`
        : `italic ${clean.length > 18 ? 44 : 58}px "Brush Script MT", "Segoe Script", Georgia, cursive`;

    ctx.font = fontSpec;
    ctx.fillText(clean, 22, includeDate ? 74 : 78);

    if (includeDate) {
      const today = new Date().toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
      ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
      ctx.globalAlpha = 0.78;
      ctx.fillText(today, 24, 144);
      ctx.globalAlpha = 1;
    }

    return off.toDataURL("image/png");
  } finally {
    off.width = 0;
    off.height = 0;
  }
}

export interface SignatureLineTarget {
  pageId: string;
  pageNumber: number; // 1-based
  label: string;
  x: number; // 0..1
  y: number; // 0..1
}

const SIGNATURE_LINE_RE =
  /\b(signature|sign\s*here|signed\s*by|authorized\s*sign(?:ature|er)?|initials|date\s*signed|applicant\s*sign|employee\s*sign|client\s*sign|customer\s*sign)\b|x\s*_{3,}/i;

/**
 * Scans extracted PDF text spans on a single page for signature, initials, and sign-here lines.
 * Deduplicates nearby vertical hits so multi-span lines yield one clean jump target.
 */
export function findSignatureLinesInSpans(
  pageId: string,
  pageNumber: number,
  spans: Array<{ text: string; x: number; y: number; width: number; height: number }>
): SignatureLineTarget[] {
  const hits: SignatureLineTarget[] = [];
  const sorted = [...spans].sort((a, b) => (Math.abs(a.y - b.y) > 0.01 ? a.y - b.y : a.x - b.x));

  for (const sp of sorted) {
    const clean = (sp.text || "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length < 3) continue;
    if (!SIGNATURE_LINE_RE.test(clean)) continue;
    // Skip very long narrative paragraphs containing the word "signature"
    if (clean.length > 90 && !/_{2,}|:/.test(clean)) continue;

    const dup = hits.some(
      (h) => Math.abs(h.y - sp.y) < 0.025 && Math.abs(h.x - sp.x) < 0.18
    );
    if (dup) continue;

    hits.push({
      pageId,
      pageNumber,
      label: clean.slice(0, 62),
      x: Math.max(0, Math.min(0.95, sp.x)),
      y: Math.max(0, Math.min(0.95, sp.y)),
    });
  }

  return hits;
}
