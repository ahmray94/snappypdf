import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  FilePlus2,
  Files,
  FolderInput,
  Layers,
  ScanText,
  Trash2,
  X,
} from "lucide-react";
import { DocKind, OcrLanguageInfo, PdfOutlineNode } from "../types/document";
import {
  canvasToPngBytes,
  detectDocKind,
  getFileNameFromPath,
  isTauriEnv,
  listOcrLanguages,
  listSupportedFilesInDir,
  pickFolder,
  pickOpenFiles,
  readFileBytes,
  runOcrOnPngBytes,
  writeFileBytes,
} from "../utils/tauriBridge";
import { convertFileToPdfBytes } from "../utils/fileToPdf";
import {
  createTableOfContentsPdfBytes,
  embedPdfOutlines,
  shiftOutlinePageIndices,
} from "../utils/pdfBookmarksAndBates";
import { buildEditedPdfBytes } from "../utils/pdfExport";

interface BatchItem {
  id: string;
  name: string;
  path: string | null;
  kind: DocKind;
  bytes?: Uint8Array;
}

interface BatchModalProps {
  onClose: () => void;
  onOpenCombinedPdf: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

async function convertSingleItemToPdfBytes(item: BatchItem): Promise<Uint8Array> {
  const bytes = item.bytes || (item.path ? await readFileBytes(item.path) : new Uint8Array());
  return await convertFileToPdfBytes(item.name, item.kind, bytes);
}

export const BatchModal: React.FC<BatchModalProps> = ({
  onClose,
  onOpenCombinedPdf,
  onNotify,
}) => {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [includeAutoToc, setIncludeAutoToc] = useState(true);
  const [includePageNumbers, setIncludePageNumbers] = useState(false);
  const [ocrLanguages, setOcrLanguages] = useState<OcrLanguageInfo[]>([]);
  const [selectedOcrLang, setSelectedOcrLang] = useState("");

  useEffect(() => {
    if (!isTauriEnv()) return;
    listOcrLanguages().then((langs) => {
      setOcrLanguages(langs);
      if (langs.length > 0) setSelectedOcrLang(langs[0].tag);
    });
  }, []);

  const handleAddFiles = async () => {
    const picked = await pickOpenFiles(true, "all");
    const next: BatchItem[] = [];
    for (const f of picked) {
      const kind = detectDocKind(f.name);
      if (!kind) continue;
      next.push({
        id: Math.random().toString(36).slice(2, 10),
        name: f.name,
        path: f.path,
        kind,
        bytes: f.bytes,
      });
    }
    if (next.length) setItems((prev) => [...prev, ...next]);
  };

  const handleAddFolder = async () => {
    const dir = await pickFolder();
    if (!dir) return;
    try {
      const paths = await listSupportedFilesInDir(dir);
      const next: BatchItem[] = [];
      for (const p of paths) {
        const name = getFileNameFromPath(p);
        const kind = detectDocKind(name);
        if (!kind) continue;
        next.push({
          id: Math.random().toString(36).slice(2, 10),
          name,
          path: p,
          kind,
        });
      }
      if (next.length === 0) {
        onNotify("No supported PDF/TIFF/Image/Word/Excel files found in that folder.");
        return;
      }
      setItems((prev) => [...prev, ...next]);
    } catch (err) {
      onNotify(`Could not scan folder: ${String(err)}`);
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

  const sortAlpha = () => {
    setItems((prev) => [...prev].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
  };

  const handleCombineIntoOnePdf = async () => {
    if (items.length === 0 || busy) return;
    setBusy(true);
    try {
      const { PDFDocument } = await import("pdf-lib");
      const combined = await PDFDocument.create();
      const outlines: PdfOutlineNode[] = [];

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setStatus(`Converting ${i + 1} / ${items.length}: ${item.name}...`);
        const startPageIdx = combined.getPageCount();
        const pdfBytes = await convertSingleItemToPdfBytes(item);
        const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
        const copied = await combined.copyPages(srcDoc, srcDoc.getPageIndices());
        copied.forEach((p) => combined.addPage(p));
        outlines.push({
          title: item.name.replace(/\.[^.]+$/, ""),
          pageIndex: startPageIdx,
          items: [],
        });
      }

      let tocPageCountAdded = 0;
      if (includeAutoToc && outlines.length > 1) {
        setStatus("Generating clickable Table of Contents & Bookmarks...");
        const { tocBytes, tocPageCount } = await createTableOfContentsPdfBytes(
          outlines,
          "Packet Table of Contents"
        );
        tocPageCountAdded = tocPageCount;
        const tocDoc = await PDFDocument.load(tocBytes);
        const tocPages = await combined.copyPages(tocDoc, tocDoc.getPageIndices());
        for (let t = tocPages.length - 1; t >= 0; t--) {
          combined.insertPage(0, tocPages[t]);
        }
        embedPdfOutlines(combined, shiftOutlinePageIndices(outlines, tocPageCount));
      } else if (outlines.length > 0) {
        embedPdfOutlines(combined, outlines);
      }

      if (includePageNumbers) {
        setStatus("Adding continuous Page X of Y footers...");
        const { StandardFonts, rgb } = await import("pdf-lib");
        const font = await combined.embedFont(StandardFonts.Helvetica);
        const allPages = combined.getPages();
        const totalContentPages = Math.max(1, allPages.length - tocPageCountAdded);
        for (let pIdx = tocPageCountAdded; pIdx < allPages.length; pIdx++) {
          const pg = allPages[pIdx];
          const num = pIdx - tocPageCountAdded + 1;
          const label = `Page ${num} of ${totalContentPages}`;
          const { width } = pg.getSize();
          const tw = font.widthOfTextAtSize(label, 9.5);
          pg.drawText(label, {
            x: (width - tw) / 2,
            y: 16,
            size: 9.5,
            font,
            color: rgb(0.28, 0.33, 0.41),
            opacity: 0.9,
          });
        }
      }

      setStatus("Finalizing combined PDF...");
      const outBytes = await combined.save();
      onOpenCombinedPdf(`Combined_${items.length}_files.pdf`, outBytes);
      onNotify(
        `Combined ${items.length} file(s) into one PDF${
          includeAutoToc && outlines.length > 1 ? " with Table of Contents & Bookmarks!" : " with Bookmarks!"
        }`
      );
      onClose();
    } catch (err) {
      onNotify(`Combine failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const handleBatchOcrToFolder = async () => {
    if (items.length === 0 || busy) return;
    const outDir = await pickFolder();
    if (!outDir) return;
    setBusy(true);
    try {
      const { pdfjsLib } = await import("../utils/pdfjsInit");
      let count = 0;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setStatus(`OCR ${i + 1} / ${items.length}: Loading ${item.name}...`);
        const pdfBytes = await convertSingleItemToPdfBytes(item);
        const proxy = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
        try {
          const pageSpecs = [];
          const ocrByPage: Record<string, import("../types/document").OcrLineResult[]> = {};
          for (let p = 0; p < proxy.numPages; p++) {
            setStatus(
              `OCR ${i + 1}/${items.length} (${item.name}) — Page ${p + 1}/${proxy.numPages}...`
            );
            const page = await proxy.getPage(p + 1);
            const vp = page.getViewport({ scale: 2.0 });
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            try {
              const ctx = canvas.getContext("2d")!;
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({ canvasContext: ctx, viewport: vp }).promise;
              const pngBytes = await canvasToPngBytes(canvas);
              const ocrRes = await runOcrOnPngBytes(pngBytes, selectedOcrLang || undefined);
              const pageId = `ocr-${i}-${p}`;
              pageSpecs.push({ id: pageId, sourceId: "main", sourcePageIndex: p, rotation: 0 });
              if (ocrRes.lines.length > 0) ocrByPage[pageId] = ocrRes.lines;
            } finally {
              canvas.width = 0;
              canvas.height = 0;
            }
          }
          const searchableBytes = await buildEditedPdfBytes(
            new Map([["main", pdfBytes]]),
            pageSpecs,
            [],
            {},
            false,
            ocrByPage
          );
          const base = item.name.replace(/\.[^.]+$/, "");
          const sep = outDir.endsWith("\\") || outDir.endsWith("/") ? "" : "\\";
          await writeFileBytes(`${outDir}${sep}${base}_searchable.pdf`, searchableBytes);
          count++;
        } finally {
          await proxy.destroy().catch(() => {});
        }
      }
      onNotify(`Batch OCR finished: saved ${count} searchable PDF(s) in ${outDir}`);
      onClose();
    } catch (err) {
      onNotify(`Batch OCR failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const handleBatchConvertToFolder = async () => {
    if (items.length === 0 || busy) return;
    const outDir = await pickFolder();
    if (!outDir) return;
    setBusy(true);
    try {
      let count = 0;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setStatus(`Converting ${i + 1} / ${items.length}: ${item.name}...`);
        const pdfBytes = await convertSingleItemToPdfBytes(item);
        const base = item.name.replace(/\.[^.]+$/, "");
        const sep = outDir.endsWith("\\") || outDir.endsWith("/") ? "" : "\\";
        await writeFileBytes(`${outDir}${sep}${base}.pdf`, pdfBytes);
        count++;
      }
      onNotify(`Batch converted ${count} file(s) to PDF in ${outDir}`);
      onClose();
    } catch (err) {
      onNotify(`Batch convert failed: ${String(err)}`);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card" style={{ width: 620 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Layers size={18} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Batch Convert &amp; Combine to PDF</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
          Queue any mix of <strong>TIFF / Fax</strong>, <strong>Images</strong>, <strong>Word</strong>,{" "}
          <strong>Excel</strong>, <strong>PowerPoint</strong>, <strong>Text / MD / RTF</strong>, and{" "}
          <strong>PDF</strong> files—then combine them into one ordered PDF or batch-convert every file to individual PDFs.
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button className="icon-btn" onClick={handleAddFiles} disabled={busy}>
            <FilePlus2 size={15} /> Add Files
          </button>
          <button className="icon-btn" onClick={handleAddFolder} disabled={busy}>
            <FolderInput size={15} /> Add Entire Folder
          </button>
          <div style={{ flex: 1 }} />
          <button className="icon-btn" onClick={sortAlpha} disabled={busy || items.length < 2} title="Sort A → Z">
            <ArrowDownAZ size={15} /> Sort A–Z
          </button>
          <button
            className="icon-btn"
            onClick={() => setItems([])}
            disabled={busy || items.length === 0}
            style={{ color: "#ef4444" }}
          >
            Clear
          </button>
        </div>

        <div
          style={{
            border: "1px solid var(--border)",
            borderRadius: 10,
            background: "var(--bg-subtle)",
            minHeight: 190,
            maxHeight: 280,
            overflowY: "auto",
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          {items.length === 0 ? (
            <div style={{ margin: "auto", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
              No files queued yet. Click <strong>Add Files</strong> or <strong>Add Entire Folder</strong>.
            </div>
          ) : (
            items.map((item, idx) => (
              <div
                key={item.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "6px 8px",
                  borderRadius: 7,
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border)",
                  fontSize: 12.5,
                }}
              >
                <span style={{ color: "var(--text-muted)", fontSize: 11, minWidth: 20 }}>{idx + 1}.</span>
                <span className={`tab-kind-pill ${item.kind}`}>{item.kind}</span>
                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>
                  {item.name}
                </span>
                <button className="mini-icon-btn" onClick={() => moveItem(idx, -1)} disabled={busy || idx === 0} title="Move Up">
                  <ArrowUp size={13} />
                </button>
                <button
                  className="mini-icon-btn"
                  onClick={() => moveItem(idx, 1)}
                  disabled={busy || idx === items.length - 1}
                  title="Move Down"
                >
                  <ArrowDown size={13} />
                </button>
                <button
                  className="mini-icon-btn danger"
                  onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                  disabled={busy}
                  title="Remove"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}
        </div>

        {status && (
          <div style={{ fontSize: 12, color: "var(--accent)", fontWeight: 600 }}>{status}</div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
            fontSize: 12,
            color: "var(--text-secondary)",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={includeAutoToc}
                onChange={(e) => setIncludeAutoToc(e.target.checked)}
                disabled={busy}
              />
              Auto-generate Table of Contents &amp; Bookmarks when combining
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={includePageNumbers}
                onChange={(e) => setIncludePageNumbers(e.target.checked)}
                disabled={busy}
              />
              Add continuous Page Numbers (Page 1 of N)
            </label>
          </div>
          {ocrLanguages.length > 0 && (
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              OCR Language:
              <select
                value={selectedOcrLang}
                onChange={(e) => setSelectedOcrLang(e.target.value)}
                className="subbar-select"
                disabled={busy}
              >
                {ocrLanguages.map((l) => (
                  <option key={l.tag} value={l.tag}>
                    {l.display_name} ({l.tag})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{items.length} file(s) queued</span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {isTauriEnv() && (
              <button
                className="icon-btn"
                disabled={busy || items.length === 0}
                onClick={handleBatchOcrToFolder}
                title="Run offline Windows OCR on every queued file and save searchable PDFs to a folder"
              >
                <ScanText size={15} /> Batch OCR → Folder
              </button>
            )}
            <button
              className="icon-btn"
              disabled={busy || items.length === 0}
              onClick={handleBatchConvertToFolder}
            >
              <FolderInput size={15} /> Convert Each to Folder
            </button>
            <button
              className="icon-btn primary"
              disabled={busy || items.length === 0}
              onClick={handleCombineIntoOnePdf}
            >
              <Files size={15} /> Combine into One PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
