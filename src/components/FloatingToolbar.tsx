import React, { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Bold,
  Circle,
  Eraser,
  EyeOff,
  Hand,
  Highlighter,
  ImagePlus,
  Italic,
  Minus,
  MousePointer2,
  PenTool,
  Pencil,
  Square,
  Stamp,
  StickyNote,
  Trash2,
  Type,
  Wand2,
} from "lucide-react";
import { FontFamily, ToolStyle, ToolType } from "../types/document";
import {
  MAX_STAMP_SCALE,
  MIN_STAMP_SCALE,
  STAMP_SCALE_EVENT,
  loadStampScale,
  saveStampScale,
} from "../utils/stampLibrary";

interface FloatingToolbarProps {
  tool: ToolType;
  style: ToolStyle;
  hasSelection: boolean;
  onSelectTool: (tool: ToolType) => void;
  onChangeStyle: (patch: Partial<ToolStyle>) => void;
  onOpenSignature: () => void;
  onOpenStamp?: () => void;
  onInsertImageStamp: () => void;
  onDeleteSelected: () => void;
  showWhiteoutRedact?: boolean;
  activeStampLabel?: string | null;
}

const COLORS = ["#111827", "#e11d48", "#2563eb", "#16a34a", "#f59e0b", "#7c3aed"];
const HIGHLIGHT_COLORS = ["#fde047", "#86efac", "#93c5fd", "#fda4af", "#fdba74"];
const STROKE_PRESETS = [
  { label: "Fine", size: 1.5, dot: 5 },
  { label: "Medium", size: 3, dot: 8 },
  { label: "Bold", size: 5.5, dot: 11 },
  { label: "Heavy", size: 9, dot: 14 },
];

const TOOL_HINTS: Partial<Record<ToolType, string>> = {
  pen: "Draw freely • Esc to finish",
  highlighter: "Drag to highlight • Esc to finish",
  text: "Click anywhere to type (auto-expands on one line • Enter for new line)",
  stickyNote: "Click anywhere on the page to drop a collapsible Sticky Note • Esc to finish",
  whiteout: "Click any existing PDF text to edit in place — or drag to whiteout & replace",
  redact: "Drag to permanently blackout sensitive info",
  rect: "Drag to draw rectangle",
  ellipse: "Drag to draw circle / ellipse",
  arrow: "Drag to draw arrow",
  line: "Drag to draw line",
  signature: "Click anywhere on the page to stamp your signature",
  imageStamp: "Click anywhere on the page to place image",
  eraser: "Click or swipe across drawings/annotations to erase",
};

