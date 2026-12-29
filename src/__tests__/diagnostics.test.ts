import { beforeEach, describe, expect, it } from "vitest";
import {
  buildDiagnosticsReport,
  clearDiagnosticLog,
  getDiagnosticLog,
  loadAutoUpdateChecksEnabled,
  recordDiagnosticEvent,
  redactPathsFromMessage,
  saveAutoUpdateChecksEnabled,
  THIRD_PARTY_LICENSES,
} from "../utils/diagnostics";

describe("Diagnostics, Privacy Path Redaction & Offline Update Toggle", () => {
  beforeEach(() => {
    clearDiagnosticLog();
    localStorage.clear();
  });

  it("redacts Windows and POSIX filesystem paths from diagnostic error messages", () => {
    const winMsg = "Failed to open C:\\Users\\JaneDoe\\Documents\\TaxReturn_2026.pdf (permission denied)";
    const sanitizedWin = redactPathsFromMessage(winMsg);
    expect(sanitizedWin).not.toContain("JaneDoe");
    expect(sanitizedWin).not.toContain("TaxReturn_2026.pdf");
    expect(sanitizedWin).toContain("<redacted-path>");

    const unixMsg = "Error reading /Users/alice/secret/file.docx";
    const sanitizedUnix = redactPathsFromMessage(unixMsg);
    expect(sanitizedUnix).not.toContain("alice");
    expect(sanitizedUnix).not.toContain("secret");
  });

  it("records bounded diagnostic log entries and generates a privacy-safe report", () => {
    for (let i = 0; i < 40; i++) {
      recordDiagnosticEvent("test", new Error(`Synthetic failure #${i} in C:\\Private\\doc${i}.pdf`));
    }
    const log = getDiagnosticLog();
    expect(log.length).toBe(30);
    expect(log[0].message).toContain("#10");
    expect(log[29].message).not.toContain("C:\\Private");

    const report = buildDiagnosticsReport({
      appVersion: "1.2.0",
      isDesktopApp: true,
      tabCount: 3,
      tabKinds: ["pdf", "pdf", "xlsx"],
      autoUpdateEnabled: false,
    });
    expect(report).toContain("Version: 1.2.0");
    expect(report).toContain("Disabled (Offline Mode)");
    expect(report).toContain("pdf:2, xlsx:1");
    expect(report).not.toContain("C:\\Private");
  });

  it("persists auto-update preference defaulting to true", () => {
    expect(loadAutoUpdateChecksEnabled()).toBe(true);
    saveAutoUpdateChecksEnabled(false);
    expect(loadAutoUpdateChecksEnabled()).toBe(false);
    saveAutoUpdateChecksEnabled(true);
    expect(loadAutoUpdateChecksEnabled()).toBe(true);
  });

  it("lists bundled third-party open-source licenses", () => {
    expect(THIRD_PARTY_LICENSES.length).toBeGreaterThanOrEqual(10);
    expect(THIRD_PARTY_LICENSES.some((l) => l.name.includes("Tauri"))).toBe(true);
    expect(THIRD_PARTY_LICENSES.some((l) => l.name.includes("pdf-lib"))).toBe(true);
  });
});
