import React, { useEffect, useState } from "react";
import { pdfjsLib } from "../utils/pdfjsInit";
import { PDFDocument } from "pdf-lib";
import {
  Crop,
  Maximize2,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { PageSpec } from "../types/document";
import {
  CropMargins,
  PageApplyScope,
  UNIFORM_PAPER_DIMS,
  UniformPaperSize,
  cropPdfPagesBytes,
  estimateCanvasSkewDegrees,
  normalizePdfPageSizesBytes,
  renderDeskewedCleanedCanvas,
  resolveScopedPageIndices,
} from "../utils/pdfPageGeometry";

interface PdfPageGeometryModalProps {
  docTitle: string;
  pdfProxy: pdfjsLib.PDFDocumentProxy | null;
  pages: PageSpec[];
  activePageIdx: number;
  onBuildCurrentBytes: () => Promise<Uint8Array>;
  onOpenResultPdf: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

type GeometryTab = "crop" | "resize" | "deskew";

export const PdfPageGeometryModal: React.FC<PdfPageGeometryModalProps> = ({
  docTitle,
  pdfProxy,
  pages,
  activePageIdx,
  onBuildCurrentBytes,
  onOpenResultPdf,
  onNotify,
  onClose,
}) => {
  const [tab, setTab] = useState<GeometryTab>("crop");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  // Rendered preview canvas of the current page
  const [baseCanvas, setBaseCanvas] = useState<HTMLCanvasElement | null>(null);
  const [basePreviewUrl, setBasePreviewUrl] = useState<string | null>(null);

  // Crop state
  const [margins, setMargins] = useState<CropMargins>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [cropScope, setCropScope] = useState<PageApplyScope>("all");
  const [cropCustomRange, setCropCustomRange] = useState("");

  // Normalize / Uniform Page Size state
  const [paperSize, setPaperSize] = useState<UniformPaperSize>("letter");
  const [keepOrientation, setKeepOrientation] = useState(true);

  // Deskew state
  const [skewDeg, setSkewDeg] = useState(0);
  const [cleanBg, setCleanBg] = useState(true);
  const [deskewScope, setDeskewScope] = useState<"current" | "all">("current");
  const [deskewPreviewUrl, setDeskewPreviewUrl] = useState<string | null>(null);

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

  useEffect(() => {
    let cancelled = false;
    const renderPreview = async () => {
      const spec = pages[activePageIdx];
      if (!spec || spec.sourceId === "blank" || spec.sourcePageIndex < 0 || !pdfProxy) {
        return;
      }
      try {
        const page = await pdfProxy.getPage(spec.sourcePageIndex + 1);
        if (cancelled) return;
        const rot = (page.rotate + spec.rotation) % 360;
        const baseVp = page.getViewport({ scale: 1, rotation: rot });
        const previewScale = Math.min(480 / baseVp.width, 520 / baseVp.height);
        const vp = page.getViewport({ scale: previewScale, rotation: rot });
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        if (cancelled) {
          c.width = 0;
          c.height = 0;
          return;
        }
        setBaseCanvas(c);
        setBasePreviewUrl(c.toDataURL("image/jpeg", 0.88));
      } catch {
        // Ignore preview errors
      }
    };
    renderPreview();
    return () => {
      cancelled = true;
    };
  }, [pdfProxy, pages, activePageIdx]);

  // Release previous preview canvas backing store when replaced or unmounted
  useEffect(() => {
    return () => {
      if (baseCanvas) {
        baseCanvas.width = 0;
        baseCanvas.height = 0;
      }
    };
  }, [baseCanvas]);

  // Update deskew preview live when angle or background cleanup changes
  useEffect(() => {
    if (tab !== "deskew" || !baseCanvas) return;
    const cleaned = renderDeskewedCleanedCanvas(baseCanvas, skewDeg, cleanBg);
    try {
      setDeskewPreviewUrl(cleaned.toDataURL("image/jpeg", 0.88));
    } finally {
      if (cleaned !== baseCanvas) {
        cleaned.width = 0;
        cleaned.height = 0;
      }
    }
  }, [tab, baseCanvas, skewDeg, cleanBg]);

  const applyCropPreset = (next: CropMargins) => setMargins(next);

  const handleApplyCrop = async () => {
    if (busy) return;
    const targets = resolveScopedPageIndices(pages.length, activePageIdx, cropScope, cropCustomRange);
    if (targets.length === 0) {
      onNotify("No valid pages matched the selected range.");
      return;
    }
    setBusy(true);
    setStatus(`Cropping ${targets.length} page(s)...`);
    try {
      const currentBytes = await onBuildCurrentBytes();
      const croppedBytes = await cropPdfPagesBytes(currentBytes, margins, targets);
      const base = docTitle.replace(/\.pdf$/i, "");
      onOpenResultPdf(`${base}_cropped.pdf`, croppedBytes);
      onNotify(`Cropped ${targets.length} page(s) losslessly into a new tab.`);
      onClose();
    } catch (err) {
      onNotify(`Crop failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const handleNormalizeSize = async () => {
    if (busy) return;
    setBusy(true);
    setStatus(`Normalizing ${pages.length} page(s) to ${UNIFORM_PAPER_DIMS[paperSize].label}...`);
    try {
      const currentBytes = await onBuildCurrentBytes();
      const outBytes = await normalizePdfPageSizesBytes(currentBytes, paperSize, keepOrientation);
      const base = docTitle.replace(/\.pdf$/i, "");
      onOpenResultPdf(`${base}_${paperSize}.pdf`, outBytes);
      onNotify(`Normalized ${pages.length} page(s) to uniform ${paperSize.toUpperCase()}.`);
      onClose();
    } catch (err) {
      onNotify(`Resize failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const handleAutoDetectSkew = () => {
    if (!baseCanvas) return;
    const detected = estimateCanvasSkewDegrees(baseCanvas);
    setSkewDeg(detected);
    onNotify(
      detected === 0
        ? "Page looks straight (0° tilt detected)."
        : `Detected tilt of ${detected > 0 ? "+" : ""}${detected}° — adjust slider if needed.`
    );
  };

  const handleApplyDeskew = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const currentBytes = await onBuildCurrentBytes();
      let tempProxy: pdfjsLib.PDFDocumentProxy | null = null;
      const outDoc = await PDFDocument.create();

      try {
        tempProxy = await pdfjsLib.getDocument({ data: currentBytes.slice() }).promise;
        const srcDoc = await PDFDocument.load(currentBytes, { ignoreEncryption: true });
        const targetSet = new Set(
          deskewScope === "all"
            ? Array.from({ length: tempProxy.numPages }, (_, i) => i)
            : [Math.max(0, Math.min(tempProxy.numPages - 1, activePageIdx))]
        );

        for (let i = 0; i < tempProxy.numPages; i++) {
          if (!targetSet.has(i)) {
            // Keep untouched pages 100% lossless vector!
            const [copied] = await outDoc.copyPages(srcDoc, [i]);
            outDoc.addPage(copied);
            continue;
          }
          setStatus(`Straightening & cleaning page ${i + 1} of ${tempProxy.numPages}...`);
          const page = await tempProxy.getPage(i + 1);
          const baseVp = page.getViewport({ scale: 1 });
          const renderScale = 150 / 72; // Crisp 150 DPI for deskewed scans
          const vp = page.getViewport({ scale: renderScale });
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(vp.width));
          c.height = Math.max(1, Math.round(vp.height));
          let cleaned: HTMLCanvasElement | null = null;
          try {
            const ctx = c.getContext("2d")!;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, c.width, c.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;

            const angleToUse = deskewScope === "all" ? estimateCanvasSkewDegrees(c) : skewDeg;
            cleaned = renderDeskewedCleanedCanvas(c, angleToUse, cleanBg);
            const dataUrl = cleaned.toDataURL("image/jpeg", 0.9);
            const b64 = dataUrl.split(",")[1] || "";
            const bin = atob(b64);
            const jpgBytes = new Uint8Array(bin.length);
            for (let j = 0; j < bin.length; j++) jpgBytes[j] = bin.charCodeAt(j);
            const embedded = await outDoc.embedJpg(jpgBytes);
            const newPage = outDoc.addPage([baseVp.width, baseVp.height]);
            newPage.drawImage(embedded, {
              x: 0,
              y: 0,
              width: baseVp.width,
              height: baseVp.height,
            });
          } finally {
            c.width = 0;
            c.height = 0;
            if (cleaned && cleaned !== c) {
              cleaned.width = 0;
              cleaned.height = 0;
            }
          }
        }
        const outBytes = await outDoc.save({ useObjectStreams: true });
        const base = docTitle.replace(/\.pdf$/i, "");
        onOpenResultPdf(`${base}_cleaned.pdf`, outBytes);
        onNotify(`Deskewed & cleaned ${targetSet.size} page(s) into a new tab.`);
        onClose();
      } finally {
        tempProxy?.destroy().catch(() => {});
      }
    } catch (err) {
      onNotify(`Deskew failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card geom-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Crop size={18} color="var(--accent)" />
            <div>
              <h3 style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.2 }}>
                Crop, Deskew &amp; Resize PDF Pages
              </h3>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {docTitle} • {pages.length} page{pages.length === 1 ? "" : "s"}
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>

        <div className="segmented-control">
          <button
            className={`seg-btn ${tab === "crop" ? "active" : ""}`}
            onClick={() => setTab("crop")}
            disabled={busy}
          >
            <Crop size={13} /> Crop Margins
          </button>
          <button
            className={`seg-btn ${tab === "resize" ? "active" : ""}`}
            onClick={() => setTab("resize")}
            disabled={busy}
          >
            <Maximize2 size={13} /> Uniform Page Size
          </button>
          <button
            className={`seg-btn ${tab === "deskew" ? "active" : ""}`}
            onClick={() => setTab("deskew")}
            disabled={busy}
          >
            <Sparkles size={13} /> Deskew &amp; Clean Scan
          </button>
        </div>

        {tab === "crop" && (
          <div className="print-studio-body">
            <div className="print-preview-pane">
              <div className="geom-crop-stage">
                {basePreviewUrl ? (
                  <div style={{ position: "relative", display: "inline-block", lineHeight: 0 }}>
                    <img
                      src={basePreviewUrl}
                      alt="Crop preview"
                      style={{ maxWidth: "100%", maxHeight: 340, display: "block", borderRadius: 2 }}
                    />
                    {/* Shaded outside crop masks */}
                    <div className="geom-mask" style={{ top: 0, left: 0, right: 0, height: `${margins.top * 100}%` }} />
                    <div className="geom-mask" style={{ bottom: 0, left: 0, right: 0, height: `${margins.bottom * 100}%` }} />
                    <div
                      className="geom-mask"
                      style={{
                        top: `${margins.top * 100}%`,
                        bottom: `${margins.bottom * 100}%`,
                        left: 0,
                        width: `${margins.left * 100}%`,
                      }}
                    />
                    <div
                      className="geom-mask"
                      style={{
                        top: `${margins.top * 100}%`,
                        bottom: `${margins.bottom * 100}%`,
                        right: 0,
                        width: `${margins.right * 100}%`,
                      }}
                    />
                    <div
                      className="geom-crop-rect"
                      style={{
                        top: `${margins.top * 100}%`,
                        right: `${margins.right * 100}%`,
                        bottom: `${margins.bottom * 100}%`,
                        left: `${margins.left * 100}%`,
                      }}
                    />
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Preview unavailable for blank page
                  </div>
                )}
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center" }}>
                Page {activePageIdx + 1} preview • Shaded area will be trimmed losslessly
              </div>
            </div>

            <div className="print-controls-pane">
              <div className="print-field-group">
                <label className="print-label">Quick Presets</label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  <button
                    className="icon-btn"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={() => applyCropPreset({ top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 })}
                  >
                    Trim Margins (5%)
                  </button>
                  <button
                    className="icon-btn"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={() => applyCropPreset({ top: 0.04, right: 0.06, bottom: 0.44, left: 0.06 })}
                  >
                    4×6 Shipping Label
                  </button>
                  <button
                    className="icon-btn"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={() => applyCropPreset({ top: 0, right: 0, bottom: 0.5, left: 0 })}
                  >
                    Top Half
                  </button>
                  <button
                    className="icon-btn"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={() => applyCropPreset({ top: 0.5, right: 0, bottom: 0, left: 0 })}
                  >
                    Bottom Half
                  </button>
                  <button
                    className="icon-btn"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={() => applyCropPreset({ top: 0, right: 0, bottom: 0, left: 0 })}
                  >
                    <RotateCcw size={11} /> Reset
                  </button>
                </div>
              </div>

              {(["top", "right", "bottom", "left"] as Array<keyof CropMargins>).map((side) => (
                <div key={side} className="print-field-group">
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                    <span className="print-label">{side} Trim</span>
                    <strong style={{ color: "var(--accent)" }}>
                      {Math.round(margins[side] * 100)}%
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.45}
                    step={0.01}
                    value={margins[side]}
                    disabled={busy}
                    onChange={(e) =>
                      setMargins((prev) => ({ ...prev, [side]: parseFloat(e.target.value) }))
                    }
                    style={{ accentColor: "var(--accent)", cursor: "pointer" }}
                  />
                </div>
              ))}

              <div className="print-field-group">
                <label className="print-label">Apply Crop To</label>
                <select
                  className="subbar-select"
                  style={{ width: "100%", height: 30 }}
                  value={cropScope}
                  disabled={busy}
                  onChange={(e) => setCropScope(e.target.value as PageApplyScope)}
                >
                  <option value="all">All Pages ({pages.length})</option>
                  <option value="current">Current Page Only (Page {activePageIdx + 1})</option>
                  <option value="odd">Odd Pages Only</option>
                  <option value="even">Even Pages Only</option>
                  <option value="custom">Custom Range (e.g. 1-3, 5)</option>
                </select>
                {cropScope === "custom" && (
                  <input
                    type="text"
                    className="print-text-input"
                    placeholder={`e.g. 1-3, 5-${pages.length}`}
                    value={cropCustomRange}
                    onChange={(e) => setCropCustomRange(e.target.value)}
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "resize" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "8px 2px" }}>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              Merged 10 PDFs, receipts, and scans of different dimensions? Normalize every page onto one uniform printable paper size — <strong>100% lossless vector</strong>, centered cleanly with subtle margins.
            </div>
            <div className="print-field-group">
              <label className="print-label">Target Paper Size</label>
              <div className="print-seg-row">
                {(Object.keys(UNIFORM_PAPER_DIMS) as UniformPaperSize[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`print-seg-btn ${paperSize === k ? "active" : ""}`}
                    onClick={() => setPaperSize(k)}
                    disabled={busy}
                  >
                    {UNIFORM_PAPER_DIMS[k].label}
                  </button>
                ))}
              </div>
            </div>
            <label
              className="print-check-inline"
              style={{
                padding: "9px 11px",
                borderRadius: 9,
                background: "var(--bg-subtle)",
                border: "1px solid var(--border)",
              }}
            >
              <input
                type="checkbox"
                checked={keepOrientation}
                onChange={(e) => setKeepOrientation(e.target.checked)}
                disabled={busy}
              />
              <span>Keep landscape pages landscape (recommended for spreadsheets &amp; slides)</span>
            </label>
          </div>
        )}

        {tab === "deskew" && (
          <div className="print-studio-body">
            <div className="print-preview-pane">
              <div className="geom-crop-stage">
                {deskewPreviewUrl ? (
                  <img
                    src={deskewPreviewUrl}
                    alt="Deskew preview"
                    style={{ maxWidth: "100%", maxHeight: 340, display: "block", borderRadius: 2, boxShadow: "var(--shadow-sm)" }}
                  />
                ) : (
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Preview unavailable for blank page
                  </div>
                )}
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center" }}>
                Page {activePageIdx + 1} live preview ({skewDeg > 0 ? `+${skewDeg}` : skewDeg}°)
              </div>
            </div>

            <div className="print-controls-pane">
              <button
                className="icon-btn primary"
                disabled={busy || !baseCanvas}
                onClick={handleAutoDetectSkew}
              >
                <Sparkles size={14} /> Auto-Detect Tilt Angle
              </button>

              <div className="print-field-group">
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span className="print-label">Straighten Angle</span>
                  <strong style={{ color: "var(--accent)" }}>
                    {skewDeg > 0 ? `+${skewDeg}` : skewDeg}°
                  </strong>
                </div>
                <input
                  type="range"
                  min={-8}
                  max={8}
                  step={0.25}
                  value={skewDeg}
                  disabled={busy}
                  onChange={(e) => setSkewDeg(parseFloat(e.target.value))}
                  style={{ accentColor: "var(--accent)", cursor: "pointer" }}
                />
              </div>

              <label
                className="print-check-inline"
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border)",
                }}
              >
                <input
                  type="checkbox"
                  checked={cleanBg}
                  disabled={busy}
                  onChange={(e) => setCleanBg(e.target.checked)}
                />
                <span>Whiten dingy scanner background &amp; sharpen text</span>
              </label>

              <div className="print-field-group">
                <label className="print-label">Apply To</label>
                <select
                  className="subbar-select"
                  style={{ width: "100%", height: 30 }}
                  value={deskewScope}
                  disabled={busy}
                  onChange={(e) => setDeskewScope(e.target.value as "current" | "all")}
                >
                  <option value="current">Current Page Only (Page {activePageIdx + 1})</option>
                  <option value="all">All Pages (auto-detect each page)</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {busy && status && (
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--accent)" }}>{status}</div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 6, borderTop: "1px solid var(--border)" }}>
          <button className="icon-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {tab === "crop" && (
            <button className="icon-btn primary" onClick={handleApplyCrop} disabled={busy}>
              <Crop size={14} /> {busy ? "Cropping..." : "Apply Crop"}
            </button>
          )}
          {tab === "resize" && (
            <button className="icon-btn primary" onClick={handleNormalizeSize} disabled={busy}>
              <Maximize2 size={14} /> {busy ? "Resizing..." : "Normalize All Pages"}
            </button>
          )}
          {tab === "deskew" && (
            <button className="icon-btn primary" onClick={handleApplyDeskew} disabled={busy}>
              <Sparkles size={14} /> {busy ? "Cleaning..." : "Deskew & Clean"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
