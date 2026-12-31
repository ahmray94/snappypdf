import React, { useEffect, useMemo, useRef, useState } from "react";
import { pdfjsLib } from "../utils/pdfjsInit";
import {
  ChevronLeft,
  ChevronRight,
  FileOutput,
  Layers,
  Printer,
  X,
} from "lucide-react";
import {
  Annotation,
  PageNumberConfig,
  PageSpec,
  WatermarkConfig,
} from "../types/document";
import { buildEditedPdfBytes } from "../utils/pdfExport";
import {
  DEFAULT_PRINT_SETTINGS,
  PAPER_SIZES,
  PageRenderSource,
  PaperSizeKey,
  PrintColorMode,
  PrintFitMode,
  PrintOrientation,
  PrintRangeMode,
  PrintSettings,
  PrintSubset,
  chunkPagesIntoSheets,
  executeSheetPrint,
  loadSavedPrintPrefs,
  renderPrintSheetToCanvas,
  renderPrintSheetToImage,
  resolvePrintPageIndices,
  savePrintPrefs,
  savePrintSheetsStreamToPdfBytes,
} from "../utils/printEngine";

interface PrintStudioModalProps {
  docTitle: string;
  sources: Map<string, Uint8Array>;
  proxies: Map<string, pdfjsLib.PDFDocumentProxy>;
  pages: PageSpec[];
  activePageIdx: number;
  selectedPageIndices: number[];
  annotations: Annotation[];
  formValues: Record<string, string | boolean>;
  watermark: WatermarkConfig;
  pageNumbers: PageNumberConfig;
  onSaveAsNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export const PrintStudioModal: React.FC<PrintStudioModalProps> = ({
  docTitle,
  sources,
  proxies,
  pages,
  activePageIdx,
  selectedPageIndices,
  annotations,
  formValues,
  watermark,
  pageNumbers,
  onSaveAsNewPdfTab,
  onNotify,
  onClose,
}) => {
  const [settings, setSettings] = useState<PrintSettings>(() => ({
    ...DEFAULT_PRINT_SETTINGS,
    ...loadSavedPrintPrefs(),
    rangeMode: "all",
    customRange: "",
    subset: "all",
    reverseOrder: false,
  }));
  const [previewSheetIdx, setPreviewSheetIdx] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("");

  // Cache baked annotated PDF proxy once if document has annotations/forms/watermarks
  const bakedProxyRef = useRef<{ key: string; proxy: pdfjsLib.PDFDocumentProxy } | null>(null);
  const bakedProxyPromiseRef = useRef<{
    key: string;
    promise: Promise<pdfjsLib.PDFDocumentProxy>;
  } | null>(null);
  const isMountedRef = useRef(true);
  const hasStickyNotes = useMemo(
    () => annotations.some((a) => a.kind === "stickyNote"),
    [annotations]
  );
  const hasOverlays = useMemo(() => {
    const hasForms = Object.values(formValues).some(
      (v) => v !== "" && v !== false && v !== undefined
    );
    return (
      annotations.length > 0 ||
      hasForms ||
      watermark.enabled ||
      pageNumbers.enabled
    );
  }, [annotations.length, formValues, watermark.enabled, pageNumbers.enabled]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      bakedProxyPromiseRef.current = null;
      bakedProxyRef.current?.proxy.destroy().catch(() => {});
      bakedProxyRef.current = null;
    };
  }, []);

  const targetPageIndices = useMemo(
    () =>
      resolvePrintPageIndices(
        pages.length,
        activePageIdx,
        selectedPageIndices,
        settings
      ),
    [pages.length, activePageIdx, selectedPageIndices, settings]
  );

  const sheetsPlan = useMemo(
    () =>
      chunkPagesIntoSheets(
        targetPageIndices,
        settings.bookletMode ? 2 : settings.pagesPerSheet,
        settings.bookletMode
      ),
    [targetPageIndices, settings.pagesPerSheet, settings.bookletMode]
  );

  useEffect(() => {
    if (previewSheetIdx >= sheetsPlan.length) {
      setPreviewSheetIdx(Math.max(0, sheetsPlan.length - 1));
    }
  }, [sheetsPlan.length, previewSheetIdx]);

  const buildRenderSourcesForIndices = async (
    indices: Array<number | null>,
    includeAnn: boolean,
    includeNotes: boolean
  ): Promise<PageRenderSource[]> => {
    const makeBlank = (slotIdx: number): PageRenderSource => ({
      spec: {
        id: `blank-pad-${slotIdx}`,
        sourceId: "blank",
        sourcePageIndex: -1,
        rotation: 0,
        width: 612,
        height: 792,
      },
      proxy: null,
      pageNumber1Based: 1,
    });
    if (includeAnn && hasOverlays) {
      const cacheKey = includeNotes ? "with-notes" : "no-notes";
      let bakedProxy: pdfjsLib.PDFDocumentProxy;
      if (bakedProxyRef.current && bakedProxyRef.current.key === cacheKey) {
        bakedProxy = bakedProxyRef.current.proxy;
      } else if (bakedProxyPromiseRef.current && bakedProxyPromiseRef.current.key === cacheKey) {
        bakedProxy = await bakedProxyPromiseRef.current.promise;
      } else {
        const loadPromise = (async () => {
          const filteredAnns = includeNotes
            ? annotations
            : annotations.filter((a) => a.kind !== "stickyNote");
          const bakedBytes = await buildEditedPdfBytes(
            sources,
            pages,
            filteredAnns,
            formValues,
            true,
            {},
            watermark,
            pageNumbers
          );
          const proxy = await pdfjsLib.getDocument({
            data: bakedBytes.slice(),
          }).promise;
          if (!isMountedRef.current) {
            proxy.destroy().catch(() => {});
            throw new Error("Print preview closed");
          }
          const prev = bakedProxyRef.current;
          if (prev && prev.proxy !== proxy) {
            prev.proxy.destroy().catch(() => {});
          }
          bakedProxyRef.current = { key: cacheKey, proxy };
          return proxy;
        })();
        bakedProxyPromiseRef.current = { key: cacheKey, promise: loadPromise };
        try {
          bakedProxy = await loadPromise;
        } finally {
          if (bakedProxyPromiseRef.current?.promise === loadPromise) {
            bakedProxyPromiseRef.current = null;
          }
        }
      }
      return indices.map((idx, slotIdx) => {
        if (idx === null || !pages[idx]) return makeBlank(slotIdx);
        return {
          spec: {
            ...pages[idx],
            sourceId: "baked",
            sourcePageIndex: idx,
            rotation: 0, // rotation already baked into bakedBytes
          },
          proxy: bakedProxy,
          pageNumber1Based: idx + 1,
        };
      });
    }

    return indices.map((idx, slotIdx) => {
      if (idx === null || !pages[idx]) return makeBlank(slotIdx);
      const spec = pages[idx];
      return {
        spec,
        proxy: proxies.get(spec.sourceId) || null,
        pageNumber1Based: spec.sourcePageIndex + 1,
      };
    });
  };

  // Live sheet preview renderer
  useEffect(() => {
    let cancelled = false;
    const sheetIndices = sheetsPlan[previewSheetIdx];
    if (!sheetIndices || sheetIndices.length === 0) {
      setPreviewUrl(null);
      return;
    }

    setPreviewLoading(true);
    const timer = window.setTimeout(async () => {
      let rendered: Awaited<ReturnType<typeof renderPrintSheetToCanvas>> | null = null;
      try {
        const srcs = await buildRenderSourcesForIndices(
          sheetIndices,
          settings.includeAnnotations,
          settings.includeStickyNotes
        );
        if (cancelled) return;
        rendered = await renderPrintSheetToCanvas(srcs, settings, 92);
        if (cancelled) return;
        setPreviewUrl(rendered.canvas.toDataURL("image/jpeg", 0.88));
      } catch {
        if (!cancelled) setPreviewUrl(null);
      } finally {
        if (rendered) {
          rendered.canvas.width = 0;
          rendered.canvas.height = 0;
        }
        if (!cancelled) setPreviewLoading(false);
      }
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    sheetsPlan,
    previewSheetIdx,
    settings,
    hasOverlays,
    sources,
    proxies,
    pages,
    annotations,
    formValues,
    watermark,
    pageNumbers,
  ]);

  const update = <K extends keyof PrintSettings>(key: K, val: PrintSettings[K]) => {
    setSettings((prev) => {
      const next = { ...prev, [key]: val };
      savePrintPrefs(next);
      return next;
    });
  };

  const handlePrintNow = async () => {
    if (sheetsPlan.length === 0 || busy) return;
    setBusy(true);
    try {
      savePrintPrefs(settings);
      const renderedImages = [];
      for (let i = 0; i < sheetsPlan.length; i++) {
        setBusyLabel(`Rendering sheet ${i + 1} of ${sheetsPlan.length}...`);
        const srcs = await buildRenderSourcesForIndices(
          sheetsPlan[i],
          settings.includeAnnotations,
          settings.includeStickyNotes
        );
        renderedImages.push(await renderPrintSheetToImage(srcs, settings, 175));
      }
      setBusyLabel("Opening Windows Print Dialog...");
      await executeSheetPrint(renderedImages);
      onClose();
    } catch (err) {
      onNotify(`Print preparation failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  };

  const handleSaveAsPrintPdf = async () => {
    if (sheetsPlan.length === 0 || busy) return;
    setBusy(true);
    try {
      savePrintPrefs(settings);
      const pdfBytes = await savePrintSheetsStreamToPdfBytes(sheetsPlan.length, async (i) => {
        setBusyLabel(`Building sheet ${i + 1} of ${sheetsPlan.length}...`);
        const srcs = await buildRenderSourcesForIndices(
          sheetsPlan[i],
          settings.includeAnnotations,
          settings.includeStickyNotes
        );
        return await renderPrintSheetToCanvas(srcs, settings, 165);
      });
      const base = docTitle.replace(/\.pdf$/i, "");
      const suffix =
        settings.pagesPerSheet > 1
          ? `_${settings.pagesPerSheet}up`
          : settings.colorMode !== "color"
          ? `_${settings.colorMode}`
          : "_print";
      onSaveAsNewPdfTab(`${base}${suffix}.pdf`, pdfBytes);
      onNotify(
        `Created print packet "${base}${suffix}.pdf" (${sheetsPlan.length} sheet${sheetsPlan.length === 1 ? "" : "s"}).`
      );
      onClose();
    } catch (err) {
      onNotify(`Could not build print PDF: ${String(err)}`);
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (busy) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div
        className="modal-card print-studio-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <Printer size={18} color="var(--accent)" />
            <div style={{ minWidth: 0 }}>
              <h3 style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.2 }}>
                Smart Print Studio
              </h3>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {docTitle} • {targetPageIndices.length} page
                {targetPageIndices.length === 1 ? "" : "s"} →{" "}
                <strong style={{ color: "var(--text-primary)" }}>
                  {sheetsPlan.length} sheet{sheetsPlan.length === 1 ? "" : "s"}
                </strong>
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>

        {/* Two-column body: Live Sheet Preview (left) + Print Controls (right) */}
        <div className="print-studio-body">
          {/* Preview Pane */}
          <div className="print-preview-pane">
            <div className="print-preview-stage">
              {sheetsPlan.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "var(--text-muted)", textAlign: "center", padding: 20 }}>
                  No pages match this range/filter.
                </div>
              ) : previewUrl ? (
                <img
                  src={previewUrl}
                  alt={`Sheet ${previewSheetIdx + 1} preview`}
                  className="print-preview-sheet-img"
                  style={{ opacity: previewLoading ? 0.65 : 1 }}
                />
              ) : (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Rendering preview...
                </div>
              )}
            </div>

            <div className="print-preview-nav">
              <button
                className="mini-icon-btn"
                disabled={previewSheetIdx <= 0}
                onClick={() => setPreviewSheetIdx((i) => Math.max(0, i - 1))}
                title="Previous Sheet"
              >
                <ChevronLeft size={15} />
              </button>
              <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
                {sheetsPlan.length > 0
                  ? `Sheet ${previewSheetIdx + 1} of ${sheetsPlan.length}`
                  : "0 sheets"}
              </span>
              <button
                className="mini-icon-btn"
                disabled={previewSheetIdx >= sheetsPlan.length - 1}
                onClick={() =>
                  setPreviewSheetIdx((i) => Math.min(sheetsPlan.length - 1, i + 1))
                }
                title="Next Sheet"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>

          {/* Controls Pane */}
          <div className="print-controls-pane">
            {/* Pages */}
            <div className="print-field-group">
              <label className="print-label">Pages</label>
              <select
                className="subbar-select"
                style={{ width: "100%", height: 30 }}
                value={settings.rangeMode}
                disabled={busy}
                onChange={(e) => update("rangeMode", e.target.value as PrintRangeMode)}
              >
                <option value="all">All Pages (1–{pages.length})</option>
                <option value="current">Current Page (Page {activePageIdx + 1})</option>
                {selectedPageIndices.length > 0 && (
                  <option value="selected">
                    Selected Sidebar Pages ({selectedPageIndices.length})
                  </option>
                )}
                <option value="custom">Custom Range (e.g. 1-4, 7, 10-15)</option>
              </select>

              {settings.rangeMode === "custom" && (
                <input
                  type="text"
                  className="print-text-input"
                  placeholder={`e.g. 1-3, 5, 8-${pages.length}`}
                  value={settings.customRange}
                  disabled={busy}
                  onChange={(e) => update("customRange", e.target.value)}
                />
              )}

              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <select
                  className="subbar-select"
                  style={{ flex: 1, height: 28 }}
                  value={settings.subset}
                  disabled={busy}
                  onChange={(e) => update("subset", e.target.value as PrintSubset)}
                >
                  <option value="all">All Pages in Range</option>
                  <option value="odd">Odd Pages Only (1, 3, 5...)</option>
                  <option value="even">Even Pages Only (2, 4, 6...)</option>
                </select>
                <label className="print-check-inline">
                  <input
                    type="checkbox"
                    checked={settings.reverseOrder}
                    disabled={busy}
                    onChange={(e) => update("reverseOrder", e.target.checked)}
                  />
                  Reverse
                </label>
              </div>
            </div>

            {/* Paper & Orientation */}
            <div className="print-field-row">
              <div className="print-field-group" style={{ flex: 1 }}>
                <label className="print-label">Paper Size</label>
                <select
                  className="subbar-select"
                  style={{ width: "100%", height: 30 }}
                  value={settings.paperSize}
                  disabled={busy}
                  onChange={(e) => update("paperSize", e.target.value as PaperSizeKey)}
                >
                  {(Object.keys(PAPER_SIZES) as PaperSizeKey[]).map((k) => (
                    <option key={k} value={k}>
                      {PAPER_SIZES[k].label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="print-field-group" style={{ flex: 1 }}>
                <label className="print-label">Orientation</label>
                <select
                  className="subbar-select"
                  style={{ width: "100%", height: 30 }}
                  value={settings.orientation}
                  disabled={busy}
                  onChange={(e) => update("orientation", e.target.value as PrintOrientation)}
                >
                  <option value="auto">Auto (Smart Fit)</option>
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </div>
            </div>

            {/* N-up Pages per Sheet & Scaling */}
            <div className="print-field-group">
              <label className="print-label">
                <Layers size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                Pages per Sheet (Handout / Packet)
              </label>
              <div className="print-seg-row">
                {([1, 2, 4] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`print-seg-btn ${!settings.bookletMode && settings.pagesPerSheet === n ? "active" : ""}`}
                    disabled={busy}
                    onClick={() => {
                      setSettings((prev) => {
                        const next = { ...prev, pagesPerSheet: n, bookletMode: false };
                        savePrintPrefs(next);
                        return next;
                      });
                    }}
                  >
                    {n === 1 ? "1 / Sheet" : `${n}-up`}
                  </button>
                ))}
                <button
                  type="button"
                  className={`print-seg-btn ${settings.bookletMode ? "active" : ""}`}
                  disabled={busy}
                  onClick={() => {
                    setSettings((prev) => {
                      const next = { ...prev, pagesPerSheet: 2 as const, bookletMode: true };
                      savePrintPrefs(next);
                      return next;
                    });
                  }}
                >
                  Booklet
                </button>
              </div>
              {settings.bookletMode && (
                <div style={{ fontSize: 11, color: "var(--accent)", background: "var(--accent-soft)", padding: "4px 8px", borderRadius: 6, marginTop: 4 }}>
                  Saddle-stitch order: print double-sided (<strong>Flip on Short Edge</strong>) &amp; fold in half.
                </div>
              )}
              {settings.pagesPerSheet === 1 ? (
                <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                  <select
                    className="subbar-select"
                    style={{ width: "100%", height: 28 }}
                    value={settings.fitMode}
                    disabled={busy}
                    onChange={(e) => update("fitMode", e.target.value as PrintFitMode)}
                  >
                    <option value="fit">Fit to Printable Area (Recommended)</option>
                    <option value="actual">Actual Size (100%)</option>
                  </select>
                </div>
              ) : (
                <label className="print-check-inline" style={{ marginTop: 3 }}>
                  <input
                    type="checkbox"
                    checked={settings.sheetBorders}
                    disabled={busy}
                    onChange={(e) => update("sheetBorders", e.target.checked)}
                  />
                  Draw subtle border around each page
                </label>
              )}
            </div>

            {/* Color / Toner Saver */}
            <div className="print-field-group">
              <label className="print-label">Color &amp; Toner Mode</label>
              <div className="print-seg-row">
                {(
                  [
                    { id: "color", label: "Color" },
                    { id: "grayscale", label: "Grayscale" },
                    { id: "bw", label: "Crisp B&W" },
                  ] as Array<{ id: PrintColorMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`print-seg-btn ${settings.colorMode === m.id ? "active" : ""}`}
                    disabled={busy}
                    onClick={() => update("colorMode", m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Annotations & Stamps Toggle */}
            <div
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                background: "var(--bg-subtle)",
                border: "1px solid var(--border)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <label className="print-check-inline">
                <input
                  type="checkbox"
                  checked={settings.includeAnnotations}
                  disabled={busy}
                  onChange={(e) => update("includeAnnotations", e.target.checked)}
                />
                <span>Include stamps ([✓]/[✗]), text, forms &amp; watermarks</span>
              </label>
              {settings.includeAnnotations && hasStickyNotes && (
                <label className="print-check-inline" style={{ paddingLeft: 20, fontSize: 11.5, color: "var(--text-secondary)" }}>
                  <input
                    type="checkbox"
                    checked={settings.includeStickyNotes}
                    disabled={busy}
                    onChange={(e) => update("includeStickyNotes", e.target.checked)}
                  />
                  <span>Print Sticky Note comment pins &amp; popups</span>
                </label>
              )}
            </div>

            {busy && busyLabel && (
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--accent)" }}>
                {busyLabel}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <button
            className="icon-btn"
            disabled={busy || sheetsPlan.length === 0}
            onClick={handleSaveAsPrintPdf}
            title="Save this formatted N-up / Grayscale print packet as a new PDF tab"
          >
            <FileOutput size={14} /> Save Layout as PDF
          </button>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button className="icon-btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              className="icon-btn primary"
              disabled={busy || sheetsPlan.length === 0}
              onClick={handlePrintNow}
            >
              <Printer size={14} />{" "}
              {busy
                ? "Preparing..."
                : `Print ${sheetsPlan.length} Sheet${sheetsPlan.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
