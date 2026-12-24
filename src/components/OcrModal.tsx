import React, { useState } from "react";
import { Check, Copy, FileSearch, Sparkles, X } from "lucide-react";

interface OcrModalProps {
  title: string;
  text: string;
  lineCount: number;
  pageCount: number;
  onClose: () => void;
  onExportSearchablePdf?: () => void;
}

export const OcrModal: React.FC<OcrModalProps> = ({
  title,
  text,
  lineCount,
  pageCount,
  onClose,
  onExportSearchablePdf,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback selection copy
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 600 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 15.5, fontWeight: 700 }}>{title}</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
          Offline Windows OCR recognized <strong>{lineCount}</strong> line{lineCount === 1 ? "" : "s"} across{" "}
          <strong>{pageCount}</strong> page{pageCount === 1 ? "" : "s"} ({text.length} characters).
        </div>

        <textarea
          readOnly
          value={text || "(No text detected on this page.)"}
          style={{
            width: "100%",
            height: 290,
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--bg-subtle)",
            padding: 12,
            fontSize: 13,
            lineHeight: 1.55,
            resize: "vertical",
            outline: "none",
            userSelect: "text",
          }}
        />

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div>
            {onExportSearchablePdf && (
              <button className="icon-btn" onClick={onExportSearchablePdf}>
                <FileSearch size={15} /> Create Searchable PDF
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="icon-btn" onClick={onClose}>
              Close
            </button>
            <button className="icon-btn primary" onClick={handleCopy} disabled={!text}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? "Copied!" : "Copy Text"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
