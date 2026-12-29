import React, { useEffect, useState } from "react";
import {
  BookmarkPlus,
  CheckSquare,
  Clock,
  ImagePlus,
  SquareX,
  Stamp,
  Trash2,
  X,
} from "lucide-react";
import { StampCategory, StampPlacementMeta } from "../types/document";
import {
  DEFAULT_STAMP_SCALE,
  MAX_STAMP_SCALE,
  MIN_STAMP_SCALE,
  STAMP_SCALE_EVENT,
  SavedCustomStamp,
  addCustomStamp,
  loadCustomStamps,
  loadStampScale,
  removeCustomStamp,
  resizeImageToStampDataUrl,
  saveStampScale,
} from "../utils/stampLibrary";
import { pickOpenFiles } from "../utils/tauriBridge";

const stampDataUrlCache = new Map<string, string>();
const STAMP_SIZE_PRESETS = [
  { label: "60%", val: 0.6 },
  { label: "80%", val: 0.8 },
  { label: "100%", val: 1.0 },
  { label: "125%", val: 1.25 },
  { label: "150%", val: 1.5 },
];

interface StampModalProps {
  onClose: () => void;
  onApply: (meta: StampPlacementMeta) => void;
}

interface StampPreset {
  label: string;
  subtext?: string;
  color: string;
  category?: StampCategory;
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
  const cacheKey = `sq:${kind}:${strokeColor}`;
  const cached = stampDataUrlCache.get(cacheKey);
  if (cached) return cached;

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

  const out = canvas.toDataURL("image/png");
  stampDataUrlCache.set(cacheKey, out);
  return out;
}

