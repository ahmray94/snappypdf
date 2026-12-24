import React, { useRef, useState } from "react";
import {
  Annotation,
  Point,
  ShapeAnnotation,
  TextAnnotation,
  ToolStyle,
  ToolType,
} from "../types/document";

interface AnnotationLayerProps {
  pageId: string;
  width: number;
  height: number;
  scale: number;
  tool: ToolType;
  style: ToolStyle;
  annotations: Annotation[];
  selectedId: string | null;
  pendingStampUrl: string | null;
  onSelect: (id: string | null) => void;
  onAdd: (ann: Annotation) => void;
  onUpdate: (id: string, patch: Partial<Annotation>, recordHistory?: boolean) => void;
  onDelete: (id: string) => void;
  onSwitchTool?: (tool: ToolType) => void;
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function cssFontFamily(fam: TextAnnotation["fontFamily"]): string {
  if (fam === "Times") return 'Georgia, "Times New Roman", serif';
  if (fam === "Courier") return '"Courier New", Consolas, monospace';
  return 'Helvetica, Arial, "Segoe UI", sans-serif';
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
  pendingStampUrl,
  onSelect,
  onAdd,
  onUpdate,
  onDelete,
  onSwitchTool,
}) => {
  const layerRef = useRef<HTMLDivElement>(null);
  const [draftPoints, setDraftPoints] = useState<Point[] | null>(null);
  const [draftShape, setDraftShape] = useState<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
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

    if (tool === "pen" || tool === "highlighter") {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftPoints([pt]);
      onSelect(null);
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
      return;
    }

    if (tool === "text") {
      const id = uid();
      const newText: TextAnnotation = {
        id,
        pageId,
        kind: "text",
        x: Math.min(pt.x, 0.75),
        y: Math.min(pt.y, 0.92),
        width: 0.28,
        height: 0.055,
        text: "",
        color: style.color,
        backgroundColor: style.textBg,
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
        bold: style.bold,
        italic: style.italic,
        opacity: 1,
      };
      onAdd(newText);
      onSelect(id);
      setEditingTextId(id);
      return;
    }

    if ((tool === "signature" || tool === "imageStamp") && pendingStampUrl) {
      const id = uid();
      const w = tool === "signature" ? 0.26 : 0.28;
      const h = tool === "signature" ? 0.09 : 0.2;
      onAdd({
        id,
        pageId,
        kind: tool,
        x: Math.max(0, Math.min(1 - w, pt.x - w / 2)),
        y: Math.max(0, Math.min(1 - h, pt.y - h / 2)),
        width: w,
        height: h,
        dataUrl: pendingStampUrl,
        opacity: 1,
      });
      onSelect(id);
      onSwitchTool?.("select");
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
      if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.0025) {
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
          color: tool === "highlighter" ? style.color : style.color,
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

        // Super ergonomic: after drawing a Whiteout box over existing PDF text,
        // automatically place an editable text box on top so replacing PDF text is 1 step!
        if (tool === "whiteout") {
          const textId = uid();
          onAdd({
            id: textId,
            pageId,
            kind: "text",
            x,
            y,
            width: Math.max(w, 0.14),
            height: Math.max(h, 0.035),
            text: "",
            color: "#111827",
            backgroundColor: "transparent",
            fontSize: Math.max(9, Math.min(28, Math.round((h * height) / scale * 0.72))),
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

  const cursorStyle = (() => {
    if (tool === "hand") return "grab";
    if (tool === "select") return "default";
    if (tool === "text") return "text";
    if (tool === "eraser") return "not-allowed";
    return "crosshair";
  })();

  const pointsToSvg = (pts: Point[]) =>
    pts.map((p) => `${(p.x * width).toFixed(1)},${(p.y * height).toFixed(1)}`).join(" ");

  const renderArrowHead = (sx: number, sy: number, ex: number, ey: number, strokeW: number, color: string, opacity: number) => {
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
    >
      {/* Vector SVG layer: paths & shapes */}
      <svg
        width={width}
        height={height}
        style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}
      >
        {annotations.map((ann) => {
          const isSel = ann.id === selectedId;
          const hitProps = {
            style: {
              pointerEvents: tool === "select" || tool === "eraser" ? ("stroke" as const) : ("none" as const),
              cursor: tool === "eraser" ? "pointer" : "move",
            },
            onPointerDown: (e: React.PointerEvent) => {
              e.stopPropagation();
              if (tool === "eraser") {
                onDelete(ann.id);
              } else if (tool === "select") {
                onSelect(ann.id);
              }
            },
          };

          if (ann.kind === "pen" || ann.kind === "highlighter") {
            const sw = Math.max(1.5, ann.strokeWidth * scale);
            return (
              <g key={ann.id}>
                <polyline
                  points={pointsToSvg(ann.points)}
                  fill="none"
                  stroke={ann.color}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={ann.kind === "highlighter" ? 0.35 : ann.opacity}
                  style={{
                    mixBlendMode: ann.kind === "highlighter" ? "multiply" : "normal",
                    pointerEvents: tool === "select" || tool === "eraser" ? "stroke" : "none",
                    cursor: tool === "eraser" ? "pointer" : "pointer",
                  }}
                  onPointerDown={hitProps.onPointerDown}
                />
                {isSel && (
                  <polyline
                    points={pointsToSvg(ann.points)}
                    fill="none"
                    stroke="#e11d48"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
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
                  cursor: tool === "eraser" ? "pointer" : "move",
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
                  cursor: tool === "eraser" ? "pointer" : "move",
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
                  cursor: tool === "eraser" ? "pointer" : "move",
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
              <g key={ann.id} {...hitProps}>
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

        {/* Active drawing preview */}
        {draftPoints && draftPoints.length >= 2 && (
          <polyline
            points={pointsToSvg(draftPoints)}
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
          />
        )}

        {draftShape && (() => {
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
            return <rect x={rx} y={ry} width={rw} height={rh} fill="#ffffff" stroke="#e11d48" strokeDasharray="4 3" />;
          }
          if (tool === "redact") {
            return <rect x={rx} y={ry} width={rw} height={rh} fill="#000000" stroke="#e11d48" strokeDasharray="4 3" />;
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
                <line x1={sx} y1={sy} x2={ex} y2={ey} stroke={style.color} strokeWidth={sw} strokeLinecap="round" />
                {tool === "arrow" && renderArrowHead(sx, sy, ex, ey, sw, style.color, 1)}
              </g>
            );
          }
          return null;
        })()}
      </svg>

      {/* Interactive HTML layer: text boxes & image/signature stamps */}
      {annotations.map((ann) => {
        if (ann.kind === "text") {
          const isSel = ann.id === selectedId;
          const isEditing = ann.id === editingTextId;
          return (
            <div
              key={ann.id}
              style={{
                position: "absolute",
                left: ann.x * width,
                top: ann.y * height,
                width: Math.max(60, ann.width * width),
                minHeight: Math.max(24, ann.height * height),
                background: ann.backgroundColor,
                border: isSel || isEditing ? "1.5px solid #e11d48" : "1px dashed transparent",
                borderRadius: 3,
                padding: "2px 4px",
                cursor: tool === "eraser" ? "pointer" : isEditing ? "text" : "move",
                zIndex: isSel ? 12 : 6,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (tool === "eraser") {
                  onDelete(ann.id);
                  return;
                }
                onSelect(ann.id);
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
                setEditingTextId(ann.id);
              }}
            >
              {isEditing ? (
                <textarea
                  autoFocus
                  value={ann.text}
                  placeholder="Type text..."
                  onChange={(e) => onUpdate(ann.id, { text: e.target.value }, false)}
                  onBlur={() => {
                    setEditingTextId(null);
                    if (!ann.text.trim()) {
                      onDelete(ann.id);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setEditingTextId(null);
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
                    background: "transparent",
                    color: ann.color,
                    fontSize: ann.fontSize * scale,
                    fontFamily: cssFontFamily(ann.fontFamily),
                    fontWeight: ann.bold ? 700 : 400,
                    fontStyle: ann.italic ? "italic" : "normal",
                    lineHeight: 1.25,
                    userSelect: "text",
                  }}
                />
              ) : (
                <div
                  style={{
                    color: ann.color,
                    fontSize: ann.fontSize * scale,
                    fontFamily: cssFontFamily(ann.fontFamily),
                    fontWeight: ann.bold ? 700 : 400,
                    fontStyle: ann.italic ? "italic" : "normal",
                    lineHeight: 1.25,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    minHeight: 18,
                  }}
                >
                  {ann.text || <span style={{ opacity: 0.4 }}>Double-click to type</span>}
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
                  style={{
                    position: "absolute",
                    right: -5,
                    bottom: -5,
                    width: 10,
                    height: 10,
                    borderRadius: 3,
                    background: "#e11d48",
                    border: "1.5px solid #fff",
                    cursor: "nwse-resize",
                  }}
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
                cursor: tool === "eraser" ? "pointer" : "move",
                zIndex: isSel ? 12 : 7,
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
                  style={{
                    position: "absolute",
                    right: -5,
                    bottom: -5,
                    width: 10,
                    height: 10,
                    borderRadius: 3,
                    background: "#e11d48",
                    border: "1.5px solid #fff",
                    cursor: "nwse-resize",
                  }}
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
