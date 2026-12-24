import React, { useEffect, useRef, useState } from "react";
import { Check, RotateCcw, X } from "lucide-react";

interface SignatureModalProps {
  onClose: () => void;
  onApply: (dataUrl: string) => void;
}

const SIG_STORAGE_KEY = "snappypdf_saved_signatures_v1";

export const SignatureModal: React.FC<SignatureModalProps> = ({ onClose, onApply }) => {
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [inkColor, setInkColor] = useState("#0f172a");
  const [typedName, setTypedName] = useState("");
  const [savedSigs, setSavedSigs] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SIG_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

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
    ctx.lineWidth = 3.2;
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

  const saveAndApply = (dataUrl: string) => {
    const next = [dataUrl, ...savedSigs.filter((s) => s !== dataUrl)].slice(0, 4);
    setSavedSigs(next);
    try {
      localStorage.setItem(SIG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    onApply(dataUrl);
  };

  const handleCreate = () => {
    if (mode === "draw") {
      if (!canvasRef.current || !hasStrokeRef.current) return;
      saveAndApply(canvasRef.current.toDataURL("image/png"));
    } else {
      if (!typedName.trim()) return;
      const off = document.createElement("canvas");
      off.width = 520;
      off.height = 160;
      const ctx = off.getContext("2d")!;
      ctx.fillStyle = inkColor;
      ctx.font = 'italic 54px "Brush Script MT", "Segoe Script", Georgia, cursive';
      ctx.textBaseline = "middle";
      ctx.fillText(typedName.trim(), 20, 84);
      saveAndApply(off.toDataURL("image/png"));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <h3 style={{ fontSize: 16, fontWeight: 700 }}>Add Signature</h3>
          <button className="mini-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className={`icon-btn ${mode === "draw" ? "active" : ""}`}
              onClick={() => setMode("draw")}
            >
              Draw
            </button>
            <button
              className={`icon-btn ${mode === "type" ? "active" : ""}`}
              onClick={() => setMode("type")}
            >
              Type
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
              width={440}
              height={160}
              style={{ width: "100%", height: 160, cursor: "crosshair", touchAction: "none", display: "block" }}
              onPointerDown={handleDown}
              onPointerMove={handleMove}
              onPointerUp={handleUp}
            />
            <button
              className="mini-icon-btn"
              title="Clear"
              onClick={clearCanvas}
              style={{ position: "absolute", top: 6, right: 6, background: "#f3f4f6", color: "#374151" }}
            >
              <RotateCcw size={14} />
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <input
              autoFocus
              type="text"
              placeholder="Type your name..."
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              style={{
                height: 38,
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
                padding: "0 12px",
                fontSize: 14,
                outline: "none",
                userSelect: "text",
              }}
            />
            <div
              style={{
                height: 110,
                background: "#fff",
                border: "1px solid var(--border)",
                borderRadius: 10,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: inkColor,
                fontSize: 42,
                fontStyle: "italic",
                fontFamily: '"Brush Script MT", "Segoe Script", Georgia, cursive',
                overflow: "hidden",
              }}
            >
              {typedName || "Your Signature"}
            </div>
          </div>
        )}

        {savedSigs.length > 0 && (
          <div>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 6 }}>
              Saved Signatures (click to place)
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {savedSigs.map((sig, idx) => (
                <button
                  key={idx}
                  onClick={() => onApply(sig)}
                  style={{
                    height: 44,
                    padding: "4px 10px",
                    background: "#fff",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    cursor: "pointer",
                  }}
                >
                  <img src={sig} alt="saved sig" style={{ height: "100%", objectFit: "contain" }} />
                </button>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="icon-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="icon-btn primary" onClick={handleCreate}>
            <Check size={15} /> Place Signature
          </button>
        </div>
      </div>
    </div>
  );
};
