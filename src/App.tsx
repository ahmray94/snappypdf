import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownCircle,
  ArrowLeftRight,
  Columns2,
  FileCode2,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Layers,
  Minimize2,
  Moon,
  Palette,
  Plus,
  Printer,
  RefreshCw,
  Save,
  ScanLine,
  Search,
  Sun,
  X,
} from "lucide-react";
import { DocumentTab, RecentFile, SheetData, UpdateCheckResult } from "./types/document";
import { HomeScreen } from "./components/HomeScreen";
import { BatchModal } from "./components/BatchModal";
import { ScanModal } from "./components/ScanModal";
import { UpdateModal } from "./components/UpdateModal";
import { ConfirmModal } from "./components/ConfirmModal";
import { AppearanceModal } from "./components/AppearanceModal";
import { CommandPaletteModal } from "./components/CommandPaletteModal";
import { EditorHandle, PdfEditor } from "./components/PdfEditor";
import { TiffFaxEditor } from "./components/TiffFaxEditor";
import { ImageEditor } from "./components/ImageEditor";
import { WordEditor } from "./components/WordEditor";
import { ExcelEditor } from "./components/ExcelEditor";
import { TextEditor } from "./components/TextEditor";
import { PowerPointViewer } from "./components/PowerPointViewer";
import { createBlankPdfBytes } from "./utils/pdfExport";
import { padColWidths, padSheetRows } from "./utils/xlsxIO";
import {
  SessionTabRecord,
  loadSessionManifest,
  pruneSessionBlobs,
  readSessionBlob,
  saveSessionBlob,
  saveSessionManifest,
} from "./utils/sessionStore";
import {
  AppearanceConfig,
  applyAppearanceToDom,
  loadAppearance,
  saveAppearance,
} from "./utils/themeEngine";
import {
  checkGithubUpdate,
  clearRecentFiles,
  detectDocKind,
  downloadAndInstallUpdate,
  forceCloseWindow,
  getFileNameFromPath,
  getStartupFiles,
  isTauriEnv,
  loadRecentFiles,
  openExternalUrl,
  pickOpenFiles,
  readFileBytes,
  recordRecentFile,
  subscribeFileDrop,
  subscribeWindowCloseRequested,
} from "./utils/tauriBridge";

function tabUid(): string {
  return "tab-" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
}

