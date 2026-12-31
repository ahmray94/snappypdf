import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  FileOutput,
  RefreshCw,
  RotateCw,
  ScanLine,
  ScanText,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { OcrLineResult } from "../types/document";
import { canvasesWithOcrToSearchablePdfBytes } from "../utils/pdfExport";
import { isCanvasBlankPage } from "../utils/scanCleanup";
import {
  WiaScannerInfo,
  canvasToPngBytes,
  isTauriEnv,
  listWiaScanners,
  runOcrOnPngBytes,
  scanWiaPages,
} from "../utils/tauriBridge";

interface ScannedPage {
  id: string;
  dataUrl: string;
  rotation: number; // 0, 90, 180, 270
}

interface ScanModalProps {
  onClose: () => void;
  onOpenScannedPdf: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode scanned image."));
    img.src = dataUrl;
  });
}

// Fast horizontal projection variance deskew detector (-4 deg to +4 deg in 0.5 deg steps)
function detectSkewAngleDeg(canvas: HTMLCanvasElement): number {
  const scale = Math.min(360 / Math.max(1, canvas.width), 480 / Math.max(1, canvas.height), 1);
  const sampleW = Math.max(40, Math.round(canvas.width * scale));
  const sampleH = Math.max(40, Math.round(canvas.height * scale));

  const work = document.createElement("canvas");
  work.width = sampleW;
  work.height = sampleH;
  let srcData: Uint8ClampedArray;
  try {
    const wctx = work.getContext("2d")!;
    wctx.fillStyle = "#ffffff";
    wctx.fillRect(0, 0, sampleW, sampleH);
    wctx.drawImage(canvas, 0, 0, sampleW, sampleH);
    srcData = wctx.getImageData(0, 0, sampleW, sampleH).data;
  } finally {
    work.width = 0;
    work.height = 0;
  }
  const darkPoints: Array<{ x: number; y: number }> = [];
  const step = 2;
  for (let y = 8; y < sampleH - 8; y += step) {
    for (let x = 8; x < sampleW - 8; x += step) {
      const idx = (y * sampleW + x) * 4;
      const lum = srcData[idx] * 0.299 + srcData[idx + 1] * 0.587 + srcData[idx + 2] * 0.114;
      if (lum < 165) {
        darkPoints.push({ x: x - sampleW / 2, y: y - sampleH / 2 });
      }
    }
  }
  if (darkPoints.length < 80) return 0;

  let bestAngle = 0;
  let bestScore = -1;
  const bins = new Int32Array(sampleH);

  for (let deg = -4; deg <= 4; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    bins.fill(0);
    for (let i = 0; i < darkPoints.length; i++) {
      const p = darkPoints[i];
      const ry = Math.round(p.x * sinA + p.y * cosA + sampleH / 2);
      if (ry >= 0 && ry < sampleH) bins[ry]++;
    }
    let variance = 0;
    for (let b = 0; b < sampleH; b++) {
      variance += bins[b] * bins[b];
    }
    if (variance > bestScore) {
      bestScore = variance;
      bestAngle = deg;
    }
  }

  return Math.abs(bestAngle) < 0.5 ? 0 : bestAngle;
}

async function processScannedPageToCanvas(
  page: ScannedPage,
  opts: { enhance: boolean; deskew: boolean }
): Promise<HTMLCanvasElement> {
  const img = await loadImage(page.dataUrl);
  const rot = ((page.rotation % 360) + 360) % 360;
  const swapped = rot === 90 || rot === 270;
  const baseW = swapped ? img.naturalHeight : img.naturalWidth;
  const baseH = swapped ? img.naturalWidth : img.naturalHeight;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, baseW);
  canvas.height = Math.max(1, baseH);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  ctx.restore();

  let outCanvas = canvas;

  // Auto-straighten subtle page tilt
  if (opts.deskew) {
    const skewDeg = detectSkewAngleDeg(canvas);
    if (skewDeg !== 0) {
      const straightened = document.createElement("canvas");
      straightened.width = canvas.width;
      straightened.height = canvas.height;
      const sctx = straightened.getContext("2d")!;
      sctx.fillStyle = "#ffffff";
      sctx.fillRect(0, 0, straightened.width, straightened.height);
      sctx.save();
      sctx.translate(straightened.width / 2, straightened.height / 2);
      sctx.rotate((skewDeg * Math.PI) / 180);
      sctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
      sctx.restore();
      canvas.width = 0;
      canvas.height = 0;
      outCanvas = straightened;
    }
  }

  // Clean scan: whiten light gray paper background & sharpen dark text contrast
  if (opts.enhance) {
    const ectx = outCanvas.getContext("2d")!;
    const imgData = ectx.getImageData(0, 0, outCanvas.width, outCanvas.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      if (lum > 212) {
        d[i] = 255;
        d[i + 1] = 255;
        d[i + 2] = 255;
      } else {
        // Gentle contrast stretch keeping color highlights intact
        const stretch = (v: number) => Math.max(0, Math.min(255, Math.round((v - 16) * 1.14)));
        d[i] = stretch(r);
        d[i + 1] = stretch(g);
        d[i + 2] = stretch(b);
      }
    }
    ectx.putImageData(imgData, 0, 0);
  }

  return outCanvas;
}

