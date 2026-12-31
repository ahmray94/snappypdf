import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Mail,
  Sparkles,
  X,
} from "lucide-react";
import { SheetData } from "../types/document";
import { WordHeaderFooterConfig, docxBytesToHtml, htmlToDocxBytes } from "../utils/docxIO";
import {
  MailMergeDataset,
  SAMPLE_MERGE_CSV,
  STARTER_MERGE_TEMPLATES,
  buildMergedCombinedPdfBytes,
  extractMergeFields,
  normalizeMergeKey,
  parseMergeSpreadsheetBytes,
  renderMergedHtml,
  resolveMergeFilename,
  sheetToMergeRows,
} from "../utils/mailMerge";
import { wordHtmlToPdfBytes } from "../utils/pdfExport";
import { pickFolder, pickOpenFiles, writeFileBytes } from "../utils/tauriBridge";

export interface OpenMergeWordTab {
  id: string;
  title: string;
  getHtml: () => Promise<string | null>;
}

export interface OpenMergeExcelTab {
  id: string;
  title: string;
  getSheets: () => Promise<SheetData[] | null>;
}

interface MailMergeModalProps {
  initialTemplateHtml?: string;
  initialTemplateTitle?: string;
  initialHeaderFooter?: WordHeaderFooterConfig;
  openWordTabs?: OpenMergeWordTab[];
  openExcelTabs?: OpenMergeExcelTab[];
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

type MergeOutputMode = "combined-pdf" | "folder-pdf" | "folder-docx";

export const MailMergeModal: React.FC<MailMergeModalProps> = ({
  initialTemplateHtml,
  initialTemplateTitle,
  initialHeaderFooter,
  openWordTabs = [],
  openExcelTabs = [],
  onOpenNewPdfTab,
  onNotify,
  onClose,
}) => {
  const [templateTitle, setTemplateTitle] = useState(
    initialTemplateTitle || STARTER_MERGE_TEMPLATES[0].title
  );
  const [templateHtml, setTemplateHtml] = useState(
    initialTemplateHtml || STARTER_MERGE_TEMPLATES[0].html
  );
  const [filenamePattern, setFilenamePattern] = useState(
    STARTER_MERGE_TEMPLATES[0].filenamePattern
  );
  const [headerFooter] = useState<WordHeaderFooterConfig | undefined>(initialHeaderFooter);

  const [dataset, setDataset] = useState<MailMergeDataset | null>(null);
  const [rawExcelSheets, setRawExcelSheets] = useState<SheetData[] | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [previewIdx, setPreviewIdx] = useState(0);

  const [outputMode, setOutputMode] = useState<MergeOutputMode>("combined-pdf");
  const [busy, setBusy] = useState(false);
  const [progressText, setProgressText] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const detectedFields = useMemo(() => extractMergeFields(templateHtml), [templateHtml]);
  const normalizedHeaders = useMemo(() => {
    const set = new Set<string>(["today", "date", "rownumber", "row", "totalrows"]);
    for (const h of dataset?.headers || []) {
      set.add(normalizeMergeKey(h));
    }
    return set;
  }, [dataset]);

  const applyDataset = (ds: MailMergeDataset, sheetsForSwitching: SheetData[] | null = null) => {
    setDataset(ds);
    setRawExcelSheets(sheetsForSwitching);
    setSelectedIndices(new Set(ds.rows.map((_, i) => i)));
    setPreviewIdx(0);
  };

  const handleLoadSampleData = () => {
    const bytes = new TextEncoder().encode(SAMPLE_MERGE_CSV);
    const ds = parseMergeSpreadsheetBytes(bytes, "sample_clients.csv", 0);
    applyDataset(ds, null);
    onNotify(`Loaded ${ds.rows.length} sample recipient rows.`);
  };

  const handleBrowseDataFile = async () => {
    try {
      const picked = await pickOpenFiles(false, "all");
      const file = picked[0];
      if (!file) return;
      if (!/\.(xlsx|xls|xlsm|xlsb|xltx|xltm|csv)$/i.test(file.name)) {
        onNotify("Please pick an Excel (.xlsx/.xlsm/.xlsb/.xls) or CSV file.");
        return;
      }
      const { xlsxBytesToSheets } = await import("../utils/xlsxIO");
      const sheets = xlsxBytesToSheets(file.bytes, /\.csv$/i.test(file.name));
      const { headers, rows } = sheetToMergeRows(sheets[0]);
      applyDataset(
        {
          sourceName: file.name,
          sheetNames: sheets.map((s, i) => s.name || `Sheet${i + 1}`),
          activeSheetIndex: 0,
          headers,
          rows,
        },
        sheets
      );
      onNotify(`Loaded ${rows.length} row(s) from ${file.name}.`);
    } catch (err) {
      onNotify(`Could not load spreadsheet: ${String(err)}`);
    }
  };

  const handlePickOpenExcelTab = async (tab: OpenMergeExcelTab) => {
    try {
      const sheets = await tab.getSheets();
      if (!sheets || sheets.length === 0) {
        onNotify(`Could not read data from ${tab.title}.`);
        return;
      }
      const { headers, rows } = sheetToMergeRows(sheets[0]);
      applyDataset(
        {
          sourceName: tab.title,
          sheetNames: sheets.map((s, i) => s.name || `Sheet${i + 1}`),
          activeSheetIndex: 0,
          headers,
          rows,
        },
        sheets
      );
      onNotify(`Connected ${rows.length} row(s) from open tab "${tab.title}".`);
    } catch (err) {
      onNotify(`Could not read tab: ${String(err)}`);
    }
  };

  const handleSwitchSheet = (idx: number) => {
    if (!rawExcelSheets || !dataset) return;
    const safeIdx = Math.max(0, Math.min(rawExcelSheets.length - 1, idx));
    const { headers, rows } = sheetToMergeRows(rawExcelSheets[safeIdx]);
    setDataset({
      ...dataset,
      activeSheetIndex: safeIdx,
      headers,
      rows,
    });
    setSelectedIndices(new Set(rows.map((_, i) => i)));
    setPreviewIdx(0);
  };

  const handleBrowseTemplateFile = async () => {
    try {
      const picked = await pickOpenFiles(false, "all");
      const file = picked[0];
      if (!file) return;
      if (!/\.(docx|dotx|docm|dotm)$/i.test(file.name)) {
        onNotify("Please pick a Word document (.docx, .dotx, .docm, or .dotm).");
        return;
      }
      const html = await docxBytesToHtml(file.bytes);
      setTemplateTitle(file.name);
      setTemplateHtml(html);
      const base = file.name.replace(/\.(docx|dotx|docm|dotm)$/i, "");
      setFilenamePattern(`${base}_{{RowNumber}}`);
      onNotify(`Loaded template "${file.name}".`);
    } catch (err) {
      onNotify(`Could not open Word template: ${String(err)}`);
    }
  };

  const handlePickOpenWordTab = async (tab: OpenMergeWordTab) => {
    try {
      const html = await tab.getHtml();
      if (!html) {
        onNotify(`Could not read HTML from "${tab.title}".`);
        return;
      }
      setTemplateTitle(tab.title);
      setTemplateHtml(html);
      const base = tab.title.replace(/\.(docx|dotx|docm|dotm)$/i, "");
      setFilenamePattern(`${base}_{{RowNumber}}`);
      onNotify(`Using open Word tab "${tab.title}".`);
    } catch (err) {
      onNotify(`Could not read Word tab: ${String(err)}`);
    }
  };

  const handleCopyToken = async (header: string) => {
    const token = `{{${header}}}`;
    try {
      await navigator.clipboard.writeText(token);
      onNotify(`Copied ${token} — paste it into your Word document.`);
    } catch {
      onNotify(`Placeholder: ${token}`);
    }
  };

  const selectedRows = useMemo(() => {
    if (!dataset) return [];
    return dataset.rows.filter((_, idx) => selectedIndices.has(idx));
  }, [dataset, selectedIndices]);

  const activePreviewHtml = useMemo(() => {
    if (!dataset || dataset.rows.length === 0) {
      return templateHtml;
    }
    const safeIdx = Math.max(0, Math.min(dataset.rows.length - 1, previewIdx));
    return renderMergedHtml(templateHtml, dataset.rows[safeIdx], safeIdx, dataset.rows.length);
  }, [templateHtml, dataset, previewIdx]);

  const toggleRowSelection = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleRunMerge = async () => {
    if (busy) return;
    if (!dataset || selectedRows.length === 0) {
      onNotify("Load a spreadsheet and select at least one row to merge.");
      return;
    }

    const baseTitle = templateTitle.replace(/\.(docx|dotx|docm|dotm)$/i, "") || "Merged";

    if (outputMode === "combined-pdf") {
      setBusy(true);
      setProgressText(`Merging 0 of ${selectedRows.length}...`);
      try {
        const pdfBytes = await buildMergedCombinedPdfBytes(
          templateHtml,
          selectedRows,
          baseTitle,
          headerFooter,
          (done, total) => setProgressText(`Merging ${done} of ${total}...`)
        );
        onOpenNewPdfTab(`${baseTitle}_Merged_${selectedRows.length}.pdf`, pdfBytes);
        onNotify(`Mail Merge complete: combined ${selectedRows.length} record(s) into one PDF!`);
        onClose();
      } catch (err) {
        onNotify(`Mail Merge failed: ${String(err)}`);
      } finally {
        setBusy(false);
        setProgressText("");
      }
      return;
    }

    const outDir = await pickFolder();
    if (!outDir) return;
    const sep = outDir.endsWith("\\") || outDir.endsWith("/") ? "" : "\\";
    const ext = outputMode === "folder-pdf" ? "pdf" : "docx";
    const usedNames = new Set<string>();

    setBusy(true);
    try {
      for (let i = 0; i < selectedRows.length; i++) {
        setProgressText(`Generating ${i + 1} of ${selectedRows.length} (.${ext})...`);
        const row = selectedRows[i];
        const mergedHtml = renderMergedHtml(templateHtml, row, i, selectedRows.length);
        let stem = resolveMergeFilename(filenamePattern, row, i, selectedRows.length);
        let uniqueStem = stem;
        let dup = 2;
        while (usedNames.has(uniqueStem.toLowerCase())) {
          uniqueStem = `${stem}_${dup++}`;
        }
        usedNames.add(uniqueStem.toLowerCase());

        const bytes =
          ext === "pdf"
            ? await wordHtmlToPdfBytes(mergedHtml, uniqueStem, headerFooter)
            : await htmlToDocxBytes(mergedHtml, headerFooter);

        await writeFileBytes(`${outDir}${sep}${uniqueStem}.${ext}`, bytes);
      }
      onNotify(
        `Mail Merge complete: saved ${selectedRows.length} .${ext} file(s) to ${outDir}`
      );
      onClose();
    } catch (err) {
      onNotify(`Mail Merge failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setProgressText("");
    }
  };

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card mail-merge-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Mail size={18} color="var(--accent)" />
            <div>
              <h3 style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.2 }}>
                Mail Merge Studio
              </h3>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Connect an Excel/CSV list to any Word template with <code>{"{{Placeholders}}"}</code>
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={busy ? undefined : onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        {/* 2-Column Body */}
        <div className="mail-merge-grid">
          {/* Left Setup Column */}
          <div className="mail-merge-sidebar">
            {/* Step 1: Template */}
            <div className="merge-section-card">
              <div className="merge-section-title">1. Template</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", marginBottom: 6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                <FileText size={12} style={{ verticalAlign: -2, marginRight: 5 }} color="var(--accent)" />
                {templateTitle}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={handleBrowseTemplateFile}>
                  <FolderOpen size={12} /> Browse .docx
                </button>
                {openWordTabs.slice(0, 2).map((t) => (
                  <button
                    key={t.id}
                    className="icon-btn"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={() => handlePickOpenWordTab(t)}
                  >
                    {t.title.slice(0, 18)}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 6 }}>
                {STARTER_MERGE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    className={`pill-btn ${templateTitle === tpl.title ? "active" : ""}`}
                    style={{ fontSize: 11 }}
                    onClick={() => {
                      setTemplateTitle(tpl.title);
                      setTemplateHtml(tpl.html);
                      setFilenamePattern(tpl.filenamePattern);
                    }}
                    title={tpl.subtitle}
                  >
                    {tpl.title}
                  </button>
                ))}
              </div>
              {detectedFields.length > 0 && (
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>Fields:</span>
                  {detectedFields.map((f) => {
                    const matched = dataset ? normalizedHeaders.has(normalizeMergeKey(f)) : false;
                    return (
                      <span
                        key={f}
                        className={`merge-field-chip ${dataset ? (matched ? "matched" : "missing") : ""}`}
                        title={
                          dataset
                            ? matched
                              ? "Matched to spreadsheet column"
                              : "No matching column found in loaded data"
                            : "Load spreadsheet data to match"
                        }
                      >
                        {matched && <CheckCircle2 size={10} />}
                        {`{{${f}}}`}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 2: Data Source */}
            <div className="merge-section-card">
              <div className="merge-section-title">2. Excel / CSV Data</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                <button className="icon-btn primary" style={{ height: 27, fontSize: 11.5 }} onClick={handleBrowseDataFile}>
                  <FileSpreadsheet size={13} /> Browse Excel / CSV
                </button>
                <button className="icon-btn" style={{ height: 27, fontSize: 11.5 }} onClick={handleLoadSampleData}>
                  <Sparkles size={12} /> Try Sample
                </button>
              </div>
              {openExcelTabs.length > 0 && (
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 6, alignItems: "center" }}>
                  <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>Open tabs:</span>
                  {openExcelTabs.map((t) => (
                    <button
                      key={t.id}
                      className="pill-btn"
                      style={{ fontSize: 11 }}
                      onClick={() => handlePickOpenExcelTab(t)}
                    >
                      {t.title}
                    </button>
                  ))}
                </div>
              )}

              {dataset ? (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontSize: 11.5, marginBottom: 4 }}>
                    <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {dataset.sourceName} ({dataset.rows.length} rows)
                    </span>
                    {dataset.sheetNames.length > 1 && (
                      <select
                        className="form-input"
                        style={{ height: 24, fontSize: 11, padding: "0 4px" }}
                        value={dataset.activeSheetIndex}
                        onChange={(e) => handleSwitchSheet(Number(e.target.value))}
                      >
                        {dataset.sheetNames.map((n, i) => (
                          <option key={n + i} value={i}>
                            {n}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {/* Clickable column chips */}
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 6 }}>
                    {dataset.headers.map((h) => (
                      <button
                        key={h}
                        type="button"
                        className="snippet-token-chip"
                        onClick={() => handleCopyToken(h)}
                        title={`Click to copy {{${h}}}`}
                      >
                        <Copy size={9} style={{ marginRight: 3 }} />
                        {`{{${h}}}`}
                      </button>
                    ))}
                  </div>

                  {/* Record selector */}
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11, color: "var(--text-secondary)", marginBottom: 4 }}>
                    <span>
                      Selected: <strong>{selectedRows.length}</strong> / {dataset.rows.length}
                    </span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setSelectedIndices(new Set(dataset.rows.map((_, i) => i)))}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setSelectedIndices(new Set())}
                      >
                        None
                      </button>
                    </div>
                  </div>
                  <div className="merge-rows-list">
                    {dataset.rows.slice(0, 80).map((row, idx) => {
                      const label =
                        dataset.headers
                          .slice(0, 2)
                          .map((h) => row[h])
                          .filter(Boolean)
                          .join(" • ") || `Record ${idx + 1}`;
                      return (
                        <label key={idx} className="merge-row-item">
                          <input
                            type="checkbox"
                            checked={selectedIndices.has(idx)}
                            onChange={() => toggleRowSelection(idx)}
                          />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {idx + 1}. {label}
                          </span>
                        </label>
                      );
                    })}
                    {dataset.rows.length > 80 && (
                      <div style={{ fontSize: 11, color: "var(--text-muted)", padding: "4px 6px" }}>
                        + {dataset.rows.length - 80} more row(s) included in selection
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 11.5, color: "var(--text-muted)", padding: "6px 0" }}>
                  Load any Excel or CSV list with column headers in Row 1, or click <strong>Try Sample</strong>.
                </div>
              )}
            </div>

            {/* Step 3: Output */}
            <div className="merge-section-card">
              <div className="merge-section-title">3. Output Format</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input
                    type="radio"
                    name="mergeOut"
                    checked={outputMode === "combined-pdf"}
                    onChange={() => setOutputMode("combined-pdf")}
                  />
                  Combined PDF packet (open in new tab)
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input
                    type="radio"
                    name="mergeOut"
                    checked={outputMode === "folder-pdf"}
                    onChange={() => setOutputMode("folder-pdf")}
                  />
                  Individual PDFs saved to folder
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input
                    type="radio"
                    name="mergeOut"
                    checked={outputMode === "folder-docx"}
                    onChange={() => setOutputMode("folder-docx")}
                  />
                  Individual Word (.docx) files to folder
                </label>
              </div>
              {outputMode !== "combined-pdf" && (
                <div style={{ marginTop: 6 }}>
                  <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 3 }}>
                    File name pattern:
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    value={filenamePattern}
                    onChange={(e) => setFilenamePattern(e.target.value)}
                    style={{ width: "100%", height: 28, fontSize: 12, userSelect: "text" }}
                    placeholder="Invoice_{{Name}}_{{RowNumber}}"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Right Live Preview Column */}
          <div className="mail-merge-preview-col">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-secondary)" }}>
                Live Preview
              </span>
              {dataset && dataset.rows.length > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <button
                    className="mini-icon-btn"
                    disabled={previewIdx <= 0}
                    onClick={() => setPreviewIdx((i) => Math.max(0, i - 1))}
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span style={{ fontSize: 11.5, minWidth: 74, textAlign: "center" }}>
                    Record {previewIdx + 1} / {dataset.rows.length}
                  </span>
                  <button
                    className="mini-icon-btn"
                    disabled={previewIdx >= dataset.rows.length - 1}
                    onClick={() => setPreviewIdx((i) => Math.min(dataset.rows.length - 1, i + 1))}
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>

            <div className="mail-merge-paper">
              <div dangerouslySetInnerHTML={{ __html: activePreviewHtml }} />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
          <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            {progressText ||
              (dataset
                ? `Ready to merge ${selectedRows.length} record(s)`
                : "Load Excel/CSV data to begin")}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="icon-btn" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button
              className="icon-btn primary"
              disabled={busy || !dataset || selectedRows.length === 0}
              onClick={handleRunMerge}
            >
              <FileOutput size={14} />
              {busy
                ? "Merging..."
                : `Run Mail Merge (${selectedRows.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
