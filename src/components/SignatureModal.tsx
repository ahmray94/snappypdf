import React, { useEffect, useRef, useState } from "react";
import { Check, ImagePlus, RotateCcw, Trash2, X } from "lucide-react";
import {
  SavedSignatureItem,
  SignatureVaultKind,
  TypedSigStyle,
  addSignatureVaultItem,
  loadSignatureVault,
  removeSignatureVaultItem,
  renderTypedSignatureDataUrl,
} from "../utils/signatureVault";
import { resizeImageToStampDataUrl } from "../utils/stampLibrary";
import { pickOpenFiles } from "../utils/tauriBridge";

interface SignatureModalProps {
  onClose: () => void;
  onApply: (dataUrl: string, kind?: SignatureVaultKind) => void;
}

export const SignatureModal: React.FC<SignatureModalProps> = ({ onClose, onApply }) => {
  const [vaultKind, setVaultKind] = useState<SignatureVaultKind>("signature");
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [inkColor, setInkColor] = useState("#0f172a");
  const [typedText, setTypedText] = useState("");
  const [typedStyle, setTypedStyle] = useState<TypedSigStyle>("script");
  const [includeDate, setIncludeDate] = useState(false);
  const [customLabel, setCustomLabel] = useState("");
  const [savedItems, setSavedItems] = useState<SavedSignatureItem[]>(() => loadSignatureVault());
  const [uploading, setUploading] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const hasStrokeRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    }
  }, [mode]);

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    hasStrokeRef.current = false;
  };

  const getPos = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvasRef.current!.width,
      y: ((e.clientY - rect.top) / rect.height) * canvasRef.current!.height,
    };
  };

  const handleDown = (e: React.PointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    hasStrokeRef.current = true;
    const ctx = canvas.getContext("2d")!;
    const { x, y } = getPos(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = vaultKind === "initials" ? 4.2 : 3.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const handleMove = (e: React.PointerEvent) => {
    if (!drawingRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext("2d")!;
    const { x, y } = getPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleUp = () => {
    drawingRef.current = false;
  };

  const saveAndApply = (dataUrl: string, kind: SignatureVaultKind, labelHint: string) => {
    const updated = addSignatureVaultItem({
      label: customLabel.trim() || labelHint,
      kind,
      dataUrl,
    });
    setSavedItems(updated);
    setCustomLabel("");
    onApply(dataUrl, kind);
  };

  const handleCreate = () => {
    if (mode === "draw") {
      if (!canvasRef.current || !hasStrokeRef.current) return;
      saveAndApply(
        canvasRef.current.toDataURL("image/png"),
        vaultKind,
        vaultKind === "initials" ? "My Initials" : "My Signature"
      );
    } else {
      if (!typedText.trim()) return;
      const dataUrl = renderTypedSignatureDataUrl(
        typedText,
        inkColor,
        typedStyle,
        includeDate && vaultKind === "signature"
      );
      saveAndApply(
        dataUrl,
        vaultKind,
        typedText.trim().slice(0, 28)
      );
    }
  };

  const handleUploadImage = async () => {
    setUploading(true);
    try {
      const picked = await pickOpenFiles(false, "image");
      if (!picked[0]) return;
      const { dataUrl } = await resizeImageToStampDataUrl(picked[0].bytes, picked[0].name);
      const label = picked[0].name.replace(/\.[^.]+$/, "").slice(0, 28) || "Uploaded Signature";
      saveAndApply(dataUrl, vaultKind, label);
    } finally {
      setUploading(false);
    }
  };

  const previewFontFamily =
    typedStyle === "elegant"
      ? 'Georgia, "Times New Roman", serif'
      : typedStyle === "clean"
      ? '"Segoe UI", Arial, sans-serif'
      : '"Brush Script MT", "Segoe Script", Georgia, cursive';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 540, maxHeight: "90vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Signature &amp; Initials Vault</h3>
            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              Save multiple reusable signatures &amp; initials permanently on this PC
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* Kind selector + Draw/Type/Upload + Ink colors */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              className={`icon-btn ${vaultKind === "signature" ? "active" : ""}`}
              style={{ height: 28, fontSize: 12 }}
              onClick={() => setVaultKind("signature")}
            >
              Signature
            </button>
            <button
              className={`icon-btn ${vaultKind === "initials" ? "active" : ""}`}
              style={{ height: 28, fontSize: 12 }}
              onClick={() => setVaultKind("initials")}
            >
              Initials
            </button>
          </div>

          <div style={{ display: "flex", gap: 4 }}>
            <button
              className={`icon-btn ${mode === "draw" ? "active" : ""}`}
              style={{ height: 28, fontSize: 12 }}
              onClick={() => setMode("draw")}
            >
              Draw
            </button>
            <button
              className={`icon-btn ${mode === "type" ? "active" : ""}`}
              style={{ height: 28, fontSize: 12 }}
              onClick={() => setMode("type")}
            >
              Type
            </button>
            <button
              className="icon-btn"
              style={{ height: 28, fontSize: 12 }}
              disabled={uploading}
              onClick={handleUploadImage}
              title="Import scanned signature or initials PNG/JPG"
            >
              <ImagePlus size={13} /> {uploading ? "..." : "Upload"}
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {["#0f172a", "#1d4ed8", "#be123c"].map((c) => (
              <button
                key={c}
                className={`swatch-btn ${inkColor === c ? "active" : ""}`}
                style={{ background: c }}
                onClick={() => setInkColor(c)}
              />
            ))}
          </div>
        </div>

        {/* Optional Vault Label */}
        <input
          type="text"
          className="print-text-input"
          placeholder={
            vaultKind === "initials"
              ? "Label (optional, e.g. My Initials)"
              : "Label (optional, e.g. Manager Signature, Full Name)"
          }
          value={customLabel}
          onChange={(e) => setCustomLabel(e.target.value)}
        />

        {mode === "draw" ? (
          <div
            style={{
              background: "#fff",
              border: "1.5px dashed var(--border-strong)",
              borderRadius: 10,
              position: "relative",
              overflow: "hidden",
            }}
          >
            <canvas
              ref={canvasRef}
              width={480}
              height={150}
              style={{
                width: "100%",
                height: 150,
                cursor: "crosshair",
                touchAction: "none",
                display: "block",
              }}
              onPointerDown={handleDown}
              onPointerMove={handleMove}
              onPointerUp={handleUp}
            />
            <button
              className="mini-icon-btn"
              title="Clear"
              onClick={clearCanvas}
              style={{
                position: "absolute",
                top: 6,
                right: 6,
                background: "#f3f4f6",
                color: "#374151",
              }}
            >
              <RotateCcw size={14} />
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <input
              autoFocus
              type="text"
              className="print-text-input"
              style={{ height: 36, fontSize: 13.5 }}
              placeholder={vaultKind === "initials" ? "Type initials (e.g. JD)" : "Type your name..."}
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleCreate()}
            />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", gap: 4 }}>
                {(["script", "elegant", "clean"] as TypedSigStyle[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`icon-btn ${typedStyle === st ? "active" : ""}`}
                    style={{ height: 24, fontSize: 11, textTransform: "capitalize" }}
                    onClick={() => setTypedStyle(st)}
                  >
                    {st}
                  </button>
                ))}
              </div>
              {vaultKind === "signature" && (
                <label className="print-check-inline" style={{ fontSize: 11.5 }}>
                  <input
                    type="checkbox"
                    checked={includeDate}
                    onChange={(e) => setIncludeDate(e.target.checked)}
                  />
                  Include today&apos;s date
                </label>
              )}
            </div>
            <div
              style={{
                height: 100,
                background: "#fff",
                border: "1px solid var(--border)",
                borderRadius: 10,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                color: inkColor,
                fontSize: typedStyle === "clean" ? 36 : 42,
                fontStyle: typedStyle === "clean" ? "normal" : "italic",
                fontWeight: typedStyle === "clean" ? 700 : 500,
                fontFamily: previewFontFamily,
                overflow: "hidden",
              }}
            >
              <span>{typedText || (vaultKind === "initials" ? "JD" : "Your Signature")}</span>
              {includeDate && vaultKind === "signature" && (
                <span style={{ fontSize: 11.5, fontFamily: '"Segoe UI", sans-serif', fontStyle: "normal", opacity: 0.72 }}>
                  {new Date().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Saved Vault Grid */}
        {savedItems.length > 0 && (
          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)", marginBottom: 7 }}>
              Saved Vault ({savedItems.length}) — click to place
            </div>
            <div className="sig-vault-grid">
              {savedItems.map((item) => (
                <div
                  key={item.id}
                  className="saved-stamp-tile"
                  style={{ minHeight: 62, background: "#ffffff" }}
                  onClick={() => onApply(item.dataUrl, item.kind)}
                  title={`Click to place "${item.label}"`}
                >
                  <button
                    className="saved-stamp-del"
                    title="Delete from vault"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSavedItems(removeSignatureVaultItem(item.id));
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                  <img
                    src={item.dataUrl}
                    alt={item.label}
                    style={{ maxHeight: 32, maxWidth: "90%", objectFit: "contain" }}
                  />
                  <span style={{ fontSize: 10, fontWeight: 700, color: "#475569", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {item.kind === "initials" ? "[Init] " : ""}
                    {item.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="icon-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="icon-btn primary" onClick={handleCreate}>
            <Check size={15} /> Save &amp; Place {vaultKind === "initials" ? "Initials" : "Signature"}
          </button>
        </div>
      </div>
    </div>
  );
};
