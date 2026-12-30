import React, { useEffect, useState } from "react";
import {
  BookmarkPlus,
  Check,
  FileSpreadsheet,
  FileText,
  Files,
  LayoutTemplate,
  Sparkles,
  Trash2,
  UserCheck,
  Wand2,
  X,
} from "lucide-react";
import { DocumentTab, SheetData } from "../types/document";
import {
  BUILTIN_TEMPLATES,
  BuiltInTemplateMeta,
  CustomSavedTemplate,
  OfficeAutoFillProfile,
  base64ToBytes,
  buildChecklistPdfBytes,
  buildExpenseLogSheets,
  buildFaxCoverHtml,
  buildInvoiceSheets,
  buildMemoHtml,
  deleteCustomTemplate,
  formatFullAddress,
  formatTodayLong,
  loadAutoFillProfile,
  loadCustomTemplates,
  saveAutoFillProfile,
} from "../utils/templatesAndAutofill";
import {
  AUTOCOMPLETE_WORD_FORMS,
  AutoCompleteWordFormId,
  buildAutoCompleteWordFormHtml,
} from "../utils/wordForms";

interface TemplatesAutoFillModalProps {
  initialTab?: "templates" | "autofill";
  activeTab: DocumentTab | null;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onOpenNewWordTab: (title: string, html: string) => void;
  onOpenNewExcelTab: (title: string, sheets: SheetData[]) => void;
  onOpenNewTextTab: (title: string, text: string) => void;
  onSaveCurrentAsTemplate?: (name: string) => Promise<CustomSavedTemplate[] | null>;
  onAutoFillActivePdf?: (profile: OfficeAutoFillProfile) => void;
  onInsertTextIntoActivePdf?: (text: string) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export const TemplatesAutoFillModal: React.FC<TemplatesAutoFillModalProps> = ({
  initialTab = "templates",
  activeTab,
  onOpenNewPdfTab,
  onOpenNewWordTab,
  onOpenNewExcelTab,
  onOpenNewTextTab,
  onSaveCurrentAsTemplate,
  onAutoFillActivePdf,
  onInsertTextIntoActivePdf,
  onNotify,
  onClose,
}) => {
  const [tab, setTab] = useState<"templates" | "autofill">(initialTab);
  const [profile, setProfile] = useState<OfficeAutoFillProfile>(() => loadAutoFillProfile());
  const [savedNotice, setSavedNotice] = useState(false);
  const [customTemplates, setCustomTemplates] = useState<CustomSavedTemplate[]>(() =>
    loadCustomTemplates()
  );
  const [newTplName, setNewTplName] = useState(() =>
    activeTab ? activeTab.title.replace(/\.[^.]+$/, "") : ""
  );
  const [savingTpl, setSavingTpl] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const savedTimerRef = React.useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  const updateProfile = <K extends keyof OfficeAutoFillProfile>(
    key: K,
    val: OfficeAutoFillProfile[K]
  ) => {
    setProfile((prev) => {
      const next = { ...prev, [key]: val };
      saveAutoFillProfile(next);
      return next;
    });
    setSavedNotice(true);
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => {
      savedTimerRef.current = null;
      setSavedNotice(false);
    }, 1200);
  };

  const handleOpenBuiltIn = async (tpl: BuiltInTemplateMeta) => {
    if (tpl.id === "fax-cover") {
      onOpenNewWordTab("Fax_Cover_Sheet.docx", buildFaxCoverHtml(profile));
    } else if (tpl.id === "memo") {
      onOpenNewWordTab("Company_Memo.docx", buildMemoHtml(profile));
    } else if (tpl.id === "invoice") {
      onOpenNewExcelTab("Invoice.xlsx", buildInvoiceSheets(profile));
    } else if (tpl.id === "expense-log") {
      onOpenNewExcelTab("Expense_Log.xlsx", buildExpenseLogSheets(profile));
    } else if (tpl.id === "checklist-pdf") {
      const bytes = await buildChecklistPdfBytes(profile);
      onOpenNewPdfTab("Office_Checklist.pdf", bytes);
    }
    onNotify(`Created new document from "${tpl.title}" template.`);
    onClose();
  };

