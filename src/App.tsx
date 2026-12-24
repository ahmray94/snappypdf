import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownCircle,
  FileOutput,
  FolderOpen,
  Layers,
  Moon,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Sun,
  X,
} from "lucide-react";
import { DocumentTab, RecentFile, UpdateCheckResult } from "./types/document";
import { HomeScreen } from "./components/HomeScreen";
import { BatchModal } from "./components/BatchModal";
import { UpdateModal } from "./components/UpdateModal";
import { EditorHandle, PdfEditor } from "./components/PdfEditor";
import { TiffFaxEditor } from "./components/TiffFaxEditor";
import { ImageEditor } from "./components/ImageEditor";
import { WordEditor } from "./components/WordEditor";
import { ExcelEditor } from "./components/ExcelEditor";
import { createBlankPdfBytes } from "./utils/pdfExport";
import { padSheetRows } from "./utils/xlsxIO";
import {
  checkGithubUpdate,
  clearRecentFiles,
  detectDocKind,
  downloadAndInstallUpdate,
  getFileNameFromPath,
  getStartupFiles,
  isTauriEnv,
  loadRecentFiles,
  openExternalUrl,
  pickOpenFiles,
  readFileBytes,
  recordRecentFile,
  subscribeFileDrop,
} from "./utils/tauriBridge";

function tabUid(): string {
  return "tab-" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
}

