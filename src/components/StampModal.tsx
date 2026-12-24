import React, { useState } from "react";
import { Stamp, X } from "lucide-react";

interface StampModalProps {
  onClose: () => void;
  onApply: (dataUrl: string, label: string) => void;
}

interface StampPreset {
  label: string;
  subtext?: string;
  color: string;
}

function todayFormatted(): string {
  return new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function renderStampDataUrl(label: string, color: string, subtext?: string): string {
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

export const StampModal: React.FC<StampModalProps> = ({ onClose, onApply }) => {
  const [customText, setCustomText] = useState("");
  const [includeDate, setIncludeDate] = useState(true);
  const [customColor, setCustomColor] = useState("#dc2626");

  const today = todayFormatted();
  const presets: StampPreset[] = [
    { label: "APPROVED", subtext: today, color: "#15803d" },
    { label: "PAID", subtext: today, color: "#059669" },
    { label: "CONFIDENTIAL", color: "#dc2626" },
    { label: "DRAFT", color: "#d97706" },
    { label: "RECEIVED", subtext: today, color: "#2563eb" },
    { label: "VOID", color: "#991b1b" },
    { label: "FINAL", color: "#7c3aed" },
    { label: "COPY", color: "#475569" },
  ];

  const handleCustom = () => {
    const clean = customText.trim();
    if (!clean) return;
    onApply(renderStampDataUrl(clean, customColor, includeDate ? today : undefined), clean);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Stamp size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Quick Stamps</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
          {presets.map((p) => (
            <button
              key={p.label}
              onClick={() => onApply(renderStampDataUrl(p.label, p.color, p.subtext), p.label)}
              style={{
                border: `2px solid ${p.color}`,
                background: "var(--bg-subtle)",
                borderRadius: 10,
                padding: "9px 10px",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 2,
                color: p.color,
                fontWeight: 800,
                fontSize: 14,
                letterSpacing: "0.05em",
              }}
            >
              <span>{p.label}</span>
              {p.subtext && (
                <span style={{ fontSize: 10.5, fontWeight: 600, opacity: 0.85 }}>{p.subtext}</span>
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
