import type { DocKind } from "../types/document";
import type { JumpToTargetSpec } from "../types/editor";
import { getExtension } from "./tauriBridge";

export type FolderSearchFilterKind =
  | "all"
  | "pdf"
  | "docx"
  | "xlsx"
  | "pptx"
  | "outlook"
  | "text";

export interface FolderSearchMatch {
  id: string;
  filePath: string;
  fileName: string;
  relativePath: string;
  kind: DocKind;
  locationLabel: string;
  snippet: string;
  matchStart: number;
  matchLength: number;
  target: JumpToTargetSpec;
}

export interface FolderSearchSource {
  path: string;
  name: string;
  relativePath: string;
  kind: DocKind;
  readBytes: () => Promise<Uint8Array>;
}

const MAX_SEARCH_FILE_BYTES = 30 * 1024 * 1024; // 30 MB safety cap
const MAX_PDF_SEARCH_PAGES = 250;

export function isSearchableKind(kind: DocKind): boolean {
  return (
    kind === "pdf" ||
    kind === "docx" ||
    kind === "xlsx" ||
    kind === "pptx" ||
    kind === "outlook" ||
    kind === "text"
  );
}

export function buildMatchSnippet(
  text: string,
  idx: number,
  matchLen: number,
  radius = 65
): { snippet: string; matchStart: number; matchLength: number } {
  const safeIdx = Math.max(0, Math.min(text.length, idx));
  const safeLen = Math.max(0, Math.min(text.length - safeIdx, matchLen));
  const start = Math.max(0, safeIdx - radius);
  const end = Math.min(text.length, safeIdx + safeLen + radius);

  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  const rawSlice = text.slice(start, end);
  // Collapse newlines/tabs to single spaces cleanly while preserving exact character offset
  const normalized = rawSlice.replace(/[\r\n\t]/g, " ");
  return {
    snippet: `${prefix}${normalized}${suffix}`,
    matchStart: prefix.length + (safeIdx - start),
    matchLength: safeLen,
  };
}

function findMatchIndices(
  text: string,
  needle: string,
  caseSensitive: boolean,
  maxHits: number
): number[] {
  if (!text || !needle || maxHits <= 0) return [];
  const hay = caseSensitive ? text : text.toLowerCase();
  const q = caseSensitive ? needle : needle.toLowerCase();
  const out: number[] = [];
  let cursor = 0;
  while (out.length < maxHits) {
    const idx = hay.indexOf(q, cursor);
    if (idx < 0) break;
    out.push(idx);
    cursor = idx + Math.max(1, q.length);
  }
  return out;
}

