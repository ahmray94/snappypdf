import React from "react";
import { AlertTriangle, Save, Trash2, X } from "lucide-react";

interface ConfirmModalProps {
  title: string;
  message: string;
  fileList?: string[];
  saveLabel: string;
  discardLabel: string;
  busy?: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  title,
  message,
  fileList,
  saveLabel,
  discardLabel,
  busy = false,
  onSave,
  onDiscard,
  onCancel,
}) => {
  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="modal-card" style={{ width: 450 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={18} color="#f59e0b" />
            <h3 style={{ fontSize: 15.5, fontWeight: 700 }}>{title}</h3>
          </div>
          <button className="mini-icon-btn" onClick={onCancel} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>{message}</p>

        {fileList && fileList.length > 0 && (
          <div
            style={{
              background: "var(--bg-subtle)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "8px 10px",
              fontSize: 12,
              maxHeight: 140,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            {fileList.map((f, idx) => (
              <div key={idx} style={{ fontWeight: 600, color: "var(--text-primary)" }}>
                • {f}
              </div>
            ))}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button className="icon-btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            className="icon-btn"
            style={{ color: "#ef4444" }}
            onClick={onDiscard}
            disabled={busy}
          >
            <Trash2 size={14} /> {discardLabel}
          </button>
          <button className="icon-btn primary" onClick={onSave} disabled={busy}>
            <Save size={14} /> {busy ? "Saving..." : saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
