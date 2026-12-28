import React, { useEffect, useRef, useState } from "react";
import { Bold, Italic, Minus, Plus, Trash2 } from "lucide-react";
import {
  Annotation,
  FontFamily,
  Point,
  ShapeAnnotation,
  StampPlacementMeta,
  TextAnnotation,
  ToolStyle,
  ToolType,
} from "../types/document";
import { getHighContrastCursor } from "../utils/cursors";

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

export const AnnotationLayer: React.FC<AnnotationLayerProps> = ({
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
  onSelect,
  onAdd,
  onUpdate,
  onDelete,
  onSwitchTool,
}) => {
  const layerRef = useRef<HTMLDivElement>(null);
  const measureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [draftPoints, setDraftPoints] = useState<Point[] | null>(null);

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
  const justCreatedAtRef = useRef<number>(0);

  useEffect(() => {
    if (forceEditId && annotations.some((a) => a.id === forceEditId)) {
      justCreatedAtRef.current = Date.now();
      setEditingTextId(forceEditId);
    }
  }, [forceEditId, annotations]);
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
  } | null>(null);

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
      const startX = Math.min(pt.x, 0.9);
      const startY = Math.min(pt.y, 0.94);
      const initialDims = measureTextBoxDimensions(
        "",
        style.fontSize,
        style.fontFamily,
        style.bold,
        style.italic,
        startX
      );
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
      onAdd(newText);
      onSelect(id);
      setEditingTextId(id);
      return;
    }

    const activeStampUrl =
      tool === "imageStamp" ? pendingStampMeta?.dataUrl || pendingStampUrl : pendingStampUrl;
    if ((tool === "signature" || tool === "imageStamp") && activeStampUrl) {
      const id = uid();
      let w = tool === "signature" ? 0.26 : 0.28;
      let h = tool === "signature" ? 0.09 : 0.2;
      let keepActive = false;

      if (tool === "imageStamp" && pendingStampMeta) {
        w = Math.max(0.025, Math.min(0.85, pendingStampMeta.widthFraction));
        const pxW = w * width;
        const pxH = pxW / Math.max(0.2, pendingStampMeta.aspectRatio);
        h = Math.max(0.02, Math.min(0.85, pxH / Math.max(1, height)));
        keepActive = Boolean(pendingStampMeta.keepToolActive);
      }

      onAdd({
        id,
        pageId,
        kind: tool,
        x: Math.max(0, Math.min(1 - w, pt.x - w / 2)),
        y: Math.max(0, Math.min(1 - h, pt.y - h / 2)),
        width: w,
        height: h,
        dataUrl: activeStampUrl,
        opacity: 1,
      });
      onSelect(id);
      if (!keepActive) {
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

      if (dragging.mode === "move") {
        onUpdate(
          dragging.id,
          {
            x: Math.max(-0.1, Math.min(0.98, dragging.origX + dx)),
            y: Math.max(-0.1, Math.min(0.98, dragging.origY + dy)),
          } as Partial<Annotation>,
          false
        );
      } else {
        onUpdate(
          dragging.id,
          {
            width: Math.max(0.03, dragging.origW + dx),
            height: Math.max(0.025, dragging.origH + dy),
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
    }
  };

  const handlePointerUp = () => {
    if (isErasingSwipe) {
      setIsErasingSwipe(false);
    }

    if (dragging) {
      setDragging(null);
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
      onPointerLeave={() => setIsErasingSwipe(false)}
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
      </svg>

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
                  ref={(el) => {
                    if (el && document.activeElement !== el) {
                      requestAnimationFrame(() => el.focus());
                    }
                  }}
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
                    });
                  }}
                  className="ann-resize-handle"
                />
              )}
            </div>
          );
        }

        return null;
      })}
    </div>
  );
};
