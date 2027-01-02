import React, { useMemo, useState } from "react";
import { Download, Package, Upload, X } from "lucide-react";
import {
  OfficePackFile,
  OfficePackSelection,
  applyOfficePack,
  buildOfficePack,
  parseOfficePack,
  serializeOfficePack,
  summarizeOfficePack,
} from "../utils/officePack";
import { loadSnippets } from "../utils/snippetsVault";
import { loadCustomStamps } from "../utils/stampLibrary";
import { loadAutoFillProfile, loadCustomTemplates } from "../utils/templatesAndAutofill";
import { isTauriEnv, pickSaveFile, readFileBytes, writeFileBytes } from "../utils/tauriBridge";
import type { AppearanceConfig } from "../utils/themeEngine";

interface OfficePackModalProps {
  onAppearanceApplied: (next: AppearanceConfig) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export const OfficePackModal: React.FC<OfficePackModalProps> = ({
  onAppearanceApplied,
  onNotify,
  onClose,
}) => {
  const [tab, setTab] = useState<"export" | "import">("export");
  const [packName, setPackName] = useState("Office Setup Pack");
  const [exportSel, setExportSel] = useState<OfficePackSelection>({
    appearance: true,
    profile: true,
    stamps: true,
    snippets: true,
    templates: true,
  });

  const [loadedPack, setLoadedPack] = useState<OfficePackFile | null>(null);
  const [loadedFileName, setLoadedFileName] = useState("");
  const [importError, setImportError] = useState("");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [importSel, setImportSel] = useState<OfficePackSelection>({
    appearance: true,
    profile: true,
    stamps: true,
    snippets: true,
    templates: true,
  });

  const localCounts = useMemo(() => {
    const profile = loadAutoFillProfile();
    const hasProfile = Object.values(profile).some((v) => v.trim().length > 0);
    return {
      hasProfile,
      stamps: loadCustomStamps().length,
      snippets: loadSnippets().length,
      templates: loadCustomTemplates().length,
    };
  }, []);

  const loadedSummary = useMemo(
    () => (loadedPack ? summarizeOfficePack(loadedPack) : null),
    [loadedPack]
  );

  const toggleExport = (k: keyof OfficePackSelection) =>
    setExportSel((prev) => ({ ...prev, [k]: !prev[k] }));
  const toggleImport = (k: keyof OfficePackSelection) =>
    setImportSel((prev) => ({ ...prev, [k]: !prev[k] }));

  const handleExport = async () => {
    if (!Object.values(exportSel).some(Boolean)) {
      onNotify("Select at least one section to export.");
      return;
    }
    const slug = (packName.trim() || "SnappyPDF-Office-Setup")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const target = await pickSaveFile(
      `${slug || "SnappyPDF-Office-Setup"}.snappypack`,
      ["snappypack", "json"],
      "SnappyPDF Office Pack"
    );
    if (!target) return;
    try {
      const pack = buildOfficePack(exportSel, packName);
      const bytes = serializeOfficePack(pack);
      await writeFileBytes(target, bytes);
      onNotify(`Exported Office Pack "${pack.packName || "Office Setup Pack"}"!`);
      onClose();
    } catch (err) {
      onNotify(`Could not export Office Pack: ${String(err)}`);
    }
  };

  const ingestPackBytes = (name: string, bytes: Uint8Array) => {
    try {
      const parsed = parseOfficePack(bytes);
      const summary = summarizeOfficePack(parsed);
      setLoadedPack(parsed);
      setLoadedFileName(name);
      setImportError("");
      setImportSel({
        appearance: summary.hasAppearance,
        profile: summary.hasProfile,
        stamps: summary.stampsCount > 0,
        snippets: summary.snippetsCount > 0,
        templates: summary.templatesCount > 0,
      });
    } catch (err) {
      setLoadedPack(null);
      setLoadedFileName("");
      setImportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickImportFile = async () => {
    if (isTauriEnv()) {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        multiple: false,
        filters: [{ name: "SnappyPDF Office Pack", extensions: ["snappypack", "json"] }],
      });
      if (!selected || Array.isArray(selected)) return;
      try {
        const bytes = await readFileBytes(selected);
        const name = selected.split(/[/\\]/).pop() || selected;
        ingestPackBytes(name, bytes);
      } catch (err) {
        setImportError(`Could not read file: ${String(err)}`);
      }
      return;
    }

    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".snappypack,.json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      ingestPackBytes(file.name, new Uint8Array(buf));
    };
    input.click();
  };

