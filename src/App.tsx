import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownCircle,
  ArrowLeftRight,
  Columns2,
  FileCode2,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  FolderSearch,
  HelpCircle,
  Info,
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
import { DropInsertPosition, EditorHandle, JumpToTargetSpec, PendingDropItem } from "./types/editor";
import { HomeScreen } from "./components/HomeScreen";
import { ConfirmModal } from "./components/ConfirmModal";
import { TabPane } from "./components/TabPane";
import {
  loadDropAutoMerge,
  loadDropInsertPosition,
  naturalSortByName,
  saveDropAutoMerge,
  saveDropInsertPosition,
} from "./utils/dropPrefs";
import type { CustomSavedTemplate } from "./utils/templatesAndAutofill";
import type { WordHeaderFooterConfig } from "./utils/docxIO";
import { bytesToBase64 } from "./utils/binaryUtils";
import { padColWidths, padSheetRows } from "./utils/sheetCore";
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
  resolveThemeMode,
  saveAppearance,
} from "./utils/themeEngine";
import {
  loadAutoUpdateChecksEnabled,
  saveAutoUpdateChecksEnabled,
} from "./utils/diagnostics";
import {
  ExplorerActionPayload,
  applyWebviewZoom,
  checkGithubUpdate,
  clearRecentFiles,
  detectDocKind,
  downloadAndInstallUpdate,
  forceCloseWindow,
  getFileNameFromPath,
  getStartupAction,
  getStartupFiles,
  isTauriEnv,
  loadRecentFiles,
  openExternalUrl,
  pickOpenFiles,
  readFileBytes,
  recordRecentFile,
  subscribeExplorerAction,
  subscribeFileDrop,
  subscribeWindowCloseRequested,
  syncNativeWindowTheme,
} from "./utils/tauriBridge";

