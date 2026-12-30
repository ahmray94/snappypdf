import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Contrast,
  CopyPlus,
  Crop,
  Download,
  FileOutput,
  FilePlus2,
  FlipHorizontal2,
  FlipVertical2,
  Magnet,
  Maximize2,
  PanelLeft,
  Redo2,
  RotateCcw,
  RotateCw,
  ScanText,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  SquareX,
  Stamp,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Annotation, DocumentTab, OcrLineResult, StampPlacementMeta, ToolStyle, ToolType } from "../types/document";
import { AnnotationLayer } from "./AnnotationLayer";
import { FloatingToolbar } from "./FloatingToolbar";
import { SignatureModal } from "./SignatureModal";
import {
  StampModal,
  createCheckBoxStampMeta,
  createInProgressStampMeta,
  createXBoxStampMeta,
} from "./StampModal";
import { OcrModal } from "./OcrModal";
import { EditorHandle } from "../types/editor";
import { useInViewport } from "../hooks/useInViewport";
import {
  DEFAULT_FAX_SETTINGS,
  DecodedTiffPage,
  FaxPageSettings,
  canvasesToMultiPagePdfBytes,
  decodeTiffBytes,
  encodeMultiPageTiff,
  getEffectivePageDims,
  imageBytesToTiffPage,
  renderFaxPageToCanvas,
} from "../utils/tiffIO";
import { canvasesWithOcrToSearchablePdfBytes } from "../utils/pdfExport";
import {
  canvasToPngBytes,
  getExtension,
  pickOpenFiles,
  pickSaveFile,
  runOcrOnPngBytes,
  writeFileBytes,
} from "../utils/tauriBridge";
import {
  cloneAnnotationWithOffset,
  loadSnapEnabled,
  nudgeAnnotation,
  saveSnapEnabled,
} from "../utils/snapGuides";

interface TiffPageEntry {
  id: string;
  source: DecodedTiffPage;
  settings: FaxPageSettings;
}

interface TiffFaxEditorProps {
  tab: DocumentTab;
  isFocused?: boolean;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_STYLE: ToolStyle = {
  color: "#e11d48",
  fillColor: "transparent",
  strokeWidth: 3,
  opacity: 1,
  fontSize: 18,
  fontFamily: "Helvetica",
  bold: false,
  italic: false,
  textBg: "transparent",
};

async function burnAnnotationsOntoCanvas(
  baseCanvas: HTMLCanvasElement,
  annotations: Annotation[],
  displayW: number,
  scale: number
): Promise<HTMLCanvasElement> {
  const out = document.createElement("canvas");
  out.width = baseCanvas.width;
  out.height = baseCanvas.height;
  const ctx = out.getContext("2d")!;
  ctx.drawImage(baseCanvas, 0, 0);

  const natW = out.width;
  const natH = out.height;
  const ratio = natW / Math.max(displayW, 1);

  for (const ann of annotations) {
    ctx.save();
    ctx.globalAlpha = ann.kind === "highlighter" ? 0.35 : ann.opacity;
    if (ann.kind === "pen" || ann.kind === "highlighter") {
      if (ann.points.length < 2) {
        ctx.restore();
        continue;
      }
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(1.5, ann.strokeWidth * scale * ratio);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(ann.points[0].x * natW, ann.points[0].y * natH);
      for (let i = 1; i < ann.points.length; i++) {
        ctx.lineTo(ann.points[i].x * natW, ann.points[i].y * natH);
      }
      ctx.stroke();
    } else if (ann.kind === "rect" || ann.kind === "whiteout" || ann.kind === "redact") {
      const rx = ann.x * natW;
      const ry = ann.y * natH;
      const rw = ann.width * natW;
      const rh = ann.height * natH;
      if (ann.kind === "whiteout" || ann.kind === "redact") {
        ctx.fillStyle = ann.kind === "whiteout" ? "#ffffff" : "#000000";
        ctx.fillRect(rx, ry, rw, rh);
      } else {
        if (ann.fillColor !== "transparent") {
          ctx.save();
          ctx.globalAlpha = 0.25;
          ctx.fillStyle = ann.fillColor;
          ctx.fillRect(rx, ry, rw, rh);
          ctx.restore();
        }
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = Math.max(1.5, ann.strokeWidth * scale * ratio);
        ctx.strokeRect(rx, ry, rw, rh);
      }
    } else if (ann.kind === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(
        (ann.x + ann.width / 2) * natW,
        (ann.y + ann.height / 2) * natH,
        Math.abs(ann.width * natW) / 2,
        Math.abs(ann.height * natH) / 2,
        0,
        0,
        Math.PI * 2
      );
      if (ann.fillColor !== "transparent") {
        ctx.save();
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = ann.fillColor;
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(1.5, ann.strokeWidth * scale * ratio);
      ctx.stroke();
    } else if (ann.kind === "line" || ann.kind === "arrow") {
      const sx = ann.x * natW;
      const sy = ann.y * natH;
      const ex = (ann.x + ann.width) * natW;
      const ey = (ann.y + ann.height) * natH;
      const sw = Math.max(1.5, ann.strokeWidth * scale * ratio);
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = sw;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      if (ann.kind === "arrow") {
        const angle = Math.atan2(ey - sy, ex - sx);
        const headLen = Math.max(12, sw * 4);
        ctx.beginPath();
        ctx.moveTo(ex + Math.cos(angle + Math.PI * 0.82) * headLen, ey + Math.sin(angle + Math.PI * 0.82) * headLen);
        ctx.lineTo(ex, ey);
        ctx.lineTo(ex + Math.cos(angle - Math.PI * 0.82) * headLen, ey + Math.sin(angle - Math.PI * 0.82) * headLen);
        ctx.stroke();
      }
    } else if (ann.kind === "text") {
      const fontPx = ann.fontSize * scale * ratio;
      const x = ann.x * natW;
      const y = ann.y * natH;
      if (ann.backgroundColor !== "transparent") {
        ctx.fillStyle = ann.backgroundColor;
        ctx.fillRect(x, y, ann.width * natW, ann.height * natH);
      }
      ctx.fillStyle = ann.color;
      ctx.font = `${ann.italic ? "italic " : ""}${ann.bold ? "700 " : ""}${fontPx}px ${
        ann.fontFamily === "Times" ? "Georgia, serif" : ann.fontFamily === "Courier" ? "monospace" : "sans-serif"
      }`;
      ctx.textBaseline = "top";
      ann.text.split("\n").forEach((line, idx) => {
        ctx.fillText(line, x + 4, y + 4 + idx * fontPx * 1.28);
      });
    } else if (ann.kind === "signature" || ann.kind === "imageStamp") {
      await new Promise<void>((resolve) => {
        const stamp = new Image();
        stamp.onload = () => {
          ctx.drawImage(stamp, ann.x * natW, ann.y * natH, ann.width * natW, ann.height * natH);
          resolve();
        };
        stamp.onerror = () => resolve();
        stamp.src = ann.dataUrl;
      });
    }
    ctx.restore();
  }

  return out;
}

const EMPTY_TIFF_ANNOTATIONS: Annotation[] = [];

const TiffThumb: React.FC<{ entry: TiffPageEntry }> = React.memo(({ entry }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const isVisible = useInViewport(ref, "300px 0px", false);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = ref.current;
    if (!canvas) return;
    const eff = getEffectivePageDims(entry.source, entry.settings);
    const thumbScale = Math.min(118 / Math.max(eff.width, 1), 152 / Math.max(eff.height, 1));
    const tw = Math.max(24, Math.round(eff.width * thumbScale));
    const th = Math.max(24, Math.round(eff.height * thumbScale));
    renderFaxPageToCanvas(entry.source, entry.settings, canvas, tw, th);
  }, [isVisible, entry.source, entry.settings]);

  return <canvas ref={ref} style={{ display: "block", minWidth: 92, minHeight: 118 }} />;
});

