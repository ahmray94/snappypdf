import React, { useEffect, useState } from "react";
import {
  Check,
  FolderCog,
  Grid2x2,
  Info,
  Maximize2,
  Monitor,
  Moon,
  Package,
  Palette,
  RotateCcw,
  Sparkles,
  Sun,
  WifiOff,
  X,
} from "lucide-react";
import {
  getExplorerMenuInstalled,
  isTauriEnv,
  setExplorerMenuInstalled,
} from "../utils/tauriBridge";
import {
  AppearanceConfig,
  CanvasBackdrop,
  DEFAULT_APPEARANCE,
  PALETTE_PRESETS,
  SURFACE_STYLES,
  UI_SCALE_PRESETS,
  UiDensity,
  resolveThemeMode,
} from "../utils/themeEngine";
import {
  PdfDefaultZoom,
  loadDefaultPdfZoom,
  saveDefaultPdfZoom,
} from "../utils/dropPrefs";

interface AppearanceModalProps {
  config: AppearanceConfig;
  zenMode: boolean;
  autoUpdateEnabled: boolean;
  onChange: (next: AppearanceConfig) => void;
  onToggleZen: () => void;
  onToggleAutoUpdate: (enabled: boolean) => void;
  onOpenAbout: () => void;
  onOpenOfficePack?: () => void;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}

export const AppearanceModal: React.FC<AppearanceModalProps> = ({
  config,
  zenMode,
  autoUpdateEnabled,
  onChange,
  onToggleZen,
  onToggleAutoUpdate,
  onOpenAbout,
  onOpenOfficePack,
  onNotify,
  onClose,
}) => {
  const [explorerMenuOn, setExplorerMenuOn] = useState<boolean | null>(null);
  const [explorerBusy, setExplorerBusy] = useState(false);
  const [defaultPdfZoom, setDefaultPdfZoom] = useState<PdfDefaultZoom>(() =>
    loadDefaultPdfZoom()
  );

  useEffect(() => {
    if (!isTauriEnv()) return;
    getExplorerMenuInstalled().then((v) => setExplorerMenuOn(v));
  }, []);

  const handleToggleExplorerMenu = async () => {
    if (explorerBusy || explorerMenuOn === null) return;
    setExplorerBusy(true);
    try {
      const next = await setExplorerMenuInstalled(!explorerMenuOn);
      setExplorerMenuOn(next);
      onNotify?.(
        next
          ? "Added SnappyPDF to Windows File Explorer right-click menu!"
          : "Removed SnappyPDF from Windows File Explorer right-click menu."
      );
    } catch (err) {
      onNotify?.(`Could not update Explorer menu: ${String(err)}`);
    } finally {
      setExplorerBusy(false);
    }
  };
  const update = (patch: Partial<AppearanceConfig>) => {
    onChange({ ...config, ...patch });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card appearance-modal"
        style={{ width: "min(600px, 94vw)" }}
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

        {/* Light / Dark / System Mode + Density */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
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
              <button
                className={`seg-btn ${config.mode === "system" ? "active" : ""}`}
                onClick={() => update({ mode: "system" })}
                title="Automatically match Windows Light/Dark mode"
              >
                <Monitor size={13} /> System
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

        {/* Interface UI Scale (for high-DPI / compact Windows displays) */}
        <div className="appearance-section">
          <div className="appearance-label">Interface Scale (Windows DPI Fine-Tune)</div>
          <div className="segmented-control">
            {UI_SCALE_PRESETS.map((scaleVal) => (
              <button
                key={scaleVal}
                className={`seg-btn ${Math.abs((config.uiScale || 1) - scaleVal) < 0.02 ? "active" : ""}`}
                onClick={() => update({ uiScale: scaleVal })}
              >
                {Math.round(scaleVal * 100)}%
              </button>
            ))}
          </div>
        </div>

        {/* 4 Surface Styles */}
        <div className="appearance-section">
          <div className="appearance-label">Workspace Style</div>
          <div className="surface-style-grid">
            {SURFACE_STYLES.map((s) => {
              const active = config.surface === s.id;
              const colors = resolveThemeMode(config.mode) === "dark" ? s.previewDark : s.previewLight;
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

        {/* Default PDF Zoom on Open */}
        <div className="appearance-section">
          <div className="appearance-label">Default PDF Zoom on Open</div>
          <div className="segmented-control">
            {(
              [
                { id: "fit-width", label: "Fit Width" },
                { id: "fit-page", label: "Fit Page" },
                { id: "100", label: "100%" },
                { id: "115", label: "115%" },
              ] as Array<{ id: PdfDefaultZoom; label: string }>
            ).map((z) => (
              <button
                key={z.id}
                className={`seg-btn ${defaultPdfZoom === z.id ? "active" : ""}`}
                onClick={() => {
                  setDefaultPdfZoom(z.id);
                  saveDefaultPdfZoom(z.id);
                }}
              >
                {z.label}
              </button>
            ))}
          </div>
        </div>

        {/* Windows Explorer Right-Click Menu Integration */}
        {isTauriEnv() && explorerMenuOn !== null && (
          <div className="appearance-section">
            <div className="appearance-label">Windows Explorer Integration</div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "9px 11px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <FolderCog size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                    Right-Click Quick Actions Menu
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                    Combine PDFs, Combine &amp; Print, Convert to PDF, Compress from any folder
                  </div>
                </div>
              </div>
              <button
                className={`icon-btn ${explorerMenuOn ? "primary" : ""}`}
                style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                disabled={explorerBusy}
                onClick={handleToggleExplorerMenu}
              >
                {explorerBusy ? "Saving..." : explorerMenuOn ? "Enabled" : "Enable"}
              </button>
            </div>
          </div>
        )}

        {/* Team & Multi-PC Office Pack */}
        {onOpenOfficePack && (
          <div className="appearance-section">
            <div className="appearance-label">Team &amp; Multi-PC Office Pack</div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "9px 11px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <Package size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                    Clone Office Setup Across PCs
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                    Export or import stamps, snippets, templates, theme &amp; profile as one .snappypack file
                  </div>
                </div>
              </div>
              <button
                className="icon-btn"
                style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                onClick={() => {
                  onClose();
                  onOpenOfficePack();
                }}
              >
                Export / Import
              </button>
            </div>
          </div>
        )}

        {/* Offline / Managed PC Auto-Update Setting */}
        <div className="appearance-section">
          <div className="appearance-label">Privacy &amp; Updates</div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "9px 11px",
              borderRadius: 10,
              border: "1px solid var(--border)",
              background: "var(--bg-subtle)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <WifiOff size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                  Automatic GitHub Update Checks
                </div>
                <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  Disable for strictly offline or managed office PCs
                </div>
              </div>
            </div>
            <button
              className={`icon-btn ${autoUpdateEnabled ? "primary" : ""}`}
              style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
              onClick={() => onToggleAutoUpdate(!autoUpdateEnabled)}
            >
              {autoUpdateEnabled ? "On" : "Off"}
            </button>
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
              onClick={() => {
                onClose();
                onOpenAbout();
              }}
              title="About SnappyPDF, Third-Party Licenses & Diagnostics"
            >
              <Info size={13} /> About &amp; Diagnostics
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
