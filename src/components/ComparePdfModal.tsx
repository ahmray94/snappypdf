import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Columns2,
  FileDiff,
  FileOutput,
  FileText,
  FolderOpen,
  Layers,
  X,
} from "lucide-react";
import { DocumentTab } from "../types/document";
import {
  PageCompareResult,
  buildCompareReportPdfBytes,
  compareTwoPdfBytes,
} from "../utils/pdfCompare";
import { pickOpenFiles } from "../utils/tauriBridge";

interface CompareFileChoice {
  tabId?: string;
  name: string;
  bytes: Uint8Array;
}

interface ComparePdfModalProps {
  openPdfTabs: DocumentTab[];
  initialTabA?: DocumentTab | null;
  onOpenReportPdf: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

type CompareViewMode = "overlay" | "side-by-side" | "text";

export const ComparePdfModal: React.FC<ComparePdfModalProps> = ({
  openPdfTabs,
  initialTabA,
  onOpenReportPdf,
  onNotify,
  onClose,
}) => {
  const [fileA, setFileA] = useState<CompareFileChoice | null>(() =>
    initialTabA ? { tabId: initialTabA.id, name: initialTabA.title, bytes: initialTabA.bytes } : null
  );
  const [fileB, setFileB] = useState<CompareFileChoice | null>(() => {
    const second = openPdfTabs.find((t) => t.id !== initialTabA?.id);
    return second ? { tabId: second.id, name: second.title, bytes: second.bytes } : null;
  });

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [results, setResults] = useState<PageCompareResult[] | null>(null);
  const [selectedPageIdx, setSelectedPageIdx] = useState(0);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [viewMode, setViewMode] = useState<CompareViewMode>("overlay");
  const [exporting, setExporting] = useState(false);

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

  const pickPdf = async (slot: "A" | "B") => {
    const picked = await pickOpenFiles(false, "pdf");
    if (!picked[0]) return;
    const choice = { name: picked[0].name, bytes: picked[0].bytes };
    if (slot === "A") setFileA(choice);
    else setFileB(choice);
    setResults(null);
  };

  const runCompare = async () => {
    if (!fileA || !fileB || busy) return;
    setBusy(true);
    setResults(null);
    try {
      const res = await compareTwoPdfBytes(fileA.bytes, fileB.bytes, setProgress);
      setResults(res);
      const firstChanged = res.findIndex((r) => r.hasChanges);
      setSelectedPageIdx(firstChanged >= 0 ? firstChanged : 0);
    } catch (err) {
      onNotify(`PDF compare failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const changedPagesCount = useMemo(
    () => (results ? results.filter((r) => r.hasChanges).length : 0),
    [results]
  );

  const visiblePages = useMemo(() => {
    if (!results) return [];
    return onlyChanged ? results.filter((r) => r.hasChanges) : results;
  }, [results, onlyChanged]);

  const currentResult = useMemo(() => {
    if (!results || results.length === 0) return null;
    if (onlyChanged) {
      return visiblePages.find((p) => p.pageNumber - 1 === selectedPageIdx) || visiblePages[0] || null;
    }
    return results[selectedPageIdx] || results[0];
  }, [results, selectedPageIdx, onlyChanged, visiblePages]);

  const handleExportReport = async () => {
    if (!results || results.length === 0 || exporting) return;
    setExporting(true);
    try {
      const target = onlyChanged && visiblePages.length > 0 ? visiblePages : results;
      const pdfBytes = await buildCompareReportPdfBytes(target);
      const baseA = (fileA?.name || "Original").replace(/\.pdf$/i, "");
      const title = `${baseA}_VisualDiff.pdf`;
      onOpenReportPdf(title, pdfBytes);
      onNotify(`Opened Visual Diff Report "${title}" (${target.length} page(s)).`);
      onClose();
    } catch (err) {
      onNotify(`Could not export diff PDF: ${String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div
        className="modal-card compare-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <FileDiff size={18} color="var(--accent)" />
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}>
                Visual PDF Compare — Spot the Changes
              </h3>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Compare two PDF versions side-by-side, as a Red/Blue pixel overlay, or line-by-line text diff
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>

        {/* File Picker Strip */}
        <div className="compare-picker-bar">
          <div className="compare-slot">
            <span className="compare-slot-tag removed">Original (A)</span>
            {openPdfTabs.length > 0 && (
              <select
                className="subbar-select"
                style={{ maxWidth: 180 }}
                value={fileA?.tabId || ""}
                disabled={busy}
                onChange={(e) => {
                  const tab = openPdfTabs.find((t) => t.id === e.target.value);
                  if (tab) {
                    setFileA({ tabId: tab.id, name: tab.title, bytes: tab.bytes });
                    setResults(null);
                  }
                }}
              >
                <option value="">Pick open PDF...</option>
                {openPdfTabs.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            )}
            <button className="icon-btn" style={{ height: 28, fontSize: 11.5 }} disabled={busy} onClick={() => pickPdf("A")}>
              <FolderOpen size={13} /> {fileA ? "Change..." : "Browse PDF A..."}
            </button>
            {fileA && <span className="compare-file-name" title={fileA.name}>{fileA.name}</span>}
          </div>

          <div className="compare-slot">
            <span className="compare-slot-tag added">Revised (B)</span>
            {openPdfTabs.length > 0 && (
              <select
                className="subbar-select"
                style={{ maxWidth: 180 }}
                value={fileB?.tabId || ""}
                disabled={busy}
                onChange={(e) => {
                  const tab = openPdfTabs.find((t) => t.id === e.target.value);
                  if (tab) {
                    setFileB({ tabId: tab.id, name: tab.title, bytes: tab.bytes });
                    setResults(null);
                  }
                }}
              >
                <option value="">Pick open PDF...</option>
                {openPdfTabs.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            )}
            <button className="icon-btn" style={{ height: 28, fontSize: 11.5 }} disabled={busy} onClick={() => pickPdf("B")}>
              <FolderOpen size={13} /> {fileB ? "Change..." : "Browse PDF B..."}
            </button>
            {fileB && <span className="compare-file-name" title={fileB.name}>{fileB.name}</span>}
          </div>

          <button
            className="icon-btn primary"
            style={{ height: 32, flexShrink: 0 }}
            disabled={!fileA || !fileB || busy}
            onClick={runCompare}
          >
            <FileDiff size={14} /> {busy ? "Comparing..." : "Compare Now"}
          </button>
        </div>

        {/* Busy or Empty State */}
        {busy && (
          <div style={{ padding: 48, textAlign: "center", color: "var(--accent)", fontWeight: 600, fontSize: 13.5 }}>
            {progress || "Comparing PDF pages..."}
          </div>
        )}

        {!busy && !results && (
          <div className="compare-empty-state">
            <FileDiff size={34} color="var(--accent)" />
            <div style={{ fontSize: 14.5, fontWeight: 700 }}>
              Pick an Original PDF (A) and a Revised PDF (B), then click Compare Now
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", maxWidth: 460 }}>
              SnappyPDF highlights every deleted line or pixel in <strong style={{ color: "#e11d48" }}>Red</strong> and every added or modified detail in <strong style={{ color: "#2563eb" }}>Blue</strong> — even on scanned documents!
            </div>
          </div>
        )}

        {/* Comparison Results */}
        {!busy && results && (
          <>
            {/* Summary + View Switcher Bar */}
            <div className="compare-toolbar">
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                {changedPagesCount === 0 ? (
                  <span className="compare-summary-pill identical">
                    <CheckCircle2 size={14} /> All {results.length} page(s) are identical!
                  </span>
                ) : (
                  <span className="compare-summary-pill changed">
                    {changedPagesCount} of {results.length} page(s) have differences
                  </span>
                )}
                <label className="print-check-inline" style={{ fontSize: 11.5 }}>
                  <input
                    type="checkbox"
                    checked={onlyChanged}
                    onChange={(e) => setOnlyChanged(e.target.checked)}
                  />
                  Only changed pages
                </label>
                <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                  <strong style={{ color: "#e11d48" }}>■ Red</strong> = Removed &nbsp;
                  <strong style={{ color: "#2563eb" }}>■ Blue</strong> = Added
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <button
                  className={`icon-btn ${viewMode === "overlay" ? "active" : ""}`}
                  style={{ height: 27, fontSize: 11.5 }}
                  onClick={() => setViewMode("overlay")}
                >
                  <Layers size={13} /> Visual Overlay
                </button>
                <button
                  className={`icon-btn ${viewMode === "side-by-side" ? "active" : ""}`}
                  style={{ height: 27, fontSize: 11.5 }}
                  onClick={() => setViewMode("side-by-side")}
                >
                  <Columns2 size={13} /> Side-by-Side
                </button>
                <button
                  className={`icon-btn ${viewMode === "text" ? "active" : ""}`}
                  style={{ height: 27, fontSize: 11.5 }}
                  onClick={() => setViewMode("text")}
                >
                  <FileText size={13} /> Text Changes
                </button>
              </div>
            </div>

            <div className="compare-workspace">
              {/* Left Page List */}
              <div className="compare-page-rail">
                {visiblePages.length === 0 ? (
                  <div style={{ padding: 12, fontSize: 11.5, color: "var(--text-muted)", textAlign: "center" }}>
                    No changed pages.
                  </div>
                ) : (
                  visiblePages.map((p) => {
                    const active = currentResult?.pageNumber === p.pageNumber;
                    return (
                      <button
                        key={p.pageNumber}
                        className={`compare-page-item ${active ? "active" : ""}`}
                        onClick={() => setSelectedPageIdx(p.pageNumber - 1)}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                          <span style={{ fontWeight: 700, fontSize: 12 }}>Page {p.pageNumber}</span>
                          <span
                            className={`compare-dot ${p.hasChanges ? "changed" : "same"}`}
                            title={p.hasChanges ? "Has changes" : "Identical"}
                          />
                        </div>
                        <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                          {!p.existsInA
                            ? "New page in B"
                            : !p.existsInB
                            ? "Removed from B"
                            : p.hasChanges
                            ? `${p.changedPercent}% diff • +${p.addedCount}/-${p.removedCount}`
                            : "Identical"}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Right Diff Stage */}
              <div className="compare-stage">
                {currentResult && viewMode === "overlay" && (
                  <div className="compare-single-frame">
                    <img
                      src={currentResult.overlayUrl}
                      alt={`Page ${currentResult.pageNumber} overlay diff`}
                      className="compare-page-img"
                    />
                  </div>
                )}

                {currentResult && viewMode === "side-by-side" && (
                  <div className="compare-side-by-side">
                    <div className="compare-half">
                      <div className="compare-half-hdr removed">Original (A) — Page {currentResult.pageNumber}</div>
                      {currentResult.previewAUrl ? (
                        <img src={currentResult.previewAUrl} alt="Original" className="compare-page-img" />
                      ) : (
                        <div className="compare-missing-page">Page did not exist in Original (A)</div>
                      )}
                    </div>
                    <div className="compare-half">
                      <div className="compare-half-hdr added">Revised (B) — Page {currentResult.pageNumber}</div>
                      {currentResult.previewBUrl ? (
                        <img src={currentResult.previewBUrl} alt="Revised" className="compare-page-img" />
                      ) : (
                        <div className="compare-missing-page">Page was removed in Revised (B)</div>
                      )}
                    </div>
                  </div>
                )}

                {currentResult && viewMode === "text" && (
                  <div className="compare-text-panel">
                    {currentResult.textDiff.length === 0 ? (
                      <div style={{ padding: 24, textAlign: "center", color: "var(--text-muted)", fontSize: 12.5 }}>
                        No embedded text found on this page (use Visual Overlay for scanned pages!).
                      </div>
                    ) : (
                      currentResult.textDiff.map((line, i) => (
                        <div key={i} className={`compare-text-row ${line.kind}`}>
                          <span className="compare-text-sign">
                            {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
                          </span>
                          <span>{line.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
          {results ? (
            <button
              className="icon-btn"
              disabled={exporting}
              onClick={handleExportReport}
              title="Open visual overlay diff pages as a new PDF tab to save or print"
            >
              <FileOutput size={14} /> {exporting ? "Building..." : "Export Visual Diff PDF"}
            </button>
          ) : (
            <div />
          )}
          <button className="icon-btn primary" onClick={onClose} disabled={busy}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