interface TiffPageCardProps {
  entry: TiffPageEntry;
  index: number;
  scale: number;
  tool: ToolType;
  style: ToolStyle;
  annotations: Annotation[];
  selectedId: string | null;
  pendingStampUrl: string | null;
  pendingStampMeta: StampPlacementMeta | null;
  snapEnabled: boolean;
  layoutLines?: OcrLineResult[];
  cropActive: boolean;
  cropRect: { x: number; y: number; w: number; h: number } | null;
  onCropChange: (rect: { x: number; y: number; w: number; h: number } | null) => void;
  onBeginTransform: () => void;
  onSelect: (id: string | null) => void;
  onAdd: (ann: Annotation) => void;
  onUpdate: (id: string, patch: Partial<Annotation>, recordHistory?: boolean) => void;
  onDelete: (id: string) => void;
  onSwitchTool: (t: ToolType) => void;
}

const TiffPageCard: React.FC<TiffPageCardProps> = React.memo(
  ({
    entry,
    index,
    scale,
    tool,
    style,
    annotations,
    selectedId,
    pendingStampUrl,
    pendingStampMeta,
    snapEnabled,
    layoutLines,
    cropActive,
    cropRect,
    onCropChange,
    onBeginTransform,
    onSelect,
    onAdd,
    onUpdate,
    onDelete,
    onSwitchTool,
  }) => {
    const frameRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const cropStartRef = useRef<{ sx: number; sy: number } | null>(null);
    const isVisible = useInViewport(frameRef, "800px 0px", index < 2);

    const eff = getEffectivePageDims(entry.source, entry.settings);
    // Normalize large 200/300 DPI fax pages to a comfortable ~780px display width at 100% zoom
    const fitBase = Math.min(1, 780 / Math.max(eff.width, 1));
    const dispW = Math.max(40, Math.round(eff.width * fitBase * scale));
    const dispH = Math.max(40, Math.round(eff.height * fitBase * scale));

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (!isVisible) {
        if (canvas.width > 0 || canvas.height > 0) {
          canvas.width = 0;
          canvas.height = 0;
        }
        return;
      }
      renderFaxPageToCanvas(entry.source, entry.settings, canvas, dispW, dispH);
    }, [isVisible, entry.source, entry.settings, dispW, dispH]);

    return (
      <div
        ref={frameRef}
        id={`tiff-page-${entry.id}`}
        className="pdf-page-frame"
        style={{ width: dispW, height: dispH, position: "relative" }}
      >
        <div className="pdf-page-badge">
          Page {index + 1} • {eff.width}×{eff.height}px • {entry.source.compressionLabel}
          {entry.source.isFaxNonSquare ? ` (${entry.source.xDpi}×${entry.source.yDpi} DPI Fax)` : ""}
        </div>
        <canvas ref={canvasRef} style={{ display: "block", width: dispW, height: dispH }} />
        {cropActive ? (
          <div
            style={{ position: "absolute", inset: 0, cursor: "crosshair", background: "rgba(0,0,0,0.22)" }}
            onPointerDown={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const sx = (e.clientX - rect.left) / rect.width;
              const sy = (e.clientY - rect.top) / rect.height;
              cropStartRef.current = { sx, sy };
              onCropChange({ x: sx, y: sy, w: 0, h: 0 });
            }}
            onPointerMove={(e) => {
              if (!cropStartRef.current) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const cx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const cy = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
              const { sx, sy } = cropStartRef.current;
              onCropChange({
                x: Math.min(sx, cx),
                y: Math.min(sy, cy),
                w: Math.abs(cx - sx),
                h: Math.abs(cy - sy),
              });
            }}
            onPointerUp={() => {
              cropStartRef.current = null;
            }}
          >
            {cropRect && (
              <div
                style={{
                  position: "absolute",
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                  border: "2px dashed #fff",
                  boxShadow: "0 0 0 9999px rgba(0,0,0,0.42)",
                  pointerEvents: "none",
                }}
              />
            )}
          </div>
        ) : (
          <AnnotationLayer
            pageId={entry.id}
            width={dispW}
            height={dispH}
            scale={scale}
            tool={tool}
            style={style}
            annotations={annotations}
            selectedId={selectedId}
            pendingStampUrl={pendingStampUrl}
            pendingStampMeta={pendingStampMeta}
            snapEnabled={snapEnabled}
            layoutLines={layoutLines}
            onBeginTransform={onBeginTransform}
            onSelect={onSelect}
            onAdd={onAdd}
            onUpdate={onUpdate}
            onDelete={onDelete}
            onSwitchTool={onSwitchTool}
          />
        )}
      </div>
    );
  }
);