  const handleOpenCustom = (tpl: CustomSavedTemplate) => {
    if (tpl.kind === "docx" && tpl.html !== undefined) {
      onOpenNewWordTab(`${tpl.name}.docx`, tpl.html);
    } else if (tpl.kind === "xlsx" && tpl.sheets) {
      onOpenNewExcelTab(`${tpl.name}.xlsx`, tpl.sheets);
    } else if (tpl.kind === "text" && tpl.text !== undefined) {
      onOpenNewTextTab(`${tpl.name}.md`, tpl.text);
    } else if (tpl.kind === "pdf" && tpl.pdfBase64) {
      onOpenNewPdfTab(`${tpl.name}.pdf`, base64ToBytes(tpl.pdfBase64));
    }
    onNotify(`Opened template "${tpl.name}".`);
    onClose();
  };

  const handleSaveActive = async () => {
    if (!onSaveCurrentAsTemplate || !newTplName.trim() || savingTpl) return;
    setSavingTpl(true);
    try {
      const updated = await onSaveCurrentAsTemplate(newTplName.trim());
      if (updated) {
        setCustomTemplates(updated);
        setNewTplName("");
      }
    } finally {
      setSavingTpl(false);
    }
  };

  const handleOpenWordForm = (id: AutoCompleteWordFormId, fileName: string, title: string) => {
    onOpenNewWordTab(fileName, buildAutoCompleteWordFormHtml(id, profile));
    onNotify(`Created "${title}" from auto-complete Word form.`);
    onClose();
  };

  const isPdfActive = activeTab?.kind === "pdf";
  const canSaveActive =
    activeTab &&
    (activeTab.kind === "pdf" ||
      activeTab.kind === "docx" ||
      activeTab.kind === "xlsx" ||
      activeTab.kind === "text");

