import { Annotation, PageSpec, StampCategory } from "../types/document";

export interface SavedCustomStamp {
  id: string;
  kind: "text" | "image";
  label: string;
  color?: string;
  includeDate?: boolean;
  dataUrl?: string; // PNG data URL for saved logo / image stamps
  aspectRatio: number;
  widthFraction: number;
  createdAt: number;
}

export const STICKY_NOTE_COLORS = [
  { id: "amber", label: "Yellow", hex: "#f59e0b", bg: "#fef3c7", border: "#f59e0b" },
  { id: "blue", label: "Blue", hex: "#2563eb", bg: "#dbeafe", border: "#3b82f6" },
  { id: "green", label: "Green", hex: "#16a34a", bg: "#dcfce7", border: "#22c55e" },
  { id: "rose", label: "Red", hex: "#e11d48", bg: "#ffe4e6", border: "#f43f5e" },
  { id: "violet", label: "Purple", hex: "#7c3aed", bg: "#ede9fe", border: "#8b5cf6" },
];

export function getStickyNotePalette(hex: string) {
  return (
    STICKY_NOTE_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase()) ||
    STICKY_NOTE_COLORS[0]
  );
}

const CUSTOM_STAMPS_KEY = "snappypdf_custom_stamps_v1";
const STAMP_SCALE_KEY = "snappypdf_stamp_scale_v1";

export const STAMP_SCALE_EVENT = "snappypdf-stamp-scale-change";
export const DEFAULT_STAMP_SCALE = 1.0;
export const MIN_STAMP_SCALE = 0.4;
export const MAX_STAMP_SCALE = 1.8;

export function clampStampScale(val: number): number {
  if (!Number.isFinite(val)) return DEFAULT_STAMP_SCALE;
  return Math.max(MIN_STAMP_SCALE, Math.min(MAX_STAMP_SCALE, Number(val.toFixed(2))));
}

export function loadStampScale(): number {
  try {
    const raw = localStorage.getItem(STAMP_SCALE_KEY);
    if (!raw) return DEFAULT_STAMP_SCALE;
    return clampStampScale(parseFloat(raw));
  } catch {
    return DEFAULT_STAMP_SCALE;
  }
}

export function saveStampScale(scale: number): number {
  const clamped = clampStampScale(scale);
  try {
    localStorage.setItem(STAMP_SCALE_KEY, String(clamped));
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<number>(STAMP_SCALE_EVENT, { detail: clamped }));
  }
  return clamped;
}

export function computeScaledStampWidth(baseWidthFraction: number, scaleMultiplier: number): number {
  const safeScale = clampStampScale(scaleMultiplier);
  return Math.max(0.016, Math.min(0.85, baseWidthFraction * safeScale));
}

export function loadCustomStamps(): SavedCustomStamp[] {
  try {
    const raw = localStorage.getItem(CUSTOM_STAMPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s) => s && typeof s.id === "string" && typeof s.label === "string"
    );
  } catch {
    return [];
  }
}

export function saveCustomStampsList(stamps: SavedCustomStamp[]): void {
  try {
    localStorage.setItem(CUSTOM_STAMPS_KEY, JSON.stringify(stamps.slice(0, 30)));
  } catch {
    // Ignore localStorage quota errors
  }
}

