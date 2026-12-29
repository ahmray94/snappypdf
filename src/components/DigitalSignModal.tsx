import React, { useEffect, useState } from "react";
import { Award, CheckCircle2, Clock, FileKey2, KeyRound, Laptop, ShieldCheck, X } from "lucide-react";
import { WinCertInfo } from "../types/document";
import {
  ParsedPfxInfo,
  generateSelfSignedPfx,
  parsePfxCertificate,
} from "../utils/pdfDigitalSign";
import {
  getFileNameFromPath,
  isTauriEnv,
  listWindowsCertificates,
  pickOpenFiles,
  pickSaveFile,
  readFileBytes,
  writeFileBytes,
} from "../utils/tauriBridge";

interface DigitalSignModalProps {
  totalPages: number;
  currentPageIndex: number;
  busy: boolean;
  onClose: () => void;
  onSign: (
    pfxBytes: Uint8Array,
    password: string,
    opts: {
      reason: string;
      location: string;
      addVisibleSeal: boolean;
      sealPageIndex: number;
      tsaUrl?: string;
    }
  ) => void;
  onSignWithWindowsCert?: (
    cert: WinCertInfo,
    opts: { reason: string; location: string; addVisibleSeal: boolean; sealPageIndex: number }
  ) => void;
  onNotify: (msg: string) => void;
}