  const handleApplyImport = () => {
    if (!loadedPack) return;
    if (!Object.values(importSel).some(Boolean)) {
      onNotify("Select at least one section to import.");
      return;
    }
    const { appliedAppearance, appliedParts } = applyOfficePack(
      loadedPack,
      importSel,
      importMode
    );
    if (appliedAppearance) {
      onAppearanceApplied(appliedAppearance);
    }
    onNotify(
      appliedParts.length > 0
        ? `Imported Office Pack (${importMode}): ${appliedParts.join(", ")}.`
        : "No matching data found in selected sections."
    );
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: "min(560px, 94vw)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <div className="appearance-header-badge">
              <Package size={16} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>1-Click Office Pack (.snappypack)</h3>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                Clone your stamps, snippets, templates &amp; settings onto any other PC
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        <div className="segmented-control">
          <button
            className={`seg-btn ${tab === "export" ? "active" : ""}`}
            onClick={() => setTab("export")}
          >
            <Download size={13} /> Export Setup
          </button>
          <button
            className={`seg-btn ${tab === "import" ? "active" : ""}`}
            onClick={() => setTab("import")}
          >
            <Upload size={13} /> Import Setup
          </button>
        </div>

        {tab === "export" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                Pack Name
              </label>
              <input
                className="form-input"
                value={packName}
                onChange={(e) => setPackName(e.target.value)}
                placeholder="e.g. Main Office Standard Setup"
              />
            </div>

            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: 10,
                background: "var(--bg-subtle)",
                padding: 10,
                display: "flex",
                flexDirection: "column",
                gap: 8,
                fontSize: 12.5,
              }}
            >
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={exportSel.appearance}
                  onChange={() => toggleExport("appearance")}
                />
                <span style={{ flex: 1 }}>Appearance, Theme, Default PDF Zoom &amp; Stamp Size</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Included</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={exportSel.profile}
                  onChange={() => toggleExport("profile")}
                />
                <span style={{ flex: 1 }}>Office Auto-Fill Profile (Company, Address, Phone...)</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {localCounts.hasProfile ? "Configured" : "Empty"}
                </span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={exportSel.stamps}
                  onChange={() => toggleExport("stamps")}
                />
                <span style={{ flex: 1 }}>Custom Stamps &amp; Saved Logos</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {localCounts.stamps} saved
                </span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={exportSel.snippets}
                  onChange={() => toggleExport("snippets")}
                />
                <span style={{ flex: 1 }}>Clauses &amp; Snippets Vault</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {localCounts.snippets} clauses
                </span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={exportSel.templates}
                  onChange={() => toggleExport("templates")}
                />
                <span style={{ flex: 1 }}>My Saved Templates</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {localCounts.templates} saved
                </span>
              </label>
            </div>

            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Personal signatures and recent file paths are intentionally excluded so you can safely share one pack across an entire office.
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="icon-btn" onClick={onClose}>
                Cancel
              </button>
              <button className="icon-btn primary" onClick={handleExport}>
                <Download size={14} /> Export .snappypack
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div
              style={{
                border: "1px dashed var(--border)",
                borderRadius: 10,
                padding: 14,
                background: "var(--bg-subtle)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  {loadedSummary ? loadedSummary.packName : "Choose a .snappypack file"}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                  {loadedSummary
                    ? `${loadedFileName} • Exported ${new Date(loadedSummary.exportedAt).toLocaleDateString()}`
                    : "Loads stamps, snippets, templates & office preferences safely offline"}
                </div>
              </div>
              <button className="icon-btn" onClick={handlePickImportFile}>
                <Upload size={14} /> Browse...
              </button>
            </div>

            {importError && (
              <div
                style={{
                  fontSize: 12,
                  color: "#dc2626",
                  background: "rgba(220, 38, 38, 0.08)",
                  border: "1px solid rgba(220, 38, 38, 0.25)",
                  padding: "8px 10px",
                  borderRadius: 8,
                }}
              >
                {importError}
              </div>
            )}

            {loadedSummary && (
              <>
                <div className="segmented-control">
                  <button
                    className={`seg-btn ${importMode === "merge" ? "active" : ""}`}
                    onClick={() => setImportMode("merge")}
                  >
                    Merge with Current (Recommended)
                  </button>
                  <button
                    className={`seg-btn ${importMode === "replace" ? "active" : ""}`}
                    onClick={() => setImportMode("replace")}
                  >
                    Replace Selected
                  </button>
                </div>

                <div
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    background: "var(--bg-subtle)",
                    padding: 10,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  <label style={{ display: "flex", alignItems: "center", gap: 8, opacity: loadedSummary.hasAppearance ? 1 : 0.5 }}>
                    <input
                      type="checkbox"
                      disabled={!loadedSummary.hasAppearance}
                      checked={importSel.appearance && loadedSummary.hasAppearance}
                      onChange={() => toggleImport("appearance")}
                    />
                    <span style={{ flex: 1 }}>Appearance, Theme, Zoom &amp; Stamp Size</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {loadedSummary.hasAppearance ? "Available" : "Not in pack"}
                    </span>
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, opacity: loadedSummary.hasProfile ? 1 : 0.5 }}>
                    <input
                      type="checkbox"
                      disabled={!loadedSummary.hasProfile}
                      checked={importSel.profile && loadedSummary.hasProfile}
                      onChange={() => toggleImport("profile")}
                    />
                    <span style={{ flex: 1 }}>Office Auto-Fill Profile</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {loadedSummary.hasProfile ? "Available" : "Empty"}
                    </span>
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, opacity: loadedSummary.stampsCount > 0 ? 1 : 0.5 }}>
                    <input
                      type="checkbox"
                      disabled={loadedSummary.stampsCount === 0}
                      checked={importSel.stamps && loadedSummary.stampsCount > 0}
                      onChange={() => toggleImport("stamps")}
                    />
                    <span style={{ flex: 1 }}>Custom Stamps &amp; Saved Logos</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {loadedSummary.stampsCount} items
                    </span>
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, opacity: loadedSummary.snippetsCount > 0 ? 1 : 0.5 }}>
                    <input
                      type="checkbox"
                      disabled={loadedSummary.snippetsCount === 0}
                      checked={importSel.snippets && loadedSummary.snippetsCount > 0}
                      onChange={() => toggleImport("snippets")}
                    />
                    <span style={{ flex: 1 }}>Clauses &amp; Snippets Vault</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {loadedSummary.snippetsCount} items
                    </span>
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, opacity: loadedSummary.templatesCount > 0 ? 1 : 0.5 }}>
                    <input
                      type="checkbox"
                      disabled={loadedSummary.templatesCount === 0}
                      checked={importSel.templates && loadedSummary.templatesCount > 0}
                      onChange={() => toggleImport("templates")}
                    />
                    <span style={{ flex: 1 }}>Saved Templates</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {loadedSummary.templatesCount} items
                    </span>
                  </label>
                </div>
              </>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="icon-btn" onClick={onClose}>
                Cancel
              </button>
              <button
                className="icon-btn primary"
                disabled={!loadedPack}
                onClick={handleApplyImport}
              >
                <Upload size={14} /> Apply Office Pack
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
