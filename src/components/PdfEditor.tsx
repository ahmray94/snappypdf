import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronDown,
  ChevronUp,
  CopyPlus,
  FilePlus2,
  Files,
  PanelLeft,
  Redo2,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Annotation, DocumentTab, PageSpec, ToolStyle, ToolType } from "../types/document";
import { AnnotationLayer } from "./AnnotationLayer";
import { FloatingToolbar } from "./FloatingToolbar";
import { SignatureModal } from "./SignatureModal";
import { buildEditedPdfBytes } from "../utils/pdfExport";
import { pickOpenFiles, pickSaveFile, writeFileBytes } from "../utils/tauriBridge";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface EditorHandle {
  save: (saveAs?: boolean) => Promise<void>;
  exportPdf: () => Promise<void>;
  print: () => void;
  toggleSearch?: () => void;
  toggleSidebar?: () => void;
}

interface PdfEditorProps {
  tab: DocumentTab;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_STYLE: ToolStyle = {
  color: "#e11d48",
  fillColor: "transparent",
  strokeWidth: 2.5,
  opacity: 1,
  fontSize: 15,
  fontFamily: "Helvetica",
  bold: false,
  italic: false,
  textBg: "transparent",
};

interface PdfPageCardProps {
  spec: PageSpec;
  index: number;
  pdfProxy: pdfjsLib.PDFDocumentProxy | null;
  scale: number;
  tool: ToolType;
  style: ToolStyle;
  annotations: Annotation[];
  selectedId: string | null;
  pendingStampUrl: string | null;
  isSearchMatch: boolean;
  onSelect: (id: string | null) => void;
  onAdd: (ann: Annotation) => void;
  onUpdate: (id: string, patch: Partial<Annotation>, recordHistory?: boolean) => void;
  onDelete: (id: string) => void;
  onSwitchTool: (t: ToolType) => void;
}

const PdfPageCard: React.FC<PdfPageCardProps> = React.memo(
  ({
    spec,
    index,
    pdfProxy,
    scale,
    tool,
    style,
    annotations,
    selectedId,
    pendingStampUrl,
    isSearchMatch,
    onSelect,
    onAdd,
    onUpdate,
    onDelete,
    onSwitchTool,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [dims, setDims] = useState<{ w: number; h: number }>({
      w: Math.round((spec.width || 612) * scale),
      h: Math.round((spec.height || 792) * scale),
    });

    useEffect(() => {
      let cancelled = false;
      let renderTask: pdfjsLib.RenderTask | null = null;

      const render = async () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (spec.sourceId === "blank" || spec.sourcePageIndex < 0 || !pdfProxy) {
          const isSwapped = Math.abs(spec.rotation) % 180 === 90;
          const baseW = isSwapped ? spec.height || 792 : spec.width || 612;
          const baseH = isSwapped ? spec.width || 612 : spec.height || 792;
          const cssW = Math.round(baseW * scale);
          const cssH = Math.round(baseH * scale);
          setDims({ w: cssW, h: cssH });
          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          return;
        }

        try {
          const page = await pdfProxy.getPage(spec.sourcePageIndex + 1);
          if (cancelled) return;
          const viewport = page.getViewport({
            scale,
            rotation: (page.rotate + spec.rotation) % 360,
          });
          const cssW = Math.round(viewport.width);
          const cssH = Math.round(viewport.height);
          setDims({ w: cssW, h: cssH });

          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;

          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          renderTask = page.render({ canvasContext: ctx, viewport });
          await renderTask.promise;
        } catch {
          // cancelled or re-rendering
        }
      };

      render();
      return () => {
        cancelled = true;
        renderTask?.cancel();
      };
    }, [pdfProxy, spec.sourceId, spec.sourcePageIndex, spec.rotation, spec.width, spec.height, scale]);

    return (
      <div
        id={`pdf-page-${spec.id}`}
        className="pdf-page-frame"
        style={{
          width: dims.w,
          height: dims.h,
          outline: isSearchMatch ? "3px solid #f59e0b" : undefined,
        }}
      >
        <div className="pdf-page-badge">Page {index + 1}</div>
        <canvas ref={canvasRef} style={{ display: "block" }} />
        <AnnotationLayer
          pageId={spec.id}
          width={dims.w}
          height={dims.h}
          scale={scale}
          tool={tool}
          style={style}
          annotations={annotations}
          selectedId={selectedId}
          pendingStampUrl={pendingStampUrl}
          onSelect={onSelect}
          onAdd={onAdd}
          onUpdate={onUpdate}
          onDelete={onDelete}
          onSwitchTool={onSwitchTool}
        />
      </div>
    );
  }
);

const PageThumb: React.FC<{
  spec: PageSpec;
  pdfProxy: pdfjsLib.PDFDocumentProxy | null;
}> = React.memo(({ spec, pdfProxy }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    const draw = async () => {
      const canvas = ref.current;
      if (!canvas) return;
      if (spec.sourceId === "blank" || spec.sourcePageIndex < 0 || !pdfProxy) {
        canvas.width = 112;
        canvas.height = 145;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }
      try {
        const page = await pdfProxy.getPage(spec.sourcePageIndex + 1);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1, rotation: (page.rotate + spec.rotation) % 360 });
        const thumbScale = Math.min(120 / baseVp.width, 155 / baseVp.height);
        const vp = page.getViewport({ scale: thumbScale, rotation: (page.rotate + spec.rotation) % 360 });
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
      } catch {
        // ignore
      }
    };
    draw();
    return () => {
      cancelled = true;
    };
  }, [pdfProxy, spec.sourceId, spec.sourcePageIndex, spec.rotation]);

  return <canvas ref={ref} style={{ display: "block" }} />;
});

