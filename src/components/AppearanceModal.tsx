import React from "react";
import {
  Check,
  Grid2x2,
  Maximize2,
  Moon,
  Palette,
  RotateCcw,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import {
  AppearanceConfig,
  CanvasBackdrop,
  DEFAULT_APPEARANCE,
  PALETTE_PRESETS,
  SURFACE_STYLES,
  UiDensity,
} from "../utils/themeEngine";

interface AppearanceModalProps {
  config: AppearanceConfig;
  zenMode: boolean;
  onChange: (next: AppearanceConfig) => void;
  onToggleZen: () => void;
  onClose: () => void;
}

export const AppearanceModal: React.FC<AppearanceModalProps> = ({
  config,
  zenMode,
  onChange,
  onToggleZen,
  onClose,
}) => {
  const update = (patch: Partial<AppearanceConfig>) => {
    onChange({ ...config, ...patch });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card appearance-modal"
        style={{ width: 580 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <div className="appearance-header-badge">
              <Palette size={16} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.015em" }}>
                Appearance &amp; Palette Studio
              </h3>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                Instant live customization • Saved automatically across updates
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        {/* Light / Dark Mode + Density + Zen row */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <div className="appearance-section">
            <div className="appearance-label">Theme Mode</div>
            <div className="segmented-control">
              <button
                className={`seg-btn ${config.mode === "light" ? "active" : ""}`}
                onClick={() => update({ mode: "light" })}
              >
                <Sun size={13} /> Light
              </button>
              <button
                className={`seg-btn ${config.mode === "dark" ? "active" : ""}`}
                onClick={() => update({ mode: "dark" })}
              >
                <Moon size={13} /> Dark
              </button>
            </div>
          </div>

          <div className="appearance-section">
            <div className="appearance-label">Interface Density</div>
            <div className="segmented-control">
              {(["comfortable", "compact"] as UiDensity[]).map((d) => (
                <button
                  key={d}
                  className={`seg-btn ${config.density === d ? "active" : ""}`}
                  onClick={() => update({ density: d })}
                >
                  {d === "comfortable" ? "Comfortable" : "Compact"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 4 Surface Styles */}
        <div className="appearance-section">
          <div className="appearance-label">Workspace Style</div>
          <div className="surface-style-grid">
            {SURFACE_STYLES.map((s) => {
              const active = config.surface === s.id;
              const colors = config.mode === "dark" ? s.previewDark : s.previewLight;
              return (
                <button
                  key={s.id}
                  className={`surface-card ${active ? "active" : ""}`}
                  onClick={() => update({ surface: s.id })}
                >
                  <div className="surface-mini-preview" style={{ background: colors[1] }}>
                    <div
                      className="surface-mini-bar"
                      style={{
                        background:
                          s.id === "nordic" ? "var(--accent-soft)" : colors[0],
                      }}
                    >
                      <span className="surface-mini-dot" style={{ background: "var(--accent)" }} />
                      <span className="surface-mini-pill" style={{ background: colors[2] }} />
                    </div>
                    <div className="surface-mini-page" style={{ background: colors[2] }} />
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text-primary)" }}>
                      {s.name}
                    </span>
                    {active && <Check size={13} color="var(--accent)" />}
                  </div>
                  <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.3 }}>
                    {s.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 8 Curated Color Palettes + Custom Accent */}
        <div className="appearance-section">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div className="appearance-label">Color Palette</div>
            <label className="custom-accent-chip" title="Pick any custom brand or office accent color">
              <span
                className="palette-dot"
                style={{
                  background:
                    config.paletteId === "custom"
                      ? config.customAccent
                      : "conic-gradient(#ef4444, #f59e0b, #16a34a, #2563eb, #7c3aed, #ef4444)",
                }}
              />
              <span>{config.paletteId === "custom" ? `Custom (${config.customAccent})` : "Custom Color..."}</span>
              <input
                type="color"
                value={config.customAccent}
                onChange={(e) =>
                  update({ paletteId: "custom", customAccent: e.target.value })
                }
                style={{ position: "absolute", opacity: 0, inset: 0, cursor: "pointer" }}
              />
            </label>
          </div>
          <div className="palette-grid">
            {PALETTE_PRESETS.map((p) => {
              const active = config.paletteId === p.id;
              return (
                <button
                  key={p.id}
                  className={`palette-pill ${active ? "active" : ""}`}
                  onClick={() => update({ paletteId: p.id })}
                  title={`${p.name} — ${p.tagline}`}
                >
                  <span className="palette-dot" style={{ background: p.swatch }} />
                  <span className="palette-name">{p.name}</span>
                  {active && <Check size={12} color="var(--accent)" style={{ marginLeft: "auto" }} />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Canvas Desk Backdrop */}
        <div className="appearance-section">
          <div className="appearance-label">Document Desk Backdrop</div>
          <div className="segmented-control">
            {(
              [
                { id: "dots", label: "Subtle Dot Grid" },
                { id: "solid", label: "Clean Solid" },
                { id: "paper", label: "Warm Desk" },
              ] as Array<{ id: CanvasBackdrop; label: string }>
            ).map((b) => (
              <button
                key={b.id}
                className={`seg-btn ${config.backdrop === b.id ? "active" : ""}`}
                onClick={() => update({ backdrop: b.id })}
              >
                {b.id === "dots" && <Grid2x2 size={12} />}
                {b.id === "paper" && <Sparkles size={12} />}
                {b.label}
              </button>
            ))}
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: 6,
            borderTop: "1px solid var(--border)",
          }}
        >
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className={`icon-btn ${zenMode ? "active" : ""}`}
              onClick={() => {
                onToggleZen();
                onClose();
              }}
              title="Hide top chrome for distraction-free reading (Ctrl+\)"
            >
              <Maximize2 size={13} /> {zenMode ? "Exit Zen Mode" : "Zen Focus (Ctrl+\\)"}
            </button>
            <button
              className="icon-btn"
              onClick={() => onChange({ ...DEFAULT_APPEARANCE })}
              title="Reset to default Atelier Paper + Snappy Ruby"
            >
              <RotateCcw size={13} /> Reset
            </button>
          </div>
          <button className="icon-btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
