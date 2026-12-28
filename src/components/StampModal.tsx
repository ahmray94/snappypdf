import React, { useState } from "react";
import { CheckSquare, Clock, SquareX, Stamp, X } from "lucide-react";
import { StampPlacementMeta } from "../types/document";

interface StampModalProps {
  onClose: () => void;
  onApply: (meta: StampPlacementMeta) => void;
}

interface StampPreset {
  label: string;
  subtext?: string;
  color: string;
}

export function todayFormatted(): string {
  return new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function renderSquareMarkDataUrl(kind: "check" | "x", color?: string): string {
  const strokeColor = color || (kind === "check" ? "#15803d" : "#dc2626");
  const fillTint =
    kind === "check" ? "rgba(22, 163, 74, 0.12)" : "rgba(220, 38, 38, 0.10)";

  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 160;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, 160, 160);

  // Crisp square checkbox frame
  const pad = 14;
  const size = 160 - pad * 2;
  ctx.fillStyle = fillTint;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 11;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.roundRect(pad, pad, size, size, 22);
  ctx.fill();
  ctx.stroke();

  // Bold checkmark or X inside the square
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 16;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (kind === "check") {
    ctx.moveTo(42, 84);
    ctx.lineTo(68, 110);
    ctx.lineTo(120, 50);
  } else {
    ctx.moveTo(46, 46);
    ctx.lineTo(114, 114);
    ctx.moveTo(114, 46);
    ctx.lineTo(46, 114);
  }
  ctx.stroke();

  return canvas.toDataURL("image/png");
}

export function renderStampDataUrl(label: string, color: string, subtext?: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = 520;
  canvas.height = subtext ? 180 : 140;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  // Crisp double-border office rubber stamp look
  const pad = 12;
  const w = canvas.width - pad * 2;
  const h = canvas.height - pad * 2;

  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(pad, pad, w, h, 18);
  ctx.stroke();

  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(pad + 9, pad + 9, w - 18, h - 18, 11);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const upper = label.toUpperCase();
  const fontSize = upper.length > 12 ? 42 : upper.length > 9 ? 50 : 62;
  ctx.font = `900 ${fontSize}px "Segoe UI", Arial, sans-serif`;
  ctx.fillText(upper, canvas.width / 2, subtext ? canvas.height * 0.42 : canvas.height / 2 + 2);

  if (subtext) {
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText(subtext, canvas.width / 2, canvas.height * 0.74);
  }

  return canvas.toDataURL("image/png");
}

export function createCheckBoxStampMeta(): StampPlacementMeta {
  return {
    dataUrl: renderSquareMarkDataUrl("check"),
    label: "Checkmark Box [✓]",
    aspectRatio: 1,
    widthFraction: 0.038,
    keepToolActive: true,
  };
}

export function createXBoxStampMeta(): StampPlacementMeta {
  return {
    dataUrl: renderSquareMarkDataUrl("x"),
    label: "X Box [✗]",
    aspectRatio: 1,
    widthFraction: 0.038,
    keepToolActive: true,
  };
}

export function createInProgressStampMeta(): StampPlacementMeta {
  return {
    dataUrl: renderStampDataUrl("IN PROGRESS", "#d97706", todayFormatted()),
    label: "IN PROGRESS",
    aspectRatio: 520 / 180,
    widthFraction: 0.24,
    keepToolActive: false,
  };
}

export function createRubberStampMeta(
  label: string,
  color: string,
  subtext?: string
): StampPlacementMeta {
  return {
    dataUrl: renderStampDataUrl(label, color, subtext),
    label,
    aspectRatio: subtext ? 520 / 180 : 520 / 140,
    widthFraction: 0.24,
    keepToolActive: false,
  };
}

export const StampModal: React.FC<StampModalProps> = ({ onClose, onApply }) => {
  const [customText, setCustomText] = useState("");
  const [includeDate, setIncludeDate] = useState(true);
  const [customColor, setCustomColor] = useState("#dc2626");

  const today = todayFormatted();
  const presets: StampPreset[] = [
    { label: "IN PROGRESS", subtext: today, color: "#d97706" },
    { label: "APPROVED", subtext: today, color: "#15803d" },
    { label: "PAID", subtext: today, color: "#059669" },
    { label: "CONFIDENTIAL", color: "#dc2626" },
    { label: "RECEIVED", subtext: today, color: "#2563eb" },
    { label: "DRAFT", color: "#b45309" },
    { label: "VOID", color: "#991b1b" },
    { label: "FINAL", color: "#7c3aed" },
    { label: "COPY", color: "#475569" },
  ];

  const handleCustom = () => {
    const clean = customText.trim();
    if (!clean) return;
    onApply(createRubberStampMeta(clean, customColor, includeDate ? today : undefined));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 540 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Stamp size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Quick Stamps &amp; Checklist Marks</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* Checklist Square Marks */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          <button
            onClick={() => onApply(createCheckBoxStampMeta())}
            style={{
              border: "2px solid #15803d",
              background: "rgba(22, 163, 74, 0.08)",
              borderRadius: 10,
              padding: "9px 8px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              color: "#15803d",
              fontWeight: 700,
              fontSize: 12.5,
            }}
          >
            <CheckSquare size={16} /> Check Box
          </button>
          <button
            onClick={() => onApply(createXBoxStampMeta())}
            style={{
              border: "2px solid #dc2626",
              background: "rgba(220, 38, 38, 0.07)",
              borderRadius: 10,
              padding: "9px 8px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              color: "#dc2626",
              fontWeight: 700,
              fontSize: 12.5,
            }}
          >
            <SquareX size={16} /> X Box
          </button>
          <button
            onClick={() => onApply(createInProgressStampMeta())}
            style={{
              border: "2px solid #d97706",
              background: "rgba(217, 119, 6, 0.08)",
              borderRadius: 10,
              padding: "9px 8px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              color: "#d97706",
              fontWeight: 700,
              fontSize: 12.5,
            }}
          >
            <Clock size={15} /> In Progress
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          {presets.map((p) => (
            <button
              key={p.label}
              onClick={() => onApply(createRubberStampMeta(p.label, p.color, p.subtext))}
              style={{
                border: `2px solid ${p.color}`,
                background: "var(--bg-subtle)",
                borderRadius: 10,
                padding: "8px 8px",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 2,
                color: p.color,
                fontWeight: 800,
                fontSize: 12.5,
                letterSpacing: "0.04em",
              }}
            >
              <span>{p.label}</span>
              {p.subtext && (
                <span style={{ fontSize: 10, fontWeight: 600, opacity: 0.85 }}>{p.subtext}</span>
              )}
            </button>
          ))}
        </div>

        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>Custom Stamp</div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="text"
              placeholder="e.g. REVIEWED BY JOHN"
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleCustom()}
              style={{
                flex: 1,
                height: 34,
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
                padding: "0 10px",
                fontSize: 13,
                outline: "none",
                userSelect: "text",
              }}
            />
            <input
              type="color"
              value={customColor}
              onChange={(e) => setCustomColor(e.target.value)}
              title="Stamp color"
              style={{ width: 32, height: 32, border: "none", background: "transparent", cursor: "pointer" }}
            />
            <button className="icon-btn primary" onClick={handleCustom} disabled={!customText.trim()}>
              Place
            </button>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)", cursor: "pointer" }}>
            <input type="checkbox" checked={includeDate} onChange={(e) => setIncludeDate(e.target.checked)} />
            Include today's date ({today})
          </label>
        </div>
      </div>
    </div>
  );
};
