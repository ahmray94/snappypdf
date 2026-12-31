import { DocKind, SheetData } from "../types/document";
import { isTauriEnv } from "./tauriBridge";

export interface SessionDraftPayload {
  skipCheckpoint?: boolean;
  bytes?: Uint8Array;
  draftHtml?: string;
  draftSheets?: SheetData[];
  draftText?: string;
}

export interface SessionTabRecord {
  id: string;
  title: string;
  path: string | null;
  kind: DocKind;
  dirty: boolean;
  blobId?: string;
  draftHtml?: string;
  draftSheets?: SheetData[];
  draftText?: string;
}

export interface SessionManifest {
  version: 1;
  savedAt: number;
  activeTabId: string | null;
  splitActive: boolean;
  splitTabId: string | null;
  splitRatio: number;
  tabs: SessionTabRecord[];
}

const BROWSER_SESSION_KEY = "snappypdf_session_manifest_v1";

export async function saveSessionManifest(manifest: SessionManifest): Promise<void> {
  const json = JSON.stringify(manifest);
  if (!isTauriEnv()) {
    try {
      localStorage.setItem(BROWSER_SESSION_KEY, json);
    } catch {
      // ignore quota errors in browser dev mode
    }
    return;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("save_session_manifest", { json });
}

export async function loadSessionManifest(): Promise<SessionManifest | null> {
  try {
    let raw: string | null = null;
    if (!isTauriEnv()) {
      raw = localStorage.getItem(BROWSER_SESSION_KEY);
    } else {
      const { invoke } = await import("@tauri-apps/api/core");
      raw = await invoke<string | null>("load_session_manifest");
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionManifest;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.tabs)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveSessionBlob(blobId: string, bytes: Uint8Array): Promise<void> {
  if (!isTauriEnv()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("save_session_blob", bytes, {
    headers: {
      "x-blob-id": blobId,
    },
  });
}

export async function readSessionBlob(blobId: string): Promise<Uint8Array | null> {
  if (!isTauriEnv()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const buf = await invoke<ArrayBuffer>("read_session_blob", { blobId });
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

export async function pruneSessionBlobs(keepIds: string[]): Promise<void> {
  if (!isTauriEnv()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("prune_session_blobs", { keepIds });
  } catch {
    // ignore cleanup failures
  }
}
