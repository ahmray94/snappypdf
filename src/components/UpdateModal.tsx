import React from "react";
import { CheckCircle2, Download, ExternalLink, RefreshCw, Sparkles, X } from "lucide-react";
import { UpdateCheckResult } from "../types/document";

interface UpdateModalProps {
  info: UpdateCheckResult | null;
  checking: boolean;
  installing: boolean;
  error: string | null;
  onClose: () => void;
  onRecheck: () => void;
  onInstall: (installerUrl: string) => void;
  onOpenReleasePage: (url: string) => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  info,
  checking,
  installing,
  error,
  onClose,
  onRecheck,
  onInstall,
  onOpenReleasePage,
}) => {
  return (
    <div className="modal-backdrop" onClick={installing ? undefined : onClose}>
      <div className="modal-card" style={{ width: 490 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>SnappyPDF Updates</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={installing}>
            <X size={16} />
          </button>
        </div>

        {checking && (
          <div style={{ fontSize: 13, color: "var(--text-secondary)", padding: "12px 0" }}>
            Checking GitHub Releases for a newer version of SnappyPDF...
          </div>
        )}

        {error && !checking && (
          <div style={{ fontSize: 12.5, color: "#ef4444" }}>{error}</div>
        )}

        {info && !checking && (
          <>
            {info.has_update ? (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "var(--accent-soft)",
                  border: "1px solid rgba(225, 29, 72, 0.25)",
                  fontSize: 13,
                }}
              >
                <div style={{ fontWeight: 700, color: "var(--accent)" }}>
                  New update available: {info.release_name || info.latest_version}
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 3 }}>
                  Installed: <strong>v{info.current_version}</strong> → Latest: <strong>{info.latest_version}</strong>
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 4 }}>
                  Automatically replaces the old version while keeping your settings, open files, and unsaved drafts.
                </div>
              </div>
            ) : (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "rgba(22, 163, 74, 0.08)",
                  border: "1px solid rgba(22, 163, 74, 0.28)",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 13,
                  color: "#15803d",
                  fontWeight: 600,
                }}
              >
                <CheckCircle2 size={16} /> You're up to date! (SnappyPDF v{info.current_version})
              </div>
            )}

            {info.release_notes && (
              <div
                style={{
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border)",
                  borderRadius: 9,
                  padding: "10px 12px",
                  fontSize: 12,
                  lineHeight: 1.55,
                  maxHeight: 200,
                  overflowY: "auto",
                  whiteSpace: "pre-wrap",
                  userSelect: "text",
                }}
              >
                {info.release_notes}
              </div>
            )}

            {installing && (
              <div style={{ fontSize: 12.5, color: "var(--accent)", fontWeight: 600 }}>
                Downloading {info.installer_name || "installer"} from GitHub and launching updater...
              </div>
            )}
          </>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="icon-btn" onClick={onRecheck} disabled={checking || installing}>
              <RefreshCw size={14} /> Check Again
            </button>
            {info?.release_url && (
              <button
                className="icon-btn"
                onClick={() => onOpenReleasePage(info.release_url)}
                disabled={installing}
              >
                <ExternalLink size={14} /> GitHub
              </button>
            )}
          </div>

          <div style={{ display: "flex", gap: 8 }}>
            <button className="icon-btn" onClick={onClose} disabled={installing}>
              Close
            </button>
            {info?.has_update && info.installer_url && (
              <button
                className="icon-btn primary"
                disabled={installing}
                onClick={() => onInstall(info.installer_url!)}
              >
                <Download size={14} /> {installing ? "Downloading..." : "Download & Install"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
