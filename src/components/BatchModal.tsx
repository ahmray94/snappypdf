import React, { useState } from "react";
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  FilePlus2,
  Files,
  FolderInput,
  Layers,
  Trash2,
  X,
} from "lucide-react";
import { PDFDocument } from "pdf-lib";
import { DocKind } from "../types/document";
import {
  detectDocKind,
  getExtension,
  getFileNameFromPath,
  listSupportedFilesInDir,
  pickFolder,
  pickOpenFiles,
  readFileBytes,
  writeFileBytes,
} from "../utils/tauriBridge";
import {
  DEFAULT_FAX_SETTINGS,
  canvasesToMultiPagePdfBytes,
  decodeTiffBytes,
  getEffectivePageDims,
  imageBytesToTiffPage,
  renderFaxPageToCanvas,
} from "../utils/tiffIO";
import { docxBytesToHtml } from "../utils/docxIO";
import { evaluateAndFormatSheetCell, xlsxBytesToSheets } from "../utils/xlsxIO";
import { plainTextToPdfBytes, pptxSlidesToPdfBytes, sheetsToPdfBytes, wordHtmlToPdfBytes } from "../utils/pdfExport";
import { decodeTextBytes, markdownToHtml } from "../utils/textIO";
import { parsePptxBytes } from "../utils/pptxIO";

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
  if (item.kind === "pdf") return bytes;

  if (item.kind === "tiff") {
    const pages = decodeTiffBytes(bytes);
    const canvases: HTMLCanvasElement[] = pages.map((p) => {
      const eff = getEffectivePageDims(p, DEFAULT_FAX_SETTINGS);
      const c = document.createElement("canvas");
      renderFaxPageToCanvas(p, DEFAULT_FAX_SETTINGS, c, eff.width, eff.height);
      return c;
    });
    return await canvasesToMultiPagePdfBytes(canvases);
  }

  if (item.kind === "image") {
    const p = await imageBytesToTiffPage(bytes, item.name);
    return await canvasesToMultiPagePdfBytes([p.canvas]);
  }

  if (item.kind === "docx") {
    const html = await docxBytesToHtml(bytes);
    const base = item.name.replace(/\.docx$/i, "");
    return await wordHtmlToPdfBytes(html, base);
  }

  if (item.kind === "xlsx") {
    const sheets = xlsxBytesToSheets(bytes, getExtension(item.name) === "csv");
    const base = item.name.replace(/\.(xlsx|xls|csv)$/i, "");
    return await sheetsToPdfBytes(sheets, base, evaluateAndFormatSheetCell);
  }

  if (item.kind === "text") {
    const text = decodeTextBytes(bytes, item.name);
    const ext = getExtension(item.name);
    const base = item.name.replace(/\.[^.]+$/, "");
    if (ext === "md" || ext === "markdown") {
      return await wordHtmlToPdfBytes(markdownToHtml(text), base);
    }
    return await plainTextToPdfBytes(text, base, ext === "json" || ext === "log");
  }

  if (item.kind === "pptx") {
    const pres = await parsePptxBytes(bytes);
    return await pptxSlidesToPdfBytes(pres);
  }

  throw new Error(`Unsupported file: ${item.name}`);
}

export const BatchModal: React.FC<BatchModalProps> = ({
  onClose,
  onOpenCombinedPdf,
  onNotify,
}) => {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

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
      const combined = await PDFDocument.create();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setStatus(`Converting ${i + 1} / ${items.length}: ${item.name}...`);
        const pdfBytes = await convertSingleItemToPdfBytes(item);
        const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
        const copied = await combined.copyPages(srcDoc, srcDoc.getPageIndices());
        copied.forEach((p) => combined.addPage(p));
      }
      setStatus("Finalizing combined PDF...");
      const outBytes = await combined.save();
      onOpenCombinedPdf(`Combined_${items.length}_files.pdf`, outBytes);
      onNotify(`Combined ${items.length} file(s) into one PDF!`);
      onClose();
    } catch (err) {
      onNotify(`Combine failed: ${String(err)}`);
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

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{items.length} file(s) queued</span>
          <div style={{ display: "flex", gap: 8 }}>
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