  const quickStampFields = [
    { label: "Full Name", value: profile.fullName.trim() },
    { label: "Company", value: profile.company.trim() },
    { label: "Job Title", value: profile.jobTitle.trim() },
    { label: "Full Address", value: formatFullAddress(profile) },
    { label: "Phone", value: profile.phone.trim() },
    { label: "Fax", value: profile.fax.trim() },
    { label: "Email", value: profile.email.trim() },
    { label: "Initials", value: profile.initials.trim() },
    { label: "Today's Date", value: formatTodayLong() },
  ].filter((f) => Boolean(f.value));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card templates-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <LayoutTemplate size={18} color="var(--accent)" />
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}>
                Office Templates &amp; Auto-Fill Profile
              </h3>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Start recurring office docs in 1 click and auto-fill PDF forms locally
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="segmented-control">
          <button
            className={`seg-btn ${tab === "templates" ? "active" : ""}`}
            onClick={() => setTab("templates")}
          >
            <LayoutTemplate size={13} /> Office Templates ({BUILTIN_TEMPLATES.length + AUTOCOMPLETE_WORD_FORMS.length + customTemplates.length})
          </button>
          <button
            className={`seg-btn ${tab === "autofill" ? "active" : ""}`}
            onClick={() => setTab("autofill")}
          >
            <UserCheck size={13} /> Office Auto-Fill Profile
          </button>
        </div>

        {tab === "templates" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, overflowY: "auto", maxHeight: "62vh", paddingRight: 2 }}>
            {/* Built-In Templates Grid */}
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
              Ready-to-Use Office Templates
            </div>
            <div className="templates-grid">
              {BUILTIN_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  className="template-card"
                  onClick={() => handleOpenBuiltIn(tpl)}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                    <span
                      className="template-icon-pill"
                      style={{ background: `${tpl.accent}18`, color: tpl.accent }}
                    >
                      {tpl.kind === "xlsx" ? (
                        <FileSpreadsheet size={15} />
                      ) : tpl.kind === "pdf" ? (
                        <Files size={15} />
                      ) : (
                        <FileText size={15} />
                      )}
                    </span>
                    <span className={`tab-kind-pill ${tpl.kind}`}>{tpl.kind}</span>
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text-primary)", textAlign: "left" }}>
                    {tpl.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)", textAlign: "left", lineHeight: 1.4 }}>
                    {tpl.subtitle}
                  </div>
                </button>
              ))}
            </div>

            {/* Auto-Complete Word Forms (v1.4.0) */}
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
              Auto-Complete Word Forms ({AUTOCOMPLETE_WORD_FORMS.length})
            </div>
            <div className="templates-grid">
              {AUTOCOMPLETE_WORD_FORMS.map((wf) => (
                <button
                  key={wf.id}
                  className="template-card"
                  onClick={() => handleOpenWordForm(wf.id, wf.fileName, wf.title)}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                    <span
                      className="template-icon-pill"
                      style={{ background: "rgba(37, 99, 235, 0.12)", color: "#2563eb" }}
                    >
                      <FileText size={15} />
                    </span>
                    <span className="tab-kind-pill docx">docx</span>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)", textAlign: "left" }}>
                    {wf.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)", textAlign: "left", lineHeight: 1.4 }}>
                    {wf.subtitle}
                  </div>
                </button>
              ))}
            </div>

            {/* Save Current Document as Custom Template */}
            {canSaveActive && onSaveCurrentAsTemplate && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 7,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-primary)" }}>
                  Save &ldquo;{activeTab?.title}&rdquo; as a Reusable Template
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    type="text"
                    className="print-text-input"
                    style={{ flex: 1 }}
                    placeholder="Template name (e.g. Monthly Client Intake Form)..."
                    value={newTplName}
                    onChange={(e) => setNewTplName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSaveActive()}
                  />
                  <button
                    className="icon-btn primary"
                    disabled={!newTplName.trim() || savingTpl}
                    onClick={handleSaveActive}
                  >
                    <BookmarkPlus size={14} /> {savingTpl ? "Saving..." : "Save Template"}
                  </button>
                </div>
              </div>
            )}

            {/* User's Saved Custom Templates */}
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
              My Saved Templates ({customTemplates.length})
            </div>
            {customTemplates.length === 0 ? (
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 9,
                  border: "1px dashed var(--border-strong)",
                  background: "var(--bg-subtle)",
                  fontSize: 12,
                  color: "var(--text-muted)",
                  textAlign: "center",
                }}
              >
                Open any PDF, Word, Excel, or Note document and save it here to reuse as a one-click template anytime.
              </div>
            ) : (
              <div className="templates-grid">
                {customTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="template-card custom"
                    onClick={() => handleOpenCustom(tpl)}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                      <span className={`tab-kind-pill ${tpl.kind}`}>{tpl.kind}</span>
                      <button
                        className="mini-icon-btn danger"
                        title="Delete saved template"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCustomTemplates(deleteCustomTemplate(tpl.id));
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)", textAlign: "left" }}>
                      {tpl.name}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "left" }}>
                      Saved custom template
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* Office Auto-Fill Profile Tab */
          <div style={{ display: "flex", flexDirection: "column", gap: 12, overflowY: "auto", maxHeight: "62vh", paddingRight: 2 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 12,
                color: "var(--text-secondary)",
              }}
            >
              <span>
                Stored 100% locally on this PC. Auto-fills templates &amp; PDF forms in one click.
              </span>
              {savedNotice && (
                <span style={{ color: "#15803d", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Check size={13} /> Saved
                </span>
              )}
            </div>

            <div className="autofill-grid">
              <div className="print-field-group">
                <label className="print-label">Full Name</label>
                <input
                  className="print-text-input"
                  placeholder="Jane Smith"
                  value={profile.fullName}
                  onChange={(e) => updateProfile("fullName", e.target.value)}
                />
              </div>
              <div className="print-field-group">
                <label className="print-label">Job Title</label>
                <input
                  className="print-text-input"
                  placeholder="Office Manager"
                  value={profile.jobTitle}
                  onChange={(e) => updateProfile("jobTitle", e.target.value)}
                />
              </div>
              <div className="print-field-group">
                <label className="print-label">Company / Office Name</label>
                <input
                  className="print-text-input"
                  placeholder="Acme Office Solutions LLC"
                  value={profile.company}
                  onChange={(e) => updateProfile("company", e.target.value)}
                />
              </div>
              <div className="print-field-group">
                <label className="print-label">Initials</label>
                <input
                  className="print-text-input"
                  placeholder="JS"
                  value={profile.initials}
                  onChange={(e) => updateProfile("initials", e.target.value)}
                />
              </div>
              <div className="print-field-group" style={{ gridColumn: "1 / -1" }}>
                <label className="print-label">Street Address</label>
                <input
                  className="print-text-input"
                  placeholder="123 Main Street, Suite 200"
                  value={profile.address}
                  onChange={(e) => updateProfile("address", e.target.value)}
                />
              </div>
              <div className="print-field-group">
                <label className="print-label">City</label>
                <input
                  className="print-text-input"
                  placeholder="Phoenix"
                  value={profile.city}
                  onChange={(e) => updateProfile("city", e.target.value)}
                />
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <div className="print-field-group" style={{ flex: 1 }}>
                  <label className="print-label">State</label>
                  <input
                    className="print-text-input"
                    placeholder="AZ"
                    value={profile.state}
                    onChange={(e) => updateProfile("state", e.target.value)}
                  />
                </div>
                <div className="print-field-group" style={{ flex: 1 }}>
                  <label className="print-label">ZIP</label>
                  <input
                    className="print-text-input"
                    placeholder="85001"
                    value={profile.zip}
                    onChange={(e) => updateProfile("zip", e.target.value)}
                  />
                </div>
              </div>
              <div className="print-field-group">
                <label className="print-label">Phone</label>
                <input
                  className="print-text-input"
                  placeholder="(555) 123-4567"
                  value={profile.phone}
                  onChange={(e) => updateProfile("phone", e.target.value)}
                />
              </div>
              <div className="print-field-group">
                <label className="print-label">Fax</label>
                <input
                  className="print-text-input"
                  placeholder="(555) 123-4568"
                  value={profile.fax}
                  onChange={(e) => updateProfile("fax", e.target.value)}
                />
              </div>
              <div className="print-field-group">
                <label className="print-label">Email</label>
                <input
                  className="print-text-input"
                  placeholder="office@company.com"
                  value={profile.email}
                  onChange={(e) => updateProfile("email", e.target.value)}
                />
              </div>
              <div className="print-field-group">
                <label className="print-label">Website</label>
                <input
                  className="print-text-input"
                  placeholder="www.company.com"
                  value={profile.website}
                  onChange={(e) => updateProfile("website", e.target.value)}
                />
              </div>
            </div>

            {/* 1-Click PDF Actions when a PDF is open */}
            {isPdfActive && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <Sparkles size={13} color="var(--accent)" /> Quick Fill into &ldquo;{activeTab?.title}&rdquo;
                  </span>
                  {onAutoFillActivePdf && (
                    <button
                      className="icon-btn primary"
                      style={{ height: 28, fontSize: 12 }}
                      onClick={() => {
                        onAutoFillActivePdf(profile);
                        onClose();
                      }}
                    >
                      <Wand2 size={13} /> Auto-Fill PDF Form Fields
                    </button>
                  )}
                </div>

                {onInsertTextIntoActivePdf && quickStampFields.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {quickStampFields.map((f) => (
                      <button
                        key={f.label}
                        className="icon-btn"
                        style={{ height: 26, fontSize: 11.5 }}
                        title={`Insert "${f.value}" as a draggable text box onto the current PDF page`}
                        onClick={() => {
                          onInsertTextIntoActivePdf(f.value);
                          onClose();
                        }}
                      >
                        + {f.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
          <button className="icon-btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
