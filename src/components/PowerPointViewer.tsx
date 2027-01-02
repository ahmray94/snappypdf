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
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  FileOutput,
  ImagePlus,
  Maximize2,
  Moon,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  Redo2,
  Search,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { DocumentTab } from "../types/document";
import { EditorHandle, JumpToTargetSpec } from "../types/editor";
import { useInViewport } from "../hooks/useInViewport";
import {
  PptxParagraph,
  PptxPresentation,
  PptxShapeElement,
  PptxSlide,
  buildPptxBytes,
  createBlankPptxSlide,
  createStarterPresentation,
  parsePptxBytes,
} from "../utils/pptxIO";
import { pptxSlidesToPdfBytes } from "../utils/pdfExport";
import { bytesToBase64 } from "../utils/binaryUtils";
import { pickOpenFiles, pickSaveFile, writeFileBytes } from "../utils/tauriBridge";

interface PowerPointViewerProps {
  tab: DocumentTab;
  isFocused?: boolean;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

function getShapeClipStyle(geom?: string): React.CSSProperties {
  if (!geom || geom === "rect") return {};
  if (geom === "roundRect" || geom === "snip1Rect" || geom === "round2SameRect") {
    return { borderRadius: 14 };
  }
  if (geom === "ellipse" || geom === "oval") {
    return { borderRadius: "50%" };
  }
  if (geom === "triangle" || geom === "rtTriangle") {
    return { clipPath: "polygon(50% 0%, 0% 100%, 100% 100%)" };
  }
  if (geom === "diamond") {
    return { clipPath: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)" };
  }
  if (geom === "rightArrow") {
    return { clipPath: "polygon(0% 25%, 65% 25%, 65% 0%, 100% 50%, 65% 100%, 65% 75%, 0% 75%)" };
  }
  if (geom === "leftArrow") {
    return { clipPath: "polygon(35% 0%, 35% 25%, 100% 25%, 100% 75%, 35% 75%, 35% 100%, 0% 50%)" };
  }
  if (geom === "upArrow") {
    return { clipPath: "polygon(50% 0%, 100% 35%, 75% 35%, 75% 100%, 25% 100%, 25% 35%, 0% 35%)" };
  }
  if (geom === "downArrow") {
    return { clipPath: "polygon(25% 0%, 75% 0%, 75% 65%, 100% 65%, 50% 100%, 0% 65%, 25% 65%)" };
  }
  return {};
}

function renderParagraphsJsx(paragraphs: PptxParagraph[], pxPerPt: number, keyPrefix: string) {
  return paragraphs.map((p, pIdx) => {
    const hasContent = p.runs.some((r) => r.text.length > 0);
    const padLeft = (p.level || 0) * 18 * pxPerPt;
    const firstRunSize = (p.runs[0]?.fontSizePt || 14) * pxPerPt;
    const firstRunColor = p.runs[0]?.color || "#111827";

    return (
      <div
        key={`${keyPrefix}-p-${pIdx}`}
        style={{
          textAlign: p.align || "left",
          paddingLeft: padLeft,
          marginBottom: Math.max(2, firstRunSize * 0.22),
          lineHeight: 1.26,
          minHeight: hasContent ? undefined : firstRunSize * 0.9,
          display: p.bullet ? "flex" : "block",
          gap: p.bullet ? 6 : undefined,
          alignItems: p.bullet ? "baseline" : undefined,
        }}
      >
        {p.bullet && (
          <span
            style={{
              flexShrink: 0,
              fontSize: firstRunSize,
              color: firstRunColor,
              fontWeight: 700,
            }}
          >
            {p.bullet}
          </span>
        )}
        <span style={{ flex: p.bullet ? 1 : undefined }}>
          {p.runs.map((r, rIdx) => {
            if (r.text === "\n") return <br key={rIdx} />;
            const deco = [r.underline ? "underline" : "", r.strike ? "line-through" : ""]
              .filter(Boolean)
              .join(" ");
            return (
              <span
                key={rIdx}
                style={{
                  fontSize: (r.fontSizePt || 14) * pxPerPt,
                  fontWeight: r.bold ? 700 : 400,
                  fontStyle: r.italic ? "italic" : "normal",
                  textDecoration: deco || undefined,
                  color: r.color || "#111827",
                  fontFamily: r.fontFamily
                    ? `"${r.fontFamily}", "Segoe UI", Arial, sans-serif`
                    : '"Segoe UI", Arial, sans-serif',
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {r.text}
              </span>
            );
          })}
        </span>
      </div>
    );
  });
}

interface SlideCanvasProps {
  slide: PptxSlide;
  logicalWidth: number;
  logicalHeight: number;
  widthPt: number;
  targetWidthPx: number;
  interactive?: boolean;
  editMode?: boolean;
  selectedElementIdx?: number | null;
  onSelectElement?: (idx: number) => void;
  idPrefix?: string;
}

const SlideCanvas: React.FC<SlideCanvasProps> = React.memo(
  ({
    slide,
    logicalWidth,
    logicalHeight,
    widthPt,
    targetWidthPx,
    interactive = false,
    editMode = false,
    selectedElementIdx = null,
    onSelectElement,
    idPrefix = "stage",
  }) => {
    const scaleFactor = targetWidthPx / Math.max(1, logicalWidth);
    const targetHeightPx = Math.round(logicalHeight * scaleFactor);
    const pxPerPt = logicalWidth / Math.max(1, widthPt);

    const bgStyle: React.CSSProperties = {
      width: logicalWidth,
      height: logicalHeight,
      position: "relative",
      overflow: "hidden",
      backgroundColor: slide.bgColor || "#ffffff",
      backgroundImage: slide.bgImageUrl
        ? `url("${slide.bgImageUrl}")`
        : slide.bgGradient || undefined,
      backgroundSize: slide.bgImageUrl ? "cover" : undefined,
      backgroundPosition: "center",
      transform: `scale(${scaleFactor})`,
      transformOrigin: "top left",
      userSelect: interactive ? "text" : "none",
      pointerEvents: interactive ? "auto" : "none",
    };

    return (
      <div
        style={{
          width: targetWidthPx,
          height: targetHeightPx,
          overflow: "hidden",
          position: "relative",
          flexShrink: 0,
        }}
      >
        <div style={bgStyle}>
          {slide.elements.map((el, idx) => {
            const left = el.x * logicalWidth;
            const top = el.y * logicalHeight;
            const w = el.w * logicalWidth;
            const h = el.h * logicalHeight;

            if (el.kind === "image") {
              const isSelected = editMode && selectedElementIdx === idx;
              return (
                <img
                  key={idx}
                  src={el.dataUrl}
                  alt=""
                  draggable={false}
                  onClick={
                    editMode && onSelectElement
                      ? (e) => {
                          e.stopPropagation();
                          onSelectElement(idx);
                        }
                      : undefined
                  }
                  style={{
                    position: "absolute",
                    left,
                    top,
                    width: w,
                    height: h,
                    objectFit: "fill",
                    transform: el.rot ? `rotate(${el.rot}deg)` : undefined,
                    pointerEvents: editMode ? "auto" : "none",
                    cursor: editMode ? "pointer" : undefined,
                    outline: isSelected ? "3px solid #2563eb" : undefined,
                  }}
                />
              );
            }

            if (el.kind === "line") {
              const sw = Math.max(1.5, el.widthPt * pxPerPt);
              const x1 = el.flipH ? w : 0;
              const y1 = el.flipV ? h : 0;
              const x2 = el.flipH ? 0 : w;
              const y2 = el.flipV ? 0 : h;
              const pad = Math.max(8, sw * 4);
              const markerId = `pptx-arrow-${idPrefix}-${slide.index}-${idx}`;
              return (
                <svg
                  key={idx}
                  width={Math.max(2, w) + pad * 2}
                  height={Math.max(2, h) + pad * 2}
                  style={{
                    position: "absolute",
                    left: left - pad,
                    top: top - pad,
                    overflow: "visible",
                    pointerEvents: "none",
                  }}
                >
                  {el.hasEndArrow && (
                    <defs>
                      <marker
                        id={markerId}
                        markerWidth="8"
                        markerHeight="8"
                        refX="6"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M 0 1 L 7 4 L 0 7 z" fill={el.color} />
                      </marker>
                    </defs>
                  )}
                  <line
                    x1={x1 + pad}
                    y1={y1 + pad}
                    x2={x2 + pad}
                    y2={y2 + pad}
                    stroke={el.color}
                    strokeWidth={sw}
                    strokeLinecap="round"
                    markerEnd={el.hasEndArrow ? `url(#${markerId})` : undefined}
                  />
                </svg>
              );
            }

            if (el.kind === "table") {
              return (
                <div
                  key={idx}
                  style={{
                    position: "absolute",
                    left,
                    top,
                    width: w,
                    minHeight: h,
                    overflow: "hidden",
                  }}
                >
                  <table
                    style={{
                      width: "100%",
                      height: "100%",
                      borderCollapse: "collapse",
                      tableLayout: "fixed",
                    }}
                  >
                    <colgroup>
                      {el.colFractions.map((fr, cIdx) => (
                        <col key={cIdx} style={{ width: `${(fr * 100).toFixed(2)}%` }} />
                      ))}
                    </colgroup>
                    <tbody>
                      {el.rows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => {
                            if (cell.merged) return null;
                            return (
                              <td
                                key={cIdx}
                                colSpan={cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
                                rowSpan={cell.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined}
                                style={{
                                  border: "1px solid #cbd5e1",
                                  padding: "5px 7px",
                                  verticalAlign: "middle",
                                  backgroundColor:
                                    cell.fillColor ||
                                    (rIdx === 0 ? "#e2e8f0" : rIdx % 2 === 1 ? "#ffffff" : "#f8fafc"),
                                }}
                              >
                                {renderParagraphsJsx(cell.paragraphs, pxPerPt, `t-${idx}-${rIdx}-${cIdx}`)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }

            // Shape / Text box
            const shape = el as PptxShapeElement;
            const isSelected = editMode && selectedElementIdx === idx;
            const justifyContent =
              shape.vAlign === "middle"
                ? "center"
                : shape.vAlign === "bottom"
                ? "flex-end"
                : "flex-start";

            return (
              <div
                key={idx}
                onClick={
                  editMode && onSelectElement
                    ? (e) => {
                        e.stopPropagation();
                        onSelectElement(idx);
                      }
                    : undefined
                }
                style={{
                  position: "absolute",
                  left,
                  top,
                  width: w,
                  height: h,
                  backgroundColor: shape.fillGradient ? undefined : shape.fillColor,
                  backgroundImage: shape.fillGradient,
                  opacity: shape.fillOpacity !== undefined ? shape.fillOpacity : 1,
                  border:
                    shape.borderColor && shape.borderWidthPt
                      ? `${Math.max(1, shape.borderWidthPt * pxPerPt)}px solid ${shape.borderColor}`
                      : undefined,
                  outline: isSelected
                    ? "3px solid #2563eb"
                    : editMode
                    ? "1px dashed rgba(37,99,235,0.4)"
                    : undefined,
                  cursor: editMode ? "pointer" : undefined,
                  transform: shape.rot ? `rotate(${shape.rot}deg)` : undefined,
                  display: "flex",
                  flexDirection: "column",
                  justifyContent,
                  padding: "6px 10px",
                  overflow: "visible",
                  ...getShapeClipStyle(shape.presetGeom),
                }}
              >
                {renderParagraphsJsx(shape.paragraphs, pxPerPt, `s-${idx}`)}
              </div>
            );
          })}
        </div>
      </div>
    );
  }
);

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function slidePlainText(slide: PptxSlide): string {
  const parts: string[] = [];
  for (const el of slide.elements) {
    if (el.kind === "shape") {
      for (const p of el.paragraphs) {
        parts.push(p.runs.map((r) => r.text).join(""));
      }
    } else if (el.kind === "table") {
      for (const row of el.rows) {
        for (const cell of row) {
          for (const p of cell.paragraphs) {
            parts.push(p.runs.map((r) => r.text).join(""));
          }
        }
      }
    }
  }
  if (slide.notes) parts.push(slide.notes);
  return parts.join(" ");
}

export const PowerPointViewer = forwardRef<EditorHandle, PowerPointViewerProps>(
  ({ tab, isFocused = true, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
    const [pres, setPres] = useState<PptxPresentation | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [currentIdx, setCurrentIdx] = useState(0);
    const [showSidebar, setShowSidebar] = useState(true);
    const [showNotes, setShowNotes] = useState(false);
    const [zoom, setZoom] = useState<number | "fit">("fit");
    const [stageSize, setStageSize] = useState({ w: 960, h: 600 });

    // Edit Mode & Deck Builder
    const [editMode, setEditMode] = useState(false);
    const [selectedElIdx, setSelectedElIdx] = useState<number | null>(null);
    const undoStackRef = useRef<PptxPresentation[]>([]);
    const redoStackRef = useRef<PptxPresentation[]>([]);
    const hasEditedRef = useRef(false);
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);

    // Search
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [matchSlideIndices, setMatchSlideIndices] = useState<number[]>([]);
    const [activeMatchPos, setActiveMatchPos] = useState(0);

    // Presenter Mode
    const [isPresenting, setIsPresenting] = useState(false);
    const [isPrinting, setIsPrinting] = useState(false);
    const [blackout, setBlackout] = useState(false);
    const [presentShowNotes, setPresentShowNotes] = useState(false);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [windowDims, setWindowDims] = useState({
      w: typeof window !== "undefined" ? window.innerWidth : 1280,
      h: typeof window !== "undefined" ? window.innerHeight : 720,
    });

    const stageRef = useRef<HTMLDivElement>(null);

    // Parse PPTX on mount (or open starter deck when creating a new blank presentation)
    useEffect(() => {
      let alive = true;
      setLoading(true);
      setLoadError(null);
      if (tab.bytes.length === 0) {
        const starter = createStarterPresentation(tab.title.replace(/\.pptx$/i, "") || "New Presentation");
        setPres(starter);
        setCurrentIdx(0);
        setEditMode(true);
        hasEditedRef.current = true;
        setLoading(false);
        return;
      }
      parsePptxBytes(tab.bytes)
        .then((parsed) => {
          if (!alive) return;
          setPres(parsed);
          setCurrentIdx(0);
          hasEditedRef.current = false;
          if (parsed.slides.some((s) => s.notes.trim().length > 0)) {
            setShowNotes(true);
          }
        })
        .catch((err) => {
          if (!alive) return;
          setLoadError(String(err));
          onNotify(`Could not open PowerPoint file: ${String(err)}`);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
      return () => {
        alive = false;
      };
    }, [tab.id, onNotify]);

    // Observe main stage size for crisp Fit-to-View (ignore hidden 0x0 tab measurements)
    useEffect(() => {
      const el = stageRef.current;
      if (!el) return;
      const update = () => {
        if (el.clientWidth > 40 && el.clientHeight > 40) {
          setStageSize({ w: el.clientWidth, h: el.clientHeight });
        }
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, [showSidebar, showNotes, pres]);

    // Track window resize & fullscreen exit during presenter mode
    useEffect(() => {
      const onResize = () => {
        setWindowDims({ w: window.innerWidth, h: window.innerHeight });
      };
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }, []);

    // Presenter timer
    useEffect(() => {
      if (!isPresenting) return;
      setElapsedSec(0);
      const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
      return () => window.clearInterval(id);
    }, [isPresenting]);

    const totalSlides = pres?.slides.length || 0;
    const currentSlide = pres?.slides[currentIdx] || null;
    const selectedElement =
      currentSlide && selectedElIdx !== null ? currentSlide.elements[selectedElIdx] || null : null;

    const clonePres = (p: PptxPresentation): PptxPresentation =>
      JSON.parse(JSON.stringify(p)) as PptxPresentation;

    const mutatePres = useCallback(
      (updater: (prev: PptxPresentation) => PptxPresentation, recordUndo = true) => {
        setPres((prev) => {
          if (!prev) return prev;
          if (recordUndo) {
            undoStackRef.current = [...undoStackRef.current.slice(-24), clonePres(prev)];
            redoStackRef.current = [];
            setCanUndo(true);
            setCanRedo(false);
          }
          hasEditedRef.current = true;
          return updater(prev);
        });
        onMarkDirty(true);
      },
      [onMarkDirty]
    );

    const handleUndo = useCallback(() => {
      if (undoStackRef.current.length === 0) return;
      const previous = undoStackRef.current.pop()!;
      setPres((cur) => {
        if (cur) redoStackRef.current.push(clonePres(cur));
        return previous;
      });
      setCanUndo(undoStackRef.current.length > 0);
      setCanRedo(true);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const handleRedo = useCallback(() => {
      if (redoStackRef.current.length === 0) return;
      const next = redoStackRef.current.pop()!;
      setPres((cur) => {
        if (cur) undoStackRef.current.push(clonePres(cur));
        return next;
      });
      setCanUndo(true);
      setCanRedo(redoStackRef.current.length > 0);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const addSlide = (layout: "title" | "content" | "blank") => {
      if (!pres) return;
      const insertAt = currentIdx + 1;
      mutatePres((prev) => {
        const nextSlide = createBlankPptxSlide(insertAt, layout);
        const slides = [...prev.slides];
        slides.splice(insertAt, 0, nextSlide);
        return { ...prev, slides: slides.map((s, i) => ({ ...s, index: i })) };
      });
      setCurrentIdx(insertAt);
      setSelectedElIdx(null);
      setEditMode(true);
    };

    const duplicateSlide = () => {
      if (!pres || !currentSlide) return;
      const insertAt = currentIdx + 1;
      mutatePres((prev) => {
        const copy = JSON.parse(JSON.stringify(prev.slides[currentIdx])) as PptxSlide;
        const slides = [...prev.slides];
        slides.splice(insertAt, 0, copy);
        return { ...prev, slides: slides.map((s, i) => ({ ...s, index: i })) };
      });
      setCurrentIdx(insertAt);
      setSelectedElIdx(null);
    };

    const moveSlide = (delta: number) => {
      if (!pres) return;
      const target = currentIdx + delta;
      if (target < 0 || target >= pres.slides.length) return;
      mutatePres((prev) => {
        const slides = [...prev.slides];
        const [moved] = slides.splice(currentIdx, 1);
        slides.splice(target, 0, moved);
        return { ...prev, slides: slides.map((s, i) => ({ ...s, index: i })) };
      });
      setCurrentIdx(target);
      setSelectedElIdx(null);
    };

    const deleteSlide = () => {
      if (!pres || pres.slides.length <= 1) {
        onNotify("A presentation must keep at least one slide.");
        return;
      }
      mutatePres((prev) => {
        const slides = prev.slides.filter((_, i) => i !== currentIdx).map((s, i) => ({ ...s, index: i }));
        return { ...prev, slides };
      });
      setCurrentIdx((idx) => Math.max(0, Math.min(idx, pres.slides.length - 2)));
      setSelectedElIdx(null);
    };

    const addTextBox = () => {
      if (!pres || !currentSlide) return;
      const newEl: PptxShapeElement = {
        kind: "shape",
        x: 0.14,
        y: 0.36,
        w: 0.6,
        h: 0.2,
        presetGeom: "rect",
        vAlign: "top",
        paragraphs: [
          {
            align: "left",
            runs: [{ text: "New text box", fontSizePt: 20, color: "#111827" }],
          },
        ],
      };
      const newIdx = currentSlide.elements.length;
      mutatePres((prev) => ({
        ...prev,
        slides: prev.slides.map((s, i) =>
          i === currentIdx ? { ...s, elements: [...s.elements, newEl] } : s
        ),
      }));
      setEditMode(true);
      setSelectedElIdx(newIdx);
    };

    const addImageElement = async () => {
      if (!pres || !currentSlide) return;
      const picked = await pickOpenFiles(false, "image");
      const file = picked[0];
      if (!file) return;
      const ext = file.name.split(".").pop()?.toLowerCase() || "png";
      const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/png";
      const dataUrl = `data:${mime};base64,${bytesToBase64(file.bytes)}`;
      const newIdx = currentSlide.elements.length;
      mutatePres((prev) => ({
        ...prev,
        slides: prev.slides.map((s, i) =>
          i === currentIdx
            ? {
                ...s,
                elements: [...s.elements, { kind: "image", x: 0.25, y: 0.25, w: 0.4, h: 0.42, dataUrl }],
              }
            : s
        ),
      }));
      setEditMode(true);
      setSelectedElIdx(newIdx);
    };

    const updateSelectedShape = (updater: (shape: PptxShapeElement) => PptxShapeElement) => {
      if (selectedElIdx === null) return;
      mutatePres((prev) => ({
        ...prev,
        slides: prev.slides.map((s, i) =>
          i === currentIdx
            ? {
                ...s,
                elements: s.elements.map((el, j) =>
                  j === selectedElIdx && el.kind === "shape" ? updater(el) : el
                ),
              }
            : s
        ),
      }));
    };

    const deleteSelectedElement = () => {
      if (selectedElIdx === null) return;
      mutatePres((prev) => ({
        ...prev,
        slides: prev.slides.map((s, i) =>
          i === currentIdx
            ? { ...s, elements: s.elements.filter((_, j) => j !== selectedElIdx) }
            : s
        ),
      }));
      setSelectedElIdx(null);
    };

    const goToSlide = useCallback(
      (idx: number) => {
        if (!pres) return;
        setCurrentIdx(Math.max(0, Math.min(pres.slides.length - 1, idx)));
      },
      [pres]
    );

    const startPresenting = useCallback(() => {
      setIsPresenting(true);
      setBlackout(false);
      try {
        if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(() => {});
        }
      } catch {
        // fallback overlay works seamlessly without fullscreen API
      }
    }, []);

    const stopPresenting = useCallback(() => {
      setIsPresenting(false);
      setBlackout(false);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      } catch {
        // ignore
      }
    }, []);

    // Keyboard navigation (both normal viewer & presenter mode)
    useEffect(() => {
      if (!isFocused && !isPresenting) return;
      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
          return;
        }
        if (e.key === "F5") {
          e.preventDefault();
          startPresenting();
          return;
        }
        if (isPresenting) {
          if (e.key === "Escape") {
            e.preventDefault();
            stopPresenting();
          } else if (
            e.key === "ArrowRight" ||
            e.key === "ArrowDown" ||
            e.key === "PageDown" ||
            e.key === " " ||
            e.key === "Enter"
          ) {
            e.preventDefault();
            setBlackout(false);
            goToSlide(currentIdx + 1);
          } else if (
            e.key === "ArrowLeft" ||
            e.key === "ArrowUp" ||
            e.key === "PageUp" ||
            e.key === "Backspace"
          ) {
            e.preventDefault();
            setBlackout(false);
            goToSlide(currentIdx - 1);
          } else if (e.key === "Home") {
            e.preventDefault();
            goToSlide(0);
          } else if (e.key === "End") {
            e.preventDefault();
            goToSlide(totalSlides - 1);
          } else if (e.key.toLowerCase() === "b") {
            e.preventDefault();
            setBlackout((b) => !b);
          } else if (e.key.toLowerCase() === "n") {
            e.preventDefault();
            setPresentShowNotes((n) => !n);
          }
          return;
        }

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !isPresenting) {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !isPresenting) {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (e.key === "ArrowRight" || e.key === "PageDown") {
          goToSlide(currentIdx + 1);
        } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
          goToSlide(currentIdx - 1);
        } else if (e.key === "Home") {
          goToSlide(0);
        } else if (e.key === "End") {
          goToSlide(totalSlides - 1);
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [isFocused, isPresenting, currentIdx, totalSlides, goToSlide, startPresenting, stopPresenting]);

    // Ctrl + Wheel zoom
    useEffect(() => {
      const el = stageRef.current;
      if (!el) return;
      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        setZoom((prev) => {
          const base = prev === "fit" ? 1 : prev;
          return Math.max(0.4, Math.min(2.5, Number((base + (e.deltaY < 0 ? 0.12 : -0.12)).toFixed(2))));
        });
      };
      el.addEventListener("wheel", onWheel, { passive: false });
      return () => el.removeEventListener("wheel", onWheel);
    }, []);

    // Slide text search
    useEffect(() => {
      if (!showSearch || !searchQuery.trim() || !pres) {
        setMatchSlideIndices([]);
        setActiveMatchPos(0);
        return;
      }
      const q = searchQuery.trim().toLowerCase();
      const hits: number[] = [];
      pres.slides.forEach((sl, idx) => {
        if (slidePlainText(sl).toLowerCase().includes(q)) hits.push(idx);
      });
      setMatchSlideIndices(hits);
      setActiveMatchPos(0);
      if (hits.length > 0) setCurrentIdx(hits[0]);
    }, [showSearch, searchQuery, pres]);

    const jumpSearch = (delta: number) => {
      if (matchSlideIndices.length === 0) return;
      const next = (activeMatchPos + delta + matchSlideIndices.length) % matchSlideIndices.length;
      setActiveMatchPos(next);
      setCurrentIdx(matchSlideIndices[next]);
    };

    const handleSave = useCallback(
      async (saveAs = false) => {
        try {
          let targetPath = saveAs ? null : tab.path;
          // Force Save As .pptx when opened from template/show/macro variants
          if (targetPath && !/\.pptx$/i.test(targetPath)) {
            targetPath = null;
          }
          if (!targetPath) {
            const stem = tab.title.replace(/\.(pptx|ppsx|potx|pptm|ppsm)$/i, "");
            const defName = `${stem}.pptx`;
            targetPath = await pickSaveFile(defName, ["pptx"], "PowerPoint Presentation");
            if (!targetPath) return;
          }
          const outBytes =
            pres && (hasEditedRef.current || tab.bytes.length === 0)
              ? await buildPptxBytes(pres)
              : tab.bytes;
          await writeFileBytes(targetPath, outBytes);
          hasEditedRef.current = false;
          const newTitle = targetPath.split(/[/\\]/).pop() || tab.title;
          onUpdateTabMeta({ path: targetPath, title: newTitle, bytes: outBytes, dirty: false });
          onNotify(`Saved ${newTitle}`);
        } catch (err) {
          onNotify(`Save failed: ${String(err)}`);
        }
      },
      [pres, tab.bytes, tab.path, tab.title, onUpdateTabMeta, onNotify]
    );

    const handleExportPdf = useCallback(async () => {
      if (!pres) return;
      try {
        const base = tab.title.replace(/\.(pptx|ppsx|potx|pptm|ppsm)$/i, "");
        const pdfBytes = await pptxSlidesToPdfBytes(pres);
        onOpenNewPdfTab(`${base}.pdf`, pdfBytes);
        onNotify(`Converted ${pres.slides.length} slide(s) to PDF in a new tab!`);
      } catch (err) {
        onNotify(`PDF export failed: ${String(err)}`);
      }
    }, [pres, tab.title, onOpenNewPdfTab, onNotify]);

    const handlePrint = useCallback(() => {
      setIsPrinting(true);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          window.print();
        });
      });
    }, []);

    useEffect(() => {
      const onBeforePrint = () => setIsPrinting(true);
      const onAfterPrint = () => setIsPrinting(false);
      window.addEventListener("beforeprint", onBeforePrint);
      window.addEventListener("afterprint", onAfterPrint);
      return () => {
        window.removeEventListener("beforeprint", onBeforePrint);
        window.removeEventListener("afterprint", onAfterPrint);
      };
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        save: handleSave,
        exportPdf: handleExportPdf,
        print: handlePrint,
        toggleSearch: () => setShowSearch((s) => !s),
        toggleSidebar: () => setShowSidebar((s) => !s),
        jumpToTarget: (target: JumpToTargetSpec) => {
          if (target.slideIndex !== undefined && pres) {
            setCurrentIdx(Math.max(0, Math.min(pres.slides.length - 1, target.slideIndex)));
          }
          if (target.searchQuery) {
            setShowSearch(true);
            setSearchQuery(target.searchQuery);
          }
        },
        getSessionDraft: async () =>
          pres && hasEditedRef.current ? { bytes: await buildPptxBytes(pres) } : null,
      }),
      [handleSave, handleExportPdf, handlePrint, pres]
    );

    const renderedSlideWidth = useMemo(() => {
      if (!pres) return 860;
      const availW = Math.max(260, stageSize.w - 48);
      const availH = Math.max(200, stageSize.h - 48);
      const fitScale = Math.min(availW / pres.logicalWidth, availH / pres.logicalHeight);
      if (zoom === "fit") {
        return Math.max(220, Math.round(pres.logicalWidth * fitScale));
      }
      return Math.max(220, Math.round(pres.logicalWidth * zoom));
    }, [pres, stageSize, zoom]);

    const presenterSlideWidth = useMemo(() => {
      if (!pres) return 960;
      const availW = Math.max(320, windowDims.w - 24);
      const availH = Math.max(240, windowDims.h - (presentShowNotes ? 150 : 64));
      const fitScale = Math.min(availW / pres.logicalWidth, availH / pres.logicalHeight);
      return Math.round(pres.logicalWidth * fitScale);
    }, [pres, windowDims, presentShowNotes]);

    return (
      <div className="editor-shell">
        <div className="editor-subbar" style={{ overflowX: "auto", flexWrap: "nowrap" }}>
          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <button
              className={`icon-btn ${showSidebar ? "active" : ""}`}
              onClick={() => setShowSidebar((s) => !s)}
              title="Toggle Slide Thumbnails (Ctrl+B)"
            >
              <PanelLeft size={15} /> Slides ({totalSlides})
            </button>
            <div className="divider-v" />
            <button
              className="icon-btn primary"
              style={{ height: 28 }}
              disabled={!pres}
              onClick={startPresenting}
              title="Start Full-Screen Presentation (F5)"
            >
              <Play size={13} /> Present
            </button>
            <button
              className={`icon-btn ${showNotes ? "active" : ""}`}
              onClick={() => setShowNotes((n) => !n)}
              title="Toggle Speaker Notes"
            >
              <StickyNote size={14} /> Notes
              {currentSlide?.notes && <span className="tab-dirty-dot" />}
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${editMode ? "active" : ""}`}
              disabled={!pres}
              onClick={() => {
                setEditMode((v) => !v);
                setSelectedElIdx(null);
              }}
              title="Toggle Slide Edit Mode (add slides, edit text, images & save .pptx)"
            >
              <Pencil size={13} /> Edit
            </button>
            <button className="icon-btn" onClick={handleUndo} disabled={!canUndo} title="Undo (Ctrl+Z)">
              <Undo2 size={13} />
            </button>
            <button className="icon-btn" onClick={handleRedo} disabled={!canRedo} title="Redo (Ctrl+Y)">
              <Redo2 size={13} />
            </button>
          </div>

          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <button
              className="mini-icon-btn"
              disabled={currentIdx <= 0}
              onClick={() => goToSlide(currentIdx - 1)}
              title="Previous Slide (Left Arrow)"
            >
              <ChevronLeft size={16} />
            </button>
            <span style={{ fontSize: 12, fontWeight: 600, minWidth: 52, textAlign: "center" }}>
              {totalSlides > 0 ? `${currentIdx + 1} / ${totalSlides}` : "0 / 0"}
            </span>
            <button
              className="mini-icon-btn"
              disabled={currentIdx >= totalSlides - 1}
              onClick={() => goToSlide(currentIdx + 1)}
              title="Next Slide (Right Arrow)"
            >
              <ChevronRight size={16} />
            </button>

            <div className="divider-v" />
            <button
              className={`icon-btn ${zoom === "fit" ? "active" : ""}`}
              onClick={() => setZoom("fit")}
              title="Fit Slide to Window"
            >
              <Maximize2 size={13} /> Fit
            </button>
            <button
              className="icon-btn"
              onClick={() =>
                setZoom((z) => {
                  const base = z === "fit" ? 1 : z;
                  return Math.max(0.4, Number((base - 0.15).toFixed(2)));
                })
              }
              title="Zoom Out"
            >
              <ZoomOut size={14} />
            </button>
            <button
              className="icon-btn"
              onClick={() =>
                setZoom((z) => {
                  const base = z === "fit" ? 1 : z;
                  return Math.min(2.5, Number((base + 0.15).toFixed(2)));
                })
              }
              title="Zoom In"
            >
              <ZoomIn size={14} />
            </button>

            <div className="divider-v" />
            <button
              className={`icon-btn ${showSearch ? "active" : ""}`}
              onClick={() => setShowSearch((s) => !s)}
              title="Find Text in Slides (Ctrl+F)"
            >
              <Search size={14} />
            </button>
            <button
              className="icon-btn primary"
              style={{ height: 28 }}
              disabled={!pres}
              onClick={handleExportPdf}
              title="Convert Presentation to Vector PDF"
            >
              <FileOutput size={14} /> PDF
            </button>
          </div>
        </div>

        {/* Slide Edit Ribbon */}
        {editMode && pres && currentSlide && (
          <div className="pptx-edit-bar">
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={() => addSlide("content")}>
              <Plus size={12} /> Bullet Slide
            </button>
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={() => addSlide("title")}>
              <Plus size={12} /> Title Slide
            </button>
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={duplicateSlide} title="Duplicate Current Slide">
              <Copy size={12} /> Dup
            </button>
            <button className="mini-icon-btn" disabled={currentIdx <= 0} onClick={() => moveSlide(-1)} title="Move Slide Up">
              <ArrowUp size={13} />
            </button>
            <button className="mini-icon-btn" disabled={currentIdx >= totalSlides - 1} onClick={() => moveSlide(1)} title="Move Slide Down">
              <ArrowDown size={13} />
            </button>
            <button className="mini-icon-btn danger" disabled={totalSlides <= 1} onClick={deleteSlide} title="Delete Current Slide">
              <Trash2 size={13} />
            </button>
            <div className="divider-v" />
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={addTextBox}>
              <Type size={12} /> Text Box
            </button>
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={addImageElement}>
              <ImagePlus size={12} /> Image
            </button>
            <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11.5, color: "var(--text-secondary)" }}>
              BG:
              <input
                type="color"
                value={currentSlide.bgColor || "#ffffff"}
                onChange={(e) => {
                  const color = e.target.value;
                  mutatePres((prev) => ({
                    ...prev,
                    slides: prev.slides.map((s, i) =>
                      i === currentIdx ? { ...s, bgColor: color, bgGradient: undefined } : s
                    ),
                  }));
                }}
                style={{ width: 24, height: 22, border: "none", padding: 0, cursor: "pointer" }}
              />
            </label>
            <span style={{ fontSize: 11, color: "var(--text-muted)", marginLeft: "auto" }}>
              Click any text box or image on the slide to edit • Ctrl+S saves .pptx
            </span>
          </div>
        )}

        {/* Selected Element Inline Editor */}
        {editMode && selectedElement && (
          <div className="pptx-el-editor">
            {selectedElement.kind === "shape" ? (
              <>
                <textarea
                  rows={2}
                  value={selectedElement.paragraphs
                    .map((p) => p.runs.map((r) => r.text).join(""))
                    .join("\n")}
                  onChange={(e) => {
                    const lines = e.target.value.split("\n");
                    updateSelectedShape((sh) => {
                      const baseRun = sh.paragraphs[0]?.runs[0] || { text: "", fontSizePt: 18, color: "#111827" };
                      const baseAlign = sh.paragraphs[0]?.align || "left";
                      const baseBullet = sh.paragraphs[0]?.bullet;
                      return {
                        ...sh,
                        paragraphs: lines.map((line) => ({
                          align: baseAlign,
                          bullet: baseBullet,
                          runs: [{ ...baseRun, text: line }],
                        })),
                      };
                    });
                  }}
                  placeholder="Type text (one paragraph per line)..."
                  style={{ flex: 1, minWidth: 200, fontSize: 12, padding: "4px 7px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--bg-surface)", userSelect: "text" }}
                />
                <input
                  type="number"
                  min={8}
                  max={72}
                  title="Font Size (pt)"
                  value={Math.round(selectedElement.paragraphs[0]?.runs[0]?.fontSizePt || 18)}
                  onChange={(e) => {
                    const sz = Math.max(8, Math.min(72, Number(e.target.value) || 18));
                    updateSelectedShape((sh) => ({
                      ...sh,
                      paragraphs: sh.paragraphs.map((p) => ({
                        ...p,
                        runs: p.runs.map((r) => ({ ...r, fontSizePt: sz })),
                      })),
                    }));
                  }}
                  style={{ width: 52, height: 28, fontSize: 12, padding: "0 5px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--bg-surface)" }}
                />
                <button
                  className={`icon-btn ${selectedElement.paragraphs[0]?.runs[0]?.bold ? "active" : ""}`}
                  style={{ height: 28, fontSize: 12, fontWeight: 700 }}
                  onClick={() => {
                    const nextBold = !selectedElement.paragraphs[0]?.runs[0]?.bold;
                    updateSelectedShape((sh) => ({
                      ...sh,
                      paragraphs: sh.paragraphs.map((p) => ({
                        ...p,
                        runs: p.runs.map((r) => ({ ...r, bold: nextBold })),
                      })),
                    }));
                  }}
                  title="Bold"
                >
                  B
                </button>
                <button
                  className={`icon-btn ${selectedElement.paragraphs[0]?.bullet ? "active" : ""}`}
                  style={{ height: 28, fontSize: 11.5 }}
                  onClick={() => {
                    const nextBullet = selectedElement.paragraphs[0]?.bullet ? undefined : "•";
                    updateSelectedShape((sh) => ({
                      ...sh,
                      paragraphs: sh.paragraphs.map((p) => ({ ...p, bullet: nextBullet })),
                    }));
                  }}
                  title="Toggle Bullets"
                >
                  • List
                </button>
                <input
                  type="color"
                  title="Text Color"
                  value={selectedElement.paragraphs[0]?.runs[0]?.color || "#111827"}
                  onChange={(e) => {
                    const col = e.target.value;
                    updateSelectedShape((sh) => ({
                      ...sh,
                      paragraphs: sh.paragraphs.map((p) => ({
                        ...p,
                        runs: p.runs.map((r) => ({ ...r, color: col })),
                      })),
                    }));
                  }}
                  style={{ width: 26, height: 26, border: "none", padding: 0, cursor: "pointer" }}
                />
                <select
                  className="subbar-select"
                  style={{ width: 72, height: 28, fontSize: 11.5 }}
                  value={selectedElement.paragraphs[0]?.align || "left"}
                  onChange={(e) => {
                    const align = e.target.value as "left" | "center" | "right";
                    updateSelectedShape((sh) => ({
                      ...sh,
                      paragraphs: sh.paragraphs.map((p) => ({ ...p, align })),
                    }));
                  }}
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </>
            ) : (
              <span style={{ fontSize: 12, color: "var(--text-secondary)", flex: 1 }}>
                Selected {selectedElement.kind} element
              </span>
            )}
            <button
              className="icon-btn"
              style={{ height: 28, fontSize: 11.5, color: "#ef4444" }}
              onClick={deleteSelectedElement}
              title="Delete Selected Element"
            >
              <Trash2 size={12} /> Delete
            </button>
            <button className="mini-icon-btn" onClick={() => setSelectedElIdx(null)} title="Done Editing Element">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Search Slides Popover */}
        {showSearch && (
          <div className="search-popover">
            <input
              autoFocus
              placeholder="Search slides & notes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") jumpSearch(e.shiftKey ? -1 : 1);
                if (e.key === "Escape") setShowSearch(false);
              }}
              style={{ userSelect: "text" }}
            />
            <span style={{ fontSize: 11.5, color: "var(--text-muted)", minWidth: 40, textAlign: "center" }}>
              {matchSlideIndices.length > 0
                ? `${activeMatchPos + 1}/${matchSlideIndices.length}`
                : "0"}
            </span>
            <button className="mini-icon-btn" onClick={() => jumpSearch(-1)}>
              <ChevronUp size={14} />
            </button>
            <button className="mini-icon-btn" onClick={() => jumpSearch(1)}>
              <ChevronDown size={14} />
            </button>
            <button className="mini-icon-btn" onClick={() => setShowSearch(false)}>
              <X size={14} />
            </button>
          </div>
        )}

        {/* Main Viewer Split: Thumbnails + Stage + Optional Speaker Notes */}
        <div className="pdf-main-split">
          {showSidebar && pres && (
            <aside className="pdf-sidebar" style={{ width: 204 }}>
              <div className="pdf-sidebar-header">
                <span>SLIDES ({pres.slides.length})</span>
                <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                  {Math.round((pres.widthPt / pres.heightPt) * 10) / 10 === 1.8 ? "16:9" : "4:3"}
                </span>
              </div>
              <div className="pdf-thumbs-list">
                {pres.slides.map((sl, idx) => {
                  const isActive = idx === currentIdx;
                  const isMatch = matchSlideIndices.includes(idx);
                  return (
                    <div
                      key={idx}
                      className={`thumb-card ${isActive ? "active" : isMatch ? "multi-selected" : ""}`}
                      onClick={() => setCurrentIdx(idx)}
                    >
                      <div className="thumb-canvas-wrap">
                        <LazySlideThumb
                          slide={sl}
                          logicalWidth={pres.logicalWidth}
                          logicalHeight={pres.logicalHeight}
                          widthPt={pres.widthPt}
                          targetWidthPx={164}
                          defaultVisible={idx < 8}
                        />
                      </div>
                      <div className="thumb-footer">
                        <span style={{ fontWeight: 700 }}>{idx + 1}</span>
                        {sl.notes && (
                          <span title="Has speaker notes" style={{ color: "var(--accent)", display: "flex" }}>
                            <StickyNote size={11} />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </aside>
          )}

          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
            <div ref={stageRef} className="pptx-stage">
              {loading && (
                <div style={{ color: "var(--text-muted)", fontSize: 13.5 }}>
                  Opening presentation...
                </div>
              )}
              {loadError && !loading && (
                <div style={{ color: "#ef4444", fontSize: 13, maxWidth: 440, textAlign: "center" }}>
                  {loadError}
                </div>
              )}
              {!loading && !loadError && pres && currentSlide && (
                <div className="pptx-slide-frame" onClick={() => editMode && setSelectedElIdx(null)}>
                  <SlideCanvas
                    slide={currentSlide}
                    logicalWidth={pres.logicalWidth}
                    logicalHeight={pres.logicalHeight}
                    widthPt={pres.widthPt}
                    targetWidthPx={renderedSlideWidth}
                    interactive={true}
                    editMode={editMode}
                    selectedElementIdx={selectedElIdx}
                    onSelectElement={(idx) => setSelectedElIdx(idx)}
                    idPrefix="stage"
                  />
                </div>
              )}
            </div>

            {showNotes && currentSlide && (
              <div className="pptx-notes-drawer">
                <div className="pptx-notes-header">
                  <span>Speaker Notes — Slide {currentIdx + 1}</span>
                  {currentSlide.notes && (
                    <button
                      className="mini-icon-btn"
                      title="Copy Notes"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(currentSlide.notes);
                          onNotify("Copied speaker notes");
                        } catch {
                          // ignore
                        }
                      }}
                    >
                      <Copy size={13} />
                    </button>
                  )}
                </div>
                <div className="pptx-notes-body" style={{ padding: 6 }}>
                  <textarea
                    value={currentSlide.notes}
                    onChange={(e) => {
                      const val = e.target.value;
                      mutatePres(
                        (prev) => ({
                          ...prev,
                          slides: prev.slides.map((s, i) =>
                            i === currentIdx ? { ...s, notes: val } : s
                          ),
                        }),
                        false
                      );
                    }}
                    placeholder="Add speaker notes for this slide..."
                    style={{
                      width: "100%",
                      height: "100%",
                      minHeight: 54,
                      border: "none",
                      outline: "none",
                      background: "transparent",
                      color: "var(--text-primary)",
                      fontSize: 12.5,
                      resize: "none",
                      userSelect: "text",
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Full-Screen Presenter Mode Overlay */}
        {isPresenting && pres && currentSlide && (
          <div className="pptx-presenter-overlay">
            <div
              className="pptx-presenter-stage"
              onClick={() => {
                setBlackout(false);
                goToSlide(currentIdx + 1);
              }}
            >
              {blackout ? (
                <div style={{ color: "#64748b", fontSize: 13 }}>
                  Screen paused (press B or click to resume)
                </div>
              ) : (
                <div style={{ boxShadow: "0 20px 60px rgba(0,0,0,0.65)" }}>
                  <SlideCanvas
                    slide={currentSlide}
                    logicalWidth={pres.logicalWidth}
                    logicalHeight={pres.logicalHeight}
                    widthPt={pres.widthPt}
                    targetWidthPx={presenterSlideWidth}
                    interactive={false}
                    idPrefix="present"
                  />
                </div>
              )}
            </div>

            {presentShowNotes && (
              <div className="pptx-presenter-notes">
                <strong>Slide {currentIdx + 1} Notes:</strong>{" "}
                {currentSlide.notes || "No speaker notes for this slide."}
              </div>
            )}

            <div className="pptx-presenter-hud" onClick={(e) => e.stopPropagation()}>
              <button
                className="pptx-hud-btn"
                disabled={currentIdx <= 0}
                onClick={() => goToSlide(currentIdx - 1)}
                title="Previous Slide (Left)"
              >
                <ChevronLeft size={16} />
              </button>
              <span style={{ fontSize: 12.5, fontWeight: 700, minWidth: 54, textAlign: "center" }}>
                {currentIdx + 1} / {totalSlides}
              </span>
              <button
                className="pptx-hud-btn"
                disabled={currentIdx >= totalSlides - 1}
                onClick={() => goToSlide(currentIdx + 1)}
                title="Next Slide (Space / Right)"
              >
                <ChevronRight size={16} />
              </button>
              <div style={{ width: 1, height: 16, background: "rgba(255,255,255,0.2)", margin: "0 4px" }} />
              <span style={{ fontSize: 12, fontFamily: "Consolas, monospace", opacity: 0.85 }}>
                {formatTimer(elapsedSec)}
              </span>
              <button
                className={`pptx-hud-btn ${blackout ? "active" : ""}`}
                onClick={() => setBlackout((b) => !b)}
                title="Blackout Screen (B)"
              >
                <Moon size={14} />
              </button>
              <button
                className={`pptx-hud-btn ${presentShowNotes ? "active" : ""}`}
                onClick={() => setPresentShowNotes((n) => !n)}
                title="Toggle Speaker Notes (N)"
              >
                <StickyNote size={14} />
              </button>
              <button className="pptx-hud-btn" onClick={stopPresenting} title="Exit Presentation (Esc)">
                <X size={15} /> Exit
              </button>
            </div>
          </div>
        )}

        {/* On-demand print deck: mounted only while printing so normal viewing saves ~50% slide DOM */}
        {isPrinting && pres && (
          <div className="pptx-print-deck">
            {pres.slides.map((sl, idx) => (
              <div key={idx} className="pptx-print-slide">
                <SlideCanvas
                  slide={sl}
                  logicalWidth={pres.logicalWidth}
                  logicalHeight={pres.logicalHeight}
                  widthPt={pres.widthPt}
                  targetWidthPx={960}
                  interactive={false}
                  idPrefix="print"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
);

const LazySlideThumb: React.FC<{
  slide: PptxSlide;
  logicalWidth: number;
  logicalHeight: number;
  widthPt: number;
  targetWidthPx: number;
  defaultVisible: boolean;
}> = React.memo(({ slide, logicalWidth, logicalHeight, widthPt, targetWidthPx, defaultVisible }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const isVisible = useInViewport(wrapRef, "300px 0px", defaultVisible);
  const targetHeightPx = Math.round((logicalHeight / Math.max(1, logicalWidth)) * targetWidthPx);

  return (
    <div ref={wrapRef} style={{ width: targetWidthPx, height: targetHeightPx }}>
      {isVisible && (
        <SlideCanvas
          slide={slide}
          logicalWidth={logicalWidth}
          logicalHeight={logicalHeight}
          widthPt={widthPt}
          targetWidthPx={targetWidthPx}
          interactive={false}
          idPrefix="thumb"
        />
      )}
    </div>
  );
});