const BatchModal = lazy(() =>
  import("./components/BatchModal").then((m) => ({ default: m.BatchModal }))
);
const ScanModal = lazy(() =>
  import("./components/ScanModal").then((m) => ({ default: m.ScanModal }))
);
const UpdateModal = lazy(() =>
  import("./components/UpdateModal").then((m) => ({ default: m.UpdateModal }))
);
const DropMergeModal = lazy(() =>
  import("./components/DropMergeModal").then((m) => ({ default: m.DropMergeModal }))
);
const AppearanceModal = lazy(() =>
  import("./components/AppearanceModal").then((m) => ({ default: m.AppearanceModal }))
);
const CommandPaletteModal = lazy(() =>
  import("./components/CommandPaletteModal").then((m) => ({ default: m.CommandPaletteModal }))
);
const HelpGuideModal = lazy(() =>
  import("./components/HelpGuideModal").then((m) => ({ default: m.HelpGuideModal }))
);
const AboutDiagnosticsModal = lazy(() =>
  import("./components/AboutDiagnosticsModal").then((m) => ({
    default: m.AboutDiagnosticsModal,
  }))
);
const ComparePdfModal = lazy(() =>
  import("./components/ComparePdfModal").then((m) => ({ default: m.ComparePdfModal }))
);
const TemplatesAutoFillModal = lazy(() =>
  import("./components/TemplatesAutoFillModal").then((m) => ({ default: m.TemplatesAutoFillModal }))
);
const MailMergeModal = lazy(() =>
  import("./components/MailMergeModal").then((m) => ({ default: m.MailMergeModal }))
);
const SnippetsModal = lazy(() =>
  import("./components/SnippetsModal").then((m) => ({ default: m.SnippetsModal }))
);
const PrintQueueModal = lazy(() =>
  import("./components/PrintQueueModal").then((m) => ({ default: m.PrintQueueModal }))
);
const OfficePackModal = lazy(() =>
  import("./components/OfficePackModal").then((m) => ({ default: m.OfficePackModal }))
);
const FolderSearchModal = lazy(() =>
  import("./components/FolderSearchModal").then((m) => ({ default: m.FolderSearchModal }))
);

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
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState<boolean>(() =>
    loadAutoUpdateChecksEnabled()
  );
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [templatesModalTab, setTemplatesModalTab] = useState<"templates" | "autofill" | null>(null);
  const [mailMergeCtx, setMailMergeCtx] = useState<{
    html?: string;
    title?: string;
    headerFooter?: WordHeaderFooterConfig;
  } | null>(null);
  const [showSnippetsModal, setShowSnippetsModal] = useState(false);
  const [showPrintQueue, setShowPrintQueue] = useState(false);
  const [showOfficePackModal, setShowOfficePackModal] = useState(false);
  const [showFolderSearchModal, setShowFolderSearchModal] = useState(false);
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

  // Drag-and-drop merge into open PDF states
  const [dropMergeAuto, setDropMergeAuto] = useState<boolean>(() => loadDropAutoMerge());
  const [dropInsertPos, setDropInsertPos] = useState<DropInsertPosition>(() =>
    loadDropInsertPosition()
  );
  const [pendingDrop, setPendingDrop] = useState<{
    targetTabId: string;
    targetTitle: string;
    items: PendingDropItem[];
  } | null>(null);
  const [mergingDrop, setMergingDrop] = useState(false);
  const [mergeDropProgress, setMergeDropProgress] = useState("");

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
  const splitDragRafRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const editVersionMapRef = useRef<Map<string, number>>(new Map());
  const persistedVersionMapRef = useRef<Map<string, number>>(new Map());
  const persistedRecordMapRef = useRef<Map<string, SessionTabRecord>>(new Map());
  const persistPromiseRef = useRef<Promise<void> | null>(null);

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
    void syncNativeWindowTheme(appearance.mode);
    void applyWebviewZoom(appearance.uiScale);

    if (appearance.mode !== "system" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onSchemeChange = () => applyAppearanceToDom(appearance);
    mq.addEventListener?.("change", onSchemeChange);
    return () => mq.removeEventListener?.("change", onSchemeChange);
  }, [appearance]);

  // Dragging split divider (rAF-throttled to avoid 60fps workspace re-renders)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingSplitRef.current || !workspaceRef.current) return;
      const clientX = e.clientX;
      if (splitDragRafRef.current !== null) return;
      splitDragRafRef.current = window.requestAnimationFrame(() => {
        splitDragRafRef.current = null;
        if (!workspaceRef.current) return;
        const rect = workspaceRef.current.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = ((clientX - rect.left) / rect.width) * 100;
        setSplitRatio(Math.max(25, Math.min(75, pct)));
      });
    };
    const onUp = () => {
      draggingSplitRef.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (splitDragRafRef.current !== null) {
        window.cancelAnimationFrame(splitDragRafRef.current);
        splitDragRafRef.current = null;
      }
    };
  }, []);

  const persistWorkspaceSession = useCallback(
    async (opts?: { excludeDirty?: boolean; forceDrafts?: boolean; layoutOnly?: boolean }) => {
      if (!sessionRestoredRef.current) return;
      if (persistPromiseRef.current) {
        if (!opts?.forceDrafts) return;
        // Wait for any in-flight checkpoint to finish before forcing a final draft flush
        await persistPromiseRef.current.catch(() => {});
      }
      const run = (async () => {
        const currentTabs = tabsRef.current;
        const records: SessionTabRecord[] = [];
        const keepBlobs: string[] = [];

        for (const t of currentTabs) {
          if (opts?.excludeDirty && t.dirty) continue;

          // Clean saved file on disk: remember path only (no duplicate blob needed)
          if (!t.dirty && t.path) {
            const rec: SessionTabRecord = {
              id: t.id,
              title: t.title,
              path: t.path,
              kind: t.kind,
              dirty: false,
            };
            records.push(rec);
            persistedRecordMapRef.current.set(t.id, rec);
            continue;
          }

          const currentVer = editVersionMapRef.current.get(t.id) ?? 0;
          const lastSavedVer = persistedVersionMapRef.current.get(t.id);
          const cachedRec = persistedRecordMapRef.current.get(t.id);

          // Skip expensive PDF/TIFF/Image re-serialization when tab hasn't changed since last checkpoint
          if (
            !opts?.forceDrafts &&
            cachedRec &&
            (opts?.layoutOnly || lastSavedVer === currentVer)
          ) {
            const updatedRec: SessionTabRecord = {
              ...cachedRec,
              title: t.title,
              path: t.path,
              dirty: t.dirty,
            };
            records.push(updatedRec);
            if (updatedRec.blobId) keepBlobs.push(updatedRec.blobId);
            continue;
          }

          // Unsaved or modified document: capture live draft so upgrades & restarts never lose work
          const handle = editorRefs.current.get(t.id);
          const draft = handle?.getSessionDraft ? await handle.getSessionDraft() : null;
          if (draft?.skipCheckpoint) {
            persistedRecordMapRef.current.delete(t.id);
            persistedVersionMapRef.current.delete(t.id);
            continue;
          }

          let rec: SessionTabRecord | null = null;
          if (draft?.draftHtml !== undefined) {
            rec = {
              id: t.id,
              title: t.title,
              path: t.path,
              kind: t.kind,
              dirty: t.dirty,
              draftHtml: draft.draftHtml,
            };
          } else if (draft?.draftSheets !== undefined) {
            rec = {
              id: t.id,
              title: t.title,
              path: t.path,
              kind: t.kind,
              dirty: t.dirty,
              draftSheets: draft.draftSheets,
            };
          } else if (draft?.draftText !== undefined) {
            rec = {
              id: t.id,
              title: t.title,
              path: t.path,
              kind: t.kind,
              dirty: t.dirty,
              draftText: draft.draftText,
            };
          } else {
            const bytesToSave = draft?.bytes || t.bytes;
            if (bytesToSave && bytesToSave.length > 0 && isTauriEnv()) {
              await saveSessionBlob(t.id, bytesToSave);
              keepBlobs.push(t.id);
              rec = {
                id: t.id,
                title: t.title,
                path: t.path,
                kind: t.kind,
                dirty: t.dirty,
                blobId: t.id,
              };
            } else if (t.path) {
              rec = {
                id: t.id,
                title: t.title,
                path: t.path,
                kind: t.kind,
                dirty: t.dirty,
              };
            }
          }

          if (rec) {
            records.push(rec);
            persistedRecordMapRef.current.set(t.id, rec);
            persistedVersionMapRef.current.set(t.id, currentVer);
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
      })();
      persistPromiseRef.current = run;
      try {
        await run;
      } catch {
        // Never disrupt user workflow on background session checkpoint failure
      } finally {
        if (persistPromiseRef.current === run) {
          persistPromiseRef.current = null;
        }
      }
    },
    []
  );

  // Auto-save lightweight layout manifest shortly after tab/split changes (never re-encodes PDFs/TIFFs)
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    const t = window.setTimeout(() => {
      persistWorkspaceSession({ layoutOnly: true });
    }, 2500);
    return () => window.clearTimeout(t);
  }, [tabs, activeTabId, splitActive, splitTabId, splitRatio, persistWorkspaceSession]);

  // Periodically checkpoint only when a dirty tab has unpersisted edits (0 disk writes when idle)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!sessionRestoredRef.current) return;
      const hasUnpersistedEdits = tabsRef.current.some(
        (t) =>
          t.dirty &&
          (editVersionMapRef.current.get(t.id) ?? 0) !== persistedVersionMapRef.current.get(t.id)
      );
      if (hasUnpersistedEdits) {
        persistWorkspaceSession();
      }
    }, 30000);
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
      // Clean exit: save layout manifest before closing cleanly
      updatingExitRef.current = true;
      persistWorkspaceSession({ layoutOnly: true }).finally(() => {
        forceCloseWindow();
      });
      return true;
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

  const openFileAtLocation = useCallback(
    async (filePath: string, target: JumpToTargetSpec) => {
      let tabId: string | null = null;
      const existing = tabsRef.current.find((t) => t.path === filePath);
      if (existing) {
        tabId = existing.id;
        const { splitActive: sa, splitTabId: stId } = splitStateRef.current;
        if (sa && existing.id === stId) {
          setFocusedPane("right");
        } else {
          setActiveTabId(existing.id);
          setFocusedPane("left");
        }
      } else {
        try {
          const name = getFileNameFromPath(filePath);
          const kind = detectDocKind(name);
          if (!kind) {
            notify(`Unsupported file type: ${name}`);
            return;
          }
          const bytes = await readFileBytes(filePath);
          const id = tabUid();
          setRecentFiles(recordRecentFile(filePath, name, kind));
          placeTabInWorkspace({
            id,
            title: name,
            path: filePath,
            kind,
            bytes,
            dirty: false,
          });
          tabId = id;
        } catch (err) {
          notify(`Could not open ${getFileNameFromPath(filePath)}: ${String(err)}`);
          return;
        }
      }

      if (tabId) {
        const finalId = tabId;
        let tries = 0;
        const tryJump = () => {
          const ed = editorRefs.current.get(finalId);
          if (ed?.jumpToTarget) {
            ed.jumpToTarget(target);
          } else if (tries++ < 25) {
            window.setTimeout(tryJump, 120);
          }
        };
        window.setTimeout(tryJump, 160);
      }
    },
    [notify, placeTabInWorkspace]
  );

  const openPathsRef = useRef(openPaths);
  openPathsRef.current = openPaths;

  const focusedTabId =
    splitActive && focusedPane === "right" && splitTabId ? splitTabId : activeTabId;
  const focusedEditor = focusedTabId ? editorRefs.current.get(focusedTabId) : null;
  const focusedTab = tabs.find((t) => t.id === focusedTabId) || null;
  const activeTab = tabs.find((t) => t.id === activeTabId) || null;

  const focusedTabRef = useRef<DocumentTab | null>(focusedTab);
  focusedTabRef.current = focusedTab;
  const dropMergeAutoRef = useRef(dropMergeAuto);
  dropMergeAutoRef.current = dropMergeAuto;
  const dropInsertPosRef = useRef(dropInsertPos);
  dropInsertPosRef.current = dropInsertPos;
  const pendingDropRef = useRef(pendingDrop);
  pendingDropRef.current = pendingDrop;
  const modalBlockingDropRef = useRef(false);
  modalBlockingDropRef.current =
    showBatchModal ||
    showScanModal ||
    showAppearanceModal ||
    showAboutModal ||
    showHelpModal ||
    showCompareModal ||
    showOfficePackModal ||
    showFolderSearchModal ||
    templatesModalTab !== null;

  const updateDropMergeAuto = useCallback(
    (enabled: boolean, showToast = false) => {
      setDropMergeAuto(enabled);
      saveDropAutoMerge(enabled);
      if (showToast) {
        notify(
          enabled
            ? "Auto-Merge ON: Dropping files onto an open PDF will merge them immediately."
            : "Auto-Merge OFF: Dropping files onto an open PDF will ask before merging."
        );
      }
    },
    [notify]
  );

  const updateDropInsertPos = useCallback((pos: DropInsertPosition) => {
    setDropInsertPos(pos);
    saveDropInsertPosition(pos);
  }, []);

  const mergeDropItemsIntoPdf = useCallback(
    async (
      targetTabId: string,
      targetTitle: string,
      items: PendingDropItem[],
      position: DropInsertPosition,
      printAfter = false,
      packetOpts?: { addBookmarks: boolean; addTocPage: boolean; addPageNumbers: boolean }
    ) => {
      const editor = editorRefs.current.get(targetTabId);
      if (!editor?.appendFiles) {
        notify("Could not access the open PDF editor to merge files.");
        return;
      }
      setMergingDrop(true);
      if (!pendingDropRef.current) {
        notify(`Merging ${items.length} file(s) into ${targetTitle}...`);
      }
      try {
        const loaded: Array<{ name: string; bytes: Uint8Array }> = [];
        const readErrors: string[] = [];
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          setMergeDropProgress(`Preparing ${i + 1} / ${items.length}: ${it.name}...`);
          try {
            const bytes = it.bytes || (it.path ? await readFileBytes(it.path) : null);
            if (!bytes) {
              readErrors.push(it.name);
              continue;
            }
            loaded.push({ name: it.name, bytes });
          } catch {
            readErrors.push(it.name);
          }
        }

        if (loaded.length === 0) {
          notify("Could not read any of the dropped files.");
          setPendingDrop(null);
          return;
        }

        setMergeDropProgress(`Merging ${loaded.length} file(s) into ${targetTitle}...`);
        const res = await editor.appendFiles(
          loaded,
          packetOpts ? { position, ...packetOpts } : position
        );
        const totalFailed = readErrors.length + res.failedFiles.length;
        setPendingDrop(null);

        if (res.addedPages > 0) {
          const skipNote = totalFailed > 0 ? ` (${totalFailed} skipped)` : "";
          if (printAfter) {
            notify(
              `Merged ${res.mergedFiles} file(s) (+${res.addedPages} pages) into ${targetTitle}${skipNote} — opening print dialog...`
            );
            window.setTimeout(() => {
              editorRefs.current.get(targetTabId)?.print();
            }, 650);
          } else {
            notify(
              `Merged ${res.mergedFiles} file(s) (+${res.addedPages} pages) into ${targetTitle}${skipNote} • Ctrl+P to print • Ctrl+Z to undo`
            );
          }
        } else if (totalFailed > 0) {
          notify(`Could not merge dropped file(s) into ${targetTitle}.`);
        }
      } finally {
        setMergingDrop(false);
        setMergeDropProgress("");
      }
    },
    [notify]
  );

  const openDropItemsAsTabs = useCallback(
    async (items: PendingDropItem[]) => {
      for (const it of items) {
        try {
          if (it.bytes) {
            openPickedFile(it.name, it.path, it.bytes);
          } else if (it.path) {
            const bytes = await readFileBytes(it.path);
            openPickedFile(it.name, it.path, bytes);
          }
        } catch (err) {
          notify(`Could not open ${it.name}: ${String(err)}`);
        }
      }
    },
    [openPickedFile, notify]
  );

  const handleIncomingDrop = useCallback(
    async (rawItems: PendingDropItem[], skippedUnsupported: number) => {
      if (rawItems.length === 0) {
        if (skippedUnsupported > 0) {
          notify(`Unsupported file type (${skippedUnsupported} file(s) skipped).`);
        }
        return;
      }

      const sorted = naturalSortByName(rawItems);

      // If the drop-merge dialog is already open, append newly dropped files into the same queue!
      if (pendingDropRef.current) {
        setPendingDrop((prev) => {
          if (!prev) return prev;
          const existingPaths = new Set(prev.items.map((x) => x.path).filter(Boolean));
          const toAdd = sorted.filter((x) => !x.path || !existingPaths.has(x.path));
          return { ...prev, items: [...prev.items, ...toAdd] };
        });
        if (skippedUnsupported > 0) {
          notify(`Added ${sorted.length} file(s) to merge list (${skippedUnsupported} unsupported skipped).`);
        }
        return;
      }

      const currentFocused = focusedTabRef.current;
      if (currentFocused?.kind === "pdf" && !modalBlockingDropRef.current) {
        if (dropMergeAutoRef.current) {
          if (skippedUnsupported > 0) {
            notify(`Merging ${sorted.length} file(s) (${skippedUnsupported} unsupported skipped)...`);
          }
          await mergeDropItemsIntoPdf(
            currentFocused.id,
            currentFocused.title,
            sorted,
            dropInsertPosRef.current,
            false
          );
          return;
        }

        setPendingDrop({
          targetTabId: currentFocused.id,
          targetTitle: currentFocused.title,
          items: sorted,
        });
        if (skippedUnsupported > 0) {
          notify(`Skipped ${skippedUnsupported} unsupported file(s).`);
        }
        return;
      }

      // Not viewing a PDF tab: open all dropped files as separate tabs as usual
      await openDropItemsAsTabs(sorted);
      if (skippedUnsupported > 0) {
        notify(`Skipped ${skippedUnsupported} unsupported file(s).`);
      }
    },
    [mergeDropItemsIntoPdf, openDropItemsAsTabs, notify]
  );

  const handleDroppedPaths = useCallback(
    async (paths: string[]) => {
      const items: PendingDropItem[] = [];
      let skipped = 0;
      for (const p of paths) {
        const name = getFileNameFromPath(p);
        const kind = detectDocKind(name);
        if (!kind) {
          skipped++;
          continue;
        }
        items.push({
          id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name,
          path: p,
          kind,
        });
      }
      await handleIncomingDrop(items, skipped);
    },
    [handleIncomingDrop]
  );

  const handleDroppedPathsRef = useRef(handleDroppedPaths);
  handleDroppedPathsRef.current = handleDroppedPaths;

  const handleExplorerAction = useCallback(
    async (payload: ExplorerActionPayload) => {
      const sorted = naturalSortByName(
        payload.files.map((p) => ({ path: p, name: getFileNameFromPath(p) }))
      );
      if (sorted.length === 0) return;

      if (payload.action === "combine" || payload.action === "combine-print") {
        notify(`Combining ${sorted.length} file(s) from Windows Explorer...`);
        try {
          const [{ PDFDocument }, { convertFileToPdfBytes }] = await Promise.all([
            import("pdf-lib"),
            import("./utils/fileToPdf"),
          ]);
          const combined = await PDFDocument.create();
          let mergedCount = 0;
          for (const item of sorted) {
            const kind = detectDocKind(item.name);
            if (!kind) continue;
            try {
              const rawBytes = await readFileBytes(item.path);
              const pdfBytes = await convertFileToPdfBytes(item.name, kind, rawBytes);
              const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
              const copied = await combined.copyPages(src, src.getPageIndices());
              copied.forEach((p) => combined.addPage(p));
              mergedCount++;
            } catch {
              // Skip unreadable file cleanly
            }
          }
          if (combined.getPageCount() === 0) {
            notify("Could not combine any of the selected files into a PDF.");
            return;
          }
          const outBytes = await combined.save();
          const newId = tabUid();
          const baseName =
            sorted.length === 1
              ? sorted[0].name.replace(/\.[^.]+$/, "") + ".pdf"
              : `Combined_${mergedCount}_Files.pdf`;
          placeTabInWorkspace({
            id: newId,
            title: baseName,
            path: null,
            kind: "pdf",
            bytes: outBytes,
            dirty: true,
          });
          notify(
            `Combined ${mergedCount} file(s) (${combined.getPageCount()} pages) into ${baseName}`
          );
          if (payload.action === "combine-print") {
            let tries = 0;
            const tryPrint = () => {
              const ed = editorRefs.current.get(newId);
              if (ed) {
                ed.print();
              } else if (tries++ < 25) {
                window.setTimeout(tryPrint, 120);
              }
            };
            window.setTimeout(tryPrint, 250);
          }
        } catch (err) {
          notify(`Combine failed: ${String(err)}`);
        }
        return;
      }

      if (payload.action === "convert-pdf") {
        const { convertFileToPdfBytes } = await import("./utils/fileToPdf");
        let converted = 0;
        for (const item of sorted) {
          const kind = detectDocKind(item.name);
          if (!kind) continue;
          try {
            const rawBytes = await readFileBytes(item.path);
            if (kind === "pdf") {
              openPickedFile(item.name, item.path, rawBytes);
              converted++;
            } else {
              const pdfBytes = await convertFileToPdfBytes(item.name, kind, rawBytes);
              const title = item.name.replace(/\.[^.]+$/, "") + ".pdf";
              placeTabInWorkspace({
                id: tabUid(),
                title,
                path: null,
                kind: "pdf",
                bytes: pdfBytes,
                dirty: true,
              });
              converted++;
            }
          } catch (err) {
            notify(`Could not convert ${item.name}: ${String(err)}`);
          }
        }
        if (converted > 0) {
          notify(
            `Converted ${converted} file(s) to PDF — press Ctrl+S to save or Ctrl+P to print.`
          );
        }
        return;
      }

      if (payload.action === "compress-pdf") {
        let firstPdfId: string | null = null;
        for (const item of sorted) {
          const kind = detectDocKind(item.name);
          if (kind !== "pdf") continue;
          try {
            const rawBytes = await readFileBytes(item.path);
            const existing = tabsRef.current.find((t) => t.path === item.path);
            if (existing) {
              setActiveTabId(existing.id);
              setFocusedPane("left");
              if (!firstPdfId) firstPdfId = existing.id;
            } else {
              const id = tabUid();
              setRecentFiles(recordRecentFile(item.path, item.name, "pdf"));
              placeTabInWorkspace({
                id,
                title: item.name,
                path: item.path,
                kind: "pdf",
                bytes: rawBytes,
                dirty: false,
              });
              if (!firstPdfId) firstPdfId = id;
            }
          } catch (err) {
            notify(`Could not open ${item.name}: ${String(err)}`);
          }
        }
        if (firstPdfId) {
          const targetId = firstPdfId;
          let tries = 0;
          const tryCompress = () => {
            const ed = editorRefs.current.get(targetId);
            if (ed?.openCompress) {
              ed.openCompress();
            } else if (tries++ < 25) {
              window.setTimeout(tryCompress, 120);
            }
          };
          window.setTimeout(tryCompress, 200);
        } else {
          notify("Select a PDF file to compress.");
        }
      }
    },
    [notify, openPickedFile, placeTabInWorkspace]
  );

  const handleExplorerActionRef = useRef(handleExplorerAction);
  handleExplorerActionRef.current = handleExplorerAction;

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

      const startupAction = await getStartupAction();
      if (startupAction) {
        await handleExplorerActionRef.current(startupAction);
      } else {
        const startupFiles = await getStartupFiles();
        if (startupFiles.length > 0) {
          await openPathsRef.current(startupFiles);
        }
      }
    };
    bootstrap();
  }, [notify]);

  // Windows Explorer right-click handoff listener (when SnappyPDF is already open)
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    subscribeExplorerAction((payload) => {
      handleExplorerActionRef.current(payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  // Native Tauri drag-drop listener (subscribed once on mount)
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    subscribeFileDrop(
      (paths) => handleDroppedPathsRef.current(paths),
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

  const handleToggleAutoUpdate = useCallback((enabled: boolean) => {
    setAutoUpdateEnabled(enabled);
    saveAutoUpdateChecksEnabled(enabled);
    notify(
      enabled
        ? "Automatic GitHub update checks enabled."
        : "Automatic update checks disabled (strict offline mode)."
    );
  }, [notify]);

  // Silent background check for GitHub Releases updates 2.5s after launch (skipped if user disabled auto-checks)
  useEffect(() => {
    if (!isTauriEnv() || !autoUpdateEnabled) return;
    const t = window.setTimeout(() => {
      runUpdateCheck(true);
    }, 2500);
    return () => window.clearTimeout(t);
  }, [runUpdateCheck, autoUpdateEnabled]);

  const handleInstallUpdate = async (installerUrl: string) => {
    setInstallingUpdate(true);
    setUpdateError(null);
    try {
      // Save all open tabs, unsaved drafts, and split layout to AppData BEFORE updating
      await persistWorkspaceSession({ forceDrafts: true });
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
    const { createBlankPdfBytes } = await import("./utils/pdfExport");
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

  const handleNewPresentation = useCallback(() => {
    placeTabInWorkspace({
      id: tabUid(),
      title: "Presentation.pptx",
      path: null,
      kind: "pptx",
      bytes: new Uint8Array(),
      dirty: true,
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

  const handleOpenAttachmentFile = useCallback(
    (name: string, bytes: Uint8Array) => {
      openPickedFile(name, null, bytes);
    },
    [openPickedFile]
  );

  const openGeneratedTextTab = useCallback(
    (title: string, initialText: string) => {
      placeTabInWorkspace({
        id: tabUid(),
        title,
        path: null,
        kind: "text",
        bytes: new Uint8Array(),
        dirty: true,
        initialText,
      });
    },
    [placeTabInWorkspace]
  );

  const handleSaveCurrentAsTemplate = useCallback(
    async (name: string): Promise<CustomSavedTemplate[] | null> => {
      const target = focusedTabRef.current;
      if (!target) return null;
      const handle = editorRefs.current.get(target.id);
      const draft = handle?.getSessionDraft ? await handle.getSessionDraft() : null;
      try {
        const { saveCustomTemplate } = await import("./utils/templatesAndAutofill");
        if (target.kind === "docx") {
          const updated = saveCustomTemplate({
            name,
            kind: "docx",
            html: draft?.draftHtml ?? target.initialHtml ?? "<p></p>",
          });
          notify(`Saved "${name}" to My Saved Templates.`);
          return updated;
        }
        if (target.kind === "xlsx") {
          const updated = saveCustomTemplate({
            name,
            kind: "xlsx",
            sheets: draft?.draftSheets ?? target.initialSheets ?? [],
          });
          notify(`Saved "${name}" to My Saved Templates.`);
          return updated;
        }
        if (target.kind === "text") {
          const updated = saveCustomTemplate({
            name,
            kind: "text",
            text: draft?.draftText ?? target.initialText ?? "",
          });
          notify(`Saved "${name}" to My Saved Templates.`);
          return updated;
        }
        if (target.kind === "pdf") {
          const bytes = draft?.bytes || target.bytes;
          if (!bytes || bytes.length === 0) return null;
          if (bytes.length > 1_500_000) {
            notify("PDF template must be under 1.5 MB (try Compress PDF first!).");
            return null;
          }
          const updated = saveCustomTemplate({
            name,
            kind: "pdf",
            pdfBase64: bytesToBase64(bytes),
          });
          notify(`Saved PDF template "${name}" to My Saved Templates.`);
          return updated;
        }
        return null;
      } catch {
        notify("Could not save template (browser storage full — try removing an old template).");
        return null;
      }
    },
    [notify]
  );

  const registerEditorRef = useCallback((tabId: string, el: EditorHandle | null) => {
    if (el) {
      editorRefs.current.set(tabId, el);
    } else {
      editorRefs.current.delete(tabId);
    }
  }, []);

  const markTabDirty = useCallback((tabId: string, dirty: boolean) => {
    if (dirty) {
      editVersionMapRef.current.set(tabId, (editVersionMapRef.current.get(tabId) ?? 0) + 1);
    }
    setTabs((prev) => {
      const existing = prev.find((t) => t.id === tabId);
      if (!existing || existing.dirty === dirty) return prev;
      return prev.map((t) => (t.id === tabId ? { ...t, dirty } : t));
    });
  }, []);

  const updateTabMeta = useCallback((tabId: string, patch: Partial<DocumentTab>) => {
    editVersionMapRef.current.set(tabId, (editVersionMapRef.current.get(tabId) ?? 0) + 1);
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, ...patch } : t)));
  }, []);

  const handleToggleDropMergeAuto = useCallback(() => {
    updateDropMergeAuto(!dropMergeAutoRef.current, true);
  }, [updateDropMergeAuto]);

  const handleOpenCompareModal = useCallback(() => setShowCompareModal(true), []);
  const handleOpenAutoFillModal = useCallback(() => setTemplatesModalTab("autofill"), []);

  const forceCloseTab = useCallback((id: string) => {
    editVersionMapRef.current.delete(id);
    persistedVersionMapRef.current.delete(id);
    persistedRecordMapRef.current.delete(id);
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

  // Global keyboard shortcuts target the currently focused pane
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F1") {
        e.preventDefault();
        setShowHelpModal((h) => !h);
        return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl) return;
      const k = e.key.toLowerCase();
      if (k === "k") {
        e.preventDefault();
        setShowCommandPalette((s) => !s);
      } else if (k === "f" && e.shiftKey) {
        e.preventDefault();
        setShowFolderSearchModal(true);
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
    const items: PendingDropItem[] = [];
    let skipped = 0;
    for (const f of files) {
      const kind = detectDocKind(f.name);
      if (!kind) {
        skipped++;
        continue;
      }
      const buf = new Uint8Array(await f.arrayBuffer());
      items.push({
        id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: f.name,
        path: null,
        kind,
        bytes: buf,
      });
    }
    await handleIncomingDrop(items, skipped);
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
        await persistWorkspaceSession({ forceDrafts: true });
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
        </div>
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
          <button
            className={`icon-btn ${showFolderSearchModal ? "active" : ""}`}
            onClick={() => setShowFolderSearchModal(true)}
            title="Search Across Folder / Filing Cabinet (Ctrl+Shift+F)"
          >
            <FolderSearch size={15} />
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
                title="Smart Print Studio (Ctrl+P)"
              >
                <Printer size={15} />
              </button>
            </>
          )}

          <button
            className={`icon-btn ${showHelpModal ? "active" : ""}`}
            onClick={() => setShowHelpModal(true)}
            title="Visual Help & Feature Guide (F1)"
          >
            <HelpCircle size={15} /> Help
          </button>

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
            className={`icon-btn ${showAboutModal ? "active" : ""}`}
            onClick={() => setShowAboutModal(true)}
            title="About SnappyPDF, Third-Party Licenses & Diagnostics"
          >
            <Info size={15} />
          </button>
          <button
            className="icon-btn"
            onClick={() =>
              setAppearance((prev) => ({
                ...prev,
                mode: resolveThemeMode(prev.mode) === "light" ? "dark" : "light",
              }))
            }
            title={
              appearance.mode === "system"
                ? `Following Windows Theme (${resolveThemeMode(appearance.mode)}) — click to switch`
                : "Toggle Light / Dark Theme"
            }
          >
            {resolveThemeMode(appearance.mode) === "light" ? <Moon size={15} /> : <Sun size={15} />}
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
            onOpenFolderSearch={() => setShowFolderSearchModal(true)}
            onOpenTemplates={() => setTemplatesModalTab("templates")}
            onOpenMailMerge={() => setMailMergeCtx({})}
            onOpenPrintQueue={() => setShowPrintQueue(true)}
            onNewPresentation={handleNewPresentation}
            onOpenCompare={() => setShowCompareModal(true)}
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
          const isRight =
            splitActive && activeTab !== null && tab.id === splitTabId && tab.id !== activeTabId;
          const visible = isLeft || isRight;

          return (
            <TabPane
              key={tab.id}
              tab={tab}
              visible={visible}
              isRight={isRight}
              isFocused={tab.id === focusedTabId}
              splitActive={splitActive}
              splitRatio={splitRatio}
              hasActiveTab={activeTab !== null}
              dropMergeAuto={dropMergeAuto}
              headerNode={
                splitActive && visible ? renderPaneHeader(isRight ? "right" : "left", tab.id) : null
              }
              onRegisterRef={registerEditorRef}
              onFocusPane={setFocusedPane}
              onMarkDirty={markTabDirty}
              onUpdateTabMeta={updateTabMeta}
              onOpenNewPdfTab={openGeneratedPdfTab}
              onOpenNewWordTab={openGeneratedWordTab}
              onOpenNewExcelTab={openGeneratedExcelTab}
              onOpenAttachmentFile={handleOpenAttachmentFile}
              onToggleDropMergeAuto={handleToggleDropMergeAuto}
              onOpenCompare={handleOpenCompareModal}
              onOpenAutoFill={handleOpenAutoFillModal}
              onOpenMailMerge={(ctx) => setMailMergeCtx(ctx)}
              onNotify={notify}
            />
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
          <div className="drop-overlay-pill">
            {pendingDrop ? (
              <>
                <div>Drop to add files to merge into {pendingDrop.targetTitle}</div>
                <div className="drop-overlay-sub">Added files will join your current merge queue</div>
              </>
            ) : focusedTab?.kind === "pdf" &&
              !showBatchModal &&
              !showScanModal &&
              !showAppearanceModal &&
              !showAboutModal &&
              !showHelpModal &&
              !showCompareModal &&
              templatesModalTab === null ? (
              <>
                <div>
                  {dropMergeAuto
                    ? `Drop to merge straight into ${focusedTab.title}`
                    : `Drop to merge into ${focusedTab.title}`}
                </div>
                <div className="drop-overlay-sub">
                  {dropMergeAuto
                    ? "Auto-Merge ON • Sorted 1–10 automatically • Ctrl+Z to undo"
                    : "Reorder files, merge & print in one click, or open as separate tabs"}
                </div>
              </>
            ) : (
              <div>Drop to open in SnappyPDF</div>
            )}
          </div>
        </div>
      )}

      <Suspense fallback={null}>
        {pendingDrop && (
          <DropMergeModal
            targetTitle={pendingDrop.targetTitle}
            items={pendingDrop.items}
            position={dropInsertPos}
            rememberAutoMerge={dropMergeAuto}
            busy={mergingDrop}
            progressText={mergeDropProgress}
            onChangeItems={(next) =>
              setPendingDrop((prev) => (prev ? { ...prev, items: next } : null))
            }
            onChangePosition={updateDropInsertPos}
            onChangeRememberAutoMerge={(val) => updateDropMergeAuto(val, false)}
            onMerge={(printAfter, packetOpts) =>
              mergeDropItemsIntoPdf(
                pendingDrop.targetTabId,
                pendingDrop.targetTitle,
                pendingDrop.items,
                dropInsertPos,
                printAfter,
                packetOpts
              )
            }
            onOpenSeparateTabs={async () => {
              const toOpen = pendingDrop.items;
              setPendingDrop(null);
              await openDropItemsAsTabs(toOpen);
            }}
            onCancel={() => setPendingDrop(null)}
          />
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
            autoUpdateEnabled={autoUpdateEnabled}
            onChange={setAppearance}
            onToggleZen={() => setZenMode((z) => !z)}
            onToggleAutoUpdate={handleToggleAutoUpdate}
            onOpenAbout={() => setShowAboutModal(true)}
            onOpenOfficePack={() => setShowOfficePackModal(true)}
            onNotify={notify}
            onClose={() => setShowAppearanceModal(false)}
          />
        )}

        {showAboutModal && (
          <AboutDiagnosticsModal
            tabCount={tabs.length}
            tabKinds={tabs.map((t) => t.kind)}
            autoUpdateEnabled={autoUpdateEnabled}
            onToggleAutoUpdate={handleToggleAutoUpdate}
            onCheckUpdates={() => {
              setShowUpdateModal(true);
              runUpdateCheck(false);
            }}
            onNotify={notify}
            onClose={() => setShowAboutModal(false)}
          />
        )}

        {showHelpModal && (
          <HelpGuideModal
            onClose={() => setShowHelpModal(false)}
            onOpenAppearance={() => setShowAppearanceModal(true)}
            onOpenScan={() => setShowScanModal(true)}
            onOpenBatch={() => setShowBatchModal(true)}
            onOpenCompare={() => setShowCompareModal(true)}
            onOpenTemplates={() => setTemplatesModalTab("templates")}
          />
        )}

        {showCompareModal && (
          <ComparePdfModal
            openPdfTabs={tabs.filter((t) => t.kind === "pdf")}
            initialTabA={focusedTab?.kind === "pdf" ? focusedTab : tabs.find((t) => t.kind === "pdf") || null}
            onOpenReportPdf={openGeneratedPdfTab}
            onNotify={notify}
            onClose={() => setShowCompareModal(false)}
          />
        )}

        {templatesModalTab && (
          <TemplatesAutoFillModal
            initialTab={templatesModalTab}
            activeTab={focusedTab}
            onOpenNewPdfTab={openGeneratedPdfTab}
            onOpenNewWordTab={openGeneratedWordTab}
            onOpenNewExcelTab={openGeneratedExcelTab}
            onOpenNewTextTab={openGeneratedTextTab}
            onSaveCurrentAsTemplate={handleSaveCurrentAsTemplate}
            onAutoFillActivePdf={(profile) => {
              if (focusedTab?.kind === "pdf") {
                editorRefs.current.get(focusedTab.id)?.autoFillProfile?.(profile);
              }
            }}
            onInsertTextIntoActivePdf={(text) => {
              if (focusedTab?.kind === "pdf") {
                editorRefs.current.get(focusedTab.id)?.insertTextAnnotation?.(text);
              }
            }}
            onNotify={notify}
            onClose={() => setTemplatesModalTab(null)}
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
            onOpenFolderSearch={() => setShowFolderSearchModal(true)}
            onOpenOfficePack={() => setShowOfficePackModal(true)}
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
            onOpenHelp={() => setShowHelpModal(true)}
            onOpenAbout={() => setShowAboutModal(true)}
            onOpenCompare={() => setShowCompareModal(true)}
            onOpenTemplates={() => setTemplatesModalTab("templates")}
            onOpenAutoFill={() => setTemplatesModalTab("autofill")}
            onOpenMailMerge={() => setMailMergeCtx({})}
            onOpenSnippets={() => setShowSnippetsModal(true)}
            onOpenPrintQueue={() => setShowPrintQueue(true)}
            onNewPresentation={handleNewPresentation}
            onUpdateAppearance={setAppearance}
            onCheckUpdates={() => {
              setShowUpdateModal(true);
              runUpdateCheck(false);
            }}
            onClose={() => setShowCommandPalette(false)}
          />
        )}

        {mailMergeCtx && (
          <MailMergeModal
            initialTemplateHtml={mailMergeCtx.html}
            initialTemplateTitle={mailMergeCtx.title}
            initialHeaderFooter={mailMergeCtx.headerFooter}
            openWordTabs={tabs
              .filter((t) => t.kind === "docx")
              .map((t) => ({
                id: t.id,
                title: t.title,
                getHtml: async () => {
                  const draft = await editorRefs.current.get(t.id)?.getSessionDraft?.();
                  if (draft?.draftHtml) return draft.draftHtml;
                  if (t.initialHtml) return t.initialHtml;
                  if (t.bytes.length > 0) {
                    const { docxBytesToHtml } = await import("./utils/docxIO");
                    return await docxBytesToHtml(t.bytes);
                  }
                  return null;
                },
              }))}
            openExcelTabs={tabs
              .filter((t) => t.kind === "xlsx")
              .map((t) => ({
                id: t.id,
                title: t.title,
                getSheets: async () => {
                  const draft = await editorRefs.current.get(t.id)?.getSessionDraft?.();
                  if (draft?.draftSheets && draft.draftSheets.length > 0) return draft.draftSheets;
                  if (t.initialSheets && t.initialSheets.length > 0) return t.initialSheets;
                  if (t.bytes.length > 0) {
                    const { xlsxBytesToSheets } = await import("./utils/xlsxIO");
                    return xlsxBytesToSheets(t.bytes, /\.csv$/i.test(t.title));
                  }
                  return null;
                },
              }))}
            onOpenNewPdfTab={openGeneratedPdfTab}
            onNotify={notify}
            onClose={() => setMailMergeCtx(null)}
          />
        )}

        {showSnippetsModal && (
          <SnippetsModal
            insertLabel={focusedTab?.kind === "pdf" ? "Place on Page" : undefined}
            onInsertSnippet={
              focusedTab?.kind === "pdf"
                ? (text) => editorRefs.current.get(focusedTab.id)?.insertTextAnnotation?.(text)
                : undefined
            }
            onNotify={notify}
            onClose={() => setShowSnippetsModal(false)}
          />
        )}

        {showPrintQueue && (
          <PrintQueueModal
            openTabs={tabs.map((t) => ({
              id: t.id,
              title: t.title,
              kind: t.kind,
              getBytes: async () => {
                const draft = await editorRefs.current.get(t.id)?.getSessionDraft?.();
                if (draft?.bytes && draft.bytes.length > 0) return draft.bytes;
                if (draft?.draftHtml) {
                  const { htmlToDocxBytes } = await import("./utils/docxIO");
                  return await htmlToDocxBytes(draft.draftHtml);
                }
                if (draft?.draftSheets && draft.draftSheets.length > 0) {
                  const { sheetsToXlsxBytes } = await import("./utils/xlsxIO");
                  return sheetsToXlsxBytes(draft.draftSheets, false);
                }
                if (draft?.draftText !== undefined) {
                  return new TextEncoder().encode(draft.draftText);
                }
                return t.bytes.length > 0 ? t.bytes : null;
              },
            }))}
            onOpenNewPdfTab={openGeneratedPdfTab}
            onNotify={notify}
            onClose={() => setShowPrintQueue(false)}
          />
        )}

        {showOfficePackModal && (
          <OfficePackModal
            onAppearanceApplied={(next) => setAppearance(next)}
            onNotify={notify}
            onClose={() => setShowOfficePackModal(false)}
          />
        )}

        {showFolderSearchModal && (
          <FolderSearchModal
            onOpenMatch={openFileAtLocation}
            onNotify={notify}
            onClose={() => setShowFolderSearchModal(false)}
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
      </Suspense>

      {zenMode && (
        <button
          className="zen-exit-pill"
          onClick={() => setZenMode(false)}
          title="Exit Zen Focus Mode (Ctrl+\)"
        >
          <Minimize2 size={13} /> Exit Zen (Ctrl+\)
        </button>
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
