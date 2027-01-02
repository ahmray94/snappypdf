import React, { forwardRef, useCallback, useImperativeHandle, useMemo, useState } from "react";
import {
  Calendar,
  Copy,
  Download,
  FileOutput,
  FolderOpen,
  Globe,
  Mail,
  MapPin,
  Paperclip,
  Phone,
  Printer,
  User,
  Users,
} from "lucide-react";
import { DocumentTab } from "../types/document";
import { EditorHandle } from "../types/editor";
import {
  ParsedEmlAttachment,
  outlookItemToHtml,
  outlookItemToPlainText,
  parseOutlookBytes,
} from "../utils/outlookIO";
import { wordHtmlToPdfBytes } from "../utils/pdfExport";
import { sanitizeHtml } from "../utils/htmlSanitize";
import { detectDocKind, pickSaveFile, writeFileBytes } from "../utils/tauriBridge";

interface OutlookItemViewerProps {
  tab: DocumentTab;
  isFocused?: boolean;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onOpenAttachmentFile?: (name: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const OutlookItemViewer = forwardRef<EditorHandle, OutlookItemViewerProps>(
  ({ tab, onOpenNewPdfTab, onOpenAttachmentFile, onNotify }, ref) => {
    const [emailMode, setEmailMode] = useState<"html" | "text">("html");

    const parsed = useMemo(() => {
      try {
        return parseOutlookBytes(tab.bytes, tab.title);
      } catch {
        return null;
      }
    }, [tab.bytes, tab.title]);

    const handleExportPdf = useCallback(async () => {
      if (!parsed) return;
      try {
        const html = outlookItemToHtml(parsed);
        const base = tab.title.replace(/\.(eml|msg|ics|vcf)$/i, "");
        const pdfBytes = await wordHtmlToPdfBytes(html, base);
        onOpenNewPdfTab(`${base}.pdf`, pdfBytes);
        onNotify(`Converted ${tab.title} to PDF in a new tab!`);
      } catch (err) {
        onNotify(`PDF export failed: ${String(err)}`);
      }
    }, [parsed, tab.title, onOpenNewPdfTab, onNotify]);

    const handleCopyText = useCallback(async () => {
      if (!parsed) return;
      try {
        await navigator.clipboard.writeText(outlookItemToPlainText(parsed));
        onNotify("Copied content to clipboard.");
      } catch {
        onNotify("Could not copy to clipboard.");
      }
    }, [parsed, onNotify]);

    const handleSaveAttachment = async (att: ParsedEmlAttachment) => {
      const ext = att.filename.includes(".")
        ? [att.filename.split(".").pop()!.toLowerCase()]
        : [];
      const target = await pickSaveFile(att.filename, ext, "Attachment");
      if (!target) return;
      try {
        await writeFileBytes(target, att.bytes);
        onNotify(`Saved attachment "${att.filename}".`);
      } catch (err) {
        onNotify(`Could not save attachment: ${String(err)}`);
      }
    };

    useImperativeHandle(
      ref,
      () => ({
        save: handleExportPdf,
        exportPdf: handleExportPdf,
        print: () => window.print(),
      }),
      [handleExportPdf]
    );

    const badgeLabel =
      parsed?.kind === "ics"
        ? "Calendar Invite (.ics)"
        : parsed?.kind === "vcf"
        ? "Contact Card (.vcf)"
        : parsed?.kind === "eml" && parsed.sourceFormat === "msg"
        ? "Outlook Email (.msg)"
        : "Email Message (.eml)";

    const safeEmailHtml = useMemo(() => {
      if (!parsed || parsed.kind !== "eml" || !parsed.htmlBody) return "";
      return sanitizeHtml(parsed.htmlBody);
    }, [parsed]);

    return (
      <div className="editor-shell">
        <div className="editor-subbar">
          <div className="subbar-group">
            <span className="tab-kind-pill outlook" style={{ height: 24, padding: "0 9px", fontSize: 11 }}>
              {badgeLabel}
            </span>
            {parsed?.kind === "eml" && parsed.htmlBody && parsed.textBody && (
              <>
                <div className="divider-v" />
                <button
                  className={`icon-btn ${emailMode === "html" ? "active" : ""}`}
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={() => setEmailMode("html")}
                >
                  Formatted
                </button>
                <button
                  className={`icon-btn ${emailMode === "text" ? "active" : ""}`}
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={() => setEmailMode("text")}
                >
                  Plain Text
                </button>
              </>
            )}
          </div>

          <div className="subbar-group">
            <button className="icon-btn" onClick={handleCopyText} title="Copy Plain Text">
              <Copy size={14} /> Copy
            </button>
            <button className="icon-btn" onClick={() => window.print()} title="Print (Ctrl+P)">
              <Printer size={14} /> Print
            </button>
            <button className="icon-btn primary" style={{ height: 28 }} onClick={handleExportPdf}>
              <FileOutput size={14} /> PDF
            </button>
          </div>
        </div>

        <div className="outlook-viewport">
          {!parsed ? (
            <div className="outlook-card" style={{ textAlign: "center", color: "var(--text-muted)" }}>
              Could not parse this file.
            </div>
          ) : parsed.kind === "eml" ? (
            <div className="outlook-card">
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12, paddingBottom: 14, borderBottom: "1px solid var(--border)" }}>
                <div className="outlook-hero-icon" style={{ background: "rgba(14, 165, 233, 0.14)", color: "#0284c7" }}>
                  <Mail size={20} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h2 style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3, color: "var(--text-primary)", userSelect: "text" }}>
                    {parsed.subject}
                  </h2>
                  <div className="outlook-meta-grid">
                    {parsed.from && (
                      <>
                        <span className="outlook-meta-label">From</span>
                        <span className="outlook-meta-val">{parsed.from}</span>
                      </>
                    )}
                    {parsed.to && (
                      <>
                        <span className="outlook-meta-label">To</span>
                        <span className="outlook-meta-val">{parsed.to}</span>
                      </>
                    )}
                    {parsed.cc && (
                      <>
                        <span className="outlook-meta-label">Cc</span>
                        <span className="outlook-meta-val">{parsed.cc}</span>
                      </>
                    )}
                    {parsed.date && (
                      <>
                        <span className="outlook-meta-label">Date</span>
                        <span className="outlook-meta-val">{parsed.date}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {parsed.attachments.length > 0 && (
                <div className="outlook-attachments">
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 5 }}>
                    <Paperclip size={13} /> {parsed.attachments.length} Attachment{parsed.attachments.length === 1 ? "" : "s"}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
                    {parsed.attachments.map((att, idx) => {
                      const canOpen = Boolean(onOpenAttachmentFile && detectDocKind(att.filename));
                      return (
                        <div key={`${att.filename}-${idx}`} className="outlook-att-chip">
                          <span style={{ fontWeight: 600, fontSize: 12, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={att.filename}>
                            {att.filename}
                          </span>
                          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{formatBytes(att.size)}</span>
                          {canOpen && (
                            <button
                              className="mini-icon-btn"
                              title={`Open ${att.filename} in SnappyPDF`}
                              onClick={() => onOpenAttachmentFile?.(att.filename, att.bytes)}
                            >
                              <FolderOpen size={13} />
                            </button>
                          )}
                          <button
                            className="mini-icon-btn"
                            title={`Save ${att.filename}`}
                            onClick={() => handleSaveAttachment(att)}
                          >
                            <Download size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="outlook-body">
                {emailMode === "html" && safeEmailHtml ? (
                  <div dangerouslySetInnerHTML={{ __html: safeEmailHtml }} />
                ) : (
                  <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13.5, lineHeight: 1.65, margin: 0 }}>
                    {parsed.textBody || "(Empty message body)"}
                  </pre>
                )}
              </div>
            </div>
          ) : parsed.kind === "ics" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 14, width: "100%", maxWidth: 780 }}>
              {parsed.events.length === 0 ? (
                <div className="outlook-card" style={{ textAlign: "center", color: "var(--text-muted)" }}>
                  No calendar events found in this .ics file.
                </div>
              ) : (
                parsed.events.map((ev, idx) => (
                  <div key={idx} className="outlook-card">
                    <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                      <div className="outlook-hero-icon" style={{ background: "rgba(37, 99, 235, 0.12)", color: "#2563eb" }}>
                        <Calendar size={20} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <h2 style={{ fontSize: 18, fontWeight: 700, color: "var(--text-primary)" }}>{ev.summary}</h2>
                          {ev.status && (
                            <span className="tab-kind-pill pdf" style={{ background: "rgba(22, 163, 74, 0.14)", color: "#15803d" }}>
                              {ev.status}
                            </span>
                          )}
                        </div>
                        <div className="outlook-meta-grid">
                          {ev.start && (
                            <>
                              <span className="outlook-meta-label">Start</span>
                              <span className="outlook-meta-val" style={{ fontWeight: 600 }}>{ev.start}</span>
                            </>
                          )}
                          {ev.end && (
                            <>
                              <span className="outlook-meta-label">End</span>
                              <span className="outlook-meta-val">{ev.end}</span>
                            </>
                          )}
                          {ev.location && (
                            <>
                              <span className="outlook-meta-label"><MapPin size={12} style={{ verticalAlign: "-1px" }} /> Location</span>
                              <span className="outlook-meta-val">{ev.location}</span>
                            </>
                          )}
                          {ev.organizer && (
                            <>
                              <span className="outlook-meta-label"><User size={12} style={{ verticalAlign: "-1px" }} /> Organizer</span>
                              <span className="outlook-meta-val">{ev.organizer}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {ev.attendees.length > 0 && (
                      <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)", marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
                          <Users size={13} /> Attendees ({ev.attendees.length})
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                          {ev.attendees.map((a, i) => (
                            <span key={i} className="outlook-att-chip" style={{ fontSize: 11.5 }}>
                              {a}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {ev.description && (
                      <div className="outlook-body" style={{ borderTop: "1px solid var(--border)", marginTop: 12, paddingTop: 12 }}>
                        <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13.5, lineHeight: 1.6, margin: 0 }}>
                          {ev.description}
                        </pre>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14, width: "100%", maxWidth: 680 }}>
              {parsed.contacts.length === 0 ? (
                <div className="outlook-card" style={{ textAlign: "center", color: "var(--text-muted)" }}>
                  No contacts found in this .vcf file.
                </div>
              ) : (
                parsed.contacts.map((c, idx) => (
                  <div key={idx} className="outlook-card">
                    <div style={{ display: "flex", alignItems: "center", gap: 14, paddingBottom: 14, borderBottom: "1px solid var(--border)" }}>
                      <div className="outlook-avatar">{getInitials(c.fullName)}</div>
                      <div>
                        <h2 style={{ fontSize: 19, fontWeight: 700, color: "var(--text-primary)" }}>{c.fullName}</h2>
                        {(c.title || c.organization) && (
                          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2 }}>
                            {[c.title, c.organization].filter(Boolean).join(" — ")}
                          </div>
                        )}
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
                      {c.phones.map((p, i) => (
                        <div key={`p-${i}`} className="outlook-contact-row">
                          <Phone size={14} color="#16a34a" />
                          <span className="outlook-meta-label">{p.label}</span>
                          <span className="outlook-meta-val" style={{ flex: 1 }}>{p.value}</span>
                        </div>
                      ))}
                      {c.emails.map((e, i) => (
                        <div key={`e-${i}`} className="outlook-contact-row">
                          <Mail size={14} color="#2563eb" />
                          <span className="outlook-meta-label">{e.label}</span>
                          <span className="outlook-meta-val" style={{ flex: 1 }}>{e.value}</span>
                        </div>
                      ))}
                      {c.addresses.map((a, i) => (
                        <div key={`a-${i}`} className="outlook-contact-row">
                          <MapPin size={14} color="#e11d48" />
                          <span className="outlook-meta-label">Address</span>
                          <span className="outlook-meta-val" style={{ flex: 1 }}>{a}</span>
                        </div>
                      ))}
                      {c.website && (
                        <div className="outlook-contact-row">
                          <Globe size={14} color="#7c3aed" />
                          <span className="outlook-meta-label">Website</span>
                          <span className="outlook-meta-val" style={{ flex: 1 }}>{c.website}</span>
                        </div>
                      )}
                      {c.note && (
                        <div style={{ marginTop: 6, padding: "8px 10px", borderRadius: 8, background: "var(--bg-subtle)", fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                          {c.note}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
);
