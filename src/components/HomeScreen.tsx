import React from "react";
import {
  FileCode2,
  FileDiff,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  FolderSearch,
  Layers,
  LayoutTemplate,
  Mail,
  Palette,
  Presentation,
  Printer,
  ScanLine,
  Search,
  Sparkles,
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
  onOpenFolderSearch: () => void;
  onOpenTemplates: () => void;
  onOpenMailMerge: () => void;
  onOpenPrintQueue: () => void;
  onNewPresentation: () => void;
  onOpenCompare: () => void;
  onOpenCommandPalette: () => void;
  onOpenAppearance: () => void;
  onOpenRecent: (file: RecentFile) => void;
  onClearRecent: () => void;
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
  onOpenFolderSearch,
  onOpenTemplates,
  onOpenMailMerge,
  onOpenPrintQueue,
  onNewPresentation,
  onOpenCompare,
  onOpenCommandPalette,
  onOpenAppearance,
  onOpenRecent,
  onClearRecent,
}) => {
  return (
    <div className="home-screen">
      <div className="home-hero">
        <div className="home-hero-badge">
          <span className="brand-badge" style={{ width: 18, height: 18, fontSize: 10, borderRadius: 5 }}>
            S
          </span>
          <span>All-in-One PDF &amp; Office Studio</span>
          <Sparkles size={12} color="var(--accent)" />
        </div>

        <h1>SnappyPDF</h1>
        <p>
          Fast, offline, clutter-free viewing &amp; editing for <strong>PDF</strong>,{" "}
          <strong>TIFF / Fax</strong>, <strong>Word</strong>, <strong>Excel</strong>,{" "}
          <strong>PowerPoint</strong>, <strong>Notes / MD / RTF</strong>, and <strong>Images</strong>.
        </p>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
          <button className="home-cmd-trigger" onClick={onOpenCommandPalette}>
            <Search size={13} color="var(--accent)" />
            <span>Quick Command Bar...</span>
            <kbd className="kbd-chip">Ctrl+K</kbd>
          </button>
          <button className="home-cmd-trigger" onClick={onOpenAppearance}>
            <Palette size={13} color="var(--accent)" />
            <span>Themes &amp; Palettes</span>
          </button>
        </div>
      </div>

      <div
        className={`dropzone-card ${isDragging ? "dragging" : ""}`}
        onClick={onOpenFiles}
      >
        <div
          style={{
            width: 50,
            height: 50,
            borderRadius: 15,
            background: "var(--accent-soft)",
            color: "var(--accent)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 4px 14px var(--accent-soft)",
          }}
        >
          <FolderOpen size={24} />
        </div>
        <div style={{ fontSize: 15, fontWeight: 600 }}>
          Drop any document here to open
        </div>
        <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
          or click to browse files &nbsp;•&nbsp; Ctrl+O
        </div>
        <div className="format-chips-row">
          {["PDF", "TIFF / Fax", "DOCX / DOTX", "XLSX / XLS / XLSM", "PPTX / PPSX", "EML / MSG / ICS / VCF", "MD / TXT / RTF", "Images"].map((f) => (
            <span key={f} className="format-chip">
              {f}
            </span>
          ))}
        </div>
      </div>

      <div className="quick-actions-grid">
        <button className="quick-card" onClick={onNewBlankPdf}>
          <div className="quick-icon-badge" style={{ background: "rgba(225, 29, 72, 0.12)", color: "#e11d48" }}>
            <FilePlus2 size={18} />
          </div>
          <div>
            <div className="quick-card-title">New Blank PDF</div>
            <div className="quick-card-sub">Draw, stamp &amp; sign</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenScan}>
          <div className="quick-icon-badge" style={{ background: "rgba(124, 58, 237, 0.12)", color: "#7c3aed" }}>
            <ScanLine size={18} />
          </div>
          <div>
            <div className="quick-card-title">Scan to PDF</div>
            <div className="quick-card-sub">Flatbed / ADF + OCR</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenBatch}>
          <div className="quick-icon-badge" style={{ background: "rgba(217, 119, 6, 0.12)", color: "#d97706" }}>
            <Layers size={18} />
          </div>
          <div>
            <div className="quick-card-title">Batch Convert</div>
            <div className="quick-card-sub">Folder &amp; files → PDF</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenFolderSearch}>
          <div className="quick-icon-badge" style={{ background: "rgba(8, 145, 178, 0.12)", color: "#0891b2" }}>
            <FolderSearch size={18} />
          </div>
          <div>
            <div className="quick-card-title">Search Folder</div>
            <div className="quick-card-sub">Find text across all files</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenTemplates}>
          <div className="quick-icon-badge" style={{ background: "rgba(99, 102, 241, 0.12)", color: "#4f46e5" }}>
            <LayoutTemplate size={18} />
          </div>
          <div>
            <div className="quick-card-title">Templates &amp; Auto-Fill</div>
            <div className="quick-card-sub">Fax, invoice, checklist &amp; profile</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenMailMerge}>
          <div className="quick-icon-badge" style={{ background: "rgba(14, 165, 233, 0.12)", color: "#0284c7" }}>
            <Mail size={18} />
          </div>
          <div>
            <div className="quick-card-title">Mail Merge</div>
            <div className="quick-card-sub">Excel/CSV → PDFs &amp; Word</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenPrintQueue}>
          <div className="quick-icon-badge" style={{ background: "rgba(16, 185, 129, 0.12)", color: "#059669" }}>
            <Printer size={18} />
          </div>
          <div>
            <div className="quick-card-title">Print Queue</div>
            <div className="quick-card-sub">Batch print &amp; booklets</div>
          </div>
        </button>

        <button className="quick-card" onClick={onNewPresentation}>
          <div className="quick-icon-badge" style={{ background: "rgba(234, 88, 12, 0.12)", color: "#ea580c" }}>
            <Presentation size={18} />
          </div>
          <div>
            <div className="quick-card-title">Presentation</div>
            <div className="quick-card-sub">Create &amp; edit .pptx</div>
          </div>
        </button>

        <button className="quick-card" onClick={onOpenCompare}>
          <div className="quick-icon-badge" style={{ background: "rgba(236, 72, 153, 0.12)", color: "#db2777" }}>
            <FileDiff size={18} />
          </div>
          <div>
            <div className="quick-card-title">Compare PDFs</div>
            <div className="quick-card-sub">Spot visual &amp; text changes</div>
          </div>
        </button>

        <button className="quick-card" onClick={onNewWordDoc}>
          <div className="quick-icon-badge" style={{ background: "rgba(37, 99, 235, 0.12)", color: "#2563eb" }}>
            <FileText size={18} />
          </div>
          <div>
            <div className="quick-card-title">Word Document</div>
            <div className="quick-card-sub">Rich edit &amp; export PDF</div>
          </div>
        </button>

        <button className="quick-card" onClick={onNewSpreadsheet}>
          <div className="quick-icon-badge" style={{ background: "rgba(22, 163, 74, 0.12)", color: "#16a34a" }}>
            <FileSpreadsheet size={18} />
          </div>
          <div>
            <div className="quick-card-title">Spreadsheet</div>
            <div className="quick-card-sub">Formulas, styles &amp; PDF</div>
          </div>
        </button>

        <button className="quick-card" onClick={onNewTextDoc}>
          <div className="quick-icon-badge" style={{ background: "rgba(13, 148, 136, 0.12)", color: "#0d9488" }}>
            <FileCode2 size={18} />
          </div>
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
                {f.openedAt > 0 && (
                  <span className="recent-time">{formatRelativeTime(f.openedAt)}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
