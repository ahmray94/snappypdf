import React, { useEffect, useRef, useState } from "react";
import { FolderOpen, FolderSearch, Search, Square, X } from "lucide-react";
import {
  FolderSearchFilterKind,
  FolderSearchMatch,
  FolderSearchSource,
  isSearchableKind,
  searchDocumentSources,
} from "../utils/folderSearch";
import {
  detectDocKind,
  getFileNameFromPath,
  isTauriEnv,
  listSupportedFilesRecursive,
  pickFolder,
  readFileBytes,
} from "../utils/tauriBridge";
import type { JumpToTargetSpec } from "../types/editor";

const LAST_FOLDER_KEY = "snappypdf_folder_search_dir_v1";

const FILTER_OPTIONS: Array<{ id: FolderSearchFilterKind; label: string }> = [
  { id: "all", label: "All" },
  { id: "pdf", label: "PDF" },
  { id: "docx", label: "Word" },
  { id: "xlsx", label: "Excel" },
  { id: "pptx", label: "PPTX" },
  { id: "outlook", label: "Outlook" },
  { id: "text", label: "Text" },
];

interface FolderSearchModalProps {
  onOpenMatch: (filePath: string, target: JumpToTargetSpec) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

function getRelativePath(fullPath: string, baseDir: string): string {
  const normBase = baseDir.replace(/[\\/]+$/, "");
  if (fullPath.toLowerCase().startsWith(normBase.toLowerCase())) {
    const trimmed = fullPath.slice(normBase.length).replace(/^[\\/]+/, "");
    return trimmed || getFileNameFromPath(fullPath);
  }
  return getFileNameFromPath(fullPath);
}

export const FolderSearchModal: React.FC<FolderSearchModalProps> = ({
  onOpenMatch,
  onNotify,
  onClose,
}) => {
  const [folder, setFolder] = useState<string>(() => {
    try {
      return localStorage.getItem(LAST_FOLDER_KEY) || "";
    } catch {
      return "";
    }
  });
  const [query, setQuery] = useState("");
  const [includeSubfolders, setIncludeSubfolders] = useState(true);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [filterKind, setFilterKind] = useState<FolderSearchFilterKind>("all");

  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<{
    scanned: number;
    total: number;
    currentFile: string;
    skippedLarge: number;
  } | null>(null);
  const [matches, setMatches] = useState<FolderSearchMatch[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [aborted, setAborted] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleBrowseFolder = async () => {
    const picked = await pickFolder();
    if (!picked) return;
    setFolder(picked);
    try {
      localStorage.setItem(LAST_FOLDER_KEY, picked);
    } catch {
      // ignore storage errors
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleRunSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (scanning) {
      handleStop();
      return;
    }
    const trimmed = query.trim();
    if (!trimmed) {
      onNotify("Enter a word, invoice number, or phrase to search.");
      return;
    }
    if (!isTauriEnv()) {
      onNotify("Folder-wide search requires the SnappyPDF Windows desktop app.");
      return;
    }
    if (!folder.trim()) {
      onNotify("Choose a folder to search first.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setScanning(true);
    setHasSearched(true);
    setAborted(false);
    setMatches([]);
    setProgress({ scanned: 0, total: 0, currentFile: "Indexing folder...", skippedLarge: 0 });

    try {
      const paths = await listSupportedFilesRecursive(folder, includeSubfolders, 500);
      const sources: FolderSearchSource[] = [];
      for (const p of paths) {
        const name = getFileNameFromPath(p);
        const kind = detectDocKind(name);
        if (!kind || !isSearchableKind(kind)) continue;
        sources.push({
          path: p,
          name,
          relativePath: getRelativePath(p, folder),
          kind,
          readBytes: () => readFileBytes(p),
        });
      }

      const result = await searchDocumentSources(sources, trimmed, {
        caseSensitive,
        filterKind,
        maxMatchesPerFile: 8,
        maxTotalMatches: 400,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
        onMatch: (batch) => {
          setMatches((prev) => [...prev, ...batch]);
        },
      });
      setAborted(result.aborted);
    } catch (err) {
      onNotify(`Folder search failed: ${String(err)}`);
    } finally {
      setScanning(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: "min(720px, 95vw)", maxHeight: "88vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <div className="appearance-header-badge">
              <FolderSearch size={16} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Search Across Folder (Filing Cabinet)</h3>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                100% offline search across PDF, Word, Excel, PowerPoint, Outlook &amp; Text files
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>

        {/* Folder picker row */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input
            className="form-input"
            style={{ flex: 1 }}
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="Select a folder (e.g. C:\Users\You\Documents\Invoices)..."
          />
          <button className="icon-btn" onClick={handleBrowseFolder} disabled={scanning}>
            <FolderOpen size={14} /> Browse...
          </button>
        </div>

        {/* Search input row */}
        <form onSubmit={handleRunSearch} style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ position: "relative", flex: 1, display: "flex", alignItems: "center" }}>
            <Search
              size={14}
              color="var(--text-muted)"
              style={{ position: "absolute", left: 10, pointerEvents: "none" }}
            />
            <input
              autoFocus
              className="form-input"
              style={{ width: "100%", paddingLeft: 32 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search client name, invoice #, clause, or keyword..."
            />
          </div>
          {scanning ? (
            <button type="button" className="icon-btn" onClick={handleStop} style={{ color: "#dc2626" }}>
              <Square size={13} /> Stop
            </button>
          ) : (
            <button type="submit" className="icon-btn primary">
              <Search size={14} /> Search Folder
            </button>
          )}
        </form>

        {/* Options & Filter pills */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 5 }}>
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`pill-btn ${filterKind === opt.id ? "active" : ""}`}
                onClick={() => setFilterKind(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12, color: "var(--text-secondary)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={includeSubfolders}
                onChange={(e) => setIncludeSubfolders(e.target.checked)}
              />
              Subfolders
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(e) => setCaseSensitive(e.target.checked)}
              />
              Match case
            </label>
          </div>
        </div>

        {/* Live Progress */}
        {progress && (scanning || hasSearched) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 12,
              color: scanning ? "var(--accent)" : "var(--text-secondary)",
              fontWeight: scanning ? 600 : 500,
              padding: "4px 2px",
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {scanning
                ? `Scanning ${progress.scanned} / ${progress.total}${progress.currentFile ? `: ${progress.currentFile}` : "..."}`
                : `${aborted ? "Stopped — " : ""}Found ${matches.length} match${matches.length === 1 ? "" : "es"} across ${progress.scanned} file${progress.scanned === 1 ? "" : "s"}`}
            </span>
            {progress.skippedLarge > 0 && (
              <span style={{ fontSize: 11, color: "var(--text-muted)", flexShrink: 0, marginLeft: 8 }}>
                {progress.skippedLarge} oversized (&gt;30 MB) skipped
              </span>
            )}
          </div>
        )}

        {/* Matches List */}
        <div
          style={{
            border: "1px solid var(--border)",
            borderRadius: 10,
            background: "var(--bg-subtle)",
            minHeight: 220,
            maxHeight: 340,
            overflowY: "auto",
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          {matches.length === 0 ? (
            <div style={{ margin: "auto", textAlign: "center", color: "var(--text-muted)", fontSize: 13, padding: 20 }}>
              {scanning
                ? "Searching documents…"
                : hasSearched
                ? "No matches found in this folder."
                : "Pick a folder and enter a keyword to search all supported files offline."}
            </div>
          ) : (
            matches.map((m) => {
              const before = m.snippet.slice(0, m.matchStart);
              const hit = m.snippet.slice(m.matchStart, m.matchStart + m.matchLength);
              const after = m.snippet.slice(m.matchStart + m.matchLength);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onOpenMatch(m.filePath, m.target);
                    onClose();
                  }}
                  style={{
                    textAlign: "left",
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border)",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                    <span className={`tab-kind-pill ${m.kind}`}>{m.kind}</span>
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        color: "var(--text-primary)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {m.fileName}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        color: "var(--accent)",
                        background: "var(--accent-soft)",
                        padding: "1px 6px",
                        borderRadius: 99,
                        flexShrink: 0,
                      }}
                    >
                      {m.locationLabel}
                    </span>
                    {m.relativePath !== m.fileName && (
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--text-muted)",
                          marginLeft: "auto",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          maxWidth: 200,
                        }}
                        title={m.relativePath}
                      >
                        {m.relativePath}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                    {before}
                    <mark
                      style={{
                        background: "rgba(250, 204, 21, 0.45)",
                        color: "var(--text-primary)",
                        padding: "0 2px",
                        borderRadius: 3,
                        fontWeight: 600,
                      }}
                    >
                      {hit}
                    </mark>
                    {after}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
