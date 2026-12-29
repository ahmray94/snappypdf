import React, { useEffect, useRef, useState } from "react";
import { Bold, Check, Italic, Minus, Plus, StickyNote, Trash2, X } from "lucide-react";
import {
  Annotation,
  FontFamily,
  Point,
  ShapeAnnotation,
  StampPlacementMeta,
  StickyNoteAnnotation,
  TextAnnotation,
  ToolStyle,
  ToolType,
} from "../types/document";
import { getHighContrastCursor } from "../utils/cursors";
import { LayoutBox, SnapGuideLine, computeLayoutSnap } from "../utils/snapGuides";
import {
  STAMP_SCALE_EVENT,
  STICKY_NOTE_COLORS,
  computeScaledStampWidth,
  getStickyNotePalette,
  loadStampScale,
} from "../utils/stampLibrary";

interface AnnotationLayerProps {
  pageId: string;
  width: number;
  height: number;
  scale: number;
  tool: ToolType;
  style: ToolStyle;
  annotations: Annotation[];
  selectedId: string | null;
  forceEditId?: string | null;
  pendingStampUrl: string | null;
  pendingStampMeta?: StampPlacementMeta | null;
  snapEnabled?: boolean;
  layoutLines?: LayoutBox[];
  onBeginTransform?: () => void;
  onSelect: (id: string | null) => void;
  onAdd: (ann: Annotation) => void;
  onUpdate: (id: string, patch: Partial<Annotation>, recordHistory?: boolean) => void;
  onDelete: (id: string) => void;
  onSwitchTool?: (tool: ToolType) => void;
}

const INLINE_TEXT_COLORS = ["#111827", "#e11d48", "#2563eb", "#16a34a", "#7c3aed"];

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function cssFontFamily(fam: TextAnnotation["fontFamily"]): string {
  if (fam === "Times") return 'Georgia, "Times New Roman", serif';
  if (fam === "Courier") return '"Courier New", Consolas, monospace';
  return 'Helvetica, Arial, "Segoe UI", sans-serif';
}