export const PdfEditor = forwardRef<EditorHandle, PdfEditorProps>(
  ({ tab, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
    const [sources, setSources] = useState<Map<string, Uint8Array>>(() => {
      const m = new Map<string, Uint8Array>();
      m.set("main", tab.bytes);
      return m;
    });
    const [proxies, setProxies] = useState<Map<string, pdfjsLib.PDFDocumentProxy>>(new Map());
    const [pages, setPages] = useState<PageSpec[]>([]);
    const [activePageId, setActivePageId] = useState<string | null>(null);
    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    const [undoStack, setUndoStack] = useState<Array<{ pages: PageSpec[]; annotations: Annotation[] }>>([]);
    const [redoStack, setRedoStack] = useState<Array<{ pages: PageSpec[]; annotations: Annotation[] }>>([]);

    const [scale, setScale] = useState(1.15);
    const [tool, setTool] = useState<ToolType>("select");
    const [style, setStyle] = useState<ToolStyle>(DEFAULT_STYLE);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [showSidebar, setShowSidebar] = useState(false);
    const [showSignatureModal, setShowSignatureModal] = useState(false);
    const [pendingStampUrl, setPendingStampUrl] = useState<string | null>(null);

    // Search state
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchMatches, setSearchMatches] = useState<string[]>([]);
    const [searchIdx, setSearchIdx] = useState(0);

    // Drag reorder thumbnails
    const dragIndexRef = useRef<number | null>(null);
    const viewportRef = useRef<HTMLDivElement>(null);

    // Initial PDF load
    useEffect(() => {
      let alive = true;
      const load = async () => {
        try {
          const loadingTask = pdfjsLib.getDocument({ data: tab.bytes.slice() });
          const proxy = await loadingTask.promise;
          if (!alive) return;
          const nextProxies = new Map<string, pdfjsLib.PDFDocumentProxy>();
          nextProxies.set("main", proxy);
          setProxies(nextProxies);

          const specs: PageSpec[] = [];
          for (let i = 0; i < proxy.numPages; i++) {
            specs.push({
              id: `p-main-${i}-${Date.now()}`,
              sourceId: "main",
              sourcePageIndex: i,
              rotation: 0,
            });
          }
          setPages(specs);
          setActivePageId(specs[0]?.id || null);
        } catch (err) {
          onNotify(`Could not render PDF: ${String(err)}`);
        }
      };
      load();
      return () => {
        alive = false;
      };
    }, [tab.id]);

    const pushHistory = useCallback(() => {
      setUndoStack((prev) => [...prev.slice(-39), { pages, annotations }]);
      setRedoStack([]);
      onMarkDirty(true);
    }, [pages, annotations, onMarkDirty]);

    const handleUndo = useCallback(() => {
      setUndoStack((prev) => {
        if (prev.length === 0) return prev;
        const last = prev[prev.length - 1];
        setRedoStack((r) => [...r, { pages, annotations }]);
        setPages(last.pages);
        setAnnotations(last.annotations);
        setSelectedId(null);
        return prev.slice(0, -1);
      });
    }, [pages, annotations]);

    const handleRedo = useCallback(() => {
      setRedoStack((prev) => {
        if (prev.length === 0) return prev;
        const next = prev[prev.length - 1];
        setUndoStack((u) => [...u, { pages, annotations }]);
        setPages(next.pages);
        setAnnotations(next.annotations);
        setSelectedId(null);
        return prev.slice(0, -1);
      });
    }, [pages, annotations]);

    const handleAddAnnotation = useCallback(
      (ann: Annotation) => {
        pushHistory();
        setAnnotations((prev) => [...prev, ann]);
      },
      [pushHistory]
    );

    const handleUpdateAnnotation = useCallback(
      (id: string, patch: Partial<Annotation>, record = true) => {
        if (record) pushHistory();
        else onMarkDirty(true);
        setAnnotations((prev) =>
          prev.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a))
        );
      },
      [pushHistory, onMarkDirty]
    );

    const handleDeleteAnnotation = useCallback(
      (id: string) => {
        pushHistory();
        setAnnotations((prev) => prev.filter((a) => a.id !== id));
        setSelectedId((cur) => (cur === id ? null : cur));
      },
      [pushHistory]
    );

    // Keyboard shortcuts within PDF Editor
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (e.key === "Delete" || e.key === "Backspace") {
          if (selectedId) {
            e.preventDefault();
            handleDeleteAnnotation(selectedId);
          }
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === "v") setTool("select");
        else if (k === "h") setTool("hand");
        else if (k === "p") setTool("pen");
        else if (k === "m") setTool("highlighter");
        else if (k === "t") setTool("text");
        else if (k === "e") setTool("whiteout");
        else if (k === "r") setTool("redact");
        else if (k === "x") setTool("eraser");
        else if (k === "escape") {
          setTool("select");
          setSelectedId(null);
          setShowSearch(false);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [selectedId, handleUndo, handleRedo, handleDeleteAnnotation]);

    // Search text across all PDF pages
    const runSearch = useCallback(
      async (q: string) => {
        setSearchQuery(q);
        const trimmed = q.trim().toLowerCase();
        if (!trimmed) {
          setSearchMatches([]);
          setSearchIdx(0);
          return;
        }
        const matchedIds: string[] = [];
        for (const spec of pages) {
          if (spec.sourceId === "blank" || spec.sourcePageIndex < 0) continue;
          const proxy = proxies.get(spec.sourceId);
          if (!proxy) continue;
          try {
            const page = await proxy.getPage(spec.sourcePageIndex + 1);
            const txtContent = await page.getTextContent();
            const fullText = txtContent.items
              .map((it) => ("str" in it ? it.str : ""))
              .join(" ")
              .toLowerCase();
            if (fullText.includes(trimmed)) {
              matchedIds.push(spec.id);
            }
          } catch {
            // skip
          }
        }
        // Also search added text annotations
        for (const ann of annotations) {
          if (ann.kind === "text" && ann.text.toLowerCase().includes(trimmed)) {
            if (!matchedIds.includes(ann.pageId)) matchedIds.push(ann.pageId);
          }
        }
        setSearchMatches(matchedIds);
        setSearchIdx(0);
        if (matchedIds[0]) {
          document.getElementById(`pdf-page-${matchedIds[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      },
      [pages, proxies, annotations]
    );

    const jumpSearchMatch = (delta: number) => {
      if (searchMatches.length === 0) return;
      const next = (searchIdx + delta + searchMatches.length) % searchMatches.length;
      setSearchIdx(next);
      document
        .getElementById(`pdf-page-${searchMatches[next]}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    // Page operations
    const rotatePage = (pageId: string, delta: number) => {
      pushHistory();
      setPages((prev) =>
        prev.map((p) => (p.id === pageId ? { ...p, rotation: (p.rotation + delta + 360) % 360 } : p))
      );
    };

    const rotateAllPages = (delta: number) => {
      pushHistory();
      setPages((prev) =>
        prev.map((p) => ({ ...p, rotation: (p.rotation + delta + 360) % 360 }))
      );
      onNotify(`Rotated all ${pages.length} page(s) ${delta > 0 ? "clockwise" : "counter-clockwise"}.`);
    };

    const deletePage = (pageId: string) => {
      if (pages.length <= 1) {
        onNotify("A PDF must have at least one page.");
        return;
      }
      pushHistory();
      setPages((prev) => prev.filter((p) => p.id !== pageId));
      setAnnotations((prev) => prev.filter((a) => a.pageId !== pageId));
    };

    const duplicatePage = (pageId: string) => {
      const idx = pages.findIndex((p) => p.id === pageId);
      if (idx < 0) return;
      pushHistory();
      const orig = pages[idx];
      const copy: PageSpec = { ...orig, id: `p-dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` };
      const next = [...pages];
      next.splice(idx + 1, 0, copy);
      setPages(next);
    };

    const insertBlankPage = () => {
      pushHistory();
      const blank: PageSpec = {
        id: `p-blank-${Date.now()}`,
        sourceId: "blank",
        sourcePageIndex: -1,
        rotation: 0,
        width: 612,
        height: 792,
      };
      const idx = pages.findIndex((p) => p.id === activePageId);
      const next = [...pages];
      next.splice(idx >= 0 ? idx + 1 : next.length, 0, blank);
      setPages(next);
      setActivePageId(blank.id);
    };

    const mergeAnotherPdf = async () => {
      const picked = await pickOpenFiles(true, "pdf");
      if (picked.length === 0) return;
      pushHistory();
      const nextSources = new Map(sources);
      const nextProxies = new Map(proxies);
      const addedPages: PageSpec[] = [];

      for (const file of picked) {
        const srcId = `merge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        nextSources.set(srcId, file.bytes);
        const proxy = await pdfjsLib.getDocument({ data: file.bytes.slice() }).promise;
        nextProxies.set(srcId, proxy);
        for (let i = 0; i < proxy.numPages; i++) {
          addedPages.push({
            id: `p-${srcId}-${i}`,
            sourceId: srcId,
            sourcePageIndex: i,
            rotation: 0,
          });
        }
      }
      setSources(nextSources);
      setProxies(nextProxies);
      setPages((prev) => [...prev, ...addedPages]);
      onNotify(`Merged ${addedPages.length} page(s) into document.`);
    };

    const extractCurrentPage = async () => {
      const target = pages.find((p) => p.id === activePageId) || pages[0];
      if (!target) return;
      const bytes = await buildEditedPdfBytes(sources, [target], annotations);
      const pageNum = pages.findIndex((p) => p.id === target.id) + 1;
      const base = tab.title.replace(/\.pdf$/i, "");
      onOpenNewPdfTab(`${base}_page_${pageNum}.pdf`, bytes);
      onNotify(`Extracted page ${pageNum} to a new tab.`);
    };

    const handleInsertImageStamp = async () => {
      const picked = await pickOpenFiles(false, "image");
      if (!picked[0]) return;
      const ext = picked[0].name.split(".").pop()?.toLowerCase();
      const mime = ext === "png" ? "image/png" : "image/jpeg";
      const blob = new Blob([picked[0].bytes as unknown as BlobPart], { type: mime });
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setPendingStampUrl(reader.result);
          setTool("imageStamp");
          onNotify("Click anywhere on a page to place the image.");
        }
      };
      reader.readAsDataURL(blob);
    };

    const saveDocument = useCallback(
      async (saveAs = false) => {
        try {
          const bytes = await buildEditedPdfBytes(sources, pages, annotations);
          let targetPath = saveAs ? null : tab.path;
          if (!targetPath) {
            const defaultName = tab.title.toLowerCase().endsWith(".pdf") ? tab.title : `${tab.title}.pdf`;
            targetPath = await pickSaveFile(defaultName, ["pdf"], "PDF Document");
            if (!targetPath) return;
          }
          await writeFileBytes(targetPath, bytes);
          const newTitle = targetPath.split(/[/\\]/).pop() || tab.title;
          onUpdateTabMeta({ path: targetPath, title: newTitle, bytes, dirty: false });
          onNotify(`Saved ${newTitle}`);
        } catch (err) {
          onNotify(`Save failed: ${String(err)}`);
        }
      },
      [sources, pages, annotations, tab.path, tab.title, onUpdateTabMeta, onNotify]
    );

    useImperativeHandle(
      ref,
      () => ({
        save: saveDocument,
        exportPdf: () => saveDocument(true),
        print: () => window.print(),
        toggleSearch: () => setShowSearch((s) => !s),
        toggleSidebar: () => setShowSidebar((s) => !s),
      }),
      [saveDocument]
    );

    const scrollToPage = (pageId: string) => {
      setActivePageId(pageId);
      document.getElementById(`pdf-page-${pageId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const activeIdx = Math.max(
      0,
      pages.findIndex((p) => p.id === activePageId)
    );

    return (
      <div className="editor-shell">
        {/* Compact, calm subbar */}
        <div className="editor-subbar">
          <div className="subbar-group">
            <button
              className={`icon-btn ${showSidebar ? "active" : ""}`}
              onClick={() => setShowSidebar((s) => !s)}
              title="Toggle Page Organizer (Ctrl+B)"
            >
              <PanelLeft size={16} /> Pages ({pages.length})
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={handleUndo} disabled={undoStack.length === 0} title="Undo (Ctrl+Z)">
              <Undo2 size={15} />
            </button>
            <button className="icon-btn" onClick={handleRedo} disabled={redoStack.length === 0} title="Redo (Ctrl+Y)">
              <Redo2 size={15} />
            </button>
            <div className="divider-v" />
            <button
              className="icon-btn"
              onClick={() => {
                const targetId = activePageId || pages[0]?.id;
                if (targetId) rotatePage(targetId, -90);
              }}
              title="Rotate Current Page Left 90°"
            >
              <RotateCcw size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={() => {
                const targetId = activePageId || pages[0]?.id;
                if (targetId) rotatePage(targetId, 90);
              }}
              title="Rotate Current Page Right 90°"
            >
              <RotateCw size={15} /> Rotate
            </button>
            {pages.length > 1 && (
              <button
                className="icon-btn"
                onClick={() => rotateAllPages(90)}
                title="Rotate All Pages 90° Right"
                style={{ fontSize: 11.5 }}
              >
                All 90°
              </button>
            )}
            <div className="divider-v" />
            <button className="icon-btn" onClick={mergeAnotherPdf} title="Merge another PDF into this document">
              <Files size={15} /> Merge
            </button>
            <button className="icon-btn" onClick={extractCurrentPage} title="Split/Extract current page to new tab">
              <Scissors size={15} /> Extract
            </button>
          </div>

          <div className="subbar-group">
            <button
              className="mini-icon-btn"
              disabled={activeIdx <= 0}
              onClick={() => {
                const prev = pages[activeIdx - 1];
                if (prev) scrollToPage(prev.id);
              }}
              title="Previous Page"
            >
              <ChevronUp size={15} />
            </button>
            <span style={{ color: "var(--text-secondary)", fontSize: 12, fontWeight: 500, minWidth: 52, textAlign: "center" }}>
              {activeIdx + 1} / {pages.length}
            </span>
            <button
              className="mini-icon-btn"
              disabled={activeIdx >= pages.length - 1}
              onClick={() => {
                const next = pages[activeIdx + 1];
                if (next) scrollToPage(next.id);
              }}
              title="Next Page"
            >
              <ChevronDown size={15} />
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))))} title="Zoom Out">
              <ZoomOut size={15} />
            </button>
            <button
              className="icon-btn"
              style={{ minWidth: 50, fontSize: 12 }}
              onClick={() => setScale(1.15)}
              title="Reset Zoom"
            >
              {Math.round(scale * 100)}%
            </button>
            <button className="icon-btn" onClick={() => setScale((s) => Math.min(3, Number((s + 0.15).toFixed(2))))} title="Zoom In">
              <ZoomIn size={15} />
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${showSearch ? "active" : ""}`}
              onClick={() => setShowSearch((s) => !s)}
              title="Find in PDF (Ctrl+F)"
            >
              <Search size={15} />
            </button>
          </div>
        </div>

        {/* Clean Find Popover */}
        {showSearch && (
          <div className="search-popover">
            <input
              autoFocus
              type="text"
              placeholder="Find text in PDF..."
              value={searchQuery}
              onChange={(e) => runSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") jumpSearchMatch(e.shiftKey ? -1 : 1);
                if (e.key === "Escape") setShowSearch(false);
              }}
            />
            <span style={{ fontSize: 11.5, color: "var(--text-muted)", minWidth: 44, textAlign: "center" }}>
              {searchMatches.length ? `${searchIdx + 1}/${searchMatches.length}` : "0"}
            </span>
            <button className="mini-icon-btn" onClick={() => jumpSearchMatch(-1)} title="Previous">
              <ChevronUp size={15} />
            </button>
            <button className="mini-icon-btn" onClick={() => jumpSearchMatch(1)} title="Next">
              <ChevronDown size={15} />
            </button>
            <button className="mini-icon-btn" onClick={() => setShowSearch(false)} title="Close">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Main Split: Collapsible Page Sidebar + Document Canvas */}
        <div className="pdf-main-split">
          {showSidebar && (
            <aside className="pdf-sidebar">
              <div className="pdf-sidebar-header">
                <span>Pages</span>
                <span style={{ fontWeight: 400, color: "var(--text-muted)" }}>Drag to reorder</span>
              </div>
              <div className="pdf-sidebar-actions">
                <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={insertBlankPage}>
                  <FilePlus2 size={13} /> Blank
                </button>
                <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={mergeAnotherPdf}>
                  <Files size={13} /> Merge
                </button>
              </div>
              <div className="pdf-thumbs-list">
                {pages.map((spec, idx) => (
                  <div
                    key={spec.id}
                    draggable
                    onDragStart={() => {
                      dragIndexRef.current = idx;
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      const from = dragIndexRef.current;
                      if (from === null || from === idx) return;
                      pushHistory();
                      setPages((prev) => {
                        const next = [...prev];
                        const [moved] = next.splice(from, 1);
                        next.splice(idx, 0, moved);
                        return next;
                      });
                      dragIndexRef.current = null;
                    }}
                    className={`thumb-card ${spec.id === activePageId ? "active" : ""}`}
                    onClick={() => scrollToPage(spec.id)}
                  >
                    <div className="thumb-canvas-wrap">
                      <PageThumb spec={spec} pdfProxy={proxies.get(spec.sourceId) || null} />
                    </div>
                    <div className="thumb-footer">
                      <span style={{ fontWeight: 600 }}>{idx + 1}</span>
                      <div className="thumb-mini-actions" onClick={(e) => e.stopPropagation()}>
                        <button className="mini-icon-btn" title="Rotate Left" onClick={() => rotatePage(spec.id, -90)}>
                          <RotateCcw size={12} />
                        </button>
                        <button className="mini-icon-btn" title="Rotate Right" onClick={() => rotatePage(spec.id, 90)}>
                          <RotateCw size={12} />
                        </button>
                        <button className="mini-icon-btn" title="Duplicate Page" onClick={() => duplicatePage(spec.id)}>
                          <CopyPlus size={12} />
                        </button>
                        <button className="mini-icon-btn danger" title="Delete Page" onClick={() => deletePage(spec.id)}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </aside>
          )}

          <div ref={viewportRef} className="pdf-viewport">
            {pages.map((spec, idx) => (
              <div key={spec.id} onMouseEnter={() => setActivePageId(spec.id)}>
                <PdfPageCard
                  spec={spec}
                  index={idx}
                  pdfProxy={proxies.get(spec.sourceId) || null}
                  scale={scale}
                  tool={tool}
                  style={style}
                  annotations={annotations.filter((a) => a.pageId === spec.id)}
                  selectedId={selectedId}
                  pendingStampUrl={pendingStampUrl}
                  isSearchMatch={searchMatches.includes(spec.id)}
                  onSelect={setSelectedId}
                  onAdd={handleAddAnnotation}
                  onUpdate={handleUpdateAnnotation}
                  onDelete={handleDeleteAnnotation}
                  onSwitchTool={setTool}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Uncluttered Floating Tool Pill */}
        <FloatingToolbar
          tool={tool}
          style={style}
          hasSelection={selectedId !== null}
          onSelectTool={(nextTool) => {
            setTool(nextTool);
            if (nextTool === "text" && style.color === "#fde047") {
              setStyle((s) => ({ ...s, color: "#111827" }));
            }
          }}
          onChangeStyle={(patch) => setStyle((s) => ({ ...s, ...patch }))}
          onOpenSignature={() => setShowSignatureModal(true)}
          onInsertImageStamp={handleInsertImageStamp}
          onDeleteSelected={() => selectedId && handleDeleteAnnotation(selectedId)}
        />

        {showSignatureModal && (
          <SignatureModal
            onClose={() => setShowSignatureModal(false)}
            onApply={(dataUrl) => {
              setPendingStampUrl(dataUrl);
              setTool("signature");
              setShowSignatureModal(false);
              onNotify("Click anywhere on a page to place your signature.");
            }}
          />
        )}
      </div>
    );
  }
);
