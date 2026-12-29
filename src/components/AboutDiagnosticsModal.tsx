import React, { useState } from "react";
import {
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Heart,
  Info,
  RefreshCw,
  Scale,
  ShieldCheck,
  WifiOff,
  X,
} from "lucide-react";
import { HELP_GUIDE_VERSION } from "../utils/helpGuideData";
import {
  buildDiagnosticsReport,
  getDiagnosticLog,
  REPO_URLS,
  THIRD_PARTY_LICENSES,
} from "../utils/diagnostics";
import { isTauriEnv, openExternalUrl } from "../utils/tauriBridge";

interface AboutDiagnosticsModalProps {
  tabCount: number;
  tabKinds: string[];
  autoUpdateEnabled: boolean;
  onToggleAutoUpdate: (enabled: boolean) => void;
  onCheckUpdates: () => void;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}

export const AboutDiagnosticsModal: React.FC<AboutDiagnosticsModalProps> = ({
  tabCount,
  tabKinds,
  autoUpdateEnabled,
  onToggleAutoUpdate,
  onCheckUpdates,
  onNotify,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [showLicenses, setShowLicenses] = useState(false);
  const recentErrorsCount = getDiagnosticLog().length;

  const handleCopyDiagnostics = async () => {
    const report = buildDiagnosticsReport({
      appVersion: HELP_GUIDE_VERSION,
      isDesktopApp: isTauriEnv(),
      tabCount,
      tabKinds,
      autoUpdateEnabled,
    });
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      onNotify?.("Copied privacy-safe diagnostics report to clipboard.");
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify?.("Could not access clipboard.");
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 540, maxHeight: "86vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="brand-mark" style={{ width: 32, height: 32, fontSize: 15 }}>
              S
            </div>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h3 style={{ fontSize: 16.5, fontWeight: 800, letterSpacing: "-0.02em" }}>
                  SnappyPDF
                </h3>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: "2px 7px",
                    borderRadius: 999,
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                  }}
                >
                  v{HELP_GUIDE_VERSION}
                </span>
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    padding: "2px 7px",
                    borderRadius: 999,
                    background: "rgba(22, 163, 74, 0.14)",
                    color: "#16a34a",
                  }}
                >
                  100% Free • MIT
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                Fast, open-source PDF, Fax/TIFF &amp; Office studio for Windows
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        {/* 100% Offline Privacy Guarantee */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 10,
            padding: "10px 12px",
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--bg-subtle)",
          }}
        >
          <ShieldCheck size={18} color="#16a34a" style={{ flexShrink: 0, marginTop: 1 }} />
          <div style={{ fontSize: 12, lineHeight: 1.48, color: "var(--text-secondary)" }}>
            <strong style={{ color: "var(--text-primary)" }}>
              100% Offline &amp; Private — Zero Telemetry.
            </strong>{" "}
            Every PDF edit, OCR scan, permanent redaction, AES-256 encryption, and digital signature
            runs locally on your computer. No accounts, no paywalls, no cloud uploads.
          </div>
        </div>

        {/* Offline / Auto-Update Setting */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "10px 12px",
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--bg-subtle)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
            <WifiOff size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                Automatic GitHub Update Checks
              </div>
              <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                Turn OFF for strictly air-gapped or managed office PCs
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <button
              className={`icon-btn ${autoUpdateEnabled ? "primary" : ""}`}
              style={{ height: 28, fontSize: 11.5 }}
              onClick={() => onToggleAutoUpdate(!autoUpdateEnabled)}
            >
              {autoUpdateEnabled ? "On" : "Off"}
            </button>
            <button
              className="icon-btn"
              style={{ height: 28, fontSize: 11.5 }}
              onClick={() => {
                onClose();
                onCheckUpdates();
              }}
              title="Manually check GitHub Releases for a newer version"
            >
              <RefreshCw size={13} /> Check
            </button>
          </div>
        </div>

        {/* Diagnostics & Public GitHub Links */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button className="icon-btn primary" onClick={handleCopyDiagnostics}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied
              ? "Diagnostics Copied!"
              : `Copy Diagnostics${recentErrorsCount > 0 ? ` (${recentErrorsCount})` : ""}`}
          </button>
          <button
            className="icon-btn"
            onClick={() => openExternalUrl(REPO_URLS.issues)}
            title="Report a bug or request a feature on GitHub"
          >
            <Bug size={14} /> Report Issue
          </button>
          <button
            className="icon-btn"
            onClick={() => openExternalUrl(REPO_URLS.source)}
            title="View MIT open-source code on GitHub"
          >
            <ExternalLink size={14} /> Source Code
          </button>
          <button
            className="icon-btn"
            onClick={() => openExternalUrl(REPO_URLS.releases)}
            title="View Windows installers & SHA-256 checksums"
          >
            <Info size={14} /> Releases
          </button>
        </div>

        {/* Collapsible Third-Party Open-Source Licenses */}
        <div
          style={{
            borderRadius: 10,
            border: "1px solid var(--border)",
            overflow: "hidden",
          }}
        >
          <button
            onClick={() => setShowLicenses((s) => !s)}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "9px 12px",
              border: "none",
              background: "var(--bg-subtle)",
              color: "var(--text-primary)",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <Scale size={14} color="var(--accent)" />
              Third-Party Open-Source Licenses ({THIRD_PARTY_LICENSES.length})
            </span>
            {showLicenses ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>

          {showLicenses && (
            <div
              style={{
                maxHeight: 200,
                overflowY: "auto",
                padding: "6px 10px",
                display: "flex",
                flexDirection: "column",
                gap: 6,
                background: "var(--bg-surface)",
              }}
            >
              {THIRD_PARTY_LICENSES.map((pkg) => (
                <div
                  key={pkg.name}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: 11.5,
                    paddingBottom: 5,
                    borderBottom: "1px solid var(--border)",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>{pkg.name}</div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{pkg.purpose}</div>
                  </div>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 600,
                      padding: "2px 6px",
                      borderRadius: 5,
                      background: "var(--bg-subtle)",
                      color: "var(--text-secondary)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {pkg.license}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 11.5,
            color: "var(--text-muted)",
            paddingTop: 4,
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Heart size={12} color="var(--accent)" /> Free forever for personal &amp; business use
          </span>
          <button className="icon-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
