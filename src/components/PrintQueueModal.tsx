import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  FileOutput,
  FolderPlus,
  Layers,
  Printer,
  Trash2,
  X,
} from "lucide-react";
import { DocKind, PageSpec } from "../types/document";
import { convertFileToPdfBytes } from "../utils/fileToPdf";
import { pdfjsLib } from "../utils/pdfjsInit";
import {
  DEFAULT_PRINT_SETTINGS,
  PAPER_SIZES,
  PageRenderSource,
  PaperSizeKey,
  PrintColorMode,
  PrintSettings,
  chunkPagesIntoSheets,
  executeSheetPrint,
  renderPrintSheetToCanvas,
  renderPrintSheetToImage,
  savePrintSheetsStreamToPdfBytes,
} from "../utils/printEngine";
import { detectDocKind, pickOpenFiles } from "../utils/tauriBridge";

export interface OpenQueueTab {
  id: string;
  title: string;
  kind: DocKind;
  getBytes: () => Promise<Uint8Array | null>;
}

interface PrintQueueItem {
  id: string;
  name: string;
  kind: DocKind;
  bytes: Uint8Array;
  selected: boolean;
}

interface PrintQueueModalProps {
  openTabs?: OpenQueueTab[];
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

type QueueLayoutMode = "1up" | "2up" | "4up" | "booklet";

function blankRenderSource(idx: number): PageRenderSource {
  return {
    spec: {
      id: `queue-blank-${idx}`,
      sourceId: "blank",
      sourcePageIndex: -1,
      rotation: 0,
      width: 612,
      height: 792,
    },
    proxy: null,
    pageNumber1Based: 1,
  };
}

export const PrintQueueModal: React.FC<PrintQueueModalProps> = ({
  openTabs = [],
  onOpenNewPdfTab,
  onNotify,
  onClose,
}) => {
  const [items, setItems] = useState<PrintQueueItem[]>([]);
  const [paperSize, setPaperSize] = useState<PaperSizeKey>("letter");
  const [colorMode, setColorMode] = useState<PrintColorMode>("color");
  const [layout, setLayout] = useState<QueueLayoutMode>("1up");
  const [sheetBorders, setSheetBorders] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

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

  const handleAddFiles = async () => {
    const picked = await pickOpenFiles(true, "all");
    if (picked.length === 0) return;
    const added: PrintQueueItem[] = [];
    for (const f of picked) {
      const kind = detectDocKind(f.name);
      if (!kind) continue;
      added.push({
        id: `pq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: f.name,
        kind,
        bytes: f.bytes,
        selected: true,
      });
    }
    if (added.length > 0) {
      setItems((prev) => [...prev, ...added]);
      onNotify(`Added ${added.length} file(s) to Print Queue.`);
    } else {
      onNotify("No supported files selected.");
    }
  };

  const handleImportOpenTabs = async () => {
    if (openTabs.length === 0) {
      onNotify("No open tabs to import.");
      return;
    }
    const added: PrintQueueItem[] = [];
    for (const t of openTabs) {
      try {
        const bytes = await t.getBytes();
        if (!bytes || bytes.length === 0) continue;
        added.push({
          id: `pq-tab-${t.id}-${Math.random().toString(36).slice(2, 5)}`,
          name: t.title,
          kind: t.kind,
          bytes,
          selected: true,
        });
      } catch {
        // skip unreadable tab
      }
    }
    if (added.length > 0) {
      setItems((prev) => [...prev, ...added]);
      onNotify(`Imported ${added.length} open tab(s) into Print Queue.`);
    }
  };

  const moveItem = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const buildSettings = (): PrintSettings => ({
    ...DEFAULT_PRINT_SETTINGS,
    paperSize,
    colorMode,
    pagesPerSheet: layout === "4up" ? 4 : layout === "2up" || layout === "booklet" ? 2 : 1,
    bookletMode: layout === "booklet",
    sheetBorders,
    orientation: "auto",
  });

  const runQueue = async (mode: "print" | "pdf") => {
    const selected = items.filter((it) => it.selected);
    if (selected.length === 0 || busy) return;
    setBusy(true);
    const loadedProxies: pdfjsLib.PDFDocumentProxy[] = [];
    const allSources: PageRenderSource[] = [];

    try {
      for (let i = 0; i < selected.length; i++) {
        const it = selected[i];
        setStatus(`Converting ${i + 1} / ${selected.length}: ${it.name}...`);
        const pdfBytes = await convertFileToPdfBytes(it.name, it.kind, it.bytes);
        const proxy = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
        loadedProxies.push(proxy);
        for (let p = 0; p < proxy.numPages; p++) {
          const spec: PageSpec = {
            id: `pq-${i}-${p}`,
            sourceId: `pq-${i}`,
            sourcePageIndex: p,
            rotation: 0,
          };
          allSources.push({ spec, proxy, pageNumber1Based: p + 1 });
        }
      }

      if (allSources.length === 0) {
        onNotify("No printable pages found in queue.");
        return;
      }

      const settings = buildSettings();
      const pageIndices = allSources.map((_, i) => i);
      const sheetsPlan = chunkPagesIntoSheets(
        pageIndices,
        settings.pagesPerSheet,
        settings.bookletMode
      );

      const getSheetSources = (sheetIdx: number): PageRenderSource[] =>
        sheetsPlan[sheetIdx].map((pIdx, slotIdx) =>
          pIdx === null ? blankRenderSource(slotIdx) : allSources[pIdx]
        );

      if (mode === "print") {
        const images = [];
        for (let s = 0; s < sheetsPlan.length; s++) {
          setStatus(`Preparing sheet ${s + 1} of ${sheetsPlan.length}...`);
          images.push(await renderPrintSheetToImage(getSheetSources(s), settings, 165));
        }
        setStatus("Opening Windows Print Dialog...");
        await executeSheetPrint(images);
        onClose();
      } else {
        const pdfBytes = await savePrintSheetsStreamToPdfBytes(sheetsPlan.length, async (s) => {
          setStatus(`Building sheet ${s + 1} of ${sheetsPlan.length}...`);
          return await renderPrintSheetToCanvas(getSheetSources(s), settings, 160);
        });
        const suffix = settings.bookletMode ? "_booklet" : settings.pagesPerSheet > 1 ? `_${settings.pagesPerSheet}up` : "";
        onOpenNewPdfTab(`Print_Queue_${selected.length}_files${suffix}.pdf`, pdfBytes);
        onNotify(`Created print packet (${sheetsPlan.length} sheets from ${selected.length} file(s)).`);
        onClose();
      }
    } catch (err) {
      onNotify(`Print queue failed: ${String(err)}`);
    } finally {
      for (const p of loadedProxies) {
        p.destroy().catch(() => {});
      }
      setBusy(false);
      setStatus("");
    }
  };

  const selectedCount = items.filter((it) => it.selected).length;

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card print-queue-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Printer size={18} color="var(--accent)" />
            <div>
              <h3 style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.2 }}>
                Multi-File Print Queue
              </h3>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Print mixed PDF, Word, Excel, PowerPoint, Outlook &amp; Image files in one batch
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={busy ? undefined : onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        {/* Actions row */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button className="icon-btn primary" style={{ height: 30 }} disabled={busy} onClick={handleAddFiles}>
            <FolderPlus size={14} /> Add Files...
          </button>
          {openTabs.length > 0 && (
            <button className="icon-btn" style={{ height: 30 }} disabled={busy} onClick={handleImportOpenTabs}>
              <Layers size={14} /> Import Open Tabs ({openTabs.length})
            </button>
          )}
          {items.length > 0 && (
            <button
              className="icon-btn"
              style={{ height: 30, marginLeft: "auto" }}
              disabled={busy}
              onClick={() => setItems([])}
            >
              Clear All
            </button>
          )}
        </div>

        {/* File list */}
        <div className="print-queue-list">
          {items.length === 0 ? (
            <div style={{ padding: 28, textAlign: "center", color: "var(--text-muted)", fontSize: 12.5 }}>
              Add 1 or more files (PDF, Word, Excel, PowerPoint, TIFF, Images, EML) to print together without saving a merged file first.
            </div>
          ) : (
            items.map((it, idx) => (
              <div key={it.id} className="print-queue-row">
                <input
                  type="checkbox"
                  checked={it.selected}
                  disabled={busy}
                  onChange={() =>
                    setItems((prev) =>
                      prev.map((x) => (x.id === it.id ? { ...x, selected: !x.selected } : x))
                    )
                  }
                />
                <span className={`tab-kind-pill ${it.kind}`}>{it.kind}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12.5 }}>
                  {it.name}
                </span>
                <div style={{ display: "flex", gap: 2 }}>
                  <button className="mini-icon-btn" disabled={busy || idx === 0} onClick={() => moveItem(idx, -1)} title="Move Up">
                    <ArrowUp size={12} />
                  </button>
                  <button className="mini-icon-btn" disabled={busy || idx === items.length - 1} onClick={() => moveItem(idx, 1)} title="Move Down">
                    <ArrowDown size={12} />
                  </button>
                  <button className="mini-icon-btn danger" disabled={busy} onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))} title="Remove">
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Shared Batch Print Settings */}
        <div className="print-queue-settings">
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, fontWeight: 600 }}>
            Paper Size
            <select
              className="subbar-select"
              style={{ height: 30 }}
              value={paperSize}
              disabled={busy}
              onChange={(e) => setPaperSize(e.target.value as PaperSizeKey)}
            >
              {(Object.keys(PAPER_SIZES) as PaperSizeKey[]).map((k) => (
                <option key={k} value={k}>
                  {PAPER_SIZES[k].label}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, fontWeight: 600 }}>
            Color Mode
            <select
              className="subbar-select"
              style={{ height: 30 }}
              value={colorMode}
              disabled={busy}
              onChange={(e) => setColorMode(e.target.value as PrintColorMode)}
            >
              <option value="color">Full Color</option>
              <option value="grayscale">Grayscale</option>
              <option value="bw">Black &amp; White (Toner Saver)</option>
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, fontWeight: 600 }}>
            Layout
            <select
              className="subbar-select"
              style={{ height: 30 }}
              value={layout}
              disabled={busy}
              onChange={(e) => setLayout(e.target.value as QueueLayoutMode)}
            >
              <option value="1up">1 Page / Sheet</option>
              <option value="2up">2 Pages / Sheet</option>
              <option value="4up">4 Pages / Sheet</option>
              <option value="booklet">Booklet (Folded Saddle-Stitch)</option>
            </select>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, paddingTop: 18, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={sheetBorders}
              disabled={busy || layout === "1up"}
              onChange={(e) => setSheetBorders(e.target.checked)}
            />
            Borders
          </label>
        </div>

        {layout === "booklet" && (
          <div style={{ fontSize: 11.5, color: "var(--accent)", background: "var(--accent-soft)", padding: "6px 10px", borderRadius: 7 }}>
            Booklet Tip: Print double-sided (<strong>Flip on Short Edge</strong>) and fold the stack in half.
          </div>
        )}

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, paddingTop: 6, borderTop: "1px solid var(--border)" }}>
          <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            {status || `${selectedCount} of ${items.length} file(s) selected`}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="icon-btn" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button className="icon-btn" disabled={busy || selectedCount === 0} onClick={() => runQueue("pdf")}>
              <FileOutput size={14} /> Save as PDF Packet
            </button>
            <button className="icon-btn primary" disabled={busy || selectedCount === 0} onClick={() => runQueue("print")}>
              <Printer size={14} /> {busy ? "Preparing..." : `Print All (${selectedCount})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