export default function App() {
  const [tabs, setTabs] = useState<DocumentTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [recentFiles, setRecentFiles] = useState<RecentFile[]>(() => loadRecentFiles());
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    return (localStorage.getItem("snappypdf_theme") as "light" | "dark") || "light";
  });
  const [isDragging, setIsDragging] = useState(false);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const editorRefs = useRef<Map<string, EditorHandle | null>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("snappypdf_theme", theme);
  }, [theme]);

  const openPickedFile = useCallback(
    (name: string, path: string | null, bytes: Uint8Array) => {
      const kind = detectDocKind(name);
      if (!kind) {
        notify(`Unsupported file type: ${name}`);
        return;
      }

      // If already open by path, focus existing tab
      if (path) {
        let existingId: string | null = null;
        setTabs((prev) => {
          const found = prev.find((t) => t.path === path);
          if (found) existingId = found.id;
          return prev;
        });
        if (existingId) {
          setActiveTabId(existingId);
          return;
        }
        setRecentFiles(recordRecentFile(path, name, kind));
      }

      const id = tabUid();
      const newTab: DocumentTab = {
        id,
        title: name,
        path,
        kind,
        bytes,
        dirty: false,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(id);
    },
    [notify]
  );

  const openPaths = useCallback(
    async (paths: string[]) => {
      for (const p of paths) {
        try {
          const bytes = await readFileBytes(p);
          openPickedFile(getFileNameFromPath(p), p, bytes);
        } catch (err) {
          notify(`Could not open ${getFileNameFromPath(p)}: ${String(err)}`);
        }
      }
    },
    [openPickedFile, notify]
  );

  // Open files passed via Windows Explorer ("Open With") + native Tauri drag-drop
  useEffect(() => {
    getStartupFiles().then((files) => {
      if (files.length > 0) openPaths(files);
    });

    let unlisten: (() => void) | null = null;
    subscribeFileDrop(
      (paths) => openPaths(paths),
      (hover) => setIsDragging(hover)
    ).then((fn) => {
      unlisten = fn;
    });

    return () => {
      unlisten?.();
    };
  }, [openPaths]);

  const runUpdateCheck = useCallback(async (silent = false) => {
    if (!isTauriEnv()) {
      if (!silent) setUpdateError("Auto-updater runs inside the Windows SnappyPDF app.");
      return;
    }
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const info = await checkGithubUpdate();
      setUpdateInfo(info);
    } catch (err) {
      if (!silent) setUpdateError(String(err));
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  // Silent background check for GitHub Releases updates 2.5s after launch
  useEffect(() => {
    if (!isTauriEnv()) return;
    const t = window.setTimeout(() => {
      runUpdateCheck(true);
    }, 2500);
    return () => window.clearTimeout(t);
  }, [runUpdateCheck]);

  const handleInstallUpdate = async (installerUrl: string) => {
    setInstallingUpdate(true);
    setUpdateError(null);
    try {
      await downloadAndInstallUpdate(installerUrl);
    } catch (err) {
      setUpdateError(`Update download failed: ${String(err)}`);
      setInstallingUpdate(false);
    }
  };

  const handleBrowseOpen = useCallback(async () => {
    const files = await pickOpenFiles(true, "all");
    for (const f of files) {
      openPickedFile(f.name, f.path, f.bytes);
    }
  }, [openPickedFile]);

  const handleNewBlankPdf = useCallback(async () => {
    const bytes = await createBlankPdfBytes();
    const id = tabUid();
    setTabs((prev) => [
      ...prev,
      { id, title: "Untitled.pdf", path: null, kind: "pdf", bytes, dirty: true },
    ]);
    setActiveTabId(id);
  }, []);

  const handleNewWordDoc = useCallback(() => {
    const id = tabUid();
    setTabs((prev) => [
      ...prev,
      {
        id,
        title: "Untitled.docx",
        path: null,
        kind: "docx",
        bytes: new Uint8Array(),
        dirty: true,
        initialHtml: "<h1>Untitled Document</h1><p>Start writing here...</p>",
      },
    ]);
    setActiveTabId(id);
  }, []);

  const handleNewSpreadsheet = useCallback(() => {
    const id = tabUid();
    setTabs((prev) => [
      ...prev,
      {
        id,
        title: "Untitled.xlsx",
        path: null,
        kind: "xlsx",
        bytes: new Uint8Array(),
        dirty: true,
        initialSheets: [
          {
            name: "Sheet1",
            rows: padSheetRows([
              ["Item", "Qty", "Price", "Total"],
              ["Sample Item", "2", "15", "=B2*C2"],
            ]),
          },
        ],
      },
    ]);
    setActiveTabId(id);
  }, []);

  const openGeneratedPdfTab = useCallback((title: string, bytes: Uint8Array) => {
    const id = tabUid();
    setTabs((prev) => [
      ...prev,
      { id, title, path: null, kind: "pdf", bytes, dirty: true },
    ]);
    setActiveTabId(id);
  }, []);

  const closeTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === id);
        const next = prev.filter((t) => t.id !== id);
        if (activeTabId === id) {
          const fallback = next[Math.max(0, idx - 1)] || next[0] || null;
          setActiveTabId(fallback ? fallback.id : null);
        }
        return next;
      });
      editorRefs.current.delete(id);
    },
    [activeTabId]
  );

  const activeEditor = activeTabId ? editorRefs.current.get(activeTabId) : null;
  const activeTab = tabs.find((t) => t.id === activeTabId) || null;

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl) return;
      const k = e.key.toLowerCase();
      if (k === "o") {
        e.preventDefault();
        handleBrowseOpen();
      } else if (k === "s") {
        e.preventDefault();
        activeEditor?.save(e.shiftKey);
      } else if (k === "p") {
        e.preventDefault();
        activeEditor?.print();
      } else if (k === "f" && activeTab?.kind === "pdf") {
        e.preventDefault();
        activeEditor?.toggleSearch?.();
      } else if (k === "b" && (activeTab?.kind === "pdf" || activeTab?.kind === "tiff")) {
        e.preventDefault();
        activeEditor?.toggleSidebar?.();
      } else if (k === "w" && activeTabId) {
        e.preventDefault();
        closeTab(activeTabId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleBrowseOpen, activeEditor, activeTab, activeTabId, closeTab]);

  // Browser HTML5 drag-drop fallback (useful when running in Vite dev browser)
  const handleHtmlDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    for (const f of files) {
      const buf = new Uint8Array(await f.arrayBuffer());
      openPickedFile(f.name, null, buf);
    }
  };

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleHtmlDrop}
    >
      {/* Minimal, Clutter-Free Top Bar */}
      <header className="topbar">
        <button
          className="brand-btn"
          onClick={() => setActiveTabId(null)}
          title="Home / Quick Start"
        >
          <span className="brand-badge">S</span>
          <span>SnappyPDF</span>
        </button>

        <div className="tabs-strip">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={`doc-tab ${tab.id === activeTabId ? "active" : ""}`}
              onClick={() => setActiveTabId(tab.id)}
              title={tab.path || tab.title}
            >
              <span className={`tab-kind-pill ${tab.kind}`}>{tab.kind}</span>
              <span className="tab-title">{tab.title}</span>
              {tab.dirty && <span className="tab-dirty-dot" title="Unsaved changes" />}
              <button
                className="tab-close"
                title="Close Tab (Ctrl+W)"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
              >
                <X size={12} />
              </button>
            </div>
          ))}
          <button
            className="mini-icon-btn"
            style={{ width: 28, height: 28, flexShrink: 0 }}
            onClick={() => setActiveTabId(null)}
            title="New Tab / Home"
          >
            <Plus size={15} />
          </button>
        </div>

        <div className="topbar-actions">
          <button className="icon-btn" onClick={handleBrowseOpen} title="Open File (Ctrl+O)">
            <FolderOpen size={15} /> Open
          </button>
          <button className="icon-btn" onClick={() => setShowBatchModal(true)} title="Batch Convert & Combine Folder/Files to PDF">
            <Layers size={15} /> Batch
          </button>

          {activeTab && (
            <>
              <button
                className="icon-btn"
                onClick={() => activeEditor?.save(false)}
                title="Save (Ctrl+S) • Shift+Ctrl+S for Save As"
              >
                <Save size={15} /> Save
              </button>
              <button
                className="icon-btn"
                onClick={() => activeEditor?.exportPdf()}
                title={activeTab.kind === "pdf" ? "Save As PDF" : "Convert to PDF"}
              >
                <FileOutput size={15} /> {activeTab.kind === "pdf" ? "Save As" : "PDF"}
              </button>
              <button
                className="icon-btn"
                onClick={() => activeEditor?.print()}
                title="Print (Ctrl+P)"
              >
                <Printer size={15} />
              </button>
            </>
          )}

          <div className="divider-v" />
          {updateInfo?.has_update ? (
            <button
              className="icon-btn primary"
              style={{ height: 28, fontSize: 11.5 }}
              onClick={() => setShowUpdateModal(true)}
              title={`Update available: ${updateInfo.latest_version}`}
            >
              <ArrowDownCircle size={14} /> Update {updateInfo.latest_version}
            </button>
          ) : (
            <button
              className="icon-btn"
              onClick={() => {
                setShowUpdateModal(true);
                runUpdateCheck(false);
              }}
              title="Check for SnappyPDF Updates on GitHub"
            >
              <RefreshCw size={14} />
            </button>
          )}
          <button
            className="icon-btn"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            title="Toggle Light / Dark Theme"
          >
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="workspace-body">
        {!activeTab && (
          <HomeScreen
            recentFiles={recentFiles}
            isDragging={isDragging}
            onOpenFiles={handleBrowseOpen}
            onNewBlankPdf={handleNewBlankPdf}
            onNewWordDoc={handleNewWordDoc}
            onNewSpreadsheet={handleNewSpreadsheet}
            onOpenBatch={() => setShowBatchModal(true)}
            onOpenRecent={(f) => openPaths([f.path])}
            onClearRecent={() => {
              clearRecentFiles();
              setRecentFiles([]);
            }}
          />
        )}

        {/* Keep open tabs mounted (hidden when inactive) so switching tabs is instant with zero reload! */}
        {tabs.map((tab) => {
          const visible = tab.id === activeTabId;
          const commonProps = {
            tab,
            onMarkDirty: (dirty: boolean) =>
              setTabs((prev) => prev.map((t) => (t.id === tab.id ? { ...t, dirty } : t))),
            onUpdateTabMeta: (patch: Partial<DocumentTab>) =>
              setTabs((prev) => prev.map((t) => (t.id === tab.id ? { ...t, ...patch } : t))),
            onOpenNewPdfTab: openGeneratedPdfTab,
            onNotify: notify,
          };

          return (
            <div
              key={tab.id}
              style={{
                display: visible ? "flex" : "none",
                flex: 1,
                minWidth: 0,
                minHeight: 0,
              }}
            >
              {tab.kind === "pdf" && (
                <PdfEditor
                  ref={(el) => {
                    editorRefs.current.set(tab.id, el);
                  }}
                  {...commonProps}
                />
              )}
              {tab.kind === "tiff" && (
                <TiffFaxEditor
                  ref={(el) => {
                    editorRefs.current.set(tab.id, el);
                  }}
                  {...commonProps}
                />
              )}
              {tab.kind === "image" && (
                <ImageEditor
                  ref={(el) => {
                    editorRefs.current.set(tab.id, el);
                  }}
                  {...commonProps}
                />
              )}
              {tab.kind === "docx" && (
                <WordEditor
                  ref={(el) => {
                    editorRefs.current.set(tab.id, el);
                  }}
                  {...commonProps}
                />
              )}
              {tab.kind === "xlsx" && (
                <ExcelEditor
                  ref={(el) => {
                    editorRefs.current.set(tab.id, el);
                  }}
                  {...commonProps}
                />
              )}
            </div>
          );
        })}
      </main>

      {isDragging && (
        <div className="drop-overlay">
          <div className="drop-overlay-pill">Drop to open in SnappyPDF</div>
        </div>
      )}

      {showBatchModal && (
        <BatchModal
          onClose={() => setShowBatchModal(false)}
          onOpenCombinedPdf={openGeneratedPdfTab}
          onNotify={notify}
        />
      )}

      {showUpdateModal && (
        <UpdateModal
          info={updateInfo}
          checking={checkingUpdate}
          installing={installingUpdate}
          error={updateError}
          onClose={() => setShowUpdateModal(false)}
          onRecheck={() => runUpdateCheck(false)}
          onInstall={handleInstallUpdate}
          onOpenReleasePage={openExternalUrl}
        />
      )}

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
}