export async function searchDocumentBytes(
  source: Omit<FolderSearchSource, "readBytes"> & { bytes: Uint8Array },
  query: string,
  opts?: { caseSensitive?: boolean; maxMatchesPerFile?: number; signal?: AbortSignal }
): Promise<FolderSearchMatch[]> {
  const trimmed = query.trim();
  if (!trimmed || !isSearchableKind(source.kind) || opts?.signal?.aborted) {
    return [];
  }
  if (source.bytes.byteLength === 0 || source.bytes.byteLength > MAX_SEARCH_FILE_BYTES) {
    return [];
  }

  const caseSensitive = Boolean(opts?.caseSensitive);
  const maxPerFile = Math.max(1, opts?.maxMatchesPerFile ?? 8);
  const matches: FolderSearchMatch[] = [];

  const pushHit = (
    locationLabel: string,
    text: string,
    idx: number,
    target: JumpToTargetSpec
  ) => {
    const { snippet, matchStart, matchLength } = buildMatchSnippet(text, idx, trimmed.length);
    matches.push({
      id: `${source.path}#${matches.length}-${idx}`,
      filePath: source.path,
      fileName: source.name,
      relativePath: source.relativePath,
      kind: source.kind,
      locationLabel,
      snippet,
      matchStart,
      matchLength,
      target,
    });
  };

  if (source.kind === "pdf") {
    const { pdfjsLib } = await import("./pdfjsInit");
    const proxy = await pdfjsLib.getDocument({ data: source.bytes.slice() }).promise;
    try {
      const limit = Math.min(proxy.numPages, MAX_PDF_SEARCH_PAGES);
      for (let p = 1; p <= limit; p++) {
        if (opts?.signal?.aborted || matches.length >= maxPerFile) break;
        const page = await proxy.getPage(p);
        const content = await page.getTextContent();
        const text = content.items
          .map((it) => ("str" in it && typeof it.str === "string" ? it.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        const hits = findMatchIndices(text, trimmed, caseSensitive, maxPerFile - matches.length);
        for (const idx of hits) {
          pushHit(`Page ${p}`, text, idx, { pageIndex: p - 1, searchQuery: trimmed });
        }
      }
    } finally {
      await proxy.destroy().catch(() => {});
    }
    return matches;
  }

  if (source.kind === "docx") {
    const mammothMod = await import("mammoth");
    const mammoth = mammothMod.default || mammothMod;
    const arrayBuffer = source.bytes.buffer.slice(
      source.bytes.byteOffset,
      source.bytes.byteOffset + source.bytes.byteLength
    ) as ArrayBuffer;
    const res = await mammoth.extractRawText({ arrayBuffer });
    const lines = (res.value || "").split(/\r?\n/);
    for (let i = 0; i < lines.length && matches.length < maxPerFile; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const hits = findMatchIndices(line, trimmed, caseSensitive, maxPerFile - matches.length);
      for (const idx of hits) {
        pushHit(`Paragraph ${i + 1}`, line, idx, { lineNumber: i + 1, searchQuery: trimmed });
      }
    }
    return matches;
  }

  if (source.kind === "xlsx") {
    const [{ xlsxBytesToSheets }, { evaluateSheetCell }] = await Promise.all([
      import("./xlsxIO"),
      import("./sheetCore"),
    ]);
    const isCsv = getExtension(source.name) === "csv";
    const sheets = xlsxBytesToSheets(source.bytes, isCsv);
    for (let sIdx = 0; sIdx < sheets.length && matches.length < maxPerFile; sIdx++) {
      if (opts?.signal?.aborted) break;
      const sheet = sheets[sIdx];
      const evalCache = new Map<string, string>();
      for (let r = 0; r < sheet.rows.length && matches.length < maxPerFile; r++) {
        const row = sheet.rows[r];
        if (!row) continue;
        for (let c = 0; c < row.length && matches.length < maxPerFile; c++) {
          const raw = row[c];
          if (!raw) continue;
          const display = raw.startsWith("=")
            ? evaluateSheetCell(sheet, r, c, 0, evalCache)
            : raw;
          const hayText = display || raw;
          const hits = findMatchIndices(hayText, trimmed, caseSensitive, 1);
          if (hits.length > 0) {
            const loc = `Sheet: ${sheet.name} (Row ${r + 1})`;
            pushHit(loc, hayText, hits[0], { sheetIndex: sIdx, searchQuery: trimmed });
          }
        }
      }
    }
    return matches;
  }

  if (source.kind === "pptx") {
    const { parsePptxBytes } = await import("./pptxIO");
    const pres = await parsePptxBytes(source.bytes);
    for (let i = 0; i < pres.slides.length && matches.length < maxPerFile; i++) {
      if (opts?.signal?.aborted) break;
      const slide = pres.slides[i];
      const texts: string[] = [];
      for (const el of slide.elements) {
        if (el.kind === "shape") {
          for (const para of el.paragraphs) {
            const line = para.runs.map((r) => r.text).join("").trim();
            if (line) texts.push(line);
          }
        }
      }
      if (slide.notes?.trim()) texts.push(slide.notes.trim());
      const combined = texts.join(" • ");
      const hits = findMatchIndices(combined, trimmed, caseSensitive, maxPerFile - matches.length);
      for (const idx of hits) {
        pushHit(`Slide ${i + 1}`, combined, idx, { slideIndex: i, searchQuery: trimmed });
      }
    }
    return matches;
  }

  if (source.kind === "outlook") {
    const { outlookItemToPlainText, parseOutlookBytes } = await import("./outlookIO");
    const parsed = parseOutlookBytes(source.bytes, source.name);
    const plain = outlookItemToPlainText(parsed);
    const lines = plain.split(/\r?\n/);
    for (let i = 0; i < lines.length && matches.length < maxPerFile; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const hits = findMatchIndices(line, trimmed, caseSensitive, maxPerFile - matches.length);
      for (const idx of hits) {
        pushHit(
          parsed.kind === "ics"
            ? "Calendar Event"
            : parsed.kind === "vcf"
            ? "Contact Card"
            : `Email (Line ${i + 1})`,
          line,
          idx,
          { lineNumber: i + 1, searchQuery: trimmed }
        );
      }
    }
    return matches;
  }

  // Plain text / Markdown / RTF / JSON / logs
  const { decodeTextBytes } = await import("./textIO");
  const text = decodeTextBytes(source.bytes, source.name);
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && matches.length < maxPerFile; i++) {
    if (opts?.signal?.aborted) break;
    const line = lines[i];
    if (!line) continue;
    const hits = findMatchIndices(line, trimmed, caseSensitive, maxPerFile - matches.length);
    for (const idx of hits) {
      pushHit(`Line ${i + 1}`, line, idx, { lineNumber: i + 1, searchQuery: trimmed });
    }
  }
  return matches;
}

export async function searchDocumentSources(
  sources: FolderSearchSource[],
  query: string,
  opts?: {
    caseSensitive?: boolean;
    filterKind?: FolderSearchFilterKind;
    maxMatchesPerFile?: number;
    maxTotalMatches?: number;
    signal?: AbortSignal;
    onProgress?: (p: {
      scanned: number;
      total: number;
      currentFile: string;
      skippedLarge: number;
    }) => void;
    onMatch?: (newMatches: FolderSearchMatch[]) => void;
  }
): Promise<{
  matches: FolderSearchMatch[];
  scannedFiles: number;
  skippedLarge: number;
  aborted: boolean;
}> {
  const filterKind = opts?.filterKind ?? "all";
  const eligible = sources.filter(
    (s) => isSearchableKind(s.kind) && (filterKind === "all" || s.kind === filterKind)
  );
  const maxTotal = Math.max(1, opts?.maxTotalMatches ?? 400);
  const allMatches: FolderSearchMatch[] = [];
  let scannedFiles = 0;
  let skippedLarge = 0;
  let aborted = false;

  for (let i = 0; i < eligible.length; i++) {
    if (opts?.signal?.aborted || allMatches.length >= maxTotal) {
      aborted = Boolean(opts?.signal?.aborted);
      break;
    }
    const src = eligible[i];
    opts?.onProgress?.({
      scanned: i,
      total: eligible.length,
      currentFile: src.name,
      skippedLarge,
    });
    try {
      const bytes = await src.readBytes();
      if (bytes.byteLength > MAX_SEARCH_FILE_BYTES) {
        skippedLarge++;
        scannedFiles++;
        continue;
      }
      const fileHits = await searchDocumentBytes(
        {
          path: src.path,
          name: src.name,
          relativePath: src.relativePath,
          kind: src.kind,
          bytes,
        },
        query,
        {
          caseSensitive: opts?.caseSensitive,
          maxMatchesPerFile: opts?.maxMatchesPerFile ?? 8,
          signal: opts?.signal,
        }
      );
      if (fileHits.length > 0) {
        const room = maxTotal - allMatches.length;
        const slice = fileHits.slice(0, room);
        allMatches.push(...slice);
        opts?.onMatch?.(slice);
      }
    } catch {
      // Skip corrupt/unreadable/encrypted files gracefully and continue scanning folder
    }
    scannedFiles++;
  }

  opts?.onProgress?.({
    scanned: scannedFiles,
    total: eligible.length,
    currentFile: "",
    skippedLarge,
  });

  return { matches: allMatches, scannedFiles, skippedLarge, aborted };
}
