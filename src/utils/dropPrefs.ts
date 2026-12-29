import type { DropInsertPosition } from "../types/editor";

export type { DropInsertPosition };

const AUTO_MERGE_KEY = "snappypdf_drop_merge_auto";
const INSERT_POS_KEY = "snappypdf_drop_merge_pos";
const DEFAULT_PDF_ZOOM_KEY = "snappypdf_default_pdf_zoom_v1";

export type PdfDefaultZoom = "fit-width" | "fit-page" | "100" | "115";

export function loadDefaultPdfZoom(): PdfDefaultZoom {
  try {
    const v = localStorage.getItem(DEFAULT_PDF_ZOOM_KEY);
    if (v === "fit-width" || v === "fit-page" || v === "100" || v === "115") {
      return v;
    }
    return "fit-width";
  } catch {
    return "fit-width";
  }
}

export function saveDefaultPdfZoom(mode: PdfDefaultZoom): void {
  try {
    localStorage.setItem(DEFAULT_PDF_ZOOM_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Sorts files in human-friendly natural numeric order (e.g. 1.pdf, 2.pdf, ..., 10.pdf).
 */
export function naturalSortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );
}

export function loadDropAutoMerge(): boolean {
  try {
    return localStorage.getItem(AUTO_MERGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveDropAutoMerge(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_MERGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors
  }
}

export function loadDropInsertPosition(): DropInsertPosition {
  try {
    const v = localStorage.getItem(INSERT_POS_KEY);
    return v === "afterCurrent" ? "afterCurrent" : "end";
  } catch {
    return "end";
  }
}

export function saveDropInsertPosition(pos: DropInsertPosition): void {
  try {
    localStorage.setItem(INSERT_POS_KEY, pos);
  } catch {
    // Ignore storage errors
  }
}
