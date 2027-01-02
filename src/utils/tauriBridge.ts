import {
  DocKind,
  OcrLanguageInfo,
  OcrPageResult,
  RecentFile,
  UpdateCheckResult,
  WinCertInfo,
} from "../types/document";

export function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.slice(idx + 1).toLowerCase() : "";
}

export function getFileNameFromPath(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

export const TEXT_EXTENSIONS = [
  "txt",
  "md",
  "markdown",
  "rtf",
  "json",
  "log",
  "xml",
  "yaml",
  "yml",
  "ini",
  "conf",
  "sql",
  "js",
  "ts",
  "py",
  "html",
  "css",
];

export function detectDocKind(filename: string): DocKind | null {
  const ext = getExtension(filename);
  if (ext === "pdf") return "pdf";
  if (ext === "tif" || ext === "tiff") return "tiff";
  if (["png", "jpg", "jpeg", "webp", "bmp", "gif"].includes(ext)) return "image";
  if (["docx", "dotx", "docm", "dotm"].includes(ext)) return "docx";
  if (["xlsx", "xls", "xlsm", "xlsb", "xltx", "xltm", "csv"].includes(ext)) return "xlsx";
  if (["pptx", "ppsx", "potx", "pptm", "ppsm"].includes(ext)) return "pptx";
  if (["eml", "msg", "ics", "vcf"].includes(ext)) return "outlook";
  if (TEXT_EXTENSIONS.includes(ext)) return "text";
  return null;
}

export async function readFileBytes(filePath: string): Promise<Uint8Array> {
  if (!isTauriEnv()) {
    throw new Error("Native file reading requires the desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const buffer = await invoke<ArrayBuffer>("read_file_bytes", { path: filePath });
  return new Uint8Array(buffer);
}

export async function writeFileBytes(filePath: string, data: Uint8Array): Promise<void> {
  if (!isTauriEnv()) {
    // Fallback download in browser mode
    const blob = new Blob([data as unknown as BlobPart]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = getFileNameFromPath(filePath);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("write_file_bytes", data, {
    headers: {
      "x-file-path": encodeURIComponent(filePath),
    },
  });
}

export interface PickedFile {
  path: string | null;
  name: string;
  bytes: Uint8Array;
}

export async function pickOpenFiles(
  multiple = true,
  filterOnly?: "pdf" | "image" | "all"
): Promise<PickedFile[]> {
  const filters =
    filterOnly === "pdf"
      ? [{ name: "PDF Documents", extensions: ["pdf"] }]
      : filterOnly === "image"
      ? [{ name: "Images & TIFF/Fax", extensions: ["tif", "tiff", "png", "jpg", "jpeg", "webp", "bmp", "gif"] }]
      : [
          {
            name: "All Supported Documents",
            extensions: [
              "pdf",
              "tif",
              "tiff",
              "docx",
              "dotx",
              "docm",
              "dotm",
              "xlsx",
              "xls",
              "xlsm",
              "xlsb",
              "xltx",
              "xltm",
              "csv",
              "pptx",
              "ppsx",
              "potx",
              "pptm",
              "ppsm",
              "eml",
              "msg",
              "ics",
              "vcf",
              "txt",
              "md",
              "markdown",
              "rtf",
              "json",
              "log",
              "png",
              "jpg",
              "jpeg",
              "webp",
              "bmp",
              "gif",
            ],
          },
          { name: "PDF Documents", extensions: ["pdf"] },
          { name: "TIFF & Fax Files", extensions: ["tif", "tiff"] },
          { name: "Word Documents", extensions: ["docx", "dotx", "docm", "dotm"] },
          { name: "Excel & CSV", extensions: ["xlsx", "xls", "xlsm", "xlsb", "xltx", "xltm", "csv"] },
          { name: "PowerPoint Presentations", extensions: ["pptx", "ppsx", "potx", "pptm", "ppsm"] },
          { name: "Outlook Email, Calendar & Contacts", extensions: ["eml", "msg", "ics", "vcf"] },
          { name: "Text, Markdown & RTF", extensions: TEXT_EXTENSIONS },
          { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] },
        ];

  if (isTauriEnv()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      multiple,
      filters,
    });
    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    const results: PickedFile[] = [];
    for (const p of paths) {
      const bytes = await readFileBytes(p);
      results.push({ path: p, name: getFileNameFromPath(p), bytes });
    }
    return results;
  }

  // Browser dev fallback
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.accept = filters
      .flatMap((f) => f.extensions.map((e) => `.${e}`))
      .join(",");
    input.onchange = async () => {
      const files = Array.from(input.files || []);
      const results: PickedFile[] = [];
      for (const f of files) {
        const buf = await f.arrayBuffer();
        results.push({ path: null, name: f.name, bytes: new Uint8Array(buf) });
      }
      resolve(results);
    };
    input.click();
  });
}

