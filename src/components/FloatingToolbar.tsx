import React from "react";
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
  Trash2,
  Type,
  Wand2,
} from "lucide-react";
import { FontFamily, ToolStyle, ToolType } from "../types/document";

interface FloatingToolbarProps {
  tool: ToolType;
  style: ToolStyle;
  hasSelection: boolean;
  onSelectTool: (tool: ToolType) => void;
  onChangeStyle: (patch: Partial<ToolStyle>) => void;
  onOpenSignature: () => void;
  onInsertImageStamp: () => void;
  onDeleteSelected: () => void;
  showWhiteoutRedact?: boolean;
}

const COLORS = ["#111827", "#e11d48", "#2563eb", "#16a34a", "#f59e0b", "#7c3aed", "#ffffff"];
const HIGHLIGHT_COLORS = ["#fde047", "#86efac", "#93c5fd", "#fda4af", "#fdba74"];

export const FloatingToolbar: React.FC<FloatingToolbarProps> = ({
  tool,
  style,
  hasSelection,
  onSelectTool,
  onChangeStyle,
  onOpenSignature,
  onInsertImageStamp,
  onDeleteSelected,
  showWhiteoutRedact = true,
}) => {
  const showDrawStyle = tool === "pen" || tool === "highlighter";
  const showShapeStyle = tool === "rect" || tool === "ellipse" || tool === "line" || tool === "arrow";
  const showTextStyle = tool === "text";

  return (
    <div className="floating-dock-wrap">
      {/* Contextual options bar — only appears when relevant! */}
      {(showDrawStyle || showShapeStyle || showTextStyle || hasSelection) && (
        <div className="floating-subbar">
          {(showDrawStyle || showShapeStyle || showTextStyle) && (
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {(tool === "highlighter" ? HIGHLIGHT_COLORS : COLORS).map((c) => (
                <button
                  key={c}
                  className={`swatch-btn ${style.color === c ? "active" : ""}`}
                  style={{
                    background: c,
                    boxShadow: c === "#ffffff" ? "inset 0 0 0 1px #cbd5e1" : undefined,
                  }}
                  title={c}
                  onClick={() => onChangeStyle({ color: c })}
                />
              ))}
              <input
                type="color"
                value={style.color}
                onChange={(e) => onChangeStyle({ color: e.target.value })}
                title="Custom color"
                style={{
                  width: 22,
                  height: 22,
                  border: "none",
                  background: "transparent",
                  cursor: "pointer",
                  padding: 0,
                }}
              />
            </div>
          )}

          {(showDrawStyle || showShapeStyle) && (
            <>
              <div className="divider-v" />
              <label style={{ display: "flex", alignItems: "center", gap: 5, color: "var(--text-secondary)" }}>
                <span>Size</span>
                <input
                  type="range"
                  min={1}
                  max={12}
                  value={style.strokeWidth}
                  onChange={(e) => onChangeStyle({ strokeWidth: Number(e.target.value) })}
                  style={{ width: 68, accentColor: "var(--accent)" }}
                />
                <span style={{ minWidth: 16, textAlign: "right" }}>{style.strokeWidth}</span>
              </label>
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
                style={{
                  height: 26,
                  borderRadius: 6,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                  padding: "0 6px",
                  fontSize: 12,
                }}
              >
                <option value="Helvetica">Sans</option>
                <option value="Times">Serif</option>
                <option value="Courier">Mono</option>
              </select>
              <select
                value={style.fontSize}
                onChange={(e) => onChangeStyle({ fontSize: Number(e.target.value) })}
                style={{
                  height: 26,
                  borderRadius: 6,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                  padding: "0 6px",
                  fontSize: 12,
                }}
              >
                {[10, 12, 14, 16, 18, 22, 28, 36].map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}pt
                  </option>
                ))}
              </select>
              <button
                className={`mini-icon-btn ${style.bold ? "active" : ""}`}
                style={{ background: style.bold ? "var(--accent-soft)" : undefined, color: style.bold ? "var(--accent)" : undefined }}
                title="Bold"
                onClick={() => onChangeStyle({ bold: !style.bold })}
              >
                <Bold size={14} />
              </button>
              <button
                className={`mini-icon-btn ${style.italic ? "active" : ""}`}
                style={{ background: style.italic ? "var(--accent-soft)" : undefined, color: style.italic ? "var(--accent)" : undefined }}
                title="Italic"
                onClick={() => onChangeStyle({ italic: !style.italic })}
              >
                <Italic size={14} />
              </button>
              <button
                className={`icon-btn ${style.textBg !== "transparent" ? "active" : ""}`}
                style={{ height: 26, fontSize: 11.5 }}
                title="Solid white box behind text"
                onClick={() =>
                  onChangeStyle({
                    textBg: style.textBg === "transparent" ? "#ffffff" : "transparent",
                  })
                }
              >
                {style.textBg === "transparent" ? "No Fill" : "White BG"}
              </button>
            </>
          )}

          {hasSelection && (
            <>
              {(showDrawStyle || showShapeStyle || showTextStyle) && <div className="divider-v" />}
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

      {/* Main uncluttered floating tool pill */}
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
          title="Add Text Box (T)"
          onClick={() => onSelectTool("text")}
        >
          <Type size={17} />
        </button>

        {showWhiteoutRedact && (
          <>
            <button
              className={`tool-btn ${tool === "whiteout" ? "active" : ""}`}
              title="Edit Existing Text (Whiteout + Replace) (E)"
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