export function addCustomStamp(
  stamp: Omit<SavedCustomStamp, "id" | "createdAt">
): SavedCustomStamp[] {
  const existing = loadCustomStamps();
  const next: SavedCustomStamp = {
    ...stamp,
    id: `cstamp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  const updated = [next, ...existing].slice(0, 30);
  saveCustomStampsList(updated);
  return updated;
}

export function removeCustomStamp(id: string): SavedCustomStamp[] {
  const updated = loadCustomStamps().filter((s) => s.id !== id);
  saveCustomStampsList(updated);
  return updated;
}

/**
 * Scales down uploaded logo/image bytes to a crisp max-480px PNG data URL
 * so saved image stamps stay lightweight in localStorage.
 */
export async function resizeImageToStampDataUrl(
  bytes: Uint8Array,
  filename: string
): Promise<{ dataUrl: string; aspectRatio: number }> {
  const ext = filename.split(".").pop()?.toLowerCase() || "png";
  const mime =
    ext === "jpg" || ext === "jpeg"
      ? "image/jpeg"
      : ext === "webp"
      ? "image/webp"
      : "image/png";
  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const maxDim = 480;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    try {
      canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
      return {
        dataUrl: canvas.toDataURL("image/png"),
        aspectRatio: w / Math.max(1, h),
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type ReviewItemStatus = "done" | "unfinished" | "in-progress" | "note" | "stamp";

export interface ReviewTrackerItem {
  annotationId: string;
  pageId: string;
  pageNumber: number; // 1-based
  status: ReviewItemStatus;
  label: string;
  previewText: string;
  color: string;
  resolved?: boolean;
  yPos: number;
}

export interface ReviewSummary {
  doneCount: number;
  unfinishedCount: number;
  inProgressCount: number;
  openNotesCount: number;
  resolvedNotesCount: number;
  otherStampsCount: number;
  totalTracked: number;
  items: ReviewTrackerItem[];
}

export function classifyStampLabel(label?: string, category?: StampCategory): ReviewItemStatus {
  if (category === "done") return "done";
  if (category === "unfinished") return "unfinished";
  if (category === "in-progress") return "in-progress";
  const lower = (label || "").toLowerCase();
  if (lower.includes("checkmark") || lower.includes("✓")) return "done";
  if (lower.includes("x box") || lower.includes("✗")) return "unfinished";
  if (lower.includes("in progress")) return "in-progress";
  return "stamp";
}

/**
 * Scans all pages & annotations in a PDF to compute live checklist & comment tallies
 * sorted cleanly in reading order (page number, then top-to-bottom on page).
 */
export function summarizeReviewItems(
  pages: PageSpec[],
  annotations: Annotation[]
): ReviewSummary {
  const pageIndexMap = new Map<string, number>();
  pages.forEach((p, idx) => pageIndexMap.set(p.id, idx + 1));

  let doneCount = 0;
  let unfinishedCount = 0;
  let inProgressCount = 0;
  let openNotesCount = 0;
  let resolvedNotesCount = 0;
  let otherStampsCount = 0;
  const items: ReviewTrackerItem[] = [];

  for (const ann of annotations) {
    const pageNumber = pageIndexMap.get(ann.pageId);
    if (!pageNumber) continue;

    if (ann.kind === "stickyNote") {
      if (ann.resolved) resolvedNotesCount++;
      else openNotesCount++;
      items.push({
        annotationId: ann.id,
        pageId: ann.pageId,
        pageNumber,
        status: "note",
        label: ann.resolved ? "Resolved Note" : "Sticky Note",
        previewText: ann.text.trim() || "(Empty note — click to add comment)",
        color: ann.color || "#f59e0b",
        resolved: Boolean(ann.resolved),
        yPos: ann.y,
      });
    } else if (ann.kind === "imageStamp") {
      const status = classifyStampLabel(ann.stampLabel, ann.stampCategory);
      if (status === "done") {
        doneCount++;
        items.push({
          annotationId: ann.id,
          pageId: ann.pageId,
          pageNumber,
          status: "done",
          label: ann.stampLabel || "Checkmark Box [✓]",
          previewText: "Marked finished",
          color: "#15803d",
          yPos: ann.y,
        });
      } else if (status === "unfinished") {
        unfinishedCount++;
        items.push({
          annotationId: ann.id,
          pageId: ann.pageId,
          pageNumber,
          status: "unfinished",
          label: ann.stampLabel || "X Box [✗]",
          previewText: "Needs follow-up / unfinished",
          color: "#dc2626",
          yPos: ann.y,
        });
      } else if (status === "in-progress") {
        inProgressCount++;
        items.push({
          annotationId: ann.id,
          pageId: ann.pageId,
          pageNumber,
          status: "in-progress",
          label: ann.stampLabel || "IN PROGRESS",
          previewText: "Currently in progress",
          color: "#d97706",
          yPos: ann.y,
        });
      } else if (ann.stampLabel) {
        otherStampsCount++;
        items.push({
          annotationId: ann.id,
          pageId: ann.pageId,
          pageNumber,
          status: "stamp",
          label: ann.stampLabel,
          previewText: "Stamp placed on page",
          color: "#475569",
          yPos: ann.y,
        });
      }
    }
  }

  items.sort((a, b) =>
    a.pageNumber !== b.pageNumber ? a.pageNumber - b.pageNumber : a.yPos - b.yPos
  );

  return {
    doneCount,
    unfinishedCount,
    inProgressCount,
    openNotesCount,
    resolvedNotesCount,
    otherStampsCount,
    totalTracked: items.length,
    items,
  };
}