export const DigitalSignModal: React.FC<DigitalSignModalProps> = ({
  totalPages,
  currentPageIndex,
  busy,
  onClose,
  onSign,
  onSignWithWindowsCert,
  onNotify,
}) => {
  const [tab, setTab] = useState<"sign" | "wincert" | "create">("sign");

  // Windows Cert Store tab state
  const [winCerts, setWinCerts] = useState<WinCertInfo[]>([]);
  const [loadingWinCerts, setLoadingWinCerts] = useState(false);
  const [selectedThumbprint, setSelectedThumbprint] = useState("");
  const [tsaUrl, setTsaUrl] = useState("");

  useEffect(() => {
    if (tab !== "wincert") return;
    setLoadingWinCerts(true);
    listWindowsCertificates()
      .then((list) => {
        setWinCerts(list);
        if (list.length > 0 && !selectedThumbprint) {
          setSelectedThumbprint(list[0].thumbprint);
        }
      })
      .finally(() => setLoadingWinCerts(false));
  }, [tab]);

  // Sign tab state
  const [pfxBytes, setPfxBytes] = useState<Uint8Array | null>(null);
  const [pfxName, setPfxName] = useState("");
  const [password, setPassword] = useState("");
  const [certInfo, setCertInfo] = useState<ParsedPfxInfo | null>(null);
  const [certError, setCertError] = useState("");
  const [reason, setReason] = useState("Approved and signed");
  const [location, setLocation] = useState("");
  const [addVisibleSeal, setAddVisibleSeal] = useState(true);
  const [sealPageIndex, setSealPageIndex] = useState(currentPageIndex);

  // Create self-signed PFX state
  const [genName, setGenName] = useState("");
  const [genOrg, setGenOrg] = useState("");
  const [genEmail, setGenEmail] = useState("");
  const [genPass, setGenPass] = useState("");
  const [generating, setGenerating] = useState(false);

  const handleBrowsePfx = async () => {
    // Allow .pfx and .p12 via custom file input or native dialog
    try {
      if (isTauriEnv()) {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const selected = await open({
          multiple: false,
          filters: [{ name: "Digital Certificate (PFX / P12)", extensions: ["pfx", "p12"] }],
        });
        if (!selected || Array.isArray(selected)) return;
        const bytes = await readFileBytes(selected);
        setPfxBytes(bytes);
        setPfxName(getFileNameFromPath(selected));
        setCertInfo(null);
        setCertError("");
        return;
      }
    } catch {
      // fallback
    }
    const picked = await pickOpenFiles(false, "all");
    if (picked[0]) {
      setPfxBytes(picked[0].bytes);
      setPfxName(picked[0].name);
      setCertInfo(null);
      setCertError("");
    }
  };

  const handleUnlockCert = () => {
    if (!pfxBytes) return;
    try {
      const info = parsePfxCertificate(pfxBytes, password);
      setCertInfo(info);
      setCertError("");
    } catch (err) {
      setCertInfo(null);
      setCertError("Could not unlock certificate—check your password. (" + String(err) + ")");
    }
  };

  const handleGeneratePfx = async () => {
    if (!genName.trim() || !genPass) return;
    setGenerating(true);
    try {
      const bytes = generateSelfSignedPfx({
        commonName: genName.trim(),
        organization: genOrg.trim(),
        email: genEmail.trim(),
        password: genPass,
        validYears: 3,
      });
      const safeFile = genName.trim().replace(/[^a-zA-Z0-9_-]/g, "_") + "_cert.pfx";
      const savePath = await pickSaveFile(safeFile, ["pfx"], "Digital Certificate (.pfx)");
      if (savePath) {
        await writeFileBytes(savePath, bytes);
        onNotify(`Saved certificate ${safeFile}`);
      }
      // Immediately load the newly generated certificate into the Sign tab!
      const info = parsePfxCertificate(bytes, genPass);
      setPfxBytes(bytes);
      setPfxName(safeFile);
      setPassword(genPass);
      setCertInfo(info);
      setCertError("");
      setTab("sign");
    } catch (err) {
      onNotify(`Certificate generation failed: ${String(err)}`);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={busy || generating ? undefined : onClose}>
      <div className="modal-card" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ShieldCheck size={18} color="var(--accent)" />
            <h3 style={{ fontSize: 16, fontWeight: 700 }}>Digital Certificate Signing (PFX / PKCS#7)</h3>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={busy || generating}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            className={`icon-btn ${tab === "sign" ? "active" : ""}`}
            onClick={() => setTab("sign")}
          >
            <FileKey2 size={14} /> PFX / P12 File
          </button>
          <button
            className={`icon-btn ${tab === "wincert" ? "active" : ""}`}
            onClick={() => setTab("wincert")}
          >
            <Laptop size={14} /> Windows Cert Store
          </button>
          <button
            className={`icon-btn ${tab === "create" ? "active" : ""}`}
            onClick={() => setTab("create")}
          >
            <KeyRound size={14} /> Create Self-Signed PFX
          </button>
        </div>

        {tab === "wincert" ? (
          <>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              Sign using any certificate with a private key in your Windows Personal Certificate Store
              (including USB hardware tokens &amp; smart cards). Private keys never leave Windows.
            </div>
            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: 10,
                background: "var(--bg-subtle)",
                maxHeight: 170,
                overflowY: "auto",
                padding: 6,
                display: "flex",
                flexDirection: "column",
                gap: 5,
              }}
            >
              {loadingWinCerts ? (
                <div style={{ padding: 14, fontSize: 12, color: "var(--text-muted)", textAlign: "center" }}>
                  Loading Windows Personal Certificate Store...
                </div>
              ) : winCerts.length === 0 ? (
                <div style={{ padding: 14, fontSize: 12, color: "var(--text-muted)", textAlign: "center" }}>
                  {isTauriEnv()
                    ? "No signing certificates with private keys found in Windows Personal store."
                    : "Windows Certificate Store is available inside the SnappyPDF Windows desktop app."}
                </div>
              ) : (
                winCerts.map((c) => {
                  const active = selectedThumbprint === c.thumbprint;
                  return (
                    <button
                      key={c.thumbprint}
                      onClick={() => setSelectedThumbprint(c.thumbprint)}
                      style={{
                        textAlign: "left",
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: active ? "2px solid var(--accent)" : "1px solid var(--border)",
                        background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text-primary)" }}>
                        {c.subject_name}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 2 }}>
                        Issuer: {c.issuer_name} • Valid: {c.valid_from} – {c.valid_to}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600 }}>
                Reason
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  style={{
                    height: 32,
                    borderRadius: 7,
                    border: "1px solid var(--border)",
                    background: "var(--bg-subtle)",
                    padding: "0 8px",
                    fontSize: 12.5,
                    outline: "none",
                    userSelect: "text",
                  }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600 }}>
                Location (optional)
                <input
                  type="text"
                  placeholder="e.g. New York, US"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  style={{
                    height: 32,
                    borderRadius: 7,
                    border: "1px solid var(--border)",
                    background: "var(--bg-subtle)",
                    padding: "0 8px",
                    fontSize: 12.5,
                    outline: "none",
                    userSelect: "text",
                  }}
                />
              </label>
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12.5 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={addVisibleSeal}
                  onChange={(e) => setAddVisibleSeal(e.target.checked)}
                />
                Show visible digital seal box on page
              </label>
              {addVisibleSeal && totalPages > 1 && (
                <select
                  value={sealPageIndex}
                  onChange={(e) => setSealPageIndex(Number(e.target.value))}
                  className="subbar-select"
                >
                  {Array.from({ length: totalPages }, (_, i) => (
                    <option key={i} value={i}>
                      Page {i + 1}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="icon-btn" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                className="icon-btn primary"
                disabled={busy || !selectedThumbprint || !onSignWithWindowsCert}
                onClick={() => {
                  const cert = winCerts.find((c) => c.thumbprint === selectedThumbprint);
                  if (cert && onSignWithWindowsCert) {
                    onSignWithWindowsCert(cert, { reason, location, addVisibleSeal, sealPageIndex });
                  }
                }}
              >
                <Award size={15} /> {busy ? "Signing..." : "Sign with Windows Cert"}
              </button>
            </div>
          </>
        ) : tab === "sign" ? (
          <>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button className="icon-btn" onClick={handleBrowsePfx} disabled={busy}>
                <FileKey2 size={15} /> {pfxName ? "Change PFX..." : "Select .pfx / .p12 Certificate"}
              </button>
              <span style={{ fontSize: 12, color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                {pfxName || "No certificate selected"}
              </span>
            </div>

            {pfxBytes && (
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  type="password"
                  placeholder="Certificate password..."
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setCertInfo(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && handleUnlockCert()}
                  style={{
                    flex: 1,
                    height: 34,
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                    background: "var(--bg-subtle)",
                    padding: "0 10px",
                    outline: "none",
                    userSelect: "text",
                  }}
                />
                <button className="icon-btn" onClick={handleUnlockCert}>
                  Verify Cert
                </button>
              </div>
            )}

            {certError && <div style={{ fontSize: 12, color: "#ef4444" }}>{certError}</div>}

            {certInfo && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid rgba(22, 163, 74, 0.35)",
                  background: "rgba(22, 163, 74, 0.08)",
                  fontSize: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 3,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, color: "#15803d" }}>
                  <CheckCircle2 size={14} /> Certificate Ready: {certInfo.commonName}
                </div>
                <div style={{ color: "var(--text-secondary)" }}>
                  Issuer: {certInfo.issuerName} • Valid: {certInfo.validFrom} – {certInfo.validTo}
                </div>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600 }}>
                Reason
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  style={{
                    height: 32,
                    borderRadius: 7,
                    border: "1px solid var(--border)",
                    background: "var(--bg-subtle)",
                    padding: "0 8px",
                    fontSize: 12.5,
                    outline: "none",
                    userSelect: "text",
                  }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600 }}>
                Location (optional)
                <input
                  type="text"
                  placeholder="e.g. New York, US"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  style={{
                    height: 32,
                    borderRadius: 7,
                    border: "1px solid var(--border)",
                    background: "var(--bg-subtle)",
                    padding: "0 8px",
                    fontSize: 12.5,
                    outline: "none",
                    userSelect: "text",
                  }}
                />
              </label>
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12.5 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={addVisibleSeal}
                  onChange={(e) => setAddVisibleSeal(e.target.checked)}
                />
                Show visible digital seal box on page
              </label>
              {addVisibleSeal && totalPages > 1 && (
                <select
                  value={sealPageIndex}
                  onChange={(e) => setSealPageIndex(Number(e.target.value))}
                  className="subbar-select"
                >
                  {Array.from({ length: totalPages }, (_, i) => (
                    <option key={i} value={i}>
                      Page {i + 1}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600 }}>
              <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Clock size={12} color="var(--accent)" /> RFC 3161 Trusted Timestamp Server (Optional)
                </span>
                <button
                  type="button"
                  className="mini-icon-btn"
                  style={{ width: "auto", padding: "0 6px", fontSize: 10.5 }}
                  onClick={() => setTsaUrl("http://timestamp.digicert.com")}
                >
                  Use DigiCert TSA
                </button>
              </span>
              <input
                type="text"
                placeholder="Leave blank for 100% offline signing, or e.g. http://timestamp.digicert.com"
                value={tsaUrl}
                onChange={(e) => setTsaUrl(e.target.value)}
                style={{
                  height: 30,
                  borderRadius: 7,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                  padding: "0 8px",
                  fontSize: 12,
                  outline: "none",
                  userSelect: "text",
                }}
              />
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="icon-btn" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                className="icon-btn primary"
                disabled={busy || !pfxBytes || !password}
                onClick={() => {
                  if (!pfxBytes) return;
                  if (!certInfo) {
                    try {
                      const info = parsePfxCertificate(pfxBytes, password);
                      setCertInfo(info);
                      setCertError("");
                    } catch {
                      setCertError("Wrong certificate password or invalid PFX.");
                      return;
                    }
                  }
                  onSign(pfxBytes, password, {
                    reason,
                    location,
                    addVisibleSeal,
                    sealPageIndex,
                    tsaUrl: tsaUrl.trim() || undefined,
                  });
                }}
              >
                <Award size={15} /> {busy ? "Signing..." : "Sign & Save PDF"}
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              Generate a standard 2048-bit RSA X.509 certificate (<code>.pfx</code>) saved locally on your PC so you can cryptographically sign any PDF offline.
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <input
                type="text"
                placeholder="Full Name (e.g. Jane Doe) *"
                value={genName}
                onChange={(e) => setGenName(e.target.value)}
                style={{
                  height: 34,
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                  padding: "0 10px",
                  outline: "none",
                  userSelect: "text",
                }}
              />
              <input
                type="text"
                placeholder="Organization (optional)"
                value={genOrg}
                onChange={(e) => setGenOrg(e.target.value)}
                style={{
                  height: 34,
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                  padding: "0 10px",
                  outline: "none",
                  userSelect: "text",
                }}
              />
              <input
                type="email"
                placeholder="Email (optional)"
                value={genEmail}
                onChange={(e) => setGenEmail(e.target.value)}
                style={{
                  height: 34,
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                  padding: "0 10px",
                  outline: "none",
                  userSelect: "text",
                }}
              />
              <input
                type="password"
                placeholder="Protect new .pfx with password *"
                value={genPass}
                onChange={(e) => setGenPass(e.target.value)}
                style={{
                  height: 34,
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--bg-subtle)",
                  padding: "0 10px",
                  outline: "none",
                  userSelect: "text",
                }}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="icon-btn" onClick={onClose} disabled={generating}>
                Cancel
              </button>
              <button
                className="icon-btn primary"
                disabled={generating || !genName.trim() || !genPass}
                onClick={handleGeneratePfx}
              >
                <KeyRound size={15} /> {generating ? "Generating RSA-2048..." : "Generate & Save .pfx"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