export async function pickSaveFile(
  defaultName: string,
  extensions: string[],
  filterLabel: string
): Promise<string | null> {
  if (isTauriEnv()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const result = await save({
      defaultPath: defaultName,
      filters: [{ name: filterLabel, extensions }],
    });
    return result || null;
  }
  return defaultName;
}

export async function listOcrLanguages(): Promise<OcrLanguageInfo[]> {
  if (!isTauriEnv()) return [];
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<OcrLanguageInfo[]>("list_ocr_languages");
  } catch {
    return [];
  }
}

export async function runOcrOnPngBytes(
  pngBytes: Uint8Array,
  langTag?: string
): Promise<OcrPageResult> {
  if (!isTauriEnv()) {
    throw new Error("Built-in offline OCR requires the SnappyPDF Windows desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const headers = langTag ? { "x-ocr-lang": langTag } : undefined;
  return await invoke<OcrPageResult>("run_ocr_on_png", pngBytes, headers ? { headers } : undefined);
}

export async function listWindowsCertificates(): Promise<WinCertInfo[]> {
  if (!isTauriEnv()) return [];
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<WinCertInfo[]>("list_windows_certificates");
  } catch {
    return [];
  }
}

export async function signBytesWithWindowsCert(
  thumbprint: string,
  payloadBytes: Uint8Array
): Promise<string> {
  if (!isTauriEnv()) {
    throw new Error("Windows Certificate Store signing requires the SnappyPDF Windows desktop app.");
  }
  let payloadHex = "";
  for (let i = 0; i < payloadBytes.length; i++) {
    payloadHex += payloadBytes[i].toString(16).padStart(2, "0");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<string>("sign_bytes_with_windows_cert", {
    thumbprint,
    payloadHex,
  });
}

export async function fetchRfc3161Timestamp(
  tsaUrl: string,
  digestHex: string
): Promise<string> {
  if (!isTauriEnv()) {
    throw new Error("RFC 3161 timestamping requires the SnappyPDF Windows desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<string>("fetch_rfc3161_timestamp", {
    tsaUrl,
    digestHex,
  });
}

export async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Failed to encode canvas as PNG");
  return new Uint8Array(await blob.arrayBuffer());
}

export async function pickFolder(): Promise<string | null> {
  if (!isTauriEnv()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({ directory: true, multiple: false });
  if (!selected || Array.isArray(selected)) return null;
  return selected;
}

export async function listSupportedFilesInDir(dir: string): Promise<string[]> {
  if (!isTauriEnv()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<string[]>("list_supported_files_in_dir", { dir });
}

export async function listSupportedFilesRecursive(
  dir: string,
  includeSubfolders = true,
  maxFiles = 500
): Promise<string[]> {
  if (!isTauriEnv()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<string[]>("list_supported_files_recursive", {
    dir,
    includeSubfolders,
    maxFiles,
  });
}

export async function checkGithubUpdate(): Promise<UpdateCheckResult> {
  if (!isTauriEnv()) {
    throw new Error("Auto-updater requires the SnappyPDF Windows desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<UpdateCheckResult>("check_github_update");
}

export async function downloadAndInstallUpdate(installerUrl: string): Promise<void> {
  if (!isTauriEnv()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("download_and_install_update", { installerUrl });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url.trim())) return;
  if (isTauriEnv()) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
      return;
    } catch {
      // fallback
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export interface WiaScannerInfo {
  id: string;
  name: string;
  manufacturer: string;
}

export async function listWiaScanners(): Promise<WiaScannerInfo[]> {
  if (!isTauriEnv()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<WiaScannerInfo[]>("list_wia_scanners");
}

export async function scanWiaPages(opts: {
  deviceId: string | null;
  dpi: number;
  colorMode: "color" | "gray" | "bw";
  source: "flatbed" | "feeder";
  useDialog: boolean;
}): Promise<string[]> {
  if (!isTauriEnv()) {
    throw new Error("Direct Windows scanner support requires the SnappyPDF Windows desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<string[]>("scan_wia_pages", {
    deviceId: opts.deviceId,
    dpi: opts.dpi,
    colorMode: opts.colorMode,
    source: opts.source,
    useDialog: opts.useDialog,
  });
}

export async function getStartupFiles(): Promise<string[]> {
  if (!isTauriEnv()) return [];
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<string[]>("get_startup_files");
  } catch {
    return [];
  }
}

export async function subscribeFileDrop(
  onDrop: (paths: string[]) => void,
  onDragHover?: (hovering: boolean) => void
): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "enter" || event.payload.type === "over") {
        onDragHover?.(true);
      } else if (event.payload.type === "leave") {
        onDragHover?.(false);
      } else if (event.payload.type === "drop") {
        onDragHover?.(false);
        if (event.payload.paths.length > 0) {
          onDrop(event.payload.paths);
        }
      }
    });
    return unlisten;
  } catch {
    return () => {};
  }
}

export async function subscribeWindowCloseRequested(
  onCloseRequest: () => boolean
): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    const unlisten = await win.onCloseRequested((event) => {
      const shouldPrevent = onCloseRequest();
      if (shouldPrevent) {
        event.preventDefault();
      }
    });
    return unlisten;
  } catch {
    return () => {};
  }
}