export function renderStampDataUrl(
  label: string,
  color: string,
  subtext?: string,
  compact = false
): string {
  const cacheKey = `st:${label}:${color}:${subtext || ""}:${compact ? 1 : 0}`;
  const cached = stampDataUrlCache.get(cacheKey);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = compact ? 440 : 520;
  canvas.height = compact ? (subtext ? 148 : 116) : subtext ? 180 : 140;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  // Crisp double-border office rubber stamp look
  const pad = compact ? 10 : 12;
  const w = canvas.width - pad * 2;
  const h = canvas.height - pad * 2;

  ctx.lineWidth = compact ? 6.5 : 7;
  ctx.beginPath();
  ctx.roundRect(pad, pad, w, h, compact ? 16 : 18);
  ctx.stroke();

  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(pad + 8, pad + 8, w - 16, h - 16, compact ? 10 : 11);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const upper = label.toUpperCase();
  const fontSize = compact
    ? upper.length > 14
      ? 32
      : 42
    : upper.length > 16
    ? 32
    : upper.length > 12
    ? 40
    : upper.length > 9
    ? 50
    : 62;
  ctx.font = `900 ${fontSize}px "Segoe UI", Arial, sans-serif`;
  ctx.fillText(upper, canvas.width / 2, subtext ? canvas.height * 0.41 : canvas.height / 2 + 2);

  if (subtext) {
    ctx.font = `700 ${compact ? 22 : 24}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText(subtext, canvas.width / 2, canvas.height * 0.74);
  }

  const out = canvas.toDataURL("image/png");
  if (stampDataUrlCache.size > 60) stampDataUrlCache.clear();
  stampDataUrlCache.set(cacheKey, out);
  return out;
}

export function createCheckBoxStampMeta(): StampPlacementMeta {
  return {
    dataUrl: renderSquareMarkDataUrl("check"),
    label: "Checkmark Box [✓]",
    aspectRatio: 1,
    widthFraction: 0.038,
    keepToolActive: true,
    category: "done",
  };
}

export function createXBoxStampMeta(): StampPlacementMeta {
  return {
    dataUrl: renderSquareMarkDataUrl("x"),
    label: "X Box [✗]",
    aspectRatio: 1,
    widthFraction: 0.038,
    keepToolActive: true,
    category: "unfinished",
  };
}

export function createInProgressStampMeta(): StampPlacementMeta {
  return {
    dataUrl: renderStampDataUrl("IN PROGRESS", "#d97706", todayFormatted(), true),
    label: "IN PROGRESS",
    aspectRatio: 440 / 148,
    widthFraction: 0.135,
    keepToolActive: false,
    category: "in-progress",
  };
}

export function createRubberStampMeta(
  label: string,
  color: string,
  subtext?: string,
  category: StampCategory = "stamp"
): StampPlacementMeta {
  return {
    dataUrl: renderStampDataUrl(label, color, subtext),
    label,
    aspectRatio: subtext ? 520 / 180 : 520 / 140,
    widthFraction: 0.24,
    keepToolActive: false,
    category,
  };
}

export const StampModal: React.FC<StampModalProps> = ({ onClose, onApply }) => {
  const [customText, setCustomText] = useState("");
  const [includeDate, setIncludeDate] = useState(true);
  const [customColor, setCustomColor] = useState("#dc2626");
  const [savedStamps, setSavedStamps] = useState<SavedCustomStamp[]>(() => loadCustomStamps());
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [stampScale, setStampScale] = useState<number>(() => loadStampScale());

  useEffect(() => {
    const onScale = (e: Event) => {
      const next = (e as CustomEvent<number>).detail;
      if (typeof next === "number") setStampScale(next);
    };
    window.addEventListener(STAMP_SCALE_EVENT, onScale);
    return () => window.removeEventListener(STAMP_SCALE_EVENT, onScale);
  }, []);

  const handleScaleChange = (next: number) => {
    const saved = saveStampScale(next);
    setStampScale(saved);
  };

  const today = todayFormatted();
  const presets: StampPreset[] = [
    { label: "IN PROGRESS", subtext: today, color: "#d97706", category: "in-progress" },
    { label: "APPROVED", subtext: today, color: "#15803d" },
    { label: "PAID", subtext: today, color: "#059669" },
    { label: "CONFIDENTIAL", color: "#dc2626" },
    { label: "RECEIVED", subtext: today, color: "#2563eb" },
    { label: "DRAFT", color: "#b45309" },
    { label: "VOID", color: "#991b1b" },
    { label: "FINAL", color: "#7c3aed" },
    { label: "COPY", color: "#475569" },
  ];

  const handlePlaceOnce = () => {
    const clean = customText.trim();
    if (!clean) return;
    onApply(createRubberStampMeta(clean, customColor, includeDate ? today : undefined));
  };

  const handleSaveAndPlace = () => {
    const clean = customText.trim();
    if (!clean) return;
    const updated = addCustomStamp({
      kind: "text",
      label: clean.toUpperCase(),
      color: customColor,
      includeDate,
      aspectRatio: includeDate ? 520 / 180 : 520 / 140,
      widthFraction: 0.24,
    });
    setSavedStamps(updated);
    setCustomText("");
    onApply(createRubberStampMeta(clean, customColor, includeDate ? today : undefined));
  };

  const handleSaveImageStamp = async () => {
    setUploadingLogo(true);
    try {
      const picked = await pickOpenFiles(false, "image");
      if (!picked[0]) return;
      const { dataUrl, aspectRatio } = await resizeImageToStampDataUrl(
        picked[0].bytes,
        picked[0].name
      );
      const cleanLabel = picked[0].name.replace(/\.[^.]+$/, "").slice(0, 32) || "Logo Stamp";
      const updated = addCustomStamp({
        kind: "image",
        label: cleanLabel,
        dataUrl,
        aspectRatio,
        widthFraction: 0.22,
      });
      setSavedStamps(updated);
      onApply({
        dataUrl,
        label: cleanLabel,
        aspectRatio,
        widthFraction: 0.22,
        keepToolActive: false,
        category: "stamp",
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleApplySaved = (s: SavedCustomStamp) => {
    if (s.kind === "image" && s.dataUrl) {
      onApply({
        dataUrl: s.dataUrl,
        label: s.label,
        aspectRatio: s.aspectRatio || 1,
        widthFraction: s.widthFraction || 0.22,
        keepToolActive: false,
        category: "stamp",
      });
      return;
    }
    onApply(
      createRubberStampMeta(
        s.label,
        s.color || "#dc2626",
        s.includeDate ? today : undefined
      )
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 580, maxHeight: "88vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Stamp size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>
              Quick Stamps &amp; Saved Stamp Library
            </h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* Persistent Set-and-Forget Stamp Size Scale */}
        <div
          style={{
            padding: "9px 11px",
            borderRadius: 10,
            background: "var(--bg-subtle)",
            border: "1px solid var(--border)",
            display: "flex",
            flexDirection: "column",
            gap: 7,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-primary)" }}>
              Default Stamp Size (Saved Automatically)
            </span>
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)" }}>
              {Math.round(stampScale * 100)}%
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <input
              type="range"
              min={MIN_STAMP_SCALE}
              max={MAX_STAMP_SCALE}
              step={0.05}
              value={stampScale}
              onChange={(e) => handleScaleChange(parseFloat(e.target.value))}
              style={{ flex: 1, minWidth: 120, accentColor: "var(--accent)", cursor: "pointer" }}
              aria-label="Default stamp scale size"
            />
            <div style={{ display: "flex", gap: 4 }}>
              {STAMP_SIZE_PRESETS.map((p) => {
                const active = Math.abs(stampScale - p.val) < 0.03;
                return (
                  <button
                    key={p.label}
                    type="button"
                    className={`icon-btn ${active ? "active" : ""}`}
                    style={{ height: 24, padding: "0 7px", fontSize: 11 }}
                    onClick={() => handleScaleChange(p.val)}
                  >
                    {p.label}
                  </button>
                );
              })}
              {Math.abs(stampScale - DEFAULT_STAMP_SCALE) >= 0.03 && (
                <button
                  type="button"
                  className="icon-btn"
                  style={{ height: 24, padding: "0 7px", fontSize: 11 }}
                  onClick={() => handleScaleChange(DEFAULT_STAMP_SCALE)}
                  title="Reset to 100%"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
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

        {/* Built-in Office Presets */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          {presets.map((p) => (
            <button
              key={p.label}
              onClick={() =>
                onApply(
                  p.category === "in-progress"
                    ? createInProgressStampMeta()
                    : createRubberStampMeta(p.label, p.color, p.subtext, p.category || "stamp")
                )
              }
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

        {/* Permanent Saved Custom Stamp Library */}
        <div
          style={{
            borderTop: "1px solid var(--border)",
            paddingTop: 11,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-secondary)" }}>
              My Saved Stamp Library ({savedStamps.length})
            </span>
            <button
              className="icon-btn"
              style={{ height: 26, fontSize: 11.5 }}
              disabled={uploadingLogo}
              onClick={handleSaveImageStamp}
              title="Save a company logo, seal, initials, or address PNG/JPG permanently to your stamp library"
            >
              <ImagePlus size={13} /> {uploadingLogo ? "Loading..." : "Save Logo / Image Stamp"}
            </button>
          </div>

          {savedStamps.length === 0 ? (
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                background: "var(--bg-subtle)",
                border: "1px dashed var(--border-strong)",
                fontSize: 11.5,
                color: "var(--text-muted)",
                textAlign: "center",
              }}
            >
              No saved stamps yet — create a custom text stamp below or save a company logo to reuse anytime.
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: 8,
                maxHeight: 150,
                overflowY: "auto",
              }}
            >
              {savedStamps.map((s) => (
                <div
                  key={s.id}
                  className="saved-stamp-tile"
                  onClick={() => handleApplySaved(s)}
                  title={`Click to stamp "${s.label}"`}
                >
                  <button
                    className="saved-stamp-del"
                    title="Delete from library"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSavedStamps(removeCustomStamp(s.id));
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                  {s.kind === "image" && s.dataUrl ? (
                    <>
                      <img
                        src={s.dataUrl}
                        alt={s.label}
                        style={{ maxHeight: 34, maxWidth: "100%", objectFit: "contain" }}
                      />
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          color: "var(--text-secondary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          maxWidth: "100%",
                        }}
                      >
                        {s.label}
                      </span>
                    </>
                  ) : (
                    <>
                      <span
                        style={{
                          color: s.color || "#dc2626",
                          fontWeight: 800,
                          fontSize: 11.5,
                          letterSpacing: "0.03em",
                          textAlign: "center",
                          lineHeight: 1.2,
                        }}
                      >
                        {s.label}
                      </span>
                      {s.includeDate && (
                        <span style={{ fontSize: 9.5, color: s.color || "#dc2626", opacity: 0.8 }}>
                          {today}
                        </span>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Create New Custom Text Stamp */}
        <div
          style={{
            borderTop: "1px solid var(--border)",
            paddingTop: 11,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-secondary)" }}>
            Create Custom Text Stamp
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="text"
              placeholder="e.g. ENTERED IN QUICKBOOKS, FAXED, HOLD"
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSaveAndPlace()}
              style={{
                flex: 1,
                height: 34,
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
                color: "var(--text-primary)",
                padding: "0 10px",
                fontSize: 12.5,
                outline: "none",
                userSelect: "text",
              }}
            />
            <input
              type="color"
              value={customColor}
              onChange={(e) => setCustomColor(e.target.value)}
              title="Stamp color"
              style={{
                width: 30,
                height: 30,
                border: "none",
                background: "transparent",
                cursor: "pointer",
              }}
            />
            <button
              className="icon-btn"
              onClick={handlePlaceOnce}
              disabled={!customText.trim()}
              title="Place once without saving to library"
            >
              Once
            </button>
            <button
              className="icon-btn primary"
              onClick={handleSaveAndPlace}
              disabled={!customText.trim()}
              title="Save permanently to My Saved Stamp Library and place on page"
            >
              <BookmarkPlus size={13} /> Save &amp; Stamp
            </button>
          </div>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              color: "var(--text-secondary)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={includeDate}
              onChange={(e) => setIncludeDate(e.target.checked)}
            />
            Include live date ({today}) automatically each time you stamp
          </label>
        </div>
      </div>
    </div>
  );
};
