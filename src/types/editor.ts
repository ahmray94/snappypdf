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
    position?: DropInsertPosition
  ) => Promise<AppendFilesResult>;
  autoFillProfile?: (profile: OfficeAutoFillProfile) => number;
  insertTextAnnotation?: (text: string) => void;
}
