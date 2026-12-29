import React, { useState } from "react";
import { CheckSquare, EyeOff, Search, ShieldAlert, Square, X } from "lucide-react";
import {
  PatternSearchOptions,
  REDACT_PATTERN_LABELS,
  RedactPatternKind,
  RedactionMatch,
} from "../utils/patternRedact";

interface SmartRedactModalProps {
  totalPages: number;
  onScanPages: (options: PatternSearchOptions) => Promise<RedactionMatch[]>;
  onApplyMatches: (selected: RedactionMatch[]) => void;
  onClose: () => void;
}

const PRESET_KINDS: RedactPatternKind[] = ["ssn", "credit-card", "email", "phone", "date"];

export const SmartRedactModal: React.FC<SmartRedactModalProps> = ({
  totalPages,
  onScanPages,
  onApplyMatches,
  onClose,
}) => {
  const [selectedKinds, setSelectedKinds] = useState<Set<RedactPatternKind>>(
    () => new Set(["ssn", "credit-card", "email", "phone"])
  );
  const [customQuery, setCustomQuery] = useState("");
  const [useRegex, setUseRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [matches, setMatches] = useState<RedactionMatch[] | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  const toggleKind = (kind: RedactPatternKind) => {
    setSelectedKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const handleScan = async () => {
    if (selectedKinds.size === 0 && !customQuery.trim()) {
      setError("Select at least one pattern or enter a custom keyword/regex.");
      return;
    }
    setScanning(true);
    setError("");
    try {
      const found = await onScanPages({
        kinds: Array.from(selectedKinds),
        customQuery: customQuery.trim() || undefined,
        useRegex,
        caseSensitive,
      });
      setMatches(found);
      setCheckedIds(new Set(found.map((m) => m.id)));
    } catch (err) {
      setError(String(err));
    } finally {
      setScanning(false);
    }
  };

  const toggleMatch = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedMatches = (matches || []).filter((m) => checkedIds.has(m.id));

  return (
    <div className="modal-backdrop" onClick={scanning ? undefined : onClose}>
      <div
        className="modal-card"
        style={{ width: 560, maxHeight: "86vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <EyeOff size={18} color="var(--accent)" />
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Smart Pattern Redaction (Find &amp; Redact)</h3>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                Scans all {totalPages} page{totalPages === 1 ? "" : "s"} locally for sensitive data
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} disabled={scanning}>
            <X size={16} />
          </button>
        </div>

        {/* Built-in Sensitive Data Presets */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-secondary)" }}>
            Built-In Sensitive Patterns
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {PRESET_KINDS.map((k) => {
              const active = selectedKinds.has(k);
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => toggleKind(k)}
                  className={`icon-btn ${active ? "primary" : ""}`}
                  style={{ height: 28, fontSize: 11.5 }}
                >
                  {active ? <CheckSquare size={13} /> : <Square size={13} />}
                  {REDACT_PATTERN_LABELS[k]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Keyword / Regex */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-secondary)" }}>
            Custom Keyword or Regular Expression (Optional)
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              placeholder={useRegex ? "e.g. ACCT-\\d{6}" : "e.g. Confidential Client Name"}
              value={customQuery}
              onChange={(e) => setCustomQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleScan();
              }}
              style={{
                flex: 1,
                height: 34,
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-subtle)",
                padding: "0 10px",
                fontSize: 13,
                outline: "none",
                userSelect: "text",
              }}
            />
            <button className="icon-btn primary" onClick={handleScan} disabled={scanning}>
              <Search size={14} /> {scanning ? "Scanning..." : "Scan PDF"}
            </button>
          </div>
          <div style={{ display: "flex", gap: 14, fontSize: 11.5, color: "var(--text-secondary)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
              <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} />
              Use Regular Expression
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(e) => setCaseSensitive(e.target.checked)}
              />
              Case Sensitive
            </label>
          </div>
        </div>

        {error && (
          <div style={{ fontSize: 12, color: "#ef4444", fontWeight: 600 }}>{error}</div>
        )}

        {/* Results Preview */}
        {matches !== null && (
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 10,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                padding: "8px 10px",
                background: "var(--bg-subtle)",
                borderBottom: "1px solid var(--border)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              <span>
                Found {matches.length} match{matches.length === 1 ? "" : "es"} ({selectedMatches.length} selected)
              </span>
              {matches.length > 0 && (
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    className="mini-icon-btn"
                    style={{ width: "auto", padding: "0 6px", fontSize: 11 }}
                    onClick={() => setCheckedIds(new Set(matches.map((m) => m.id)))}
                  >
                    Select All
                  </button>
                  <button
                    className="mini-icon-btn"
                    style={{ width: "auto", padding: "0 6px", fontSize: 11 }}
                    onClick={() => setCheckedIds(new Set())}
                  >
                    None
                  </button>
                </div>
              )}
            </div>

            {matches.length === 0 ? (
              <div style={{ padding: 16, fontSize: 12.5, color: "var(--text-muted)", textAlign: "center" }}>
                No matches found. Tip: For scanned PDFs, run OCR first so text is searchable.
              </div>
            ) : (
              <div style={{ maxHeight: 220, overflowY: "auto", padding: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                {matches.map((m) => {
                  const checked = checkedIds.has(m.id);
                  return (
                    <label
                      key={m.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "6px 8px",
                        borderRadius: 7,
                        background: checked ? "var(--accent-soft)" : "transparent",
                        cursor: "pointer",
                        fontSize: 12,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMatch(m.id)}
                      />
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          padding: "1px 6px",
                          borderRadius: 4,
                          background: "var(--bg-subtle)",
                          color: "var(--text-secondary)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        P.{m.pageNumber} • {m.kind.toUpperCase()}
                      </span>
                      <span style={{ fontWeight: 700, color: "var(--text-primary)", whiteSpace: "nowrap" }}>
                        {m.matchedText}
                      </span>
                      <span
                        style={{
                          color: "var(--text-muted)",
                          fontSize: 11,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {m.snippet}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 11.5,
            color: "var(--text-secondary)",
            padding: "8px 10px",
            borderRadius: 8,
            background: "var(--bg-subtle)",
          }}
        >
          <ShieldAlert size={15} color="#ef4444" style={{ flexShrink: 0 }} />
          <span>
            Marked redaction boxes are permanently burned out (underlying text &amp; metadata destroyed)
            when you Save the PDF. Undoable via Ctrl+Z until saved.
          </span>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="icon-btn" onClick={onClose} disabled={scanning}>
            Cancel
          </button>
          <button
            className="icon-btn primary"
            disabled={selectedMatches.length === 0 || scanning}
            onClick={() => {
              onApplyMatches(selectedMatches);
              onClose();
            }}
          >
            <EyeOff size={14} /> Mark {selectedMatches.length} for Permanent Redaction
          </button>
        </div>
      </div>
    </div>
  );
};