export const TiffFaxEditor = forwardRef<EditorHandle, TiffFaxEditorProps>(
  ({ tab, isFocused = true, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
    const [pages, setPages] = useState<TiffPageEntry[]>([]);
    const [activePageId, setActivePageId] = useState<string | null>(null);
    const [selectedPageIds, setSelectedPageIds] = useState<Set<string>>(new Set());
    const lastClickedIdxRef = useRef<number | null>(null);
    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    const [undoStack, setUndoStack] = useState<Array<{ pages: TiffPageEntry[]; annotations: Annotation[] }>>([]);
    const [redoStack, setRedoStack] = useState<Array<{ pages: TiffPageEntry[]; annotations: Annotation[] }>>([]);

    const [ocrLinesByPage, setOcrLinesByPage] = useState<Record<string, OcrLineResult[]>>({});
    const [ocrBusy, setOcrBusy] = useState(false);
    const [ocrModalData, setOcrModalData] = useState<{
      title: string;
      text: string;
      lineCount: number;
      pageCount: number;
    } | null>(null);

    const [scale, setScale] = useState(1);
    const [tool, setTool] = useState<ToolType>("select");
    const [style, setStyle] = useState<ToolStyle>(DEFAULT_STYLE);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [showSidebar, setShowSidebar] = useState(false);
    const [showFaxPanel, setShowFaxPanel] = useState(true);
    const [showSignatureModal, setShowSignatureModal] = useState(false);
    const [showStampModal, setShowStampModal] = useState(false);
    const [pendingStampUrl, setPendingStampUrl] = useState<string | null>(null);
    const [pendingStampMeta, setPendingStampMeta] = useState<StampPlacementMeta | null>(null);
    const [snapEnabled, setSnapEnabled] = useState<boolean>(() => loadSnapEnabled());
    const clipboardAnnRef = useRef<Annotation | null>(null);

    const toggleSnap = () => {
      setSnapEnabled((prev) => {
        const next = !prev;
        saveSnapEnabled(next);
        onNotify(next ? "Smart Layout Snap ON (hold Alt to bypass)" : "Smart Layout Snap OFF");
        return next;
      });
    };

    const activateQuickStamp = (meta: StampPlacementMeta) => {
      if (tool === "imageStamp" && pendingStampMeta?.label === meta.label) {
        setTool("select");
        setPendingStampMeta(null);
        return;
      }
      setPendingStampMeta(meta);
      setPendingStampUrl(meta.dataUrl);
      setTool("imageStamp");
      onNotify(
        meta.keepToolActive
          ? `Click items to stamp ${meta.label} (press Esc when done).`
          : `Click anywhere on a page to place "${meta.label}" stamp.`
      );
    };

    const [cropPageId, setCropPageId] = useState<string | null>(null);
    const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
    const dragIndexRef = useRef<number | null>(null);
    const viewportRef = useRef<HTMLDivElement>(null);

    // Ctrl + Mouse Wheel smooth zoom (rAF-coalesced)
    useEffect(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      let pendingDelta = 0;
      let rafId: number | null = null;
      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        pendingDelta += e.deltaY < 0 ? 0.12 : -0.12;
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          const d = pendingDelta;
          pendingDelta = 0;
          setScale((v) => Math.max(0.3, Math.min(3.5, Number((v + d).toFixed(2)))));
        });
      };
      vp.addEventListener("wheel", onWheel, { passive: false });
      return () => {
        vp.removeEventListener("wheel", onWheel);
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }, []);

    const pagesRef = useRef(pages);
    const annotationsRef = useRef(annotations);
    const undoStackRef = useRef(undoStack);
    const redoStackRef = useRef(redoStack);
    const activePageIdRef = useRef(activePageId);
    pagesRef.current = pages;
    annotationsRef.current = annotations;
    undoStackRef.current = undoStack;
    redoStackRef.current = redoStack;
    activePageIdRef.current = activePageId;

    // Release full-res decoded TIFF canvas backing stores when this tab unmounts
    useEffect(() => {
      return () => {
        const seen = new Set<HTMLCanvasElement>();
        for (const p of pagesRef.current) seen.add(p.source.canvas);
        for (const snap of undoStackRef.current) {
          for (const p of snap.pages) seen.add(p.source.canvas);
        }
        for (const snap of redoStackRef.current) {
          for (const p of snap.pages) seen.add(p.source.canvas);
        }
        seen.forEach((c) => {
          c.width = 0;
          c.height = 0;
        });
      };
    }, []);

    // Decode TIFF / Fax pages on mount
    useEffect(() => {
      try {
        const decoded = decodeTiffBytes(tab.bytes);
        if (decoded.length === 0) {
          onNotify("No readable pages found in TIFF file.");
          return;
        }
        const entries: TiffPageEntry[] = decoded.map((src) => ({
          id: src.id,
          source: src,
          settings: { ...DEFAULT_FAX_SETTINGS },
        }));
        setPages(entries);
        setActivePageId(entries[0].id);
        if (entries.length > 1) {
          setShowSidebar(true);
        }
      } catch (err) {
        onNotify(`Could not decode TIFF/Fax file: ${String(err)}`);
      }
    }, [tab.id]);

    const pushHistory = useCallback(() => {
      const snap = { pages: pagesRef.current, annotations: annotationsRef.current };
      setUndoStack((prev) => [...prev.slice(-15), snap]);
      setRedoStack([]);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const handleUndo = useCallback(() => {
      const stack = undoStackRef.current;
      if (stack.length === 0) return;
      const last = stack[stack.length - 1];
      setUndoStack((prev) => prev.slice(0, -1));
      setRedoStack((r) => [...r, { pages: pagesRef.current, annotations: annotationsRef.current }]);
      setPages(last.pages);
      setAnnotations(last.annotations);
      setSelectedId(null);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const handleRedo = useCallback(() => {
      const stack = redoStackRef.current;
      if (stack.length === 0) return;
      const next = stack[stack.length - 1];
      setRedoStack((prev) => prev.slice(0, -1));
      setUndoStack((u) => [...u, { pages: pagesRef.current, annotations: annotationsRef.current }]);
      setPages(next.pages);
      setAnnotations(next.annotations);
      setSelectedId(null);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const annotationsByPage = useMemo(() => {
      const map = new Map<string, Annotation[]>();
      for (const ann of annotations) {
        const list = map.get(ann.pageId);
        if (list) list.push(ann);
        else map.set(ann.pageId, [ann]);
      }
      return map;
    }, [annotations]);

    const handleAddTiffAnnotation = useCallback(
      (ann: Annotation) => {
        pushHistory();
        setAnnotations((prev) => [...prev, ann]);
      },
      [pushHistory]
    );

    const handleUpdateTiffAnnotation = useCallback(
      (id: string, patch: Partial<Annotation>, record = true) => {
        if (record) pushHistory();
        else onMarkDirty(true);
        setAnnotations((prev) =>
          prev.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a))
        );
      },
      [pushHistory, onMarkDirty]
    );

    const handleDeleteTiffAnnotation = useCallback(
      (id: string) => {
        pushHistory();
        setAnnotations((prev) => prev.filter((a) => a.id !== id));
        setSelectedId((cur) => (cur === id ? null : cur));
      },
      [pushHistory]
    );

    const handleActivateTiffPage = useCallback((pageId: string) => {
      if (activePageIdRef.current !== pageId) {
        setActivePageId(pageId);
      }
    }, []);

    const activeIdx = Math.max(
      0,
      pages.findIndex((p) => p.id === activePageId)
    );
    const activeEntry = pages[activeIdx] || null;

    const updateActiveSettings = useCallback(
      (patch: Partial<FaxPageSettings>, record = true) => {
        const targetId = activePageId || pages[0]?.id;
        if (!targetId) return;
        if (record) pushHistory();
        else onMarkDirty(true);
        setPages((prev) =>
          prev.map((p) => (p.id === targetId ? { ...p, settings: { ...p.settings, ...patch } } : p))
        );
      },
      [activePageId, pages, pushHistory, onMarkDirty]
    );

    const applySettingsToAllPages = () => {
      if (!activeEntry) return;
      pushHistory();
      const { invert, despeckle, bwClean, bwThreshold, brightness, contrast, grayscale, fixFaxAspect } =
        activeEntry.settings;
      setPages((prev) =>
        prev.map((p) => ({
          ...p,
          settings: {
            ...p.settings,
            invert,
            despeckle,
            bwClean,
            bwThreshold,
            brightness,
            contrast,
            grayscale,
            fixFaxAspect,
          },
        }))
      );
      onNotify(`Applied fax cleanup settings to all ${pages.length} page(s).`);
    };

    const rotatePage = (pageId: string, delta: number) => {
      pushHistory();
      setPages((prev) =>
        prev.map((p) =>
          p.id === pageId
            ? { ...p, settings: { ...p.settings, rotation: (p.settings.rotation + delta + 360) % 360 } }
            : p
        )
      );
    };

    const rotateAllPages = (delta: number) => {
      pushHistory();
      setPages((prev) =>
        prev.map((p) => ({
          ...p,
          settings: { ...p.settings, rotation: (p.settings.rotation + delta + 360) % 360 },
        }))
      );
      onNotify(`Rotated all ${pages.length} page(s) ${delta > 0 ? "clockwise" : "counter-clockwise"}.`);
    };

    const deletePage = (pageId: string) => {
      if (pages.length <= 1) {
        onNotify("A TIFF document must have at least one page.");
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
      const copy: TiffPageEntry = {
        id: `tif-dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        source: orig.source,
        settings: { ...orig.settings },
      };
      const next = [...pages];
      next.splice(idx + 1, 0, copy);
      setPages(next);
    };

    const appendPagesFromFile = async () => {
      const picked = await pickOpenFiles(true, "image");
      if (!picked.length) return;
      pushHistory();
      const added: TiffPageEntry[] = [];
      for (const file of picked) {
        const ext = getExtension(file.name);
        if (ext === "tif" || ext === "tiff") {
          const decoded = decodeTiffBytes(file.bytes);
          decoded.forEach((src) => added.push({ id: src.id, source: src, settings: { ...DEFAULT_FAX_SETTINGS } }));
        } else {
          const src = await imageBytesToTiffPage(file.bytes, file.name);
          added.push({ id: src.id, source: src, settings: { ...DEFAULT_FAX_SETTINGS } });
        }
      }
      if (added.length) {
        setPages((prev) => [...prev, ...added]);
        onNotify(`Added ${added.length} page(s) to TIFF.`);
      }
    };

    const renderFullPageCanvas = useCallback(
      async (entry: TiffPageEntry): Promise<HTMLCanvasElement> => {
        const eff = getEffectivePageDims(entry.source, entry.settings);
        const base = document.createElement("canvas");
        try {
          renderFaxPageToCanvas(entry.source, entry.settings, base, eff.width, eff.height);
          const fitBase = Math.min(1, 780 / Math.max(eff.width, 1));
          const dispW = Math.max(40, Math.round(eff.width * fitBase * scale));
          const pageAnns = annotations.filter((a) => a.pageId === entry.id);
          return await burnAnnotationsOntoCanvas(base, pageAnns, dispW, scale);
        } finally {
          base.width = 0;
          base.height = 0;
        }
      },
      [annotations, scale]
    );

    const applyCropToPage = async () => {
      if (!cropPageId || !cropRect || cropRect.w < 0.03 || cropRect.h < 0.03) {
        setCropPageId(null);
        setCropRect(null);
        return;
      }
      const entry = pages.find((p) => p.id === cropPageId);
      if (!entry) return;
      pushHistory();
      const full = await renderFullPageCanvas(entry);
      let cropped: HTMLCanvasElement;
      try {
        const sx = Math.round(cropRect.x * full.width);
        const sy = Math.round(cropRect.y * full.height);
        const sw = Math.max(10, Math.round(cropRect.w * full.width));
        const sh = Math.max(10, Math.round(cropRect.h * full.height));
        cropped = document.createElement("canvas");
        cropped.width = sw;
        cropped.height = sh;
        cropped.getContext("2d")!.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);
        const newSource: DecodedTiffPage = {
          ...entry.source,
          width: sw,
          height: sh,
          isFaxNonSquare: false,
          canvas: cropped,
        };
        setPages((prev) =>
          prev.map((p) =>
            p.id === cropPageId ? { ...p, source: newSource, settings: { ...DEFAULT_FAX_SETTINGS } } : p
          )
        );
      } finally {
        full.width = 0;
        full.height = 0;
      }
      setAnnotations((prev) => prev.filter((a) => a.pageId !== cropPageId));
      setCropPageId(null);
      setCropRect(null);
      onNotify("Page cropped.");
    };

    const saveTiffDocument = useCallback(
      async (saveAs = false, mode: "color" | "bw" = "color") => {
        try {
          let targetPath = saveAs ? null : tab.path;
          if (!targetPath) {
            const base = tab.title.replace(/\.[^.]+$/, "");
            const defName = mode === "bw" ? `${base}_fax.tif` : `${base}.tif`;
            targetPath = await pickSaveFile(defName, ["tif", "tiff"], "Multi-Page TIFF / Fax");
            if (!targetPath) return;
          }
          const canvases: HTMLCanvasElement[] = [];
          try {
            for (const p of pages) {
              canvases.push(await renderFullPageCanvas(p));
            }
            const bytes = encodeMultiPageTiff(canvases, mode, 200);
            await writeFileBytes(targetPath, bytes);
          } finally {
            for (const c of canvases) {
              c.width = 0;
              c.height = 0;
            }
          }
          const newTitle = targetPath.split(/[/\\]/).pop() || tab.title;
          onUpdateTabMeta({ path: targetPath, title: newTitle, dirty: false });
          onNotify(`Saved ${newTitle} (${pages.length} page${pages.length > 1 ? "s" : ""}, ${mode === "bw" ? "1-bit B&W Fax" : "Color"})`);
        } catch (err) {
          onNotify(`Save TIFF failed: ${String(err)}`);
        }
      },
      [pages, renderFullPageCanvas, tab.path, tab.title, onUpdateTabMeta, onNotify]
    );

    const exportCurrentPagePng = async () => {
      if (!activeEntry) return;
      try {
        const base = tab.title.replace(/\.[^.]+$/, "");
        const targetPath = await pickSaveFile(`${base}_page_${activeIdx + 1}.png`, ["png", "jpg"], "Image");
        if (!targetPath) return;
        const canvas = await renderFullPageCanvas(activeEntry);
        try {
          const isJpg = getExtension(targetPath) === "jpg";
          const blob = await new Promise<Blob | null>((res) =>
            canvas.toBlob(res, isJpg ? "image/jpeg" : "image/png", 0.94)
          );
          if (!blob) return;
          await writeFileBytes(targetPath, new Uint8Array(await blob.arrayBuffer()));
          onNotify(`Exported page ${activeIdx + 1} image.`);
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      } catch (err) {
        onNotify(`Export failed: ${String(err)}`);
      }
    };

    const handleExportPdf = useCallback(async () => {
      const items: Array<{ canvas: HTMLCanvasElement; ocrLines?: OcrLineResult[] }> = [];
      try {
        for (const p of pages) {
          items.push({
            canvas: await renderFullPageCanvas(p),
            ocrLines: ocrLinesByPage[p.id],
          });
        }
        const hasAnyOcr = items.some((it) => it.ocrLines && it.ocrLines.length > 0);
        const pdfBytes = hasAnyOcr
          ? await canvasesWithOcrToSearchablePdfBytes(items)
          : await canvasesToMultiPagePdfBytes(items.map((it) => it.canvas));
        const base = tab.title.replace(/\.[^.]+$/, "");
        onOpenNewPdfTab(`${base}.pdf`, pdfBytes);
        onNotify(
          hasAnyOcr
            ? `Converted ${pages.length}-page TIFF/Fax to searchable PDF!`
            : `Converted ${pages.length}-page TIFF/Fax to PDF in a new tab!`
        );
      } catch (err) {
        onNotify(`PDF conversion failed: ${String(err)}`);
      } finally {
        for (const it of items) {
          it.canvas.width = 0;
          it.canvas.height = 0;
        }
      }
    }, [pages, renderFullPageCanvas, ocrLinesByPage, tab.title, onOpenNewPdfTab, onNotify]);

    const runOcr = async (allPages = false) => {
      if (ocrBusy || pages.length === 0) return;
      setOcrBusy(true);
      try {
        const targets = allPages ? pages : [activeEntry || pages[0]];
        const nextLines: Record<string, OcrLineResult[]> = { ...ocrLinesByPage };
        const texts: string[] = [];
        let totalLines = 0;

        for (const entry of targets) {
          const canvas = await renderFullPageCanvas(entry);
          try {
            const pngBytes = await canvasToPngBytes(canvas);
            const res = await runOcrOnPngBytes(pngBytes);
            nextLines[entry.id] = res.lines;
            totalLines += res.lines.length;
            if (targets.length > 1) {
              const num = pages.findIndex((p) => p.id === entry.id) + 1;
              texts.push(`--- Page ${num} ---\n${res.text}`);
            } else {
              texts.push(res.text);
            }
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        }

        setOcrLinesByPage(nextLines);
        setOcrModalData({
          title: allPages ? `Fax OCR — All ${targets.length} Pages` : "Fax OCR — Current Page",
          text: texts.join("\n\n").trim(),
          lineCount: totalLines,
          pageCount: targets.length,
        });
      } catch (err) {
        onNotify(`OCR failed: ${String(err)}`);
      } finally {
        setOcrBusy(false);
      }
    };

    const rotateSelectedPages = (delta: number) => {
      if (selectedPageIds.size === 0) return;
      pushHistory();
      setPages((prev) =>
        prev.map((p) =>
          selectedPageIds.has(p.id)
            ? { ...p, settings: { ...p.settings, rotation: (p.settings.rotation + delta + 360) % 360 } }
            : p
        )
      );
      onNotify(`Rotated ${selectedPageIds.size} selected page(s).`);
    };

    const deleteSelectedPages = () => {
      if (selectedPageIds.size === 0) return;
      if (pages.length - selectedPageIds.size < 1) {
        onNotify("A TIFF document must keep at least one page.");
        return;
      }
      pushHistory();
      setPages((prev) => prev.filter((p) => !selectedPageIds.has(p.id)));
      setAnnotations((prev) => prev.filter((a) => !selectedPageIds.has(a.pageId)));
      setSelectedPageIds(new Set());
    };

    const extractSelectedToPdf = async () => {
      const targets =
        selectedPageIds.size > 0
          ? pages.filter((p) => selectedPageIds.has(p.id))
          : activeEntry
          ? [activeEntry]
          : [];
      if (targets.length === 0) return;
      const items: Array<{ canvas: HTMLCanvasElement; ocrLines?: OcrLineResult[] }> = [];
      try {
        for (const p of targets) {
          items.push({ canvas: await renderFullPageCanvas(p), ocrLines: ocrLinesByPage[p.id] });
        }
        const bytes = await canvasesWithOcrToSearchablePdfBytes(items);
        const base = tab.title.replace(/\.[^.]+$/, "");
        onOpenNewPdfTab(`${base}_${targets.length}_pages.pdf`, bytes);
        onNotify(`Extracted ${targets.length} page(s) to a new PDF tab.`);
      } finally {
        for (const it of items) {
          it.canvas.width = 0;
          it.canvas.height = 0;
        }
      }
    };

    const fitWidth = () => {
      const vp = viewportRef.current;
      if (!vp || !activeEntry) return;
      const eff = getEffectivePageDims(activeEntry.source, activeEntry.settings);
      const fitBase = Math.min(1, 780 / Math.max(eff.width, 1));
      const baseW = Math.max(40, eff.width * fitBase);
      const availW = Math.max(320, vp.clientWidth - 72);
      setScale(Math.max(0.3, Math.min(3, Number((availW / baseW).toFixed(2)))));
    };

    const handleThumbClick = (e: React.MouseEvent, entry: TiffPageEntry, idx: number) => {
      if (e.ctrlKey || e.metaKey) {
        setSelectedPageIds((prev) => {
          const next = new Set(prev);
          if (next.has(entry.id)) next.delete(entry.id);
          else next.add(entry.id);
          return next;
        });
        lastClickedIdxRef.current = idx;
      } else if (e.shiftKey && lastClickedIdxRef.current !== null) {
        const start = Math.min(lastClickedIdxRef.current, idx);
        const end = Math.max(lastClickedIdxRef.current, idx);
        const next = new Set(selectedPageIds);
        for (let i = start; i <= end; i++) {
          if (pages[i]) next.add(pages[i].id);
        }
        setSelectedPageIds(next);
      } else {
        setSelectedPageIds(new Set());
        lastClickedIdxRef.current = idx;
        scrollToPage(entry.id);
      }
    };

    const getSessionDraft = useCallback(async () => {
      try {
        if (pages.length === 0) return { bytes: tab.bytes };
        const canvases: HTMLCanvasElement[] = [];
        for (const p of pages) {
          canvases.push(await renderFullPageCanvas(p));
        }
        return { bytes: encodeMultiPageTiff(canvases, "color") };
      } catch {
        return { bytes: tab.bytes };
      }
    }, [pages, renderFullPageCanvas, tab.bytes]);

    useImperativeHandle(
      ref,
      () => ({
        save: (saveAs) => saveTiffDocument(saveAs, "color"),
        exportPdf: handleExportPdf,
        print: () => window.print(),
        toggleSidebar: () => setShowSidebar((s) => !s),
        getSessionDraft,
      }),
      [saveTiffDocument, handleExportPdf, getSessionDraft]
    );

    // Keyboard shortcuts inside TIFF/Fax editor (only when focused)
    useEffect(() => {
      if (!isFocused) return;
      const onKey = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        const ctrl = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();

        if (ctrl && k === "z") {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if (ctrl && k === "y") {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (ctrl && (e.key === "=" || e.key === "+")) {
          e.preventDefault();
          setScale((v) => Math.min(3.5, Number((v + 0.15).toFixed(2))));
          return;
        }
        if (ctrl && e.key === "-") {
          e.preventDefault();
          setScale((v) => Math.max(0.3, Number((v - 0.15).toFixed(2))));
          return;
        }
        if (ctrl && e.key === "0") {
          e.preventDefault();
          setScale(1);
          return;
        }
        if (ctrl && k === "d" && selectedId) {
          e.preventDefault();
          const orig = annotations.find((a) => a.id === selectedId);
          if (orig) {
            const cloneId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
            pushHistory();
            setAnnotations((prev) => [...prev, cloneAnnotationWithOffset(orig, cloneId, 0.025, 0.025)]);
            setSelectedId(cloneId);
          }
          return;
        }
        if (ctrl && k === "c" && selectedId) {
          const orig = annotations.find((a) => a.id === selectedId);
          if (orig) {
            e.preventDefault();
            clipboardAnnRef.current = orig;
            onNotify("Copied annotation (Ctrl+V to paste)");
          }
          return;
        }
        if (ctrl && k === "v" && clipboardAnnRef.current) {
          const orig = clipboardAnnRef.current;
          const targetPageId = activePageId || pages[0]?.id || orig.pageId;
          e.preventDefault();
          const cloneId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
          pushHistory();
          setAnnotations((prev) => [
            ...prev,
            cloneAnnotationWithOffset(orig, cloneId, 0.02, 0.02, targetPageId),
          ]);
          setSelectedId(cloneId);
          return;
        }
        if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
          e.preventDefault();
          pushHistory();
          setAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
          setSelectedId(null);
          return;
        }
        if (selectedId && !ctrl && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
          const targetAnn = annotations.find((a) => a.id === selectedId);
          if (targetAnn) {
            e.preventDefault();
            const step = e.shiftKey ? 0.015 : 0.0025;
            const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
            const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
            pushHistory();
            setAnnotations((prev) =>
              prev.map((a) => (a.id === selectedId ? nudgeAnnotation(a, dx, dy) : a))
            );
          }
          return;
        }
        if (ctrl || e.altKey) return;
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
          setPendingStampMeta(null);
          setSelectedId(null);
          setCropPageId(null);
          setCropRect(null);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [isFocused, selectedId, annotations, activePageId, pages, handleUndo, handleRedo, pushHistory, onNotify]);

    const scrollToPage = (pageId: string) => {
      setActivePageId(pageId);
      document.getElementById(`tiff-page-${pageId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const handleInsertImageStamp = async () => {
      const picked = await pickOpenFiles(false, "image");
      if (!picked[0]) return;
      const blob = new Blob([picked[0].bytes as unknown as BlobPart]);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setPendingStampUrl(reader.result);
          setTool("imageStamp");
          onNotify("Click on any page to place stamp.");
        }
      };
      reader.readAsDataURL(blob);
    };

    const s = activeEntry?.settings || DEFAULT_FAX_SETTINGS;

    return (
      <div className="editor-shell">
        {/* Clean Main Subbar */}
        <div className="editor-subbar">
          <div className="subbar-group">
            <button
              className={`icon-btn ${showSidebar ? "active" : ""}`}
              onClick={() => setShowSidebar((v) => !v)}
              title="Toggle TIFF Page Organizer (Ctrl+B)"
            >
              <PanelLeft size={15} /> Pages ({pages.length})
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={handleUndo} disabled={undoStack.length === 0} title="Undo">
              <Undo2 size={15} />
            </button>
            <button className="icon-btn" onClick={handleRedo} disabled={redoStack.length === 0} title="Redo">
              <Redo2 size={15} />
            </button>
            <div className="divider-v" />
            <button
              className="icon-btn"
              onClick={() => activeEntry && rotatePage(activeEntry.id, -90)}
              title="Rotate Page Left 90°"
            >
              <RotateCcw size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={() => activeEntry && rotatePage(activeEntry.id, 90)}
              title="Rotate Page Right 90°"
            >
              <RotateCw size={15} /> Rotate
            </button>
            {pages.length > 1 && (
              <button
                className="icon-btn"
                style={{ fontSize: 11.5 }}
                onClick={() => rotateAllPages(90)}
                title="Rotate All Pages 90° Right"
              >
                All 90°
              </button>
            )}
            <button
              className="icon-btn"
              onClick={() => updateActiveSettings({ flipH: !s.flipH })}
              title="Flip Horizontal"
            >
              <FlipHorizontal2 size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={() => updateActiveSettings({ flipV: !s.flipV })}
              title="Flip Vertical"
            >
              <FlipVertical2 size={15} />
            </button>
            <button
              className={`icon-btn ${cropPageId ? "active" : ""}`}
              onClick={() => {
                if (cropPageId) {
                  setCropPageId(null);
                  setCropRect(null);
                } else if (activeEntry) {
                  setCropPageId(activeEntry.id);
                  setCropRect(null);
                }
              }}
              title="Crop Current Page"
            >
              <Crop size={15} /> Crop
            </button>
            {cropPageId && cropRect && (
              <>
                <button className="icon-btn primary" style={{ height: 26 }} onClick={applyCropToPage}>
                  <Check size={14} /> Apply
                </button>
                <button
                  className="icon-btn"
                  style={{ height: 26 }}
                  onClick={() => {
                    setCropPageId(null);
                    setCropRect(null);
                  }}
                >
                  <X size={14} />
                </button>
              </>
            )}
            <div className="divider-v" />
            <button
              className={`icon-btn ${tool === "imageStamp" && pendingStampMeta?.label === "Checkmark Box [✓]" ? "active" : ""}`}
              onClick={() => activateQuickStamp(createCheckBoxStampMeta())}
              title="Stamp Checkmark Box [✓] — click items on list (Esc to finish)"
              style={{ color: "#15803d" }}
            >
              <CheckSquare size={15} />
            </button>
            <button
              className={`icon-btn ${tool === "imageStamp" && pendingStampMeta?.label === "X Box [✗]" ? "active" : ""}`}
              onClick={() => activateQuickStamp(createXBoxStampMeta())}
              title="Stamp X Box [✗] — mark unfinished item (Esc to finish)"
              style={{ color: "#dc2626" }}
            >
              <SquareX size={15} />
            </button>
            <button
              className={`icon-btn ${tool === "imageStamp" && pendingStampMeta?.label === "IN PROGRESS" ? "active" : ""}`}
              onClick={() => activateQuickStamp(createInProgressStampMeta())}
              title="Stamp 'IN PROGRESS' on page"
              style={{ color: "#d97706", fontSize: 11.5, fontWeight: 600 }}
            >
              <Clock size={14} /> In Progress
            </button>
            <button
              className="icon-btn"
              onClick={() => setShowStampModal(true)}
              title="All Quick Stamps"
            >
              <Stamp size={14} />
            </button>
            <button
              className={`icon-btn ${snapEnabled ? "active" : ""}`}
              onClick={toggleSnap}
              title={
                snapEnabled
                  ? "Smart Layout Snap is ON — snaps stamps & text to page layout & marks (hold Alt to bypass)"
                  : "Smart Layout Snap is OFF — click to enable snapping"
              }
              style={{ fontSize: 11.5 }}
            >
              <Magnet size={14} /> Snap
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${showFaxPanel ? "active" : ""}`}
              onClick={() => setShowFaxPanel((v) => !v)}
              title="IrfanView-Style Fax Cleanup & Enhancement Tools"
            >
              <SlidersHorizontal size={15} /> Fax Tools
            </button>
            <button
              className={`icon-btn ${ocrBusy ? "active" : ""}`}
              disabled={ocrBusy}
              onClick={() => runOcr(false)}
              title="Run offline Windows OCR on current fax page"
            >
              <ScanText size={15} /> {ocrBusy ? "OCR..." : "OCR"}
            </button>
            {pages.length > 1 && (
              <button
                className="icon-btn"
                disabled={ocrBusy}
                style={{ fontSize: 11.5 }}
                onClick={() => runOcr(true)}
                title="Run offline Windows OCR on all fax pages"
              >
                OCR All
              </button>
            )}
          </div>

          <div className="subbar-group">
            <button
              className="icon-btn"
              style={{ fontSize: 11.5 }}
              onClick={() => saveTiffDocument(true, "bw")}
              title="Save compact 1-bit B&W Fax multi-page TIFF"
            >
              <Download size={14} /> B&amp;W Fax TIF
            </button>
            <button
              className="icon-btn"
              style={{ fontSize: 11.5 }}
              onClick={exportCurrentPagePng}
              title="Export current page as PNG or JPG"
            >
              Page PNG
            </button>
            <button className="icon-btn primary" style={{ height: 28 }} onClick={handleExportPdf}>
              <FileOutput size={14} /> To PDF
            </button>
            <div className="divider-v" />
            <button
              className="mini-icon-btn"
              disabled={activeIdx <= 0}
              onClick={() => pages[activeIdx - 1] && scrollToPage(pages[activeIdx - 1].id)}
              title="Previous Page"
            >
              <ChevronUp size={15} />
            </button>
            <span style={{ fontSize: 12, fontWeight: 500, minWidth: 44, textAlign: "center" }}>
              {activeIdx + 1} / {pages.length}
            </span>
            <button
              className="mini-icon-btn"
              disabled={activeIdx >= pages.length - 1}
              onClick={() => pages[activeIdx + 1] && scrollToPage(pages[activeIdx + 1].id)}
              title="Next Page"
            >
              <ChevronDown size={15} />
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={fitWidth} title="Fit Page Width">
              <Maximize2 size={14} />
            </button>
            <button className="icon-btn" onClick={() => setScale((v) => Math.max(0.3, Number((v - 0.15).toFixed(2))))} title="Zoom Out (or Ctrl+Scroll)">
              <ZoomOut size={15} />
            </button>
            <button className="icon-btn" style={{ minWidth: 46, fontSize: 12 }} onClick={() => setScale(1)}>
              {Math.round(scale * 100)}%
            </button>
            <button className="icon-btn" onClick={() => setScale((v) => Math.min(3, Number((v + 0.15).toFixed(2))))}>
              <ZoomIn size={15} />
            </button>
          </div>
        </div>

        {/* Clean IrfanView-style Fax Cleanup Bar */}
        {showFaxPanel && activeEntry && (
          <div className="fax-tools-bar">
            <button
              className={`icon-btn ${s.invert ? "active" : ""}`}
              style={{ height: 26, fontSize: 12 }}
              onClick={() => updateActiveSettings({ invert: !s.invert })}
              title="Invert / Negative colors (fixes white-on-black faxes)"
            >
              <Contrast size={14} /> Invert
            </button>
            <button
              className={`icon-btn ${s.despeckle ? "active" : ""}`}
              style={{ height: 26, fontSize: 12 }}
              onClick={() => updateActiveSettings({ despeckle: !s.despeckle })}
              title="Remove stray fax noise dots (Despeckle)"
            >
              <Sparkles size={14} /> Despeckle
            </button>
            <button
              className={`icon-btn ${s.bwClean ? "active" : ""}`}
              style={{ height: 26, fontSize: 12 }}
              onClick={() => updateActiveSettings({ bwClean: !s.bwClean })}
              title="Clean crisp 1-bit black & white threshold"
            >
              B&amp;W Clean
            </button>
            {s.bwClean && (
              <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5 }}>
                Thr
                <input
                  type="range"
                  min={60}
                  max={235}
                  value={s.bwThreshold}
                  onChange={(e) => updateActiveSettings({ bwThreshold: Number(e.target.value) }, false)}
                  style={{ width: 68, accentColor: "var(--accent)" }}
                />
              </label>
            )}
            {activeEntry.source.isFaxNonSquare && (
              <button
                className={`icon-btn ${s.fixFaxAspect ? "active" : ""}`}
                style={{ height: 26, fontSize: 12 }}
                onClick={() => updateActiveSettings({ fixFaxAspect: !s.fixFaxAspect })}
                title="Fix 204×98 DPI standard fax vertical squish"
              >
                Fix Fax Aspect
              </button>
            )}
            <div className="divider-v" />
            <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "var(--text-secondary)" }}>
              Straighten
              <input
                type="range"
                min={-10}
                max={10}
                step={0.5}
                value={s.deskewDeg}
                onChange={(e) => updateActiveSettings({ deskewDeg: Number(e.target.value) }, false)}
                style={{ width: 72, accentColor: "var(--accent)" }}
              />
              <span style={{ minWidth: 28 }}>{s.deskewDeg}°</span>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "var(--text-secondary)" }}>
              Contrast
              <input
                type="range"
                min={60}
                max={180}
                value={s.contrast}
                onChange={(e) => updateActiveSettings({ contrast: Number(e.target.value) }, false)}
                style={{ width: 64, accentColor: "var(--accent)" }}
              />
            </label>
            {pages.length > 1 && (
              <button
                className="icon-btn"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={applySettingsToAllPages}
                title="Apply current Invert/Despeckle/B&W/Contrast cleanup to every page"
              >
                Apply All
              </button>
            )}
            <button
              className="icon-btn"
              style={{ height: 26, fontSize: 11.5 }}
              onClick={() => updateActiveSettings({ ...DEFAULT_FAX_SETTINGS })}
              title="Reset cleanup filters on current page"
            >
              Reset
            </button>
          </div>
        )}

        {/* Main Split: Collapsible TIFF Page Sidebar + Canvas Viewport */}
        <div className="pdf-main-split">
          {showSidebar && (
            <aside className="pdf-sidebar">
              <div className="pdf-sidebar-header">
                <span>TIFF / Fax Pages</span>
                <span style={{ fontWeight: 400, color: "var(--text-muted)", fontSize: 11 }}>Ctrl+Click multi</span>
              </div>
              <div className="pdf-sidebar-actions">
                <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={appendPagesFromFile}>
                  <FilePlus2 size={13} /> Add TIFF / Image
                </button>
              </div>
              {selectedPageIds.size > 0 && (
                <div className="batch-bar">
                  <span>{selectedPageIds.size} selected</span>
                  <div style={{ display: "flex", gap: 2 }}>
                    <button className="mini-icon-btn" title="Rotate selected 90°" onClick={() => rotateSelectedPages(90)}>
                      <RotateCw size={12} />
                    </button>
                    <button className="mini-icon-btn" title="Extract selected to PDF" onClick={extractSelectedToPdf}>
                      <Scissors size={12} />
                    </button>
                    <button className="mini-icon-btn danger" title="Delete selected pages" onClick={deleteSelectedPages}>
                      <Trash2 size={12} />
                    </button>
                    <button className="mini-icon-btn" title="Clear selection" onClick={() => setSelectedPageIds(new Set())}>
                      <X size={12} />
                    </button>
                  </div>
                </div>
              )}
              <div className="pdf-thumbs-list">
                {pages.map((entry, idx) => {
                  const isMulti = selectedPageIds.has(entry.id);
                  return (
                    <div
                      key={entry.id}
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
                      className={`thumb-card ${isMulti ? "multi-selected" : entry.id === activePageId ? "active" : ""}`}
                      onClick={(e) => handleThumbClick(e, entry, idx)}
                    >
                      <div className="thumb-canvas-wrap">
                        <TiffThumb entry={entry} />
                      </div>
                      <div className="thumb-footer">
                        <span style={{ fontWeight: 600 }}>{idx + 1}</span>
                        <div className="thumb-mini-actions" onClick={(e) => e.stopPropagation()}>
                          <button className="mini-icon-btn" title="Rotate Left" onClick={() => rotatePage(entry.id, -90)}>
                            <RotateCcw size={12} />
                          </button>
                          <button className="mini-icon-btn" title="Rotate Right" onClick={() => rotatePage(entry.id, 90)}>
                            <RotateCw size={12} />
                          </button>
                          <button className="mini-icon-btn" title="Duplicate Page" onClick={() => duplicatePage(entry.id)}>
                            <CopyPlus size={12} />
                          </button>
                          <button className="mini-icon-btn danger" title="Delete Page" onClick={() => deletePage(entry.id)}>
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </aside>
          )}

          <div ref={viewportRef} className="pdf-viewport">
            {pages.map((entry, idx) => (
              <div key={entry.id} onPointerDown={() => handleActivateTiffPage(entry.id)}>
                <TiffPageCard
                  entry={entry}
                  index={idx}
                  scale={scale}
                  tool={tool}
                  style={style}
                  annotations={annotationsByPage.get(entry.id) || EMPTY_TIFF_ANNOTATIONS}
                  selectedId={selectedId}
                  pendingStampUrl={pendingStampUrl}
                  pendingStampMeta={pendingStampMeta}
                  snapEnabled={snapEnabled}
                  layoutLines={ocrLinesByPage[entry.id]}
                  cropActive={cropPageId === entry.id}
                  cropRect={cropPageId === entry.id ? cropRect : null}
                  onCropChange={setCropRect}
                  onBeginTransform={pushHistory}
                  onSelect={setSelectedId}
                  onAdd={handleAddTiffAnnotation}
                  onUpdate={handleUpdateTiffAnnotation}
                  onDelete={handleDeleteTiffAnnotation}
                  onSwitchTool={setTool}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Same clean floating tool dock with high-contrast cursors */}
        <FloatingToolbar
          tool={tool}
          style={style}
          hasSelection={selectedId !== null}
          activeStampLabel={pendingStampMeta?.label || null}
          onSelectTool={(nextTool) => {
            setTool(nextTool);
            if (nextTool !== "imageStamp") setPendingStampMeta(null);
            if (nextTool === "text" && style.color === "#fde047") {
              setStyle((st) => ({ ...st, color: "#111827" }));
            }
          }}
          onChangeStyle={(patch) => setStyle((st) => ({ ...st, ...patch }))}
          onOpenSignature={() => setShowSignatureModal(true)}
          onOpenStamp={() => setShowStampModal(true)}
          onInsertImageStamp={() => {
            setPendingStampMeta(null);
            handleInsertImageStamp();
          }}
          onDeleteSelected={() => {
            if (!selectedId) return;
            pushHistory();
            setAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
            setSelectedId(null);
          }}
        />

        {showSignatureModal && (
          <SignatureModal
            onClose={() => setShowSignatureModal(false)}
            onApply={(dataUrl) => {
              setPendingStampMeta(null);
              setPendingStampUrl(dataUrl);
              setTool("signature");
              setShowSignatureModal(false);
              onNotify("Click anywhere on a page to stamp your signature.");
            }}
          />
        )}

        {showStampModal && (
          <StampModal
            onClose={() => setShowStampModal(false)}
            onApply={(meta) => {
              setPendingStampMeta(meta);
              setPendingStampUrl(meta.dataUrl);
              setTool("imageStamp");
              setShowStampModal(false);
              onNotify(
                meta.keepToolActive
                  ? `Click items to stamp ${meta.label} (press Esc when done).`
                  : `Click anywhere on a page to place "${meta.label}" stamp.`
              );
            }}
          />
        )}

        {ocrModalData && (
          <OcrModal
            title={ocrModalData.title}
            text={ocrModalData.text}
            lineCount={ocrModalData.lineCount}
            pageCount={ocrModalData.pageCount}
            onClose={() => setOcrModalData(null)}
            onExportSearchablePdf={() => {
              setOcrModalData(null);
              handleExportPdf();
            }}
          />
        )}
      </div>
    );
  }
);