export const ScanModal: React.FC<ScanModalProps> = ({
  onClose,
  onOpenScannedPdf,
  onNotify,
}) => {
  const [scanners, setScanners] = useState<WiaScannerInfo[]>([]);
  const [loadingScanners, setLoadingScanners] = useState(true);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [source, setSource] = useState<"flatbed" | "feeder">("flatbed");
  const [colorMode, setColorMode] = useState<"color" | "gray" | "bw">("color");
  const [dpi, setDpi] = useState<number>(200);
  const [useDialog, setUseDialog] = useState(false);

  const [autoEnhance, setAutoEnhance] = useState(true);
  const [autoDeskew, setAutoDeskew] = useState(true);
  const [autoRemoveBlank, setAutoRemoveBlank] = useState(true);
  const [runOcr, setRunOcr] = useState(true);

  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [scanning, setScanning] = useState(false);
  const [building, setBuilding] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refreshScanners = useCallback(async () => {
    setLoadingScanners(true);
    setError(null);
    try {
      const list = await listWiaScanners();
      setScanners(list);
      if (list.length > 0) {
        setSelectedDeviceId((cur) => (cur && list.some((s) => s.id === cur) ? cur : list[0].id));
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoadingScanners(false);
    }
  }, []);

  useEffect(() => {
    refreshScanners();
  }, [refreshScanners]);

  const handleScanNow = async () => {
    if (scanning || building) return;
    if (!isTauriEnv()) {
      setError("Direct Windows WIA scanning runs inside the SnappyPDF Windows desktop app.");
      return;
    }
    setScanning(true);
    setError(null);
    setStatus(
      useDialog
        ? "Waiting for Windows Scan Dialog..."
        : source === "feeder"
        ? "Scanning pages from document feeder (ADF)..."
        : "Scanning page from flatbed..."
    );
    try {
      const scannedUrls = await scanWiaPages({
        deviceId: selectedDeviceId || null,
        dpi,
        colorMode,
        source,
        useDialog,
      });
      if (scannedUrls.length === 0) {
        setStatus("");
        onNotify("No pages were scanned.");
        return;
      }
      const nextPages: ScannedPage[] = scannedUrls.map((url) => ({
        id: "scan-" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36),
        dataUrl: url,
        rotation: 0,
      }));
      setPages((prev) => [...prev, ...nextPages]);
      onNotify(`Scanned ${nextPages.length} page(s)!`);
    } catch (err) {
      setError(String(err));
    } finally {
      setScanning(false);
      setStatus("");
    }
  };

  const movePage = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= pages.length) return;
    setPages((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const handleRemoveBlankPagesNow = async () => {
    if (pages.length === 0 || building || scanning) return;
    setBuilding(true);
    setStatus("Checking scanned pages for blanks...");
    try {
      const keep: ScannedPage[] = [];
      let removed = 0;
      for (let i = 0; i < pages.length; i++) {
        const canvas = await processScannedPageToCanvas(pages[i], { enhance: false, deskew: false });
        try {
          if (isCanvasBlankPage(canvas)) {
            removed++;
          } else {
            keep.push(pages[i]);
          }
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
      if (removed === 0) {
        onNotify("No blank pages detected.");
      } else if (keep.length === 0) {
        onNotify("All pages appear blank — kept pages so you don't lose them.");
      } else {
        setPages(keep);
        onNotify(`Removed ${removed} blank page(s)!`);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBuilding(false);
      setStatus("");
    }
  };

  const handleBuildPdf = async () => {
    if (pages.length === 0 || building || scanning) return;
    setBuilding(true);
    setError(null);
    const items: Array<{ canvas: HTMLCanvasElement; ocrLines?: OcrLineResult[] }> = [];
    let skippedBlanks = 0;
    try {
      for (let i = 0; i < pages.length; i++) {
        setStatus(
          `Processing page ${i + 1} / ${pages.length}${
            autoDeskew || autoEnhance ? " (straighten & clean)" : ""
          }...`
        );
        const canvas = await processScannedPageToCanvas(pages[i], {
          enhance: autoEnhance,
          deskew: autoDeskew,
        });

        if (autoRemoveBlank && isCanvasBlankPage(canvas) && (items.length > 0 || i < pages.length - 1)) {
          canvas.width = 0;
          canvas.height = 0;
          skippedBlanks++;
          continue;
        }

        let ocrLines: OcrLineResult[] | undefined;
        if (runOcr && isTauriEnv()) {
          setStatus(`Running offline Windows OCR on page ${i + 1} / ${pages.length}...`);
          try {
            const pngBytes = await canvasToPngBytes(canvas);
            const res = await runOcrOnPngBytes(pngBytes);
            ocrLines = res.lines;
          } catch {
            // Continue even if Windows language pack is unavailable
          }
        }
        items.push({ canvas, ocrLines });
      }

      setStatus("Building searchable PDF...");
      const pdfBytes = await canvasesWithOcrToSearchablePdfBytes(items);
      const stamp = new Date().toISOString().slice(0, 10);
      onOpenScannedPdf(`Scan_${stamp}.pdf`, pdfBytes);
      const blankNote = skippedBlanks > 0 ? ` (removed ${skippedBlanks} blank)` : "";
      onNotify(
        runOcr
          ? `Created ${items.length}-page searchable PDF from scanner${blankNote}!`
          : `Created ${items.length}-page PDF from scanner${blankNote}!`
      );
      onClose();
    } catch (err) {
      setError(`Could not build PDF: ${String(err)}`);
    } finally {
      for (const it of items) {
        it.canvas.width = 0;
        it.canvas.height = 0;
      }
      setBuilding(false);
      setStatus("");
    }
  };

  const busy = scanning || building;

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card" style={{ width: 660 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ScanLine size={18} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Scan Document to PDF (Windows WIA)</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        {/* Scanner Picker */}
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <select
            className="subbar-select"
            style={{ flex: 1, height: 34 }}
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            disabled={busy || loadingScanners || useDialog || scanners.length === 0}
          >
            {loadingScanners ? (
              <option value="">Searching for Windows scanners...</option>
            ) : scanners.length === 0 ? (
              <option value="">No WIA scanners detected (try Refresh or Windows Scan Dialog)</option>
            ) : (
              scanners.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.name}
                  {sc.manufacturer ? ` (${sc.manufacturer})` : ""}
                </option>
              ))
            )}
          </select>
          <button
            className="icon-btn"
            onClick={refreshScanners}
            disabled={busy || loadingScanners}
            title="Refresh Connected Scanners"
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {/* Scan Options */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, fontWeight: 600 }}>
            Paper Source
            <select
              className="subbar-select"
              style={{ height: 32 }}
              value={source}
              onChange={(e) => setSource(e.target.value as "flatbed" | "feeder")}
              disabled={busy || useDialog}
            >
              <option value="flatbed">Flatbed (Single Page)</option>
              <option value="feeder">Feeder / ADF (Auto Multi-Page)</option>
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, fontWeight: 600 }}>
            Color Mode
            <select
              className="subbar-select"
              style={{ height: 32 }}
              value={colorMode}
              onChange={(e) => setColorMode(e.target.value as "color" | "gray" | "bw")}
              disabled={busy}
            >
              <option value="color">Color</option>
              <option value="gray">Grayscale</option>
              <option value="bw">Black &amp; White (Text)</option>
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, fontWeight: 600 }}>
            Resolution
            <select
              className="subbar-select"
              style={{ height: 32 }}
              value={dpi}
              onChange={(e) => setDpi(Number(e.target.value))}
              disabled={busy || useDialog}
            >
              <option value={150}>150 DPI (Fast / Small)</option>
              <option value={200}>200 DPI (Recommended)</option>
              <option value={300}>300 DPI (High Quality)</option>
            </select>
          </label>
        </div>

        {/* Cleanup & OCR Checkboxes */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 14,
            fontSize: 12,
            padding: "8px 10px",
            borderRadius: 9,
            background: "var(--bg-subtle)",
            border: "1px solid var(--border)",
          }}
        >
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoEnhance}
              onChange={(e) => setAutoEnhance(e.target.checked)}
              disabled={busy}
            />
            <Sparkles size={13} color="var(--accent)" /> Auto-Clean Paper
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoDeskew}
              onChange={(e) => setAutoDeskew(e.target.checked)}
              disabled={busy}
            />
            Auto-Straighten
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoRemoveBlank}
              onChange={(e) => setAutoRemoveBlank(e.target.checked)}
              disabled={busy}
            />
            Skip Blank Pages
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={runOcr}
              onChange={(e) => setRunOcr(e.target.checked)}
              disabled={busy}
            />
            <ScanText size={13} color="var(--accent)" /> Searchable PDF (OCR)
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", marginLeft: "auto" }}>
            <input
              type="checkbox"
              checked={useDialog}
              onChange={(e) => setUseDialog(e.target.checked)}
              disabled={busy}
            />
            Windows Dialog
          </label>
        </div>

        {/* Scanned Pages Tray */}
        <div
          style={{
            border: "1px solid var(--border)",
            borderRadius: 10,
            background: "var(--bg-subtle)",
            minHeight: 168,
            maxHeight: 240,
            overflowY: "auto",
            padding: 10,
            display: pages.length === 0 ? "flex" : "grid",
            gridTemplateColumns: pages.length === 0 ? undefined : "repeat(auto-fill, minmax(112px, 1fr))",
            gap: 10,
          }}
        >
          {pages.length === 0 ? (
            <div style={{ margin: "auto", textAlign: "center", color: "var(--text-muted)", fontSize: 12.5 }}>
              Click <strong>Scan Page(s)</strong> to pull documents from your scanner.
              <br />
              You can scan multiple flatbed pages in a row before creating one PDF.
            </div>
          ) : (
            pages.map((p, idx) => (
              <div
                key={p.id}
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: 6,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <div
                  style={{
                    width: 92,
                    height: 112,
                    background: "#fff",
                    borderRadius: 4,
                    overflow: "hidden",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    border: "1px solid var(--border)",
                  }}
                >
                  <img
                    src={p.dataUrl}
                    alt={`Page ${idx + 1}`}
                    style={{
                      maxWidth: "100%",
                      maxHeight: "100%",
                      objectFit: "contain",
                      transform: p.rotation ? `rotate(${p.rotation}deg)` : undefined,
                    }}
                  />
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", fontSize: 11 }}>
                  <span style={{ fontWeight: 700, color: "var(--text-secondary)" }}>P{idx + 1}</span>
                  <div style={{ display: "flex", gap: 2 }}>
                    <button
                      className="mini-icon-btn"
                      disabled={busy || idx === 0}
                      onClick={() => movePage(idx, -1)}
                      title="Move Left"
                    >
                      <ArrowLeft size={11} />
                    </button>
                    <button
                      className="mini-icon-btn"
                      disabled={busy || idx === pages.length - 1}
                      onClick={() => movePage(idx, 1)}
                      title="Move Right"
                    >
                      <ArrowRight size={11} />
                    </button>
                    <button
                      className="mini-icon-btn"
                      disabled={busy}
                      onClick={() =>
                        setPages((prev) =>
                          prev.map((x) =>
                            x.id === p.id ? { ...x, rotation: (x.rotation + 90) % 360 } : x
                          )
                        )
                      }
                      title="Rotate 90°"
                    >
                      <RotateCw size={11} />
                    </button>
                    <button
                      className="mini-icon-btn danger"
                      disabled={busy}
                      onClick={() => setPages((prev) => prev.filter((x) => x.id !== p.id))}
                      title="Remove Page"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {status && <div style={{ fontSize: 12, color: "var(--accent)", fontWeight: 600 }}>{status}</div>}
        {error && <div style={{ fontSize: 12, color: "#ef4444" }}>{error}</div>}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
              {pages.length} page{pages.length === 1 ? "" : "s"} scanned
            </span>
            {pages.length > 1 && (
              <button
                className="icon-btn"
                style={{ height: 26, fontSize: 11.5 }}
                disabled={busy}
                onClick={handleRemoveBlankPagesNow}
                title="Scan tray and remove blank duplex pages now"
              >
                <Trash2 size={12} /> Remove Blanks
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="icon-btn"
              onClick={handleScanNow}
              disabled={busy || (!useDialog && scanners.length === 0)}
            >
              <ScanLine size={15} /> {pages.length > 0 ? "Scan Another Page" : "Scan Page(s)"}
            </button>
            <button
              className="icon-btn primary"
              onClick={handleBuildPdf}
              disabled={busy || pages.length === 0}
            >
              <FileOutput size={15} /> {building ? "Building PDF..." : "Create PDF"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