export async function forceCloseWindow(): Promise<void> {
  if (!isTauriEnv()) {
    window.close();
    return;
  }
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().destroy();
  } catch {
    window.close();
  }
}

const RECENT_KEY = "snappypdf_recent_files_v1";

export function loadRecentFiles(): RecentFile[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordRecentFile(path: string, name: string, kind: DocKind): RecentFile[] {
  const existing = loadRecentFiles().filter((r) => r.path !== path);
  const next: RecentFile[] = [{ path, name, kind, openedAt: Date.now() }, ...existing].slice(0, 12);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function clearRecentFiles(): void {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    // ignore
  }
}

export type ExplorerActionKind = "combine" | "combine-print" | "convert-pdf" | "compress-pdf";

export interface ExplorerActionPayload {
  action: ExplorerActionKind;
  files: string[];
}

export async function getStartupAction(): Promise<ExplorerActionPayload | null> {
  if (!isTauriEnv()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const res = await invoke<ExplorerActionPayload | null>("get_startup_action");
    return res && res.files && res.files.length > 0 ? res : null;
  } catch {
    return null;
  }
}

export async function subscribeExplorerAction(
  onAction: (payload: ExplorerActionPayload) => void
): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  try {
    const { listen } = await import("@tauri-apps/api/event");
    const unlisten = await listen<ExplorerActionPayload>("snappypdf-explorer-action", (event) => {
      if (event.payload && event.payload.files && event.payload.files.length > 0) {
        onAction(event.payload);
      }
    });
    return unlisten;
  } catch {
    return () => {};
  }
}

export async function getExplorerMenuInstalled(): Promise<boolean> {
  if (!isTauriEnv()) return false;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<boolean>("get_explorer_menu_installed");
  } catch {
    return false;
  }
}

export async function setExplorerMenuInstalled(enabled: boolean): Promise<boolean> {
  if (!isTauriEnv()) {
    throw new Error("Windows Explorer right-click menu requires the Windows desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<boolean>("set_explorer_menu_installed", { enabled });
}

export async function syncNativeWindowTheme(mode: "light" | "dark" | "system"): Promise<void> {
  if (!isTauriEnv()) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setTheme(mode === "system" ? null : mode);
  } catch {
    // ignore if window theme API is unavailable
  }
}

export async function applyWebviewZoom(scale: number): Promise<void> {
  if (!isTauriEnv()) return;
  const clamped = Math.max(0.8, Math.min(1.35, Number.isFinite(scale) ? scale : 1));
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().setZoom(clamped);
  } catch {
    // ignore if webview zoom API is unavailable
  }
}
