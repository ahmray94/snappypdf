import React, { useEffect, useMemo, useState } from "react";
import { Check, Droplets, Image as ImageIcon, Lock, Minimize, Scissors, X } from "lucide-react";
import {
  BatesNumberConfig,
  PageNumberConfig,
  PageNumberPosition,
  PdfOutlineNode,
  WatermarkConfig,
} from "../types/document";
import { parsePageRanges } from "../utils/pdfExport";
import { formatBatesNumber } from "../utils/pdfBookmarksAndBates";
import { PdfSpaceAudit, auditPdfSpace } from "../utils/pdfOptimizeAndArchive";
import { computeSplitGroupsByBookmarks } from "../utils/scanCleanup";

/* ---------- Compress & Optimize PDF Modal ---------- */
export type CompressPreset = "lossless" | "small" | "balanced" | "high";

function fmtKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const CompressPdfModal: React.FC<{
  currentBytes: Uint8Array;
  currentBytesLength: number;
  busy: boolean;
  progressText?: string;
  onClose: () => void;
  onCompress: (preset: CompressPreset) => void;
}> = ({ currentBytes, currentBytesLength, busy, progressText, onClose, onCompress }) => {
  const [preset, setPreset] = useState<CompressPreset>("lossless");
  const [audit, setAudit] = useState<PdfSpaceAudit | null>(null);
  const sizeMb = fmtKb(currentBytesLength);

  useEffect(() => {
    let alive = true;
    auditPdfSpace(currentBytes)
      .then((res) => {
        if (alive) setAudit(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [currentBytes]);

  const options: Array<{ id: CompressPreset; title: string; desc: string }> = [
    {
      id: "lossless",
      title: "Lossless Optimize (Keep Crisp Vector Text)",
      desc: "Prunes unused objects, edit history & compresses object streams with zero quality loss",
    },
    { id: "small", title: "Email / Smallest", desc: "110 DPI • Best for shrinking huge scanned PDFs & faxes for email" },
    { id: "balanced", title: "Balanced", desc: "150 DPI • Sharp readability with big file-size savings" },
    { id: "high", title: "High Quality", desc: "200 DPI • Crisp print quality with moderate compression" },
  ];

  const totalForBar = Math.max(1, audit?.totalBytes || 1);
  const imgPct = audit ? Math.round((audit.imagesBytes / totalForBar) * 100) : 0;
  const fontPct = audit ? Math.round((audit.fontsBytes / totalForBar) * 100) : 0;
  const streamPct = audit ? Math.round((audit.contentStreamsBytes / totalForBar) * 100) : 0;
  const otherPct = Math.max(0, 100 - imgPct - fontPct - streamPct);

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card" style={{ width: 490 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Minimize size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Optimize &amp; Compress PDF</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
          Current document size: <strong>{sizeMb}</strong>
          {audit && (
            <span>
              {" "}
              • {audit.pageCount} page{audit.pageCount === 1 ? "" : "s"} • {audit.imageCount} image
              {audit.imageCount === 1 ? "" : "s"} • {audit.objectCount} objects
            </span>
          )}
        </div>

        {/* Live Space Usage Audit Bar */}
        {audit && (
          <div
            style={{
              padding: "9px 11px",
              borderRadius: 9,
              border: "1px solid var(--border)",
              background: "var(--bg-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)" }}>
              Space Usage Audit
            </div>
            <div
              style={{
                height: 8,
                borderRadius: 99,
                overflow: "hidden",
                display: "flex",
                background: "var(--border)",
              }}
            >
              {imgPct > 0 && <div style={{ width: `${imgPct}%`, background: "#2563eb" }} title={`Images: ${imgPct}%`} />}
              {fontPct > 0 && <div style={{ width: `${fontPct}%`, background: "#16a34a" }} title={`Fonts: ${fontPct}%`} />}
              {streamPct > 0 && <div style={{ width: `${streamPct}%`, background: "#f59e0b" }} title={`Content: ${streamPct}%`} />}
              {otherPct > 0 && <div style={{ width: `${otherPct}%`, background: "#94a3b8" }} title={`Metadata/Structure: ${otherPct}%`} />}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: 11, color: "var(--text-secondary)" }}>
              <span><strong style={{ color: "#2563eb" }}>■</strong> Images {fmtKb(audit.imagesBytes)} ({imgPct}%)</span>
              <span><strong style={{ color: "#16a34a" }}>■</strong> Fonts {fmtKb(audit.fontsBytes)} ({fontPct}%)</span>
              <span><strong style={{ color: "#f59e0b" }}>■</strong> Content {fmtKb(audit.contentStreamsBytes)} ({streamPct}%)</span>
              <span><strong style={{ color: "#94a3b8" }}>■</strong> Other {fmtKb(audit.otherBytes)} ({otherPct}%)</span>
            </div>
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {options.map((opt) => (
            <button
              key={opt.id}
              onClick={() => setPreset(opt.id)}
              disabled={busy}
              style={{
                textAlign: "left",
                padding: "10px 12px",
                borderRadius: 10,
                border: preset === opt.id ? "2px solid var(--accent)" : "1px solid var(--border)",
                background: preset === opt.id ? "var(--accent-soft)" : "var(--bg-subtle)",
                cursor: "pointer",
              }}
            >
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>{opt.title}</div>
              <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>{opt.desc}</div>
            </button>
          ))}
        </div>

        {progressText && (
          <div style={{ fontSize: 12, color: "var(--accent)", fontWeight: 600 }}>{progressText}</div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="icon-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="icon-btn primary" onClick={() => onCompress(preset)} disabled={busy}>
            <Check size={15} /> {busy ? "Compressing..." : "Compress & Open"}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------- Password Protect PDF Modal ---------- */
export const ProtectPdfModal: React.FC<{
  busy: boolean;
  onClose: () => void;
  onProtect: (opts: {
    userPassword: string;
    ownerPassword: string;
    allowPrint: boolean;
    allowCopy: boolean;
    allowModify: boolean;
  }) => void;
}> = ({ busy, onClose, onProtect }) => {
  const [userPassword, setUserPassword] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [allowPrint, setAllowPrint] = useState(true);
  const [allowCopy, setAllowCopy] = useState(false);
  const [allowModify, setAllowModify] = useState(false);

  const mismatch = confirmPass.length > 0 && userPassword !== confirmPass;
  const canSubmit = userPassword.length > 0 && userPassword === confirmPass && !busy;

  function protectPdf() {
    if (!canSubmit) return;
    const random = crypto.getRandomValues(new Uint8Array(32));
    const ownerPassword = Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("");
    onProtect({ userPassword, ownerPassword, allowPrint, allowCopy, allowModify });
  }

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card" style={{ width: 440 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Lock size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Password Protect PDF</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
          Encrypts this PDF with modern <strong>AES-256 (PDF 2.0)</strong> security so a password is required to open it in Adobe Acrobat, Edge, Chrome, macOS Preview, or SnappyPDF.
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, fontWeight: 600 }}>
            Open Password
            <input
              autoFocus
              type="password"
              placeholder="Enter password..."
              value={userPassword}
              onChange={(e) => setUserPassword(e.target.value)}
              style={{
                height: 36,
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
                padding: "0 10px",
                outline: "none",
                userSelect: "text",
              }}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, fontWeight: 600 }}>
            Confirm Password
            <input
              type="password"
              placeholder="Re-enter password..."
              value={confirmPass}
              onChange={(e) => setConfirmPass(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") protectPdf();
              }}
              style={{
                height: 36,
                borderRadius: 8,
                border: mismatch ? "1.5px solid #ef4444" : "1px solid var(--border)",
                background: "var(--bg-subtle)",
                padding: "0 10px",
                outline: "none",
                userSelect: "text",
              }}
            />
          </label>
          {mismatch && <div style={{ fontSize: 11.5, color: "#ef4444" }}>Passwords do not match.</div>}

          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4, fontSize: 12.5 }}>
            <div style={{ fontWeight: 600, color: "var(--text-secondary)", fontSize: 12 }}>Permissions</div>
            <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
              <input type="checkbox" checked={allowPrint} onChange={(e) => setAllowPrint(e.target.checked)} />
              Allow printing
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
              <input type="checkbox" checked={allowCopy} onChange={(e) => setAllowCopy(e.target.checked)} />
              Allow copying text &amp; images
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
              <input type="checkbox" checked={allowModify} onChange={(e) => setAllowModify(e.target.checked)} />
              Allow editing &amp; annotations
            </label>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="icon-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className="icon-btn primary"
            disabled={!canSubmit}
            onClick={protectPdf}
          >
            <Lock size={14} /> {busy ? "Encrypting..." : "Encrypt & Save PDF"}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------- Watermark, Page Numbers & Bates Numbering Modal ---------- */
export const WatermarkPageNumModal: React.FC<{
  watermark: WatermarkConfig;
  pageNumbers: PageNumberConfig;
  batesNumbers: BatesNumberConfig;
  onClose: () => void;
  onApply: (wm: WatermarkConfig, pn: PageNumberConfig, bates: BatesNumberConfig) => void;
}> = ({ watermark, pageNumbers, batesNumbers, onClose, onApply }) => {
  const [wm, setWm] = useState<WatermarkConfig>({ ...watermark });
  const [pn, setPn] = useState<PageNumberConfig>({ ...pageNumbers });
  const [bates, setBates] = useState<BatesNumberConfig>({ ...batesNumbers });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 530, maxHeight: "88vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Droplets size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Watermark, Page &amp; Bates Numbers</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* Watermark Section */}
        <div
          style={{
            padding: 12,
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--bg-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={wm.enabled}
              onChange={(e) => setWm((w) => ({ ...w, enabled: e.target.checked }))}
            />
            Add Watermark to All Pages
          </label>

          {wm.enabled && (
            <>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  type="text"
                  placeholder="CONFIDENTIAL"
                  value={wm.text}
                  onChange={(e) => setWm((w) => ({ ...w, text: e.target.value }))}
                  style={{
                    flex: 1,
                    height: 32,
                    borderRadius: 7,
                    border: "1px solid var(--border)",
                    background: "var(--bg-surface)",
                    padding: "0 10px",
                    fontSize: 13,
                    outline: "none",
                    userSelect: "text",
                  }}
                />
                <input
                  type="color"
                  value={wm.color}
                  onChange={(e) => setWm((w) => ({ ...w, color: e.target.value }))}
                  style={{ width: 32, height: 32, border: "none", background: "transparent", cursor: "pointer" }}
                />
              </div>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, alignItems: "center" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  Opacity ({Math.round(wm.opacity * 100)}%)
                  <input
                    type="range"
                    min={0.08}
                    max={0.55}
                    step={0.02}
                    value={wm.opacity}
                    onChange={(e) => setWm((w) => ({ ...w, opacity: Number(e.target.value) }))}
                    style={{ width: 72, accentColor: "var(--accent)" }}
                  />
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  Size
                  <input
                    type="range"
                    min={28}
                    max={92}
                    step={4}
                    value={wm.fontSize}
                    onChange={(e) => setWm((w) => ({ ...w, fontSize: Number(e.target.value) }))}
                    style={{ width: 72, accentColor: "var(--accent)" }}
                  />
                </label>
                <select
                  value={wm.angle}
                  onChange={(e) => setWm((w) => ({ ...w, angle: Number(e.target.value) }))}
                  className="subbar-select"
                >
                  <option value={45}>Diagonal ↗</option>
                  <option value={-45}>Diagonal ↘</option>
                  <option value={0}>Horizontal</option>
                </select>
              </div>
            </>
          )}
        </div>

        {/* Page Numbers Section */}
        <div
          style={{
            padding: 12,
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--bg-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={pn.enabled}
              onChange={(e) => setPn((p) => ({ ...p, enabled: e.target.checked }))}
            />
            Add Automatic Page Numbers / Footer
          </label>

          {pn.enabled && (
            <>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <select
                  value={pn.format}
                  onChange={(e) => setPn((p) => ({ ...p, format: e.target.value as PageNumberConfig["format"] }))}
                  className="subbar-select"
                >
                  <option value="page-of">Page 1 of 10</option>
                  <option value="page-only">Page 1</option>
                  <option value="number-only">1</option>
                </select>
                <select
                  value={pn.position}
                  onChange={(e) => setPn((p) => ({ ...p, position: e.target.value as PageNumberPosition }))}
                  className="subbar-select"
                >
                  <option value="bottom-center">Bottom Center</option>
                  <option value="bottom-right">Bottom Right</option>
                  <option value="bottom-left">Bottom Left</option>
                  <option value="top-center">Top Center</option>
                  <option value="top-right">Top Right</option>
                </select>
                <input
                  type="text"
                  placeholder="Optional prefix (e.g. Company Name)"
                  value={pn.prefix}
                  onChange={(e) => setPn((p) => ({ ...p, prefix: e.target.value }))}
                  style={{
                    flex: 1,
                    minWidth: 160,
                    height: 26,
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "var(--bg-surface)",
                    padding: "0 8px",
                    fontSize: 12,
                    outline: "none",
                    userSelect: "text",
                  }}
                />
              </div>
              <div style={{ display: "flex", gap: 16, fontSize: 12, alignItems: "center" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={pn.skipFirstPage}
                    onChange={(e) => setPn((p) => ({ ...p, skipFirstPage: e.target.checked }))}
                  />
                  Skip Page 1 (cover page)
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  Start at
                  <input
                    type="number"
                    min={1}
                    value={pn.startNumber}
                    onChange={(e) => setPn((p) => ({ ...p, startNumber: Math.max(1, Number(e.target.value)) }))}
                    style={{
                      width: 52,
                      height: 24,
                      borderRadius: 5,
                      border: "1px solid var(--border)",
                      background: "var(--bg-surface)",
                      padding: "0 6px",
                    }}
                  />
                </label>
              </div>
            </>
          )}
        </div>

        {/* Bates Numbering Section */}
        <div
          style={{
            padding: 12,
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--bg-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 13.5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={bates.enabled}
                onChange={(e) => setBates((b) => ({ ...b, enabled: e.target.checked }))}
              />
              Add Sequential Bates Numbering (Legal / Exhibit)
            </label>
            {bates.enabled && (
              <span
                style={{
                  fontSize: 11,
                  fontFamily: "monospace",
                  fontWeight: 700,
                  padding: "2px 7px",
                  borderRadius: 5,
                  background: "var(--accent-soft)",
                  color: "var(--accent)",
                }}
              >
                {formatBatesNumber(bates, bates.skipFirstPage ? 1 : 0)} →{" "}
                {formatBatesNumber(bates, bates.skipFirstPage ? 2 : 1)}
              </span>
            )}
          </div>

          {bates.enabled && (
            <>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="text"
                  placeholder="Prefix (e.g. EXH-)"
                  value={bates.prefix}
                  onChange={(e) => setBates((b) => ({ ...b, prefix: e.target.value }))}
                  style={{
                    flex: 1,
                    minWidth: 110,
                    height: 28,
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "var(--bg-surface)",
                    padding: "0 8px",
                    fontSize: 12,
                    outline: "none",
                    userSelect: "text",
                  }}
                />
                <input
                  type="text"
                  placeholder="Suffix (optional)"
                  value={bates.suffix}
                  onChange={(e) => setBates((b) => ({ ...b, suffix: e.target.value }))}
                  style={{
                    flex: 1,
                    minWidth: 110,
                    height: 28,
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "var(--bg-surface)",
                    padding: "0 8px",
                    fontSize: 12,
                    outline: "none",
                    userSelect: "text",
                  }}
                />
                <select
                  value={bates.position}
                  onChange={(e) =>
                    setBates((b) => ({ ...b, position: e.target.value as PageNumberPosition }))
                  }
                  className="subbar-select"
                >
                  <option value="bottom-right">Bottom Right</option>
                  <option value="bottom-left">Bottom Left</option>
                  <option value="bottom-center">Bottom Center</option>
                  <option value="top-right">Top Right</option>
                  <option value="top-center">Top Center</option>
                </select>
              </div>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, alignItems: "center" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  Start #
                  <input
                    type="number"
                    min={0}
                    value={bates.startNumber}
                    onChange={(e) =>
                      setBates((b) => ({ ...b, startNumber: Math.max(0, Number(e.target.value)) }))
                    }
                    style={{
                      width: 60,
                      height: 24,
                      borderRadius: 5,
                      border: "1px solid var(--border)",
                      background: "var(--bg-surface)",
                      padding: "0 6px",
                    }}
                  />
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  Digits
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={bates.digits}
                    onChange={(e) =>
                      setBates((b) => ({
                        ...b,
                        digits: Math.max(1, Math.min(10, Number(e.target.value))),
                      }))
                    }
                    style={{
                      width: 48,
                      height: 24,
                      borderRadius: 5,
                      border: "1px solid var(--border)",
                      background: "var(--bg-surface)",
                      padding: "0 6px",
                    }}
                  />
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={bates.skipFirstPage}
                    onChange={(e) => setBates((b) => ({ ...b, skipFirstPage: e.target.checked }))}
                  />
                  Skip Page 1
                </label>
              </div>
            </>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="icon-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="icon-btn primary" onClick={() => onApply(wm, pn, bates)}>
            <Check size={15} /> Apply to Document
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------- Split PDF by Page Ranges / Blank Pages / Bookmarks Modal ---------- */
export const SplitPdfModal: React.FC<{
  totalPages: number;
  busy: boolean;
  outlines?: PdfOutlineNode[];
  onClose: () => void;
  onSplit: (ranges: Array<{ label: string; indices: number[] }>, saveToFolder: boolean) => void;
  onSplitByBlank?: () => Promise<void>;
}> = ({ totalPages, busy, outlines = [], onClose, onSplit, onSplitByBlank }) => {
  const [mode, setMode] = useState<"ranges" | "every" | "blank" | "bookmarks">("ranges");
  const [rangeInput, setRangeInput] = useState(
    totalPages >= 4 ? `1-${Math.floor(totalPages / 2)}, ${Math.floor(totalPages / 2) + 1}-${totalPages}` : `1-${totalPages}`
  );
  const [everyN, setEveryN] = useState(1);

  const previewRanges = useMemo(() => {
    if (mode === "ranges") {
      return parsePageRanges(rangeInput, totalPages);
    }
    if (mode === "bookmarks") {
      return computeSplitGroupsByBookmarks(totalPages, outlines);
    }
    if (mode === "blank") {
      return [];
    }
    const step = Math.max(1, everyN);
    const out: Array<{ label: string; indices: number[] }> = [];
    for (let start = 0; start < totalPages; start += step) {
      const end = Math.min(totalPages, start + step);
      const indices: number[] = [];
      for (let i = start; i < end; i++) indices.push(i);
      out.push({
        label: start + 1 === end ? `p${start + 1}` : `p${start + 1}-${end}`,
        indices,
      });
    }
    return out;
  }, [mode, rangeInput, everyN, totalPages, outlines]);

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Scissors size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Split PDF ({totalPages} pages)</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            className={`icon-btn ${mode === "ranges" ? "active" : ""}`}
            onClick={() => setMode("ranges")}
          >
            Custom Ranges
          </button>
          <button
            className={`icon-btn ${mode === "every" ? "active" : ""}`}
            onClick={() => setMode("every")}
          >
            Every N Pages
          </button>
          {onSplitByBlank && (
            <button
              className={`icon-btn ${mode === "blank" ? "active" : ""}`}
              onClick={() => setMode("blank")}
            >
              Blank Separators
            </button>
          )}
          <button
            className={`icon-btn ${mode === "bookmarks" ? "active" : ""}`}
            disabled={outlines.length === 0}
            onClick={() => setMode("bookmarks")}
            title={outlines.length === 0 ? "No bookmarks in this PDF" : "Split at each top-level bookmark"}
          >
            Bookmarks ({outlines.length})
          </button>
        </div>

        {mode === "ranges" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              Enter comma-separated ranges (e.g. <code>1-3, 4-10, 11-15</code>):
            </label>
            <input
              autoFocus
              type="text"
              value={rangeInput}
              onChange={(e) => setRangeInput(e.target.value)}
              style={{
                height: 36,
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
                padding: "0 10px",
                fontSize: 13.5,
                outline: "none",
                userSelect: "text",
              }}
            />
          </div>
        ) : mode === "every" ? (
          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
            Split into a new PDF every
            <input
              type="number"
              min={1}
              max={totalPages}
              value={everyN}
              onChange={(e) => setEveryN(Math.max(1, Number(e.target.value)))}
              style={{
                width: 64,
                height: 32,
                borderRadius: 7,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
                padding: "0 8px",
              }}
            />
            page(s)
          </label>
        ) : mode === "blank" ? (
          <div style={{ fontSize: 12.5, color: "var(--text-secondary)", background: "var(--bg-subtle)", padding: 10, borderRadius: 9, border: "1px solid var(--border)" }}>
            Scans every page for blank separator sheets (like stacks fed through an office ADF scanner), removes the blank sheets, and saves each document section as its own PDF in your chosen folder.
          </div>
        ) : (
          <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
            Splits this PDF at each top-level bookmark ({outlines.length} bookmark(s)).
          </div>
        )}

        {mode !== "blank" && (
          <div
            style={{
              background: "var(--bg-subtle)",
              border: "1px solid var(--border)",
              borderRadius: 9,
              padding: "8px 10px",
              fontSize: 12,
              maxHeight: 110,
              overflowY: "auto",
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              Will create {previewRanges.length} PDF file{previewRanges.length === 1 ? "" : "s"}:
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {previewRanges.slice(0, 24).map((r, i) => (
                <span
                  key={i}
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border)",
                    borderRadius: 5,
                    padding: "2px 7px",
                    fontSize: 11,
                  }}
                >
                  Part {i + 1}: {r.label} ({r.indices.length}p)
                </span>
              ))}
              {previewRanges.length > 24 && <span>+{previewRanges.length - 24} more...</span>}
            </div>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="icon-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {mode === "blank" ? (
            <button
              className="icon-btn primary"
              disabled={busy}
              onClick={() => onSplitByBlank?.()}
            >
              <Scissors size={14} /> {busy ? "Scanning & Splitting..." : "Detect Blanks & Split to Folder"}
            </button>
          ) : (
            <>
              <button
                className="icon-btn"
                disabled={busy || previewRanges.length === 0 || previewRanges.length > 10}
                onClick={() => onSplit(previewRanges, false)}
                title={previewRanges.length > 10 ? "Use Save to Folder for more than 10 files" : "Open each part in a new tab"}
              >
                Open in Tabs
              </button>
              <button
                className="icon-btn primary"
                disabled={busy || previewRanges.length === 0}
                onClick={() => onSplit(previewRanges, true)}
              >
                <Scissors size={14} /> {busy ? "Splitting..." : "Save to Folder"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------- Export PDF Pages to PNG / JPG Modal ---------- */
export const ExportImagesModal: React.FC<{
  totalPages: number;
  currentPageIndex: number;
  selectedCount: number;
  busy: boolean;
  progressText?: string;
  onClose: () => void;
  onExport: (opts: {
    format: "png" | "jpg";
    dpi: number;
    scope: "all" | "current" | "selected" | "custom";
    customRange: string;
  }) => void;
}> = ({ totalPages, currentPageIndex, selectedCount, busy, progressText, onClose, onExport }) => {
  const [format, setFormat] = useState<"png" | "jpg">("png");
  const [dpi, setDpi] = useState<number>(200);
  const [scope, setScope] = useState<"all" | "current" | "selected" | "custom">(
    selectedCount > 0 ? "selected" : "all"
  );
  const [customRange, setCustomRange] = useState(`1-${totalPages}`);

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card" style={{ width: 470 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ImageIcon size={17} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Export PDF Pages to Images</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12, fontWeight: 600 }}>
            Image Format
            <select
              className="subbar-select"
              style={{ height: 32 }}
              value={format}
              onChange={(e) => setFormat(e.target.value as "png" | "jpg")}
              disabled={busy}
            >
              <option value="png">PNG (Lossless / Sharp Text)</option>
              <option value="jpg">JPG (Smaller File Size)</option>
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12, fontWeight: 600 }}>
            Resolution
            <select
              className="subbar-select"
              style={{ height: 32 }}
              value={dpi}
              onChange={(e) => setDpi(Number(e.target.value))}
              disabled={busy}
            >
              <option value={150}>150 DPI (Standard / Web)</option>
              <option value={200}>200 DPI (Crisp Office)</option>
              <option value={300}>300 DPI (Print Quality)</option>
            </select>
          </label>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
          <span style={{ fontWeight: 600, fontSize: 12 }}>Pages to Export</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              className={`icon-btn ${scope === "all" ? "active" : ""}`}
              onClick={() => setScope("all")}
              disabled={busy}
            >
              All ({totalPages})
            </button>
            <button
              className={`icon-btn ${scope === "current" ? "active" : ""}`}
              onClick={() => setScope("current")}
              disabled={busy}
            >
              Current (Page {currentPageIndex + 1})
            </button>
            {selectedCount > 0 && (
              <button
                className={`icon-btn ${scope === "selected" ? "active" : ""}`}
                onClick={() => setScope("selected")}
                disabled={busy}
              >
                Selected ({selectedCount})
              </button>
            )}
            <button
              className={`icon-btn ${scope === "custom" ? "active" : ""}`}
              onClick={() => setScope("custom")}
              disabled={busy}
            >
              Custom Range
            </button>
          </div>
          {scope === "custom" && (
            <input
              type="text"
              placeholder="e.g. 1-3, 5, 8-10"
              value={customRange}
              onChange={(e) => setCustomRange(e.target.value)}
              style={{
                height: 32,
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
                padding: "0 10px",
                fontSize: 12.5,
                outline: "none",
                userSelect: "text",
              }}
            />
          )}
        </div>

        {progressText && (
          <div style={{ fontSize: 12, color: "var(--accent)", fontWeight: 600 }}>{progressText}</div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="icon-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className="icon-btn primary"
            disabled={busy}
            onClick={() => onExport({ format, dpi, scope, customRange })}
          >
            <ImageIcon size={14} /> {busy ? "Exporting..." : "Choose Folder & Export"}
          </button>
        </div>
      </div>
    </div>
  );
};
