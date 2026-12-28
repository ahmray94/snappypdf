import React from "react";
import {
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Layers,
  ScanLine,
  Trash2,
} from "lucide-react";
import { RecentFile } from "../types/document";

interface HomeScreenProps {
  recentFiles: RecentFile[];
  isDragging: boolean;
  onOpenFiles: () => void;
  onNewBlankPdf: () => void;
  onNewWordDoc: () => void;
  onNewSpreadsheet: () => void;
  onNewTextDoc: () => void;
  onOpenBatch: () => void;
  onOpenScan: () => void;
  onOpenRecent: (file: RecentFile) => void;
  onClearRecent: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  recentFiles,
  isDragging,
  onOpenFiles,
  onNewBlankPdf,
  onNewWordDoc,
  onNewSpreadsheet,
  onNewTextDoc,
  onOpenBatch,
  onOpenScan,
  onOpenRecent,
  onClearRecent,
}) => {
  return (
    <div className="home-screen">
      <div className="home-hero">
        <h1>SnappyPDF</h1>
        <p>
          All-in-one, clutter-free viewing &amp; editing for <strong>PDF</strong>,{" "}
          <strong>TIFF / Fax</strong>, <strong>Word</strong>, <strong>Excel</strong>,{" "}
          <strong>PowerPoint</strong>, <strong>Notes / MD / RTF</strong>, and <strong>Images</strong> — with side-by-side split view.
        </p>
      </div>

      <div
        className={`dropzone-card ${isDragging ? "dragging" : ""}`}
        onClick={onOpenFiles}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            background: "var(--accent-soft)",
            color: "var(--accent)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <FolderOpen size={24} />
        </div>
        <div style={{ fontSize: 15, fontWeight: 600 }}>
          Drop any PDF, TIFF/Fax, Word, Excel, PowerPoint, Text/MD/RTF, or Image here
        </div>
        <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
          or click to browse files &nbsp;•&nbsp; Ctrl+O
        </div>
      </div>

      <div className="quick-actions-grid">
        <button className="quick-card" onClick={onNewBlankPdf}>
          <FilePlus2 size={20} color="#e11d48" />
          <div>
            <div className="quick-card-title">New Blank PDF</div>
            <div className="quick-card-sub">Draw, type &amp; sign</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenScan}>
          <ScanLine size={20} color="#7c3aed" />
          <div>
            <div className="quick-card-title">Scan to PDF</div>
            <div className="quick-card-sub">Scanner + auto OCR</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenBatch}>
          <Layers size={20} color="#f59e0b" />
          <div>
            <div className="quick-card-title">Batch Convert / Combine</div>
            <div className="quick-card-sub">TIFF, images &amp; docs → PDF</div>
          </div>
        </button>

        <button className="quick-card" onClick={onNewWordDoc}>
          <FileText size={20} color="#2563eb" />
          <div>
            <div className="quick-card-title">Quick Word Doc</div>
            <div className="quick-card-sub">Edit &amp; export PDF</div>
          </div>
        </button>

        <button className="quick-card" onClick={onNewSpreadsheet}>
          <FileSpreadsheet size={20} color="#16a34a" />
          <div>
            <div className="quick-card-title">Spreadsheet</div>
            <div className="quick-card-sub">Formulas, styles &amp; PDF</div>
          </div>
        </button>

        <button className="quick-card" onClick={onNewTextDoc}>
          <FileCode2 size={20} color="#0d9488" />
          <div>
            <div className="quick-card-title">Note / Markdown</div>
            <div className="quick-card-sub">TXT, MD, RTF &amp; JSON</div>
          </div>
        </button>
      </div>

      {recentFiles.length > 0 && (
        <div className="recent-panel">
          <div className="recent-header">
            <span>Recent Files</span>
            <button
              className="mini-icon-btn"
              title="Clear Recent Files"
              onClick={onClearRecent}
            >
              <Trash2 size={13} />
            </button>
          </div>
          <div className="recent-list">
            {recentFiles.map((f) => (
              <button
                key={f.path}
                className="recent-row"
                onClick={() => onOpenRecent(f)}
              >
                <span className={`tab-kind-pill ${f.kind}`}>{f.kind}</span>
                <span className="recent-name">{f.name}</span>
                <span className="recent-path">{f.path}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
