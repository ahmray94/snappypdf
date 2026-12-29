import type { DropInsertPosition } from "../types/editor";

export type { DropInsertPosition };

const AUTO_MERGE_KEY = "snappypdf_drop_merge_auto";
const INSERT_POS_KEY = "snappypdf_drop_merge_pos";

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