export default function App() {
  const [tabs, setTabs] = useState<DocumentTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [splitActive, setSplitActive] = useState(false);
  const [splitTabId, setSplitTabId] = useState<string | null>(null);
  const [focusedPane, setFocusedPane] = useState<"left" | "right">("left");
  const [splitRatio, setSplitRatio] = useState(50);

  const [recentFiles, setRecentFiles] = useState<RecentFile[]>(() => loadRecentFiles());
  const [appearance, setAppearance] = useState<AppearanceConfig>(() => loadAppearance());
  const [showAppearanceModal, setShowAppearanceModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [showScanModal, setShowScanModal] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Unsaved-changes guard states
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null);
  const [pendingAppExit, setPendingAppExit] = useState(false);
  const [savingBeforeClose, setSavingBeforeClose] = useState(false);

  const editorRefs = useRef<Map<string, EditorHandle | null>>(new Map());
  const tabsRef = useRef<DocumentTab[]>(tabs);
  const activeTabIdRef = useRef<string | null>(activeTabId);
  const focusedPaneRef = useRef<"left" | "right">(focusedPane);
  const splitStateRef = useRef({ splitActive, splitTabId, splitRatio });
  const didBootstrapRef = useRef(false);
  const sessionRestoredRef = useRef(false);
  const updatingExitRef = useRef(false);
  const workspaceRef = useRef<HTMLElement>(null);
  const draggingSplitRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;
  focusedPaneRef.current = focusedPane;
  splitStateRef.current = { splitActive, splitTabId, splitRatio };

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  useEffect(() => {
    applyAppearanceToDom(appearance);
    saveAppearance(appearance);
  }, [appearance]);

  // Dragging split divider
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingSplitRef.current || !workspaceRef.current) return;
      const rect = workspaceRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitRatio(Math.max(25, Math.min(75, pct)));
    };
    const onUp = () => {
      draggingSplitRef.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const persistWorkspaceSession = useCallback(
    async (opts?: { excludeDirty?: boolean }) => {
      if (!sessionRestoredRef.current) return;
      try {
        const currentTabs = tabsRef.current;
        const records: SessionTabRecord[] = [];
        const keepBlobs: string[] = [];

        for (const t of currentTabs) {
          if (opts?.excludeDirty && t.dirty) continue;

          // Clean saved file on disk: remember path only (no duplicate blob needed)
          if (!t.dirty && t.path) {
            records.push({
              id: t.id,
              title: t.title,
              path: t.path,
              kind: t.kind,
              dirty: false,
            });
            continue;
          }

          // Unsaved or modified document: capture live draft so upgrades & restarts never lose work
          const handle = editorRefs.current.get(t.id);
          const draft = handle?.getSessionDraft ? await handle.getSessionDraft() : null;

          if (draft?.draftHtml !== undefined) {
            records.push({
              id: t.id,
              title: t.title,
              path: t.path,
              kind: t.kind,
              dirty: t.dirty,
              draftHtml: draft.draftHtml,
            });
          } else if (draft?.draftSheets !== undefined) {
            records.push({
              id: t.id,
              title: t.title,
              path: t.path,
              kind: t.kind,
              dirty: t.dirty,
              draftSheets: draft.draftSheets,
            });
          } else if (draft?.draftText !== undefined) {
            records.push({
              id: t.id,
              title: t.title,
              path: t.path,
              kind: t.kind,
              dirty: t.dirty,
              draftText: draft.draftText,
            });
          } else {
            const bytesToSave = draft?.bytes || t.bytes;
            if (bytesToSave && bytesToSave.length > 0 && isTauriEnv()) {
              await saveSessionBlob(t.id, bytesToSave);
              keepBlobs.push(t.id);
              records.push({
                id: t.id,
                title: t.title,
                path: t.path,
                kind: t.kind,
                dirty: t.dirty,
                blobId: t.id,
              });
            } else if (t.path) {
              records.push({
                id: t.id,
                title: t.title,
                path: t.path,
                kind: t.kind,
                dirty: t.dirty,
              });
            }
          }
        }

        const { splitActive: sa, splitTabId: stId, splitRatio: sr } = splitStateRef.current;
        const validIds = new Set(records.map((r) => r.id));
        await saveSessionManifest({
          version: 1,
          savedAt: Date.now(),
          activeTabId:
            activeTabIdRef.current && validIds.has(activeTabIdRef.current)
              ? activeTabIdRef.current
              : records[0]?.id || null,
          splitActive: sa && Boolean(stId && validIds.has(stId)),
          splitTabId: stId && validIds.has(stId) ? stId : null,
          splitRatio: sr,
          tabs: records,
        });
        await pruneSessionBlobs(keepBlobs);
      } catch {
        // Never disrupt user workflow on background session checkpoint failure
      }
    },
    []
  );

  // Auto-save session shortly after tab/layout changes + periodically while drafts are dirty
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    const t = window.setTimeout(() => {
      persistWorkspaceSession();
    }, 3000);
    return () => window.clearTimeout(t);
  }, [tabs, activeTabId, splitActive, splitTabId, splitRatio, persistWorkspaceSession]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (sessionRestoredRef.current && tabsRef.current.some((t) => t.dirty)) {
        persistWorkspaceSession();
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [persistWorkspaceSession]);

  // Intercept window close when there are unsaved changes
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    subscribeWindowCloseRequested(() => {
      if (updatingExitRef.current) return false;
      const hasDirty = tabsRef.current.some((t) => t.dirty);
      if (hasDirty) {
        setPendingAppExit(true);
        return true; // prevent immediate close
      }
      // Clean exit: remember open saved tabs for next launch
      persistWorkspaceSession();
      return false;
    }).then((fn) => {
      unlisten = fn;
    });

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (updatingExitRef.current) return;
      if (tabsRef.current.some((t) => t.dirty)) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      unlisten?.();
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [persistWorkspaceSession]);

  const placeTabInWorkspace = useCallback((newTab: DocumentTab) => {
    const { splitActive: sa, splitTabId: stId } = splitStateRef.current;
    const pane = focusedPaneRef.current;
    const curActive = activeTabIdRef.current;
    setTabs((prev) => [...prev, newTab]);
    if (sa && (pane === "right" || !stId) && curActive) {
      setSplitTabId(newTab.id);
      setFocusedPane("right");
    } else {
      setActiveTabId(newTab.id);
      setFocusedPane("left");
    }
  }, []);

  const openPickedFile = useCallback(
    (name: string, path: string | null, bytes: Uint8Array) => {
      const kind = detectDocKind(name);
      if (!kind) {
        notify(`Unsupported file type: ${name}`);
        return;
      }

      if (path) {
        const existing = tabsRef.current.find((t) => t.path === path);
        if (existing) {
          const { splitActive: sa, splitTabId: stId } = splitStateRef.current;
          if (sa && existing.id === stId) {
            setFocusedPane("right");
          } else {
            setActiveTabId(existing.id);
            setFocusedPane("left");
          }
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
      placeTabInWorkspace(newTab);
    },
    [notify, placeTabInWorkspace]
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

  const openPathsRef = useRef(openPaths);
  openPathsRef.current = openPaths;

  // Restore previous session & open startup CLI files STRICTLY ONCE on initial app launch
  useEffect(() => {
    if (didBootstrapRef.current) return;
    didBootstrapRef.current = true;

    const bootstrap = async () => {
      try {
        const manifest = await loadSessionManifest();
        if (manifest && manifest.tabs.length > 0) {
          const restored: DocumentTab[] = [];
          for (const rec of manifest.tabs) {
            try {
              if (rec.blobId) {
                const bytes = await readSessionBlob(rec.blobId);
                if (bytes && bytes.length > 0) {
                  restored.push({
                    id: rec.id,
                    title: rec.title,
                    path: rec.path,
                    kind: rec.kind,
                    bytes,
                    dirty: rec.dirty,
                  });
                }
              } else if (rec.draftHtml !== undefined) {
                restored.push({
                  id: rec.id,
                  title: rec.title,
                  path: rec.path,
                  kind: rec.kind,
                  bytes: new Uint8Array(),
                  dirty: rec.dirty,
                  initialHtml: rec.draftHtml,
                });
              } else if (rec.draftSheets !== undefined) {
                restored.push({
                  id: rec.id,
                  title: rec.title,
                  path: rec.path,
                  kind: rec.kind,
                  bytes: new Uint8Array(),
                  dirty: rec.dirty,
                  initialSheets: rec.draftSheets,
                });
              } else if (rec.draftText !== undefined) {
                restored.push({
                  id: rec.id,
                  title: rec.title,
                  path: rec.path,
                  kind: rec.kind,
                  bytes: new Uint8Array(),
                  dirty: rec.dirty,
                  initialText: rec.draftText,
                });
              } else if (rec.path && isTauriEnv()) {
                const bytes = await readFileBytes(rec.path);
                restored.push({
                  id: rec.id,
                  title: rec.title,
                  path: rec.path,
                  kind: rec.kind,
                  bytes,
                  dirty: false,
                });
              }
            } catch {
              // Skip files that were moved or deleted externally
            }
          }

          if (restored.length > 0) {
            const restoredIds = new Set(restored.map((t) => t.id));
            setTabs(restored);
            const nextActive =
              manifest.activeTabId && restoredIds.has(manifest.activeTabId)
                ? manifest.activeTabId
                : restored[0].id;
            setActiveTabId(nextActive);
            if (
              manifest.splitActive &&
              manifest.splitTabId &&
              restoredIds.has(manifest.splitTabId) &&
              manifest.splitTabId !== nextActive
            ) {
              setSplitActive(true);
              setSplitTabId(manifest.splitTabId);
              setSplitRatio(Math.max(25, Math.min(75, manifest.splitRatio || 50)));
            }
            const draftCount = restored.filter((t) => t.dirty).length;
            notify(
              draftCount > 0
                ? `Restored ${restored.length} tab(s) including ${draftCount} unsaved draft(s)`
                : `Restored ${restored.length} open tab(s) from your last session`
            );
          }
        }
      } finally {
        sessionRestoredRef.current = true;
      }

      const startupFiles = await getStartupFiles();
      if (startupFiles.length > 0) {
        await openPathsRef.current(startupFiles);
      }
    };
    bootstrap();
  }, [notify]);

  // Native Tauri drag-drop listener (subscribed once on mount)
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    subscribeFileDrop(
      (paths) => openPathsRef.current(paths),
      (hover) => setIsDragging(hover)
    ).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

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
      // Save all open tabs, unsaved drafts, and split layout to AppData BEFORE updating
      await persistWorkspaceSession();
      updatingExitRef.current = true;
      await downloadAndInstallUpdate(installerUrl);
    } catch (err) {
      updatingExitRef.current = false;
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
    placeTabInWorkspace({
      id: tabUid(),
      title: "Untitled.pdf",
      path: null,
      kind: "pdf",
      bytes,
      dirty: true,
    });
  }, [placeTabInWorkspace]);

  const handleNewWordDoc = useCallback(() => {
    placeTabInWorkspace({
      id: tabUid(),
      title: "Untitled.docx",
      path: null,
      kind: "docx",
      bytes: new Uint8Array(),
      dirty: true,
      initialHtml: "<h1>Untitled Document</h1><p>Start writing here...</p>",
    });
  }, [placeTabInWorkspace]);

  const handleNewSpreadsheet = useCallback(() => {
    const rows = padSheetRows([
      ["Item", "Qty", "Unit Price", "Total"],
      ["Office Supplies", "4", "24.50", "=B2*C2"],
      ["Printer Paper", "6", "12.00", "=B3*C3"],
      ["Subtotal", "", "", "=SUM(D2:D3)"],
    ]);
    placeTabInWorkspace({
      id: tabUid(),
      title: "Untitled.xlsx",
      path: null,
      kind: "xlsx",
      bytes: new Uint8Array(),
      dirty: true,
      initialSheets: [
        {
          name: "Sheet1",
          rows,
          colWidths: padColWidths([180, 72, 110, 120], rows[0].length),
          styles: {
            "1:2": { numFormat: "currency" },
            "1:3": { numFormat: "currency" },
            "2:2": { numFormat: "currency" },
            "2:3": { numFormat: "currency" },
            "3:0": { bold: true },
            "3:3": { bold: true, numFormat: "currency" },
          },
          freezeHeader: true,
        },
      ],
    });
  }, [placeTabInWorkspace]);

  const handleNewTextDoc = useCallback(() => {
    placeTabInWorkspace({
      id: tabUid(),
      title: "Notes.md",
      path: null,
      kind: "text",
      bytes: new Uint8Array(),
      dirty: true,
      initialText:
        "# Quick Notes\n\n- [ ] Review attached PDF\n- [ ] Update budget sheet\n\n## Summary\nWrite plain text, Markdown notes, or open `.txt`, `.md`, `.rtf`, `.json`, and `.log` files directly in SnappyPDF.\n",
    });
  }, [placeTabInWorkspace]);

  const openGeneratedPdfTab = useCallback(
    (title: string, bytes: Uint8Array) => {
      placeTabInWorkspace({
        id: tabUid(),
        title,
        path: null,
        kind: "pdf",
        bytes,
        dirty: true,
      });
    },
    [placeTabInWorkspace]
  );

  const openGeneratedWordTab = useCallback(
    (title: string, initialHtml: string) => {
      placeTabInWorkspace({
        id: tabUid(),
        title,
        path: null,
        kind: "docx",
        bytes: new Uint8Array(),
        dirty: true,
        initialHtml,
      });
    },
    [placeTabInWorkspace]
  );

  const openGeneratedExcelTab = useCallback(
    (title: string, initialSheets: SheetData[]) => {
      placeTabInWorkspace({
        id: tabUid(),
        title,
        path: null,
        kind: "xlsx",
        bytes: new Uint8Array(),
        dirty: true,
        initialSheets,
      });
    },
    [placeTabInWorkspace]
  );

  const forceCloseTab = useCallback((id: string) => {
    const prev = tabsRef.current;
    const idx = prev.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const next = prev.filter((t) => t.id !== id);
    const curActive = activeTabIdRef.current;
    const { splitTabId: curSplit } = splitStateRef.current;

    setTabs(next);
    editorRefs.current.delete(id);

    if (next.length === 0) {
      setActiveTabId(null);
      setSplitActive(false);
      setSplitTabId(null);
      setFocusedPane("left");
      return;
    }

    if (curActive === id) {
      const fallback =
        next.find((t) => t.id !== curSplit) ||
        next[Math.max(0, idx - 1)] ||
        next[0] ||
        null;
      setActiveTabId(fallback ? fallback.id : null);
      if (fallback && fallback.id === curSplit) {
        setSplitTabId(null);
        setSplitActive(false);
        setFocusedPane("left");
      }
    } else if (curSplit === id) {
      const another = next.find((t) => t.id !== curActive) || null;
      setSplitTabId(another ? another.id : null);
      if (!another) setSplitActive(false);
      setFocusedPane("left");
    }
  }, []);

  const requestCloseTab = useCallback(
    (id: string) => {
      const target = tabsRef.current.find((t) => t.id === id);
      if (target?.dirty) {
        setPendingCloseTabId(id);
        return;
      }
      forceCloseTab(id);
    },
    [forceCloseTab]
  );

  const handleToggleSplitView = () => {
    if (splitActive) {
      setSplitActive(false);
      setSplitTabId(null);
      setFocusedPane("left");
      return;
    }
    if (!activeTabId) return;
    const other = tabs.find((t) => t.id !== activeTabId) || null;
    setSplitActive(true);
    setSplitTabId(other ? other.id : null);
    setFocusedPane(other ? "right" : "left");
  };

  const handleSwapPanes = () => {
    if (!splitActive || !activeTabId || !splitTabId) return;
    const prevLeft = activeTabId;
    setActiveTabId(splitTabId);
    setSplitTabId(prevLeft);
  };

  const handleSelectTabFromStrip = (tabId: string) => {
    if (!splitActive) {
      setActiveTabId(tabId);
      setFocusedPane("left");
      return;
    }
    if (tabId === activeTabId) {
      setFocusedPane("left");
      return;
    }
    if (tabId === splitTabId) {
      setFocusedPane("right");
      return;
    }
    if (focusedPane === "right") {
      setSplitTabId(tabId);
    } else {
      setActiveTabId(tabId);
    }
  };

  const focusedTabId =
    splitActive && focusedPane === "right" && splitTabId ? splitTabId : activeTabId;
  const focusedEditor = focusedTabId ? editorRefs.current.get(focusedTabId) : null;
  const focusedTab = tabs.find((t) => t.id === focusedTabId) || null;
  const activeTab = tabs.find((t) => t.id === activeTabId) || null;

  // Global keyboard shortcuts target the currently focused pane
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl) return;
      const k = e.key.toLowerCase();
      if (k === "k") {
        e.preventDefault();
        setShowCommandPalette((s) => !s);
      } else if (e.key === "\\") {
        e.preventDefault();
        setZenMode((z) => !z);
      } else if (k === "o") {
        e.preventDefault();
        handleBrowseOpen();
      } else if (k === "s") {
        e.preventDefault();
        focusedEditor?.save(e.shiftKey);
      } else if (k === "p") {
        e.preventDefault();
        focusedEditor?.print();
      } else if (
        k === "f" &&
        focusedTab &&
        (focusedTab.kind === "pdf" ||
          focusedTab.kind === "docx" ||
          focusedTab.kind === "xlsx" ||
          focusedTab.kind === "pptx" ||
          focusedTab.kind === "text")
      ) {
        e.preventDefault();
        focusedEditor?.toggleSearch?.();
      } else if (
        k === "b" &&
        (focusedTab?.kind === "pdf" || focusedTab?.kind === "tiff" || focusedTab?.kind === "pptx")
      ) {
        e.preventDefault();
        focusedEditor?.toggleSidebar?.();
      } else if (k === "w" && focusedTabId) {
        e.preventDefault();
        requestCloseTab(focusedTabId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleBrowseOpen, focusedEditor, focusedTab, focusedTabId, requestCloseTab]);

  // Browser HTML5 drag-drop fallback
  const handleHtmlDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    for (const f of files) {
      const buf = new Uint8Array(await f.arrayBuffer());
      openPickedFile(f.name, null, buf);
    }
  };

  // Unsaved-changes modal handlers
  const pendingCloseTab = pendingCloseTabId
    ? tabs.find((t) => t.id === pendingCloseTabId) || null
    : null;
  const dirtyTabs = tabs.filter((t) => t.dirty);

  const handleSaveAndCloseTab = async () => {
    if (!pendingCloseTabId) return;
    setSavingBeforeClose(true);
    try {
      await editorRefs.current.get(pendingCloseTabId)?.save(false);
      // Give React one tick to flush dirty:false if save succeeded
      await new Promise((r) => setTimeout(r, 40));
      const stillDirty = tabsRef.current.find((t) => t.id === pendingCloseTabId)?.dirty;
      if (!stillDirty) {
        forceCloseTab(pendingCloseTabId);
        setPendingCloseTabId(null);
      }
    } finally {
      setSavingBeforeClose(false);
    }
  };

  const handleSaveAllAndExit = async () => {
    setSavingBeforeClose(true);
    try {
      for (const t of tabsRef.current.filter((x) => x.dirty)) {
        await editorRefs.current.get(t.id)?.save(false);
      }
      await new Promise((r) => setTimeout(r, 50));
      const remainingDirty = tabsRef.current.some((x) => x.dirty);
      if (!remainingDirty) {
        await persistWorkspaceSession();
        updatingExitRef.current = true;
        setPendingAppExit(false);
        await forceCloseWindow();
      }
    } finally {
      setSavingBeforeClose(false);
    }
  };

  const renderPaneHeader = (pane: "left" | "right", tabId: string | null) => {
    const isFocused = focusedPane === pane;
    return (
      <div
        className={`split-pane-header ${isFocused ? "focused" : ""}`}
        onMouseDown={() => setFocusedPane(pane)}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
          <span
            className="split-pane-dot"
            style={{ background: isFocused ? "var(--accent)" : "var(--border-strong)" }}
          />
          <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-muted)" }}>
            {pane === "left" ? "Left" : "Right"}
          </span>
          <select
            className="subbar-select"
            style={{ height: 22, fontSize: 11.5, maxWidth: 220 }}
            value={tabId || ""}
            onChange={(e) => {
              const val = e.target.value || null;
              if (pane === "left") {
                if (val && val === splitTabId) {
                  handleSwapPanes();
                } else if (val) {
                  setActiveTabId(val);
                }
              } else {
                if (val && val === activeTabId) {
                  handleSwapPanes();
                } else {
                  setSplitTabId(val);
                }
              }
              setFocusedPane(pane);
            }}
          >
            {!tabId && <option value="">Choose tab...</option>}
            {tabs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} {t.dirty ? "•" : ""}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
          {pane === "right" && activeTabId && splitTabId && (
            <button
              className="mini-icon-btn"
              onClick={handleSwapPanes}
              title="Swap Left & Right Panes"
            >
              <ArrowLeftRight size={13} />
            </button>
          )}
          {pane === "right" && (
            <button
              className="mini-icon-btn"
              onClick={() => {
                setSplitActive(false);
                setSplitTabId(null);
                setFocusedPane("left");
              }}
              title="Close Split View"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className={`app-shell ${zenMode ? "zen-mode" : ""}`}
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
          onClick={() => {
            setActiveTabId(null);
            setSplitActive(false);
          }}
          title="Home / Quick Start"
        >
          <span className="brand-badge">S</span>
          <span>SnappyPDF</span>
        </button>

        <div className="tabs-strip">
          {tabs.map((tab) => {
            const isLeft = tab.id === activeTabId;
            const isRight = splitActive && tab.id === splitTabId;
            const isFocused = tab.id === focusedTabId;
            return (
              <div
                key={tab.id}
                className={`doc-tab ${isFocused ? "active" : isLeft || isRight ? "split-visible" : ""}`}
                onClick={() => handleSelectTabFromStrip(tab.id)}
                title={tab.path || tab.title}
              >
                <span className={`tab-kind-pill ${tab.kind}`}>{tab.kind}</span>
                <span className="tab-title">{tab.title}</span>
                {splitActive && isLeft && <span className="split-badge">L</span>}
                {splitActive && isRight && <span className="split-badge">R</span>}
                {tab.dirty && <span className="tab-dirty-dot" title="Unsaved changes" />}
                <button
                  className="tab-close"
                  title="Close Tab (Ctrl+W)"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestCloseTab(tab.id);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
          <button
            className="mini-icon-btn"
            style={{ width: 28, height: 28, flexShrink: 0 }}
            onClick={() => {
              setActiveTabId(null);
              setSplitActive(false);
            }}
            title="New Tab / Home"
          >
            <Plus size={15} />
          </button>
        </div>

        <div className="topbar-actions">
          <button className="icon-btn" onClick={handleBrowseOpen} title="Open File (Ctrl+O)">
            <FolderOpen size={15} /> Open
          </button>
          <button
            className="icon-btn"
            onClick={() => setShowScanModal(true)}
            title="Scan Document directly from Windows Scanner (WIA) to Searchable PDF"
          >
            <ScanLine size={15} /> Scan
          </button>
          <button
            className="icon-btn"
            onClick={() => setShowBatchModal(true)}
            title="Batch Convert & Combine Folder/Files to PDF"
          >
            <Layers size={15} /> Batch
          </button>

          {activeTab && (
            <>
              <button
                className={`icon-btn ${splitActive ? "active" : ""}`}
                onClick={handleToggleSplitView}
                title="Side-by-Side Split View (view two documents at once)"
              >
                <Columns2 size={15} /> Split
              </button>
              <button
                className="icon-btn"
                onClick={() => focusedEditor?.save(false)}
                title="Save Focused Document (Ctrl+S) • Shift+Ctrl+S for Save As"
              >
                <Save size={15} /> Save
              </button>
              <button
                className="icon-btn"
                onClick={() => focusedEditor?.exportPdf()}
                title={focusedTab?.kind === "pdf" ? "Save As PDF" : "Convert to PDF"}
              >
                <FileOutput size={15} /> {focusedTab?.kind === "pdf" ? "Save As" : "PDF"}
              </button>
              <button
                className="icon-btn"
                onClick={() => focusedEditor?.print()}
                title="Print (Ctrl+P)"
              >
                <Printer size={15} />
              </button>
            </>
          )}

          <div className="divider-v" />
          <button
            className="icon-btn"
            onClick={() => setShowCommandPalette(true)}
            title="Quick Command Bar (Ctrl+K)"
          >
            <Search size={14} />
          </button>
          <button
            className={`icon-btn ${showAppearanceModal ? "active" : ""}`}
            onClick={() => setShowAppearanceModal(true)}
            title="Appearance & Palette Studio (4 Styles, 8 Palettes, Custom Colors)"
          >
            <Palette size={15} />
          </button>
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
            onClick={() =>
              setAppearance((prev) => ({
                ...prev,
                mode: prev.mode === "light" ? "dark" : "light",
              }))
            }
            title="Toggle Light / Dark Theme"
          >
            {appearance.mode === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main ref={workspaceRef} className="workspace-body">
        {!activeTab && (
          <HomeScreen
            recentFiles={recentFiles}
            isDragging={isDragging}
            onOpenFiles={handleBrowseOpen}
            onNewBlankPdf={handleNewBlankPdf}
            onNewWordDoc={handleNewWordDoc}
            onNewSpreadsheet={handleNewSpreadsheet}
            onNewTextDoc={handleNewTextDoc}
            onOpenBatch={() => setShowBatchModal(true)}
            onOpenScan={() => setShowScanModal(true)}
            onOpenCommandPalette={() => setShowCommandPalette(true)}
            onOpenAppearance={() => setShowAppearanceModal(true)}
            onOpenRecent={(f) => openPaths([f.path])}
            onClearRecent={() => {
              clearRecentFiles();
              setRecentFiles([]);
            }}
          />
        )}

        {/* Keep open tabs mounted so switching tabs or toggling Split View is instant with zero reload! */}
        {tabs.map((tab) => {
          const isLeft = tab.id === activeTabId;
          const isRight = splitActive && activeTab !== null && tab.id === splitTabId && tab.id !== activeTabId;
          const visible = isLeft || isRight;

          const paneStyle: React.CSSProperties = !visible
            ? { display: "none" }
            : splitActive && activeTab
            ? isLeft
              ? {
                  display: "flex",
                  flexDirection: "column",
                  flex: `0 0 ${splitRatio}%`,
                  order: 1,
                  minWidth: 0,
                  minHeight: 0,
                }
              : {
                  display: "flex",
                  flexDirection: "column",
                  flex: "1 1 0",
                  order: 3,
                  minWidth: 0,
                  minHeight: 0,
                }
            : {
                display: "flex",
                flexDirection: "column",
                flex: 1,
                minWidth: 0,
                minHeight: 0,
              };

          const commonProps = {
            tab,
            isFocused: tab.id === focusedTabId,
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
              style={paneStyle}
              onMouseDown={() => {
                if (splitActive) {
                  setFocusedPane(isRight ? "right" : "left");
                }
              }}
            >
              {splitActive && visible && renderPaneHeader(isRight ? "right" : "left", tab.id)}
              <div style={{ display: "flex", flex: 1, minWidth: 0, minHeight: 0 }}>
                {tab.kind === "pdf" && (
                  <PdfEditor
                    ref={(el) => {
                      editorRefs.current.set(tab.id, el);
                    }}
                    onOpenNewWordTab={openGeneratedWordTab}
                    onOpenNewExcelTab={openGeneratedExcelTab}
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
                {tab.kind === "text" && (
                  <TextEditor
                    ref={(el) => {
                      editorRefs.current.set(tab.id, el);
                    }}
                    {...commonProps}
                  />
                )}
                {tab.kind === "pptx" && (
                  <PowerPointViewer
                    ref={(el) => {
                      editorRefs.current.set(tab.id, el);
                    }}
                    {...commonProps}
                  />
                )}
              </div>
            </div>
          );
        })}

        {/* Draggable Split Resizer */}
        {splitActive && activeTab && (
          <div
            className="split-resizer"
            style={{ order: 2 }}
            onMouseDown={(e) => {
              e.preventDefault();
              draggingSplitRef.current = true;
            }}
            onDoubleClick={() => setSplitRatio(50)}
            title="Drag to resize panes • Double-click to reset 50/50"
          />
        )}

        {/* Right Pane Picker when Split View is open with no second tab selected yet */}
        {splitActive && activeTab && (!splitTabId || splitTabId === activeTabId) && (
          <div
            className="split-empty-pane"
            style={{ order: 3, flex: "1 1 0", display: "flex", flexDirection: "column", minWidth: 0 }}
            onMouseDown={() => setFocusedPane("right")}
          >
            {renderPaneHeader("right", null)}
            <div className="split-empty-body">
              <Columns2 size={28} color="var(--accent)" />
              <div style={{ fontSize: 15, fontWeight: 700 }}>Open a second document side-by-side</div>
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)", maxWidth: 320, textAlign: "center" }}>
                Compare two PDFs, view an invoice while editing a spreadsheet, or take notes right beside your document.
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center", marginTop: 6 }}>
                <button
                  className="icon-btn primary"
                  onClick={() => {
                    setFocusedPane("right");
                    handleBrowseOpen();
                  }}
                >
                  <FolderOpen size={14} /> Open File Here
                </button>
                <button
                  className="icon-btn"
                  onClick={() => {
                    setFocusedPane("right");
                    handleNewWordDoc();
                  }}
                >
                  <FileText size={14} /> New Word
                </button>
                <button
                  className="icon-btn"
                  onClick={() => {
                    setFocusedPane("right");
                    handleNewSpreadsheet();
                  }}
                >
                  <FileSpreadsheet size={14} /> New Sheet
                </button>
                <button
                  className="icon-btn"
                  onClick={() => {
                    setFocusedPane("right");
                    handleNewTextDoc();
                  }}
                >
                  <FileCode2 size={14} /> New Note
                </button>
              </div>
            </div>
          </div>
        )}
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

      {showScanModal && (
        <ScanModal
          onClose={() => setShowScanModal(false)}
          onOpenScannedPdf={openGeneratedPdfTab}
          onNotify={notify}
        />
      )}

      {showAppearanceModal && (
        <AppearanceModal
          config={appearance}
          zenMode={zenMode}
          onChange={setAppearance}
          onToggleZen={() => setZenMode((z) => !z)}
          onClose={() => setShowAppearanceModal(false)}
        />
      )}

      {showCommandPalette && (
        <CommandPaletteModal
          tabs={tabs}
          recentFiles={recentFiles}
          hasActiveTab={Boolean(activeTab)}
          splitActive={splitActive}
          zenMode={zenMode}
          appearance={appearance}
          onSelectTab={handleSelectTabFromStrip}
          onOpenRecent={(f) => openPaths([f.path])}
          onBrowseOpen={handleBrowseOpen}
          onOpenScan={() => setShowScanModal(true)}
          onOpenBatch={() => setShowBatchModal(true)}
          onNewPdf={handleNewBlankPdf}
          onNewWord={handleNewWordDoc}
          onNewExcel={handleNewSpreadsheet}
          onNewText={handleNewTextDoc}
          onSave={() => focusedEditor?.save(false)}
          onExportPdf={() => focusedEditor?.exportPdf()}
          onPrint={() => focusedEditor?.print()}
          onToggleSplit={handleToggleSplitView}
          onToggleZen={() => setZenMode((z) => !z)}
          onOpenAppearance={() => setShowAppearanceModal(true)}
          onUpdateAppearance={setAppearance}
          onCheckUpdates={() => {
            setShowUpdateModal(true);
            runUpdateCheck(false);
          }}
          onClose={() => setShowCommandPalette(false)}
        />
      )}

      {zenMode && (
        <button
          className="zen-exit-pill"
          onClick={() => setZenMode(false)}
          title="Exit Zen Focus Mode (Ctrl+\)"
        >
          <Minimize2 size={13} /> Exit Zen (Ctrl+\)
        </button>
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

      {pendingCloseTab && (
        <ConfirmModal
          title="Save changes before closing?"
          message={`"${pendingCloseTab.title}" has unsaved changes. If you close without saving, your edits will be lost.`}
          saveLabel="Save & Close"
          discardLabel="Discard"
          busy={savingBeforeClose}
          onSave={handleSaveAndCloseTab}
          onDiscard={() => {
            forceCloseTab(pendingCloseTab.id);
            setPendingCloseTabId(null);
          }}
          onCancel={() => setPendingCloseTabId(null)}
        />
      )}

      {pendingAppExit && (
        <ConfirmModal
          title="Unsaved documents"
          message={`You have ${dirtyTabs.length} unsaved document(s). Save before exiting SnappyPDF?`}
          fileList={dirtyTabs.map((t) => t.title)}
          saveLabel="Save All & Exit"
          discardLabel="Discard & Exit"
          busy={savingBeforeClose}
          onSave={handleSaveAllAndExit}
          onDiscard={async () => {
            await persistWorkspaceSession({ excludeDirty: true });
            updatingExitRef.current = true;
            setPendingAppExit(false);
            await forceCloseWindow();
          }}
          onCancel={() => setPendingAppExit(false)}
        />
      )}

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
}
