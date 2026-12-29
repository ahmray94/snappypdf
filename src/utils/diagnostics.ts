export interface DiagnosticLogEntry {
  timestamp: string;
  scope: string;
  message: string;
}

export interface ThirdPartyLicenseEntry {
  name: string;
  license: string;
  purpose: string;
  url: string;
}

export const AUTO_UPDATE_PREF_KEY = "snappypdf_auto_update_checks_v1";

export const REPO_URLS = {
  source: "https://github.com/ahmray94/snappypdf",
  releases: "https://github.com/ahmray94/snappypdf/releases",
  issues: "https://github.com/ahmray94/snappypdf/issues",
} as const;

export const THIRD_PARTY_LICENSES: ThirdPartyLicenseEntry[] = [
  { name: "Tauri v2", license: "MIT / Apache-2.0", purpose: "Native desktop runtime & IPC", url: "https://tauri.app" },
  { name: "React & React DOM", license: "MIT", purpose: "UI component framework", url: "https://react.dev" },
  { name: "pdfjs-dist (Mozilla PDF.js)", license: "Apache-2.0", purpose: "High-DPI PDF rendering & text extraction", url: "https://mozilla.github.io/pdf.js/" },
  { name: "pdf-lib", license: "MIT", purpose: "PDF editing, merging, forms & creation", url: "https://pdf-lib.js.org" },
  { name: "mammoth.js", license: "BSD-2-Clause", purpose: "Word (.docx) reader", url: "https://github.com/mwilliamson/mammoth.js" },
  { name: "docx", license: "MIT", purpose: "Word (.docx) writer", url: "https://docx.js.org" },
  { name: "SheetJS (xlsx)", license: "Apache-2.0", purpose: "Excel (.xlsx/.xls/.csv) reader & writer", url: "https://sheetjs.com" },
  { name: "JSZip", license: "MIT / GPLv3 (used under MIT)", purpose: "PowerPoint (.pptx) archive parsing", url: "https://stuk.github.io/jszip/" },
  { name: "UTIF.js", license: "MIT", purpose: "Multi-page TIFF & CCITT G3/G4 fax decoding", url: "https://github.com/photopea/UTIF.js" },
  { name: "node-forge", license: "BSD-3-Clause", purpose: "PKCS#7 / PFX digital certificate signing", url: "https://github.com/digitalbazaar/forge" },
  { name: "Lucide Icons", license: "ISC", purpose: "Vector toolbar & UI icons", url: "https://lucide.dev" },
  { name: "windows-rs (Microsoft)", license: "MIT / Apache-2.0", purpose: "Windows OCR, WinHTTP, Registry & FileSystem APIs", url: "https://github.com/microsoft/windows-rs" },
  { name: "serde & serde_json", license: "MIT / Apache-2.0", purpose: "Rust serialization", url: "https://serde.rs" },
];

const MAX_LOG_ENTRIES = 30;
const logBuffer: DiagnosticLogEntry[] = [];
let hooksInstalled = false;

/**
 * Redacts local filesystem paths (Windows & POSIX) so diagnostic logs never leak
 * user folder names or document titles.
 */
export function redactPathsFromMessage(raw: string): string {
  return raw
    .replace(/[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n\s]+\\)*[^\\/:*?"<>|\r\n\s]*/g, "<redacted-path>")
    .replace(/\/(?:Users|home)\/[^\s'")]*/g, "<redacted-path>")
    .slice(0, 400);
}

export function recordDiagnosticEvent(scope: string, error: unknown): void {
  const rawMessage =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === "string"
      ? error
      : String(error);
  logBuffer.push({
    timestamp: new Date().toISOString(),
    scope,
    message: redactPathsFromMessage(rawMessage || "Unknown error"),
  });
  if (logBuffer.length > MAX_LOG_ENTRIES) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_ENTRIES);
  }
}

export function getDiagnosticLog(): DiagnosticLogEntry[] {
  return logBuffer.slice();
}

export function clearDiagnosticLog(): void {
  logBuffer.length = 0;
}

export function installGlobalDiagnosticsHooks(): void {
  if (hooksInstalled || typeof window === "undefined") return;
  hooksInstalled = true;

  window.addEventListener("error", (ev) => {
    recordDiagnosticEvent("window.error", ev.error || ev.message || "Unhandled script error");
  });

  window.addEventListener("unhandledrejection", (ev) => {
    recordDiagnosticEvent("unhandledrejection", ev.reason || "Unhandled promise rejection");
  });
}

export function loadAutoUpdateChecksEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_UPDATE_PREF_KEY);
    if (raw === null) return true;
    return raw !== "false";
  } catch {
    return true;
  }
}

export function saveAutoUpdateChecksEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_UPDATE_PREF_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota errors
  }
}

export function buildDiagnosticsReport(opts: {
  appVersion: string;
  isDesktopApp: boolean;
  tabCount: number;
  tabKinds: string[];
  autoUpdateEnabled: boolean;
}): string {
  const countsByKind: Record<string, number> = {};
  for (const k of opts.tabKinds) {
    countsByKind[k] = (countsByKind[k] || 0) + 1;
  }
  const kindSummary =
    Object.keys(countsByKind).length > 0
      ? Object.entries(countsByKind)
          .map(([k, n]) => `${k}:${n}`)
          .join(", ")
      : "none";

  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "unknown";
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const viewport =
    typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : "unknown";
  const logs = getDiagnosticLog();

  const lines = [
    `SnappyPDF Diagnostics Report (Privacy-Safe — Zero Document Data)`,
    `----------------------------------------------------------------`,
    `Version: ${opts.appVersion}`,
    `Runtime: ${opts.isDesktopApp ? "Tauri Windows Desktop" : "Web Preview"}`,
    `Timestamp: ${new Date().toISOString()}`,
    `Viewport: ${viewport} (DPR ${dpr})`,
    `Auto-Update Checks: ${opts.autoUpdateEnabled ? "Enabled" : "Disabled (Offline Mode)"}`,
    `Open Tabs: ${opts.tabCount} (${kindSummary})`,
    `UserAgent: ${ua}`,
    ``,
    `Recent Runtime Events (${logs.length}):`,
    ...(logs.length === 0
      ? ["  (none recorded)"]
      : logs.map((e) => `  [${e.timestamp}] (${e.scope}) ${e.message}`)),
  ];

  return lines.join("\n");
}
