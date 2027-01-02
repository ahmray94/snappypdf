import { DocKind } from "./document";
import type { SessionDraftPayload } from "../utils/sessionStore";
import type { OfficeAutoFillProfile } from "../utils/templatesAndAutofill";

export type DropInsertPosition = "end" | "afterCurrent";

export interface PendingDropItem {
  id: string;
  name: string;
  path: string | null;
  kind: DocKind;
  bytes?: Uint8Array;
}

export interface AppendableFile {
  name: string;
  bytes: Uint8Array;
}

export interface AppendFilesOptions {
  position?: DropInsertPosition;
  addBookmarks?: boolean;
  addTocPage?: boolean;
  addPageNumbers?: boolean;
  tocTitle?: string;
}

export interface JumpToTargetSpec {
  pageIndex?: number;
  sheetIndex?: number;
  slideIndex?: number;
  lineNumber?: number;
  searchQuery?: string;
}

export interface AppendFilesResult {
  addedPages: number;
  mergedFiles: number;
  failedFiles: string[];
}

export interface EditorHandle {
  save: (saveAs?: boolean) => Promise<void>;
  exportPdf: () => Promise<void>;
  print: () => void;
  toggleSearch?: () => void;
  toggleSidebar?: () => void;
  openCompress?: () => void;
  getSessionDraft?: () => Promise<SessionDraftPayload | null>;
  appendFiles?: (
    files: AppendableFile[],
    positionOrOptions?: DropInsertPosition | AppendFilesOptions
  ) => Promise<AppendFilesResult>;
  jumpToTarget?: (target: JumpToTargetSpec) => void;
  autoFillProfile?: (profile: OfficeAutoFillProfile) => number;
  insertTextAnnotation?: (text: string) => void;
}