export const FloatingToolbar: React.FC<FloatingToolbarProps> = ({
  tool,
  style,
  hasSelection,
  onSelectTool,
  onChangeStyle,
  onOpenSignature,
  onOpenStamp,
  onInsertImageStamp,
  onDeleteSelected,
  showWhiteoutRedact = true,
  activeStampLabel,
}) => {
  const [stampScale, setStampScale] = useState<number>(() => loadStampScale());

  useEffect(() => {
    const onScale = (e: Event) => {
      const next = (e as CustomEvent<number>).detail;
      if (typeof next === "number") setStampScale(next);
    };
    window.addEventListener(STAMP_SCALE_EVENT, onScale);
    return () => window.removeEventListener(STAMP_SCALE_EVENT, onScale);
  }, []);

  const showDrawStyle = tool === "pen" || tool === "highlighter";
  const showShapeStyle = tool === "rect" || tool === "ellipse" || tool === "line" || tool === "arrow";
  const showTextStyle = tool === "text";
  const showStampStyle = tool === "imageStamp";
  const hint =
    tool === "imageStamp" && activeStampLabel
      ? `Click anywhere on the page to stamp "${activeStampLabel}" • Esc to finish`
      : TOOL_HINTS[tool];

  return (
    <div className="floating-dock-wrap">
      {/* Subtle non-intrusive mode hint when an active editing tool is picked */}
      {hint && (
        <div className="tool-hint-pill">
          <span
            className="tool-hint-dot"
            style={{
              background:
                tool === "redact"
                  ? "#111827"
                  : tool === "whiteout"
                  ? "#2563eb"
                  : tool === "eraser"
                  ? "#ef4444"
                  : style.color,
            }}
          />
          <span>{hint}</span>
        </div>
      )}

      {/* Contextual style bar — clean presets instead of clutter */}
      {(showDrawStyle || showShapeStyle || showTextStyle || showStampStyle || hasSelection) && (
        <div className="floating-subbar">
          {showStampStyle && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)" }}>
                Stamp Size:
              </span>
              <input
                type="range"
                min={MIN_STAMP_SCALE}
                max={MAX_STAMP_SCALE}
                step={0.05}
                value={stampScale}
                onChange={(e) => setStampScale(saveStampScale(parseFloat(e.target.value)))}
                style={{ width: 92, accentColor: "var(--accent)", cursor: "pointer" }}
                title="Adjust default stamp size (saved automatically)"
              />
              <span style={{ fontSize: 11.5, fontWeight: 700, minWidth: 34, color: "var(--accent)" }}>
                {Math.round(stampScale * 100)}%
              </span>
              {[0.6, 0.8, 1.0, 1.25].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`icon-btn ${Math.abs(stampScale - preset) < 0.03 ? "active" : ""}`}
                  style={{ height: 22, padding: "0 6px", fontSize: 10.5 }}
                  onClick={() => setStampScale(saveStampScale(preset))}
                >
                  {Math.round(preset * 100)}%
                </button>
              ))}
            </div>
          )}

          {(showDrawStyle || showShapeStyle || showTextStyle) && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {(tool === "highlighter" ? HIGHLIGHT_COLORS : COLORS).map((c) => (
                <button
                  key={c}
                  className={`swatch-btn ${style.color === c ? "active" : ""}`}
                  style={{ background: c }}
                  title={`Color ${c}`}
                  onClick={() => onChangeStyle({ color: c })}
                />
              ))}
              <label className="custom-color-ring" title="Pick custom color">
                <input
                  type="color"
                  value={style.color}
                  onChange={(e) => onChangeStyle({ color: e.target.value })}
                />
              </label>
            </div>
          )}

          {(showDrawStyle || showShapeStyle) && (
            <>
              <div className="divider-v" />
              <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                {STROKE_PRESETS.map((p) => {
                  const isActive = Math.abs(style.strokeWidth - p.size) < 1;
                  return (
                    <button
                      key={p.label}
                      className={`stroke-dot-btn ${isActive ? "active" : ""}`}
                      title={`${p.label} stroke (${p.size}pt)`}
                      onClick={() => onChangeStyle({ strokeWidth: p.size })}
                    >
                      <span
                        style={{
                          width: p.dot,
                          height: p.dot,
                          borderRadius: "50%",
                          background: isActive ? "var(--accent)" : "var(--text-primary)",
                          display: "block",
                        }}
                      />
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {(tool === "rect" || tool === "ellipse") && (
            <>
              <div className="divider-v" />
              <button
                className={`icon-btn ${style.fillColor !== "transparent" ? "active" : ""}`}
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() =>
                  onChangeStyle({
                    fillColor: style.fillColor === "transparent" ? style.color : "transparent",
                  })
                }
              >
                {style.fillColor === "transparent" ? "Outline" : "Tinted Fill"}
              </button>
            </>
          )}

          {showTextStyle && (
            <>
              <div className="divider-v" />
              <select
                value={style.fontFamily}
                onChange={(e) => onChangeStyle({ fontFamily: e.target.value as FontFamily })}
                className="subbar-select"
              >
                <option value="Helvetica">Sans</option>
                <option value="Times">Serif</option>
                <option value="Courier">Mono</option>
              </select>
              <select
                value={style.fontSize}
                onChange={(e) => onChangeStyle({ fontSize: Number(e.target.value) })}
                className="subbar-select"
              >
                {[10, 12, 14, 16, 18, 22, 28, 36].map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}pt
                  </option>
                ))}
              </select>
              <button
                className={`mini-icon-btn ${style.bold ? "active" : ""}`}
                style={{
                  background: style.bold ? "var(--accent-soft)" : undefined,
                  color: style.bold ? "var(--accent)" : undefined,
                }}
                title="Bold"
                onClick={() => onChangeStyle({ bold: !style.bold })}
              >
                <Bold size={14} />
              </button>
              <button
                className={`mini-icon-btn ${style.italic ? "active" : ""}`}
                style={{
                  background: style.italic ? "var(--accent-soft)" : undefined,
                  color: style.italic ? "var(--accent)" : undefined,
                }}
                title="Italic"
                onClick={() => onChangeStyle({ italic: !style.italic })}
              >
                <Italic size={14} />
              </button>
              <button
                className={`icon-btn ${style.textBg !== "transparent" ? "active" : ""}`}
                style={{ height: 26, fontSize: 11.5 }}
                title="Solid white background behind text"
                onClick={() =>
                  onChangeStyle({
                    textBg: style.textBg === "transparent" ? "#ffffff" : "transparent",
                  })
                }
              >
                {style.textBg === "transparent" ? "Transparent" : "White BG"}
              </button>
            </>
          )}

          {hasSelection && (
            <>
              {(showDrawStyle || showShapeStyle || showTextStyle || showStampStyle) && <div className="divider-v" />}
              <button
                className="icon-btn"
                style={{ height: 26, color: "#ef4444", fontSize: 11.5 }}
                onClick={onDeleteSelected}
                title="Delete selected (Del)"
              >
                <Trash2 size={14} /> Delete
              </button>
            </>
          )}
        </div>
      )}

      {/* Main uncluttered floating tool dock */}
      <div className="floating-pill">
        <button
          className={`tool-btn ${tool === "select" ? "active" : ""}`}
          title="Select & Move (V)"
          onClick={() => onSelectTool("select")}
        >
          <MousePointer2 size={17} />
        </button>
        <button
          className={`tool-btn ${tool === "hand" ? "active" : ""}`}
          title="Pan / Scroll (H)"
          onClick={() => onSelectTool("hand")}
        >
          <Hand size={17} />
        </button>

        <div className="divider-v" />

        <button
          className={`tool-btn ${tool === "pen" ? "active" : ""}`}
          title="Freehand Draw (P)"
          onClick={() => onSelectTool("pen")}
        >
          <Pencil size={17} />
        </button>
        <button
          className={`tool-btn ${tool === "highlighter" ? "active" : ""}`}
          title="Highlighter (M)"
          onClick={() => {
            onSelectTool("highlighter");
            if (!HIGHLIGHT_COLORS.includes(style.color)) {
              onChangeStyle({ color: "#fde047" });
            }
          }}
        >
          <Highlighter size={17} />
        </button>
        <button
          className={`tool-btn ${tool === "text" ? "active" : ""}`}
          title="Add Text (T)"
          onClick={() => onSelectTool("text")}
        >
          <Type size={17} />
        </button>
        <button
          className={`tool-btn ${tool === "stickyNote" ? "active" : ""}`}
          title="Drop Collapsible Sticky Note Comment (N)"
          onClick={() => onSelectTool("stickyNote")}
        >
          <StickyNote size={17} />
        </button>

        {showWhiteoutRedact && (
          <>
            <button
              className={`tool-btn ${tool === "whiteout" ? "active" : ""}`}
              title="Edit Existing Text — Whiteout + Replace (E)"
              onClick={() => onSelectTool("whiteout")}
            >
              <Wand2 size={17} />
            </button>
            <button
              className={`tool-btn ${tool === "redact" ? "active" : ""}`}
              title="Redact / Blackout (R)"
              onClick={() => onSelectTool("redact")}
            >
              <EyeOff size={17} />
            </button>
          </>
        )}

        <div className="divider-v" />

        <button
          className={`tool-btn ${tool === "rect" ? "active" : ""}`}
          title="Rectangle"
          onClick={() => onSelectTool("rect")}
        >
          <Square size={16} />
        </button>
        <button
          className={`tool-btn ${tool === "ellipse" ? "active" : ""}`}
          title="Circle / Ellipse"
          onClick={() => onSelectTool("ellipse")}
        >
          <Circle size={16} />
        </button>
        <button
          className={`tool-btn ${tool === "arrow" ? "active" : ""}`}
          title="Arrow"
          onClick={() => onSelectTool("arrow")}
        >
          <ArrowUpRight size={17} />
        </button>
        <button
          className={`tool-btn ${tool === "line" ? "active" : ""}`}
          title="Line"
          onClick={() => onSelectTool("line")}
        >
          <Minus size={17} />
        </button>

        <div className="divider-v" />

        <button
          className={`tool-btn ${tool === "signature" ? "active" : ""}`}
          title="Sign Document"
          onClick={onOpenSignature}
        >
          <PenTool size={17} />
        </button>
        {onOpenStamp && (
          <button
            className="tool-btn"
            title="Quick Stamps (APPROVED, PAID, CONFIDENTIAL, Date)"
            onClick={onOpenStamp}
          >
            <Stamp size={17} />
          </button>
        )}
        <button
          className={`tool-btn ${tool === "imageStamp" ? "active" : ""}`}
          title="Insert Image / Stamp"
          onClick={onInsertImageStamp}
        >
          <ImagePlus size={17} />
        </button>
        <button
          className={`tool-btn ${tool === "eraser" ? "active" : ""}`}
          title="Eraser (X)"
          onClick={() => onSelectTool("eraser")}
        >
          <Eraser size={17} />
        </button>
      </div>
    </div>
  );
};