// Quadratic bezier smoothing so freehand drawing feels silky smooth like a native pen app
function pointsToSmoothSvgPath(pts: Point[], width: number, height: number): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) {
    const x = pts[0].x * width;
    const y = pts[0].y * height;
    return `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + 0.1).toFixed(1)} ${(y + 0.1).toFixed(1)}`;
  }
  const p0 = pts[0];
  let d = `M ${(p0.x * width).toFixed(1)} ${(p0.y * height).toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const curr = pts[i];
    const next = pts[i + 1];
    const midX = ((curr.x + next.x) / 2) * width;
    const midY = ((curr.y + next.y) / 2) * height;
    d += ` Q ${(curr.x * width).toFixed(1)} ${(curr.y * height).toFixed(1)}, ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${(last.x * width).toFixed(1)} ${(last.y * height).toFixed(1)}`;
  return d;
}

export const AnnotationLayer: React.FC<AnnotationLayerProps> = React.memo(({
  pageId,
  width,
  height,
  scale,
  tool,
  style,
  annotations,
  selectedId,
  forceEditId,
  pendingStampUrl,
  pendingStampMeta,
  snapEnabled = true,
  layoutLines,
  onBeginTransform,
  onSelect,
  onAdd,
  onUpdate,
  onDelete,
  onSwitchTool,
}) => {
  const layerRef = useRef<HTMLDivElement>(null);
  const editingTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const measureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [draftPoints, setDraftPoints] = useState<Point[] | null>(null);
  const [activeGuides, setActiveGuides] = useState<SnapGuideLine[]>([]);
  const [stampScale, setStampScale] = useState<number>(() => loadStampScale());

  useEffect(() => {
    const onScale = (e: Event) => {
      const next = (e as CustomEvent<number>).detail;
      if (typeof next === "number") setStampScale(next);
    };
    window.addEventListener(STAMP_SCALE_EVENT, onScale);
    return () => window.removeEventListener(STAMP_SCALE_EVENT, onScale);
  }, []);
  const [hoverPreview, setHoverPreview] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
    kind: "text" | "stamp";
    dataUrl?: string;
  } | null>(null);

  const measureTextBoxDimensions = (
    text: string,
    fontSizePt: number,
    fontFamily: FontFamily,
    bold: boolean,
    italic: boolean,
    xNorm: number
  ): { width: number; height: number; wraps: boolean } => {
    const fontSizePx = Math.max(8, fontSizePt * scale);
    const lines = (text || "").split(/\r?\n/);
    if (!measureCanvasRef.current) {
      measureCanvasRef.current = document.createElement("canvas");
    }
    const ctx = measureCanvasRef.current.getContext("2d");
    const fontCss = `${italic ? "italic " : ""}${bold ? "700 " : "400 "}${fontSizePx}px ${cssFontFamily(fontFamily)}`;
    if (ctx) ctx.font = fontCss;

    const lineWidths = lines.map((line) => {
      const sample = line || " ";
      return ctx ? ctx.measureText(sample).width : sample.length * fontSizePx * 0.62;
    });
    const maxLinePx = Math.max(...lineWidths, 0);
    const minBoxPx = Math.max(88, fontSizePx * 5.2);
    const maxAvailPx = Math.max(minBoxPx, (0.985 - xNorm) * width);
    const padX = 26;
    const idealPx = Math.max(minBoxPx, maxLinePx + padX);
    const wraps = idealPx > maxAvailPx;
    const finalPxW = Math.min(maxAvailPx, idealPx);

    const usableInnerW = Math.max(40, finalPxW - 14);
    let totalVisualLines = 0;
    for (const lw of lineWidths) {
      totalVisualLines += wraps ? Math.max(1, Math.ceil((lw + 6) / usableInnerW)) : 1;
    }
    totalVisualLines = Math.max(1, totalVisualLines);

    const lineHeightPx = fontSizePx * 1.32;
    const finalPxH = Math.max(26, totalVisualLines * lineHeightPx + 10);

    return {
      width: Math.max(0.06, finalPxW / Math.max(1, width)),
      height: Math.max(0.025, finalPxH / Math.max(1, height)),
      wraps,
    };
  };
  const [draftShape, setDraftShape] = useState<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const justCreatedAtRef = useRef<number>(0);

  useEffect(() => {
    if (!forceEditId) return;
    const match = annotations.find((a) => a.id === forceEditId);
    if (!match) return;
    justCreatedAtRef.current = Date.now();
    if (match.kind === "stickyNote") {
      setOpenNoteId(forceEditId);
      setEditingTextId(null);
    } else if (match.kind === "text") {
      setEditingTextId(forceEditId);
    }
  }, [forceEditId, annotations]);

  useEffect(() => {
    if (!editingTextId) return;
    const raf = window.requestAnimationFrame(() => {
      const el = editingTextareaRef.current;
      if (el && document.activeElement !== el) {
        el.focus();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [editingTextId]);
  const [isErasingSwipe, setIsErasingSwipe] = useState(false);
  const [dragging, setDragging] = useState<{
    id: string;
    mode: "move" | "resize";
    startMouseX: number;
    startMouseY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    hasMoved: boolean;
  } | null>(null);

  const getStampPlacementSize = (): { w: number; h: number; keepActive: boolean; url: string | null } => {
    const activeUrl =
      tool === "imageStamp" ? pendingStampMeta?.dataUrl || pendingStampUrl : pendingStampUrl;
    if (!activeUrl) return { w: 0.26, h: 0.14, keepActive: false, url: null };
    if (tool === "imageStamp" && pendingStampMeta) {
      const w = computeScaledStampWidth(pendingStampMeta.widthFraction, stampScale);
      const pxW = w * width;
      const pxH = pxW / Math.max(0.2, pendingStampMeta.aspectRatio);
      const h = Math.max(0.014, Math.min(0.85, pxH / Math.max(1, height)));
      return { w, h, keepActive: Boolean(pendingStampMeta.keepToolActive), url: activeUrl };
    }
    if (tool === "imageStamp") {
      const w = computeScaledStampWidth(0.28, stampScale);
      const h = Math.max(0.02, Math.min(0.85, 0.2 * stampScale));
      return { w, h, keepActive: false, url: activeUrl };
    }
    return {
      w: 0.26,
      h: 0.09,
      keepActive: false,
      url: activeUrl,
    };
  };

  useEffect(() => {
    if (tool !== "text" && tool !== "imageStamp" && tool !== "signature") {
      setHoverPreview(null);
      setActiveGuides([]);
    }
  }, [tool]);

  const getNormPoint = (e: React.PointerEvent): Point => {
    const rect = layerRef.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (tool === "hand") return;

    const pt = getNormPoint(e);

    if (tool === "select") {
      onSelect(null);
      setEditingTextId(null);
      setOpenNoteId(null);
      return;
    }

    if (tool === "eraser") {
      setIsErasingSwipe(true);
      onSelect(null);
      return;
    }

    if (tool === "pen" || tool === "highlighter") {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftPoints([pt]);
      onSelect(null);
      setEditingTextId(null);
      return;
    }

    if (
      tool === "rect" ||
      tool === "ellipse" ||
      tool === "line" ||
      tool === "arrow" ||
      tool === "whiteout" ||
      tool === "redact"
    ) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftShape({ startX: pt.x, startY: pt.y, currX: pt.x, currY: pt.y });
      onSelect(null);
      setEditingTextId(null);
      return;
    }

    if (tool === "text") {
      e.preventDefault();
      // Remove any previously active empty text box before creating a new one
      if (editingTextId) {
        const prevBox = annotations.find((a) => a.id === editingTextId);
        if (prevBox && prevBox.kind === "text" && !prevBox.text.trim()) {
          onDelete(editingTextId);
        }
      }
      const id = uid();
      let startX = Math.min(pt.x, 0.9);
      let startY = Math.min(pt.y, 0.94);
      const initialDims = measureTextBoxDimensions(
        "",
        style.fontSize,
        style.fontFamily,
        style.bold,
        style.italic,
        startX
      );
      if (snapEnabled && !e.altKey) {
        const snapped = computeLayoutSnap(
          { x: startX, y: startY, width: initialDims.width, height: initialDims.height },
          { pageWidthPx: width, pageHeightPx: height, annotations, layoutLines }
        );
        startX = Math.max(0, Math.min(0.92, snapped.x));
        startY = Math.max(0, Math.min(0.95, snapped.y));
      }
      const newText: TextAnnotation = {
        id,
        pageId,
        kind: "text",
        x: startX,
        y: startY,
        width: initialDims.width,
        height: initialDims.height,
        text: "",
        color: style.color,
        backgroundColor: style.textBg,
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
        bold: style.bold,
        italic: style.italic,
        opacity: 1,
      };
      justCreatedAtRef.current = Date.now();
      setHoverPreview(null);
      setActiveGuides([]);
      onAdd(newText);
      onSelect(id);
      setEditingTextId(id);
      return;
    }

    if (tool === "stickyNote") {
      e.preventDefault();
      const id = uid();
      const pinW = Math.max(0.03, Math.min(0.06, 26 / Math.max(1, width)));
      const pinH = Math.max(0.024, Math.min(0.055, 26 / Math.max(1, height)));
      let placeX = Math.max(0.01, Math.min(1 - pinW - 0.01, pt.x - pinW / 2));
      let placeY = Math.max(0.01, Math.min(1 - pinH - 0.01, pt.y - pinH / 2));
      if (snapEnabled && !e.altKey) {
        const snapped = computeLayoutSnap(
          { x: placeX, y: placeY, width: pinW, height: pinH },
          { pageWidthPx: width, pageHeightPx: height, annotations, layoutLines }
        );
        placeX = Math.max(0.01, Math.min(1 - pinW - 0.01, snapped.x));
        placeY = Math.max(0.01, Math.min(1 - pinH - 0.01, snapped.y));
      }
      const newNote: StickyNoteAnnotation = {
        id,
        pageId,
        kind: "stickyNote",
        x: placeX,
        y: placeY,
        width: pinW,
        height: pinH,
        text: "",
        color: "#f59e0b",
        resolved: false,
        createdAt: Date.now(),
        opacity: 1,
      };
      justCreatedAtRef.current = Date.now();
      setHoverPreview(null);
      setActiveGuides([]);
      onAdd(newNote);
      onSelect(id);
      setOpenNoteId(id);
      onSwitchTool?.("select");
      return;
    }

    const stampInfo = getStampPlacementSize();
    if ((tool === "signature" || tool === "imageStamp") && stampInfo.url) {
      const id = uid();
      const { w, h, keepActive, url } = stampInfo;
      let placeX = Math.max(0, Math.min(1 - w, pt.x - w / 2));
      let placeY = Math.max(0, Math.min(1 - h, pt.y - h / 2));

      if (snapEnabled && !e.altKey) {
        const snapped = computeLayoutSnap(
          { x: placeX, y: placeY, width: w, height: h },
          { pageWidthPx: width, pageHeightPx: height, annotations, layoutLines }
        );
        placeX = Math.max(0, Math.min(1 - w, snapped.x));
        placeY = Math.max(0, Math.min(1 - h, snapped.y));
      }

      onAdd({
        id,
        pageId,
        kind: tool,
        x: placeX,
        y: placeY,
        width: w,
        height: h,
        dataUrl: url,
        stampLabel: tool === "imageStamp" ? pendingStampMeta?.label : "Signature",
        stampCategory: tool === "imageStamp" ? pendingStampMeta?.category : undefined,
        opacity: 1,
      });
      onSelect(id);
      if (!keepActive) {
        setHoverPreview(null);
        setActiveGuides([]);
        onSwitchTool?.("select");
      }
      return;
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (dragging) {
      const rect = layerRef.current!.getBoundingClientRect();
      const dx = (e.clientX - dragging.startMouseX) / rect.width;
      const dy = (e.clientY - dragging.startMouseY) / rect.height;

      if (!dragging.hasMoved && (Math.abs(e.clientX - dragging.startMouseX) > 2 || Math.abs(e.clientY - dragging.startMouseY) > 2)) {
        onBeginTransform?.();
        setDragging((prev) => (prev ? { ...prev, hasMoved: true } : null));
      }

      if (dragging.mode === "move") {
        let nextX = Math.max(-0.1, Math.min(0.98, dragging.origX + dx));
        let nextY = Math.max(-0.1, Math.min(0.98, dragging.origY + dy));

        if (snapEnabled && !e.altKey) {
          const snapped = computeLayoutSnap(
            { x: nextX, y: nextY, width: Math.abs(dragging.origW), height: Math.abs(dragging.origH) },
            {
              pageWidthPx: width,
              pageHeightPx: height,
              annotations,
              excludeId: dragging.id,
              layoutLines,
            }
          );
          nextX = snapped.x;
          nextY = snapped.y;
          setActiveGuides(snapped.guides);
        } else {
          setActiveGuides([]);
        }

        onUpdate(
          dragging.id,
          { x: nextX, y: nextY } as Partial<Annotation>,
          false
        );
      } else {
        setActiveGuides([]);
        onUpdate(
          dragging.id,
          {
            width: Math.max(0.025, dragging.origW + dx),
            height: Math.max(0.02, dragging.origH + dy),
          } as Partial<Annotation>,
          false
        );
      }
      return;
    }

    if (draftPoints) {
      const pt = getNormPoint(e);
      const last = draftPoints[draftPoints.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.002) {
        setDraftPoints((prev) => (prev ? [...prev, pt] : [pt]));
      }
      return;
    }

    if (draftShape) {
      const pt = getNormPoint(e);
      setDraftShape((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
      return;
    }

    // Live placement preview + smart snap guides when hovering with Stamp / Signature / Text tool
    if ((tool === "imageStamp" || tool === "signature") && !editingTextId) {
      const stampInfo = getStampPlacementSize();
      if (stampInfo.url) {
        const pt = getNormPoint(e);
        let px = Math.max(0, Math.min(1 - stampInfo.w, pt.x - stampInfo.w / 2));
        let py = Math.max(0, Math.min(1 - stampInfo.h, pt.y - stampInfo.h / 2));
        if (snapEnabled && !e.altKey) {
          const snapped = computeLayoutSnap(
            { x: px, y: py, width: stampInfo.w, height: stampInfo.h },
            { pageWidthPx: width, pageHeightPx: height, annotations, layoutLines }
          );
          px = Math.max(0, Math.min(1 - stampInfo.w, snapped.x));
          py = Math.max(0, Math.min(1 - stampInfo.h, snapped.y));
          setActiveGuides(snapped.guides);
        } else {
          setActiveGuides([]);
        }
        setHoverPreview({ x: px, y: py, w: stampInfo.w, h: stampInfo.h, kind: "stamp", dataUrl: stampInfo.url });
      }
    } else if (tool === "text" && !editingTextId) {
      const pt = getNormPoint(e);
      const startX = Math.min(pt.x, 0.9);
      const startY = Math.min(pt.y, 0.94);
      const dims = measureTextBoxDimensions("", style.fontSize, style.fontFamily, style.bold, style.italic, startX);
      let px = startX;
      let py = startY;
      if (snapEnabled && !e.altKey) {
        const snapped = computeLayoutSnap(
          { x: px, y: py, width: dims.width, height: dims.height },
          { pageWidthPx: width, pageHeightPx: height, annotations, layoutLines }
        );
        px = Math.max(0, Math.min(0.92, snapped.x));
        py = Math.max(0, Math.min(0.95, snapped.y));
        setActiveGuides(snapped.guides);
      } else {
        setActiveGuides([]);
      }
      setHoverPreview({ x: px, y: py, w: dims.width, h: dims.height, kind: "text" });
    } else if (hoverPreview) {
      setHoverPreview(null);
      setActiveGuides([]);
    }
  };

  const handlePointerUp = () => {
    if (isErasingSwipe) {
      setIsErasingSwipe(false);
    }

    if (dragging) {
      setDragging(null);
      setActiveGuides([]);
      return;
    }

    if (draftPoints) {
      if (draftPoints.length >= 2) {
        onAdd({
          id: uid(),
          pageId,
          kind: tool === "highlighter" ? "highlighter" : "pen",
          points: draftPoints,
          color: style.color,
          strokeWidth: tool === "highlighter" ? Math.max(14, style.strokeWidth * 4) : style.strokeWidth,
          opacity: tool === "highlighter" ? 0.35 : style.opacity,
        });
      }
      setDraftPoints(null);
      return;
    }

    if (draftShape) {
      const dx = draftShape.currX - draftShape.startX;
      const dy = draftShape.currY - draftShape.startY;
      if (Math.hypot(dx, dy) > 0.008) {
        const isLine = tool === "line" || tool === "arrow";
        const x = isLine ? draftShape.startX : Math.min(draftShape.startX, draftShape.currX);
        const y = isLine ? draftShape.startY : Math.min(draftShape.startY, draftShape.currY);
        const w = isLine ? dx : Math.abs(dx);
        const h = isLine ? dy : Math.abs(dy);

        const shape: ShapeAnnotation = {
          id: uid(),
          pageId,
          kind: tool as ShapeAnnotation["kind"],
          x,
          y,
          width: w,
          height: h,
          color: tool === "whiteout" ? "#ffffff" : tool === "redact" ? "#000000" : style.color,
          fillColor: tool === "whiteout" ? "#ffffff" : tool === "redact" ? "#000000" : style.fillColor,
          strokeWidth: style.strokeWidth,
          opacity: tool === "whiteout" || tool === "redact" ? 1 : style.opacity,
        };
        onAdd(shape);

        if (tool === "whiteout") {
          const textId = uid();
          justCreatedAtRef.current = Date.now();
          onAdd({
            id: textId,
            pageId,
            kind: "text",
            x,
            y,
            width: Math.max(w, 0.16),
            height: Math.max(h, 0.036),
            text: "",
            color: "#111827",
            backgroundColor: "transparent",
            fontSize: Math.max(9, Math.min(28, Math.round(((h * height) / scale) * 0.72))),
            fontFamily: style.fontFamily,
            bold: false,
            italic: false,
            opacity: 1,
          });
          onSelect(textId);
          setEditingTextId(textId);
        }
      }
      setDraftShape(null);
    }
  };

  const cursorStyle = getHighContrastCursor(tool, style.color);

  const renderArrowHead = (
    sx: number,
    sy: number,
    ex: number,
    ey: number,
    strokeW: number,
    color: string,
    opacity: number
  ) => {
    const angle = Math.atan2(ey - sy, ex - sx);
    const headLen = Math.max(10, strokeW * 4);
    const x1 = ex + Math.cos(angle + Math.PI * 0.82) * headLen;
    const y1 = ey + Math.sin(angle + Math.PI * 0.82) * headLen;
    const x2 = ex + Math.cos(angle - Math.PI * 0.82) * headLen;
    const y2 = ey + Math.sin(angle - Math.PI * 0.82) * headLen;
    return (
      <polyline
        points={`${x1},${y1} ${ex},${ey} ${x2},${y2}`}
        fill="none"
        stroke={color}
        strokeWidth={strokeW}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={opacity}
      />
    );
  };

  return (
    <div
      ref={layerRef}
      style={{
        position: "absolute",
        inset: 0,
        width,
        height,
        cursor: cursorStyle,
        pointerEvents: tool === "hand" ? "none" : "auto",
        touchAction: "none",
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        setIsErasingSwipe(false);
        setHoverPreview(null);
        if (!dragging) setActiveGuides([]);
      }}
    >
      {/* Vector SVG layer: smooth paths & shapes */}
      <svg
        width={width}
        height={height}
        style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}
      >
        {annotations.map((ann) => {
          const isSel = ann.id === selectedId;
          const handleEraseOrSelect = (e: React.PointerEvent) => {
            e.stopPropagation();
            if (tool === "eraser") {
              onDelete(ann.id);
            } else if (tool === "select") {
              onSelect(ann.id);
              setEditingTextId(null);
            }
          };

          if (ann.kind === "pen" || ann.kind === "highlighter") {
            const sw = Math.max(1.5, ann.strokeWidth * scale);
            const pathD = pointsToSmoothSvgPath(ann.points, width, height);
            return (
              <g key={ann.id}>
                {/* Wider invisible hit target so selecting/erasing thin strokes is effortless */}
                {(tool === "select" || tool === "eraser") && (
                  <path
                    d={pathD}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={Math.max(14, sw + 8)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{
                      pointerEvents: "stroke",
                      cursor: tool === "eraser" ? cursorStyle : "pointer",
                    }}
                    onPointerDown={handleEraseOrSelect}
                    onPointerEnter={() => {
                      if (tool === "eraser" && isErasingSwipe) onDelete(ann.id);
                    }}
                  />
                )}
                <path
                  d={pathD}
                  fill="none"
                  stroke={ann.color}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={ann.kind === "highlighter" ? 0.35 : ann.opacity}
                  style={{
                    mixBlendMode: ann.kind === "highlighter" ? "multiply" : "normal",
                    pointerEvents: "none",
                  }}
                />
                {isSel && (
                  <path
                    d={pathD}
                    fill="none"
                    stroke="#e11d48"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    style={{ pointerEvents: "none" }}
                  />
                )}
              </g>
            );
          }

          if (ann.kind === "whiteout" || ann.kind === "redact") {
            const rx = ann.x * width;
            const ry = ann.y * height;
            const rw = ann.width * width;
            const rh = ann.height * height;
            return (
              <rect
                key={ann.id}
                x={rx}
                y={ry}
                width={rw}
                height={rh}
                fill={ann.kind === "whiteout" ? "#ffffff" : "#000000"}
                stroke={isSel ? "#e11d48" : ann.kind === "whiteout" ? "rgba(0,0,0,0.08)" : "none"}
                strokeWidth={isSel ? 2 : 1}
                strokeDasharray={isSel ? "4 3" : undefined}
                style={{
                  pointerEvents: tool === "select" || tool === "eraser" ? "all" : "none",
                  cursor: tool === "eraser" ? cursorStyle : "move",
                }}
                onPointerEnter={() => {
                  if (tool === "eraser" && isErasingSwipe) onDelete(ann.id);
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (tool === "eraser") return onDelete(ann.id);
                  if (tool === "select") {
                    onSelect(ann.id);
                    setDragging({
                      id: ann.id,
                      mode: "move",
                      startMouseX: e.clientX,
                      startMouseY: e.clientY,
                      origX: ann.x,
                      origY: ann.y,
                      origW: ann.width,
                      origH: ann.height,
                      hasMoved: false,
                    });
                  }
                }}
              />
            );
          }

          if (ann.kind === "rect") {
            const sw = Math.max(1.2, ann.strokeWidth * scale);
            return (
              <rect
                key={ann.id}
                x={ann.x * width}
                y={ann.y * height}
                width={ann.width * width}
                height={ann.height * height}
                fill={ann.fillColor !== "transparent" ? ann.fillColor : "none"}
                fillOpacity={ann.fillColor !== "transparent" ? 0.25 : 0}
                stroke={ann.color}
                strokeWidth={sw}
                opacity={ann.opacity}
                style={{
                  pointerEvents: tool === "select" || tool === "eraser" ? "all" : "none",
                  cursor: tool === "eraser" ? cursorStyle : "move",
                }}
                onPointerEnter={() => {
                  if (tool === "eraser" && isErasingSwipe) onDelete(ann.id);
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (tool === "eraser") return onDelete(ann.id);
                  if (tool === "select") {
                    onSelect(ann.id);
                    setDragging({
                      id: ann.id,
                      mode: "move",
                      startMouseX: e.clientX,
                      startMouseY: e.clientY,
                      origX: ann.x,
                      origY: ann.y,
                      origW: ann.width,
                      origH: ann.height,
                      hasMoved: false,
                    });
                  }
                }}
              />
            );
          }

          if (ann.kind === "ellipse") {
            const sw = Math.max(1.2, ann.strokeWidth * scale);
            return (
              <ellipse
                key={ann.id}
                cx={(ann.x + ann.width / 2) * width}
                cy={(ann.y + ann.height / 2) * height}
                rx={Math.abs(ann.width * width) / 2}
                ry={Math.abs(ann.height * height) / 2}
                fill={ann.fillColor !== "transparent" ? ann.fillColor : "none"}
                fillOpacity={ann.fillColor !== "transparent" ? 0.25 : 0}
                stroke={ann.color}
                strokeWidth={sw}
                opacity={ann.opacity}
                style={{
                  pointerEvents: tool === "select" || tool === "eraser" ? "all" : "none",
                  cursor: tool === "eraser" ? cursorStyle : "move",
                }}
                onPointerEnter={() => {
                  if (tool === "eraser" && isErasingSwipe) onDelete(ann.id);
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (tool === "eraser") return onDelete(ann.id);
                  if (tool === "select") {
                    onSelect(ann.id);
                    setDragging({
                      id: ann.id,
                      mode: "move",
                      startMouseX: e.clientX,
                      startMouseY: e.clientY,
                      origX: ann.x,
                      origY: ann.y,
                      origW: ann.width,
                      origH: ann.height,
                      hasMoved: false,
                    });
                  }
                }}
              />
            );
          }

          if (ann.kind === "line" || ann.kind === "arrow") {
            const sx = ann.x * width;
            const sy = ann.y * height;
            const ex = (ann.x + ann.width) * width;
            const ey = (ann.y + ann.height) * height;
            const sw = Math.max(1.5, ann.strokeWidth * scale);
            return (
              <g key={ann.id}>
                {(tool === "select" || tool === "eraser") && (
                  <line
                    x1={sx}
                    y1={sy}
                    x2={ex}
                    y2={ey}
                    stroke="transparent"
                    strokeWidth={Math.max(14, sw + 8)}
                    style={{
                      pointerEvents: "stroke",
                      cursor: tool === "eraser" ? cursorStyle : "pointer",
                    }}
                    onPointerDown={handleEraseOrSelect}
                    onPointerEnter={() => {
                      if (tool === "eraser" && isErasingSwipe) onDelete(ann.id);
                    }}
                  />
                )}
                <line
                  x1={sx}
                  y1={sy}
                  x2={ex}
                  y2={ey}
                  stroke={ann.color}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  opacity={ann.opacity}
                />
                {ann.kind === "arrow" && renderArrowHead(sx, sy, ex, ey, sw, ann.color, ann.opacity)}
                {isSel && (
                  <line
                    x1={sx}
                    y1={sy}
                    x2={ex}
                    y2={ey}
                    stroke="#e11d48"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                )}
              </g>
            );
          }
          return null;
        })}

        {/* Smooth active freehand drawing preview */}
        {draftPoints && draftPoints.length >= 2 && (
          <path
            d={pointsToSmoothSvgPath(draftPoints, width, height)}
            fill="none"
            stroke={style.color}
            strokeWidth={
              tool === "highlighter"
                ? Math.max(14, style.strokeWidth * 4) * scale
                : Math.max(1.5, style.strokeWidth * scale)
            }
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={tool === "highlighter" ? 0.35 : style.opacity}
            style={{ mixBlendMode: tool === "highlighter" ? "multiply" : "normal" }}
          />
        )}

        {draftShape &&
          (() => {
            const sx = draftShape.startX * width;
            const sy = draftShape.startY * height;
            const ex = draftShape.currX * width;
            const ey = draftShape.currY * height;
            const rx = Math.min(sx, ex);
            const ry = Math.min(sy, ey);
            const rw = Math.abs(ex - sx);
            const rh = Math.abs(ey - sy);
            const sw = Math.max(1.5, style.strokeWidth * scale);
            if (tool === "whiteout") {
              return (
                <rect
                  x={rx}
                  y={ry}
                  width={rw}
                  height={rh}
                  fill="#ffffff"
                  stroke="#2563eb"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                />
              );
            }
            if (tool === "redact") {
              return (
                <rect
                  x={rx}
                  y={ry}
                  width={rw}
                  height={rh}
                  fill="#000000"
                  stroke="#e11d48"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                />
              );
            }
            if (tool === "rect") {
              return (
                <rect
                  x={rx}
                  y={ry}
                  width={rw}
                  height={rh}
                  fill={style.fillColor !== "transparent" ? style.fillColor : "none"}
                  fillOpacity={0.25}
                  stroke={style.color}
                  strokeWidth={sw}
                />
              );
            }
            if (tool === "ellipse") {
              return (
                <ellipse
                  cx={rx + rw / 2}
                  cy={ry + rh / 2}
                  rx={rw / 2}
                  ry={rh / 2}
                  fill={style.fillColor !== "transparent" ? style.fillColor : "none"}
                  fillOpacity={0.25}
                  stroke={style.color}
                  strokeWidth={sw}
                />
              );
            }
            if (tool === "line" || tool === "arrow") {
              return (
                <g>
                  <line
                    x1={sx}
                    y1={sy}
                    x2={ex}
                    y2={ey}
                    stroke={style.color}
                    strokeWidth={sw}
                    strokeLinecap="round"
                  />
                  {tool === "arrow" && renderArrowHead(sx, sy, ex, ey, sw, style.color, 1)}
                </g>
              );
            }
            return null;
          })()}

        {/* Crisp Smart Layout Snap Guide Lines */}
        {activeGuides.map((g, idx) => {
          const stroke =
            g.kind === "item" ? "#e11d48" : g.kind === "text" ? "#06b6d4" : "#2563eb";
          return g.orientation === "v" ? (
            <line
              key={`guide-v-${idx}`}
              x1={g.pos * width}
              y1={0}
              x2={g.pos * width}
              y2={height}
              stroke={stroke}
              strokeWidth={1.25}
              strokeDasharray="5 3"
              opacity={0.9}
            />
          ) : (
            <line
              key={`guide-h-${idx}`}
              x1={0}
              y1={g.pos * height}
              x2={width}
              y2={g.pos * height}
              stroke={stroke}
              strokeWidth={1.25}
              strokeDasharray="5 3"
              opacity={0.9}
            />
          );
        })}
      </svg>

      {/* Live snapped placement ghost preview for stamps & text boxes */}
      {hoverPreview && !dragging && (
        <div
          style={{
            position: "absolute",
            left: hoverPreview.x * width,
            top: hoverPreview.y * height,
            width: hoverPreview.w * width,
            height: hoverPreview.h * height,
            pointerEvents: "none",
            zIndex: 25,
            border:
              hoverPreview.kind === "text"
                ? "1.5px dashed #06b6d4"
                : "1.5px dashed rgba(225, 29, 72, 0.7)",
            borderRadius: 4,
            background:
              hoverPreview.kind === "text" ? "rgba(6, 182, 212, 0.06)" : "transparent",
          }}
        >
          {hoverPreview.dataUrl && (
            <img
              src={hoverPreview.dataUrl}
              alt=""
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                opacity: 0.62,
              }}
            />
          )}
        </div>
      )}

      {/* Interactive HTML layer: clean text boxes with inline mini-toolbar & stamps */}
      {annotations.map((ann) => {
        if (ann.kind === "text") {
          const isSel = ann.id === selectedId;
          const isEditing = ann.id === editingTextId;
          const showInlineBar = isSel || isEditing;
          const topPx = ann.y * height;
          const barBelow = topPx < 48;

          return (
            <div
              key={ann.id}
              className={`text-ann-box ${isSel || isEditing ? "selected" : ""}`}
              style={{
                position: "absolute",
                left: ann.x * width,
                top: topPx,
                width: Math.max(76, ann.width * width),
                minHeight: Math.max(26, ann.height * height),
                background: ann.backgroundColor,
                cursor: tool === "eraser" ? cursorStyle : isEditing ? cursorStyle : "move",
                zIndex: showInlineBar ? 18 : 6,
              }}
              onPointerEnter={() => {
                if (tool === "eraser" && isErasingSwipe) onDelete(ann.id);
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (tool === "eraser") {
                  onDelete(ann.id);
                  return;
                }
                onSelect(ann.id);
                // If user clicks an existing text box while using the Text tool, jump straight into typing
                if (tool === "text" && !isEditing) {
                  e.preventDefault();
                  justCreatedAtRef.current = Date.now();
                  setEditingTextId(ann.id);
                  return;
                }
                if (!isEditing) {
                  setDragging({
                    id: ann.id,
                    mode: "move",
                    startMouseX: e.clientX,
                    startMouseY: e.clientY,
                    origX: ann.x,
                    origY: ann.y,
                    origW: ann.width,
                    origH: ann.height,
                    hasMoved: false,
                  });
                }
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onSelect(ann.id);
                justCreatedAtRef.current = Date.now();
                setEditingTextId(ann.id);
              }}
            >
              {/* Crisp floating inline mini-toolbar right above (or below) the active text box */}
              {showInlineBar && (
                <div
                  className="inline-text-bar"
                  style={{
                    top: barBelow ? "calc(100% + 6px)" : undefined,
                    bottom: barBelow ? undefined : "calc(100% + 6px)",
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => {
                    if ((e.target as HTMLElement).tagName !== "SELECT") {
                      e.preventDefault();
                    }
                  }}
                >
                  <select
                    value={ann.fontFamily}
                    onChange={(e) => {
                      const nextFam = e.target.value as FontFamily;
                      const dims = measureTextBoxDimensions(
                        ann.text,
                        ann.fontSize,
                        nextFam,
                        ann.bold,
                        ann.italic,
                        ann.x
                      );
                      onUpdate(
                        ann.id,
                        { fontFamily: nextFam, width: dims.width, height: dims.height },
                        true
                      );
                    }}
                    className="inline-bar-select"
                    title="Font family"
                  >
                    <option value="Helvetica">Sans</option>
                    <option value="Times">Serif</option>
                    <option value="Courier">Mono</option>
                  </select>

                  <div className="inline-bar-sep" />

                  <button
                    className="inline-bar-btn"
                    title="Smaller text"
                    onClick={() => {
                      const nextSz = Math.max(8, ann.fontSize - 2);
                      const dims = measureTextBoxDimensions(
                        ann.text,
                        nextSz,
                        ann.fontFamily,
                        ann.bold,
                        ann.italic,
                        ann.x
                      );
                      onUpdate(
                        ann.id,
                        { fontSize: nextSz, width: dims.width, height: dims.height },
                        true
                      );
                    }}
                  >
                    <Minus size={12} />
                  </button>
                  <span className="inline-bar-size">{ann.fontSize}</span>
                  <button
                    className="inline-bar-btn"
                    title="Larger text"
                    onClick={() => {
                      const nextSz = Math.min(72, ann.fontSize + 2);
                      const dims = measureTextBoxDimensions(
                        ann.text,
                        nextSz,
                        ann.fontFamily,
                        ann.bold,
                        ann.italic,
                        ann.x
                      );
                      onUpdate(
                        ann.id,
                        { fontSize: nextSz, width: dims.width, height: dims.height },
                        true
                      );
                    }}
                  >
                    <Plus size={12} />
                  </button>

                  <div className="inline-bar-sep" />

                  <button
                    className={`inline-bar-btn ${ann.bold ? "active" : ""}`}
                    title="Bold"
                    onClick={() => {
                      const nextBold = !ann.bold;
                      const dims = measureTextBoxDimensions(
                        ann.text,
                        ann.fontSize,
                        ann.fontFamily,
                        nextBold,
                        ann.italic,
                        ann.x
                      );
                      onUpdate(
                        ann.id,
                        { bold: nextBold, width: dims.width, height: dims.height },
                        true
                      );
                    }}
                  >
                    <Bold size={12} />
                  </button>
                  <button
                    className={`inline-bar-btn ${ann.italic ? "active" : ""}`}
                    title="Italic"
                    onClick={() => {
                      const nextItalic = !ann.italic;
                      const dims = measureTextBoxDimensions(
                        ann.text,
                        ann.fontSize,
                        ann.fontFamily,
                        ann.bold,
                        nextItalic,
                        ann.x
                      );
                      onUpdate(
                        ann.id,
                        { italic: nextItalic, width: dims.width, height: dims.height },
                        true
                      );
                    }}
                  >
                    <Italic size={12} />
                  </button>

                  <div className="inline-bar-sep" />

                  {INLINE_TEXT_COLORS.map((c) => (
                    <button
                      key={c}
                      className={`inline-bar-dot ${ann.color === c ? "active" : ""}`}
                      style={{ background: c }}
                      title={`Text color ${c}`}
                      onClick={() => onUpdate(ann.id, { color: c }, true)}
                    />
                  ))}

                  <div className="inline-bar-sep" />

                  <button
                    className={`inline-bar-chip ${ann.backgroundColor !== "transparent" ? "active" : ""}`}
                    title="Toggle solid white background behind text"
                    onClick={() =>
                      onUpdate(
                        ann.id,
                        { backgroundColor: ann.backgroundColor === "transparent" ? "#ffffff" : "transparent" },
                        true
                      )
                    }
                  >
                    BG
                  </button>

                  <button
                    className="inline-bar-btn danger"
                    title="Delete text box"
                    onClick={() => {
                      setEditingTextId(null);
                      onDelete(ann.id);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              )}

              {isEditing ? (() => {
                const liveDims = measureTextBoxDimensions(
                  ann.text,
                  ann.fontSize,
                  ann.fontFamily,
                  ann.bold,
                  ann.italic,
                  ann.x
                );
                return (
                <textarea
                  ref={editingTextareaRef}
                  autoFocus
                  rows={1}
                  wrap={liveDims.wraps ? "soft" : "off"}
                  value={ann.text}
                  placeholder="Type text..."
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const ta = e.target;
                    const dims = measureTextBoxDimensions(
                      ta.value,
                      ann.fontSize,
                      ann.fontFamily,
                      ann.bold,
                      ann.italic,
                      ann.x
                    );
                    onUpdate(
                      ann.id,
                      { text: ta.value, width: dims.width, height: dims.height },
                      false
                    );
                  }}
                  onBlur={(e) => {
                    // Ignore synthetic blur within 250ms of creating the box or when interacting with inline bar
                    if (Date.now() - justCreatedAtRef.current < 250) {
                      const target = e.currentTarget;
                      requestAnimationFrame(() => target?.focus());
                      return;
                    }
                    const nextFocus = e.relatedTarget as HTMLElement | null;
                    if (nextFocus && nextFocus.closest(".inline-text-bar")) {
                      return;
                    }
                    setEditingTextId(null);
                    if (!ann.text.trim()) {
                      onDelete(ann.id);
                    }
                  }}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !ann.text) {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingTextId(null);
                      onDelete(ann.id);
                      return;
                    }
                    if (e.key === "Escape") {
                      setEditingTextId(null);
                      if (!ann.text.trim()) {
                        onDelete(ann.id);
                      }
                    }
                    e.stopPropagation();
                  }}
                  style={{
                    width: "100%",
                    height: "100%",
                    minHeight: Math.max(22, ann.height * height - 4),
                    border: "none",
                    outline: "none",
                    resize: "none",
                    overflow: "hidden",
                    whiteSpace: liveDims.wraps ? "pre-wrap" : "pre",
                    background: "transparent",
                    color: ann.color,
                    caretColor: "#111827",
                    fontSize: ann.fontSize * scale,
                    fontFamily: cssFontFamily(ann.fontFamily),
                    fontWeight: ann.bold ? 700 : 400,
                    fontStyle: ann.italic ? "italic" : "normal",
                    lineHeight: 1.28,
                    userSelect: "text",
                    cursor: cursorStyle,
                  }}
                />
                );
              })() : (
                <div
                  style={{
                    color: ann.color,
                    fontSize: ann.fontSize * scale,
                    fontFamily: cssFontFamily(ann.fontFamily),
                    fontWeight: ann.bold ? 700 : 400,
                    fontStyle: ann.italic ? "italic" : "normal",
                    lineHeight: 1.28,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    minHeight: 18,
                  }}
                >
                  {ann.text || <span style={{ opacity: 0.45 }}>Double-click to type</span>}
                </div>
              )}
              {isSel && !isEditing && (
                <div
                  title="Resize"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDragging({
                      id: ann.id,
                      mode: "resize",
                      startMouseX: e.clientX,
                      startMouseY: e.clientY,
                      origX: ann.x,
                      origY: ann.y,
                      origW: ann.width,
                      origH: ann.height,
                      hasMoved: false,
                    });
                  }}
                  className="ann-resize-handle"
                />
              )}
            </div>
          );
        }

        if (ann.kind === "signature" || ann.kind === "imageStamp") {
          const isSel = ann.id === selectedId;
          return (
            <div
              key={ann.id}
              style={{
                position: "absolute",
                left: ann.x * width,
                top: ann.y * height,
                width: ann.width * width,
                height: ann.height * height,
                border: isSel ? "1.5px solid #e11d48" : "1px solid transparent",
                borderRadius: 4,
                cursor: tool === "eraser" ? cursorStyle : "move",
                zIndex: isSel ? 12 : 7,
              }}
              onPointerEnter={() => {
                if (tool === "eraser" && isErasingSwipe) onDelete(ann.id);
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (tool === "eraser") return onDelete(ann.id);
                onSelect(ann.id);
                setDragging({
                  id: ann.id,
                  mode: "move",
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origX: ann.x,
                  origY: ann.y,
                  origW: ann.width,
                  origH: ann.height,
                  hasMoved: false,
                });
              }}
            >
              <img
                src={ann.dataUrl}
                alt="stamp"
                draggable={false}
                style={{ width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" }}
              />
              {isSel && (
                <div
                  title="Resize"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDragging({
                      id: ann.id,
                      mode: "resize",
                      startMouseX: e.clientX,
                      startMouseY: e.clientY,
                      origX: ann.x,
                      origY: ann.y,
                      origW: ann.width,
                      origH: ann.height,
                      hasMoved: false,
                    });
                  }}
                  className="ann-resize-handle"
                />
              )}
            </div>
          );
        }

        if (ann.kind === "stickyNote") {
          const isSel = ann.id === selectedId;
          const isOpen = ann.id === openNoteId;
          const pal = getStickyNotePalette(ann.color);
          const pinX = ann.x * width;
          const pinY = ann.y * height;
          const openLeft = ann.x > 0.62;
          const openUp = ann.y > 0.72;
          return (
            <div
              key={ann.id}
              style={{
                position: "absolute",
                left: pinX,
                top: pinY,
                zIndex: isOpen ? 35 : isSel ? 18 : 11,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {/* Collapsible Note Pin */}
              <button
                type="button"
                className={`sticky-note-pin ${isSel || isOpen ? "active" : ""} ${ann.resolved ? "resolved" : ""}`}
                style={{
                  background: pal.hex,
                  borderColor: isSel || isOpen ? "#111827" : "#ffffff",
                  cursor: tool === "eraser" ? cursorStyle : "pointer",
                }}
                title={
                  ann.text.trim()
                    ? `${ann.resolved ? "[Resolved] " : ""}${ann.text.trim()} (click to open/edit • drag to move)`
                    : "Sticky Note (click to add comment • drag to move)"
                }
                onPointerEnter={() => {
                  if (tool === "eraser" && isErasingSwipe) onDelete(ann.id);
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (tool === "eraser") return onDelete(ann.id);
                  onSelect(ann.id);
                  setDragging({
                    id: ann.id,
                    mode: "move",
                    startMouseX: e.clientX,
                    startMouseY: e.clientY,
                    origX: ann.x,
                    origY: ann.y,
                    origW: ann.width,
                    origH: ann.height,
                    hasMoved: false,
                  });
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (tool === "eraser") return;
                  if (dragging?.hasMoved) return;
                  setOpenNoteId((cur) => (cur === ann.id ? null : ann.id));
                }}
              >
                {ann.resolved ? <Check size={13} strokeWidth={3} /> : <StickyNote size={13} />}
              </button>

              {/* Expanded Collapsible Comment Card */}
              {isOpen && (
                <div
                  className="sticky-note-popover"
                  style={{
                    background: pal.bg,
                    borderColor: pal.border,
                    left: openLeft ? undefined : 30,
                    right: openLeft ? 30 : undefined,
                    top: openUp ? undefined : -4,
                    bottom: openUp ? -4 : undefined,
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="sticky-note-popover-hdr" style={{ borderBottomColor: `${pal.border}55` }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      {STICKY_NOTE_COLORS.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={`sticky-color-dot ${ann.color === c.hex ? "active" : ""}`}
                          style={{ background: c.hex }}
                          title={c.label}
                          onClick={() => onUpdate(ann.id, { color: c.hex }, false)}
                        />
                      ))}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                      <button
                        type="button"
                        className="sticky-hdr-btn"
                        title={ann.resolved ? "Reopen note" : "Mark resolved"}
                        onClick={() => onUpdate(ann.id, { resolved: !ann.resolved }, false)}
                        style={{ color: ann.resolved ? "#15803d" : "#475569" }}
                      >
                        <Check size={13} /> {ann.resolved ? "Resolved" : "Resolve"}
                      </button>
                      <button
                        type="button"
                        className="sticky-hdr-btn danger"
                        title="Delete sticky note"
                        onClick={() => {
                          setOpenNoteId(null);
                          onDelete(ann.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                      <button
                        type="button"
                        className="sticky-hdr-btn"
                        title="Collapse note"
                        onClick={() => setOpenNoteId(null)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                  <textarea
                    autoFocus
                    placeholder="Write a review comment or reminder..."
                    value={ann.text}
                    onChange={(e) => onUpdate(ann.id, { text: e.target.value }, false)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setOpenNoteId(null);
                      }
                      e.stopPropagation();
                    }}
                    className="sticky-note-textarea"
                  />
                </div>
              )}
            </div>
          );
        }

        return null;
      })}
    </div>
  );
});
