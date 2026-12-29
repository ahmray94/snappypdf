import { OcrLineResult, PdfTextSpan, ShapeAnnotation } from "../types/document";

export type RedactPatternKind =
  | "ssn"
  | "credit-card"
  | "email"
  | "phone"
  | "date"
  | "custom";

export interface PatternSearchOptions {
  kinds: RedactPatternKind[];
  customQuery?: string;
  useRegex?: boolean;
  caseSensitive?: boolean;
}

export interface RedactionMatch {
  id: string;
  pageId: string;
  pageNumber: number; // 1-based display number
  kind: RedactPatternKind;
  matchedText: string;
  snippet: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
}

export function isValidLuhn(rawDigits: string): boolean {
  const digits = rawDigits.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPatternRegexes(options: PatternSearchOptions): Array<{ kind: RedactPatternKind; regex: RegExp }> {
  const out: Array<{ kind: RedactPatternKind; regex: RegExp }> = [];
  const enabled = new Set(options.kinds);

  if (enabled.has("ssn")) {
    out.push({ kind: "ssn", regex: /\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g });
  }
  if (enabled.has("credit-card")) {
    out.push({ kind: "credit-card", regex: /\b\d(?:[ -]?\d){12,18}\b/g });
  }
  if (enabled.has("email")) {
    out.push({ kind: "email", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g });
  }
  if (enabled.has("phone")) {
    out.push({
      kind: "phone",
      regex: /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/g,
    });
  }
  if (enabled.has("date")) {
    out.push({
      kind: "date",
      regex: /\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\b/g,
    });
  }
  if (options.customQuery && options.customQuery.trim()) {
    const q = options.customQuery.trim();
    const flags = options.caseSensitive ? "g" : "gi";
    try {
      const pattern = options.useRegex ? q : escapeRegExp(q);
      out.push({ kind: "custom", regex: new RegExp(pattern, flags) });
    } catch {
      throw new Error(`Invalid regular expression: ${q}`);
    }
  }
  return out;
}

interface TextBoxLike {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Groups nearby text spans on the same horizontal baseline into logical lines so
 * patterns split across adjacent PDF text operators (e.g. "123" + "-45-" + "6789") still match.
 */
function groupIntoLines(boxes: TextBoxLike[]): TextBoxLike[][] {
  const sorted = [...boxes]
    .filter((b) => b.text.trim().length > 0)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: TextBoxLike[][] = [];

  for (const box of sorted) {
    const tol = Math.max(0.008, box.height * 0.65);
    let placed = false;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 5); i--) {
      const ref = lines[i][0];
      if (Math.abs(ref.y - box.y) <= tol) {
        lines[i].push(box);
        placed = true;
        break;
      }
    }
    if (!placed) lines.push([box]);
  }

  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
  }
  return lines;
}

export function findPatternMatchesOnPage(
  pageId: string,
  pageNumber: number,
  spans: Array<PdfTextSpan | OcrLineResult>,
  options: PatternSearchOptions
): RedactionMatch[] {
  const regexList = buildPatternRegexes(options);
  if (regexList.length === 0 || spans.length === 0) return [];

  const lines = groupIntoLines(spans);
  const results: RedactionMatch[] = [];
  const seenKeys = new Set<string>();

  for (const line of lines) {
    // Concatenate spans on the same visual line while tracking character index -> span mapping
    let fullText = "";
    const segments: Array<{ start: number; end: number; box: TextBoxLike }> = [];

    for (let idx = 0; idx < line.length; idx++) {
      const box = line[idx];
      if (idx > 0) {
        const prev = line[idx - 1];
        const gap = box.x - (prev.x + prev.width);
        if (gap > 0.003 && !fullText.endsWith(" ") && !box.text.startsWith(" ")) {
          fullText += " ";
        }
      }
      const start = fullText.length;
      fullText += box.text;
      segments.push({ start, end: fullText.length, box });
    }

    for (const { kind, regex } of regexList) {
      regex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(fullText)) !== null) {
        const matchedText = m[0];
        if (!matchedText) {
          regex.lastIndex++;
          continue;
        }
        if (kind === "credit-card" && !isValidLuhn(matchedText)) {
          continue;
        }

        const mStart = m.index;
        const mEnd = m.index + matchedText.length;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        for (const seg of segments) {
          if (seg.end <= mStart || seg.start >= mEnd) continue;
          const segLen = Math.max(1, seg.end - seg.start);
          const localStart = Math.max(0, mStart - seg.start);
          const localEnd = Math.min(segLen, mEnd - seg.start);
          const fracStart = localStart / segLen;
          const fracEnd = localEnd / segLen;

          const bx1 = seg.box.x + fracStart * seg.box.width;
          const bx2 = seg.box.x + fracEnd * seg.box.width;
          const by1 = seg.box.y;
          const by2 = seg.box.y + seg.box.height;

          if (bx1 < minX) minX = bx1;
          if (by1 < minY) minY = by1;
          if (bx2 > maxX) maxX = bx2;
          if (by2 > maxY) maxY = by2;
        }

        if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) continue;

        // Add subtle safety padding so characters at edges are fully covered
        const padX = 0.003;
        const padY = 0.002;
        const x = Math.max(0, minX - padX);
        const y = Math.max(0, minY - padY);
        const width = Math.min(1 - x, maxX - minX + padX * 2);
        const height = Math.min(1 - y, maxY - minY + padY * 2);

        const dedupKey = `${pageId}:${Math.round(x * 200)}:${Math.round(y * 200)}:${matchedText}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);

        const snippetStart = Math.max(0, mStart - 16);
        const snippetEnd = Math.min(fullText.length, mEnd + 16);
        const snippet =
          (snippetStart > 0 ? "…" : "") +
          fullText.slice(snippetStart, snippetEnd).trim() +
          (snippetEnd < fullText.length ? "…" : "");

        results.push({
          id: `rm-${pageNumber}-${results.length}-${Math.random().toString(36).slice(2, 7)}`,
          pageId,
          pageNumber,
          kind,
          matchedText,
          snippet,
          x,
          y,
          width,
          height,
        });
      }
    }
  }

  return results;
}

export function redactionMatchesToAnnotations(matches: RedactionMatch[]): ShapeAnnotation[] {
  return matches.map((m, idx) => ({
    id: `redact-auto-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    pageId: m.pageId,
    kind: "redact",
    x: m.x,
    y: m.y,
    width: m.width,
    height: m.height,
    color: "#000000",
    fillColor: "#000000",
    strokeWidth: 1,
    opacity: 1,
  }));
}

export const REDACT_PATTERN_LABELS: Record<RedactPatternKind, string> = {
  ssn: "SSN (###-##-####)",
  "credit-card": "Credit Cards (Luhn verified)",
  email: "Email Addresses",
  phone: "Phone Numbers",
  date: "Dates (MM/DD/YYYY)",
  custom: "Custom Keyword / Regex",
};
