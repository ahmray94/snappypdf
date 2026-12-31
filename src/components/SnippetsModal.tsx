import React, { useEffect, useMemo, useState } from "react";
import {
  BookMarked,
  Check,
  Copy,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  SNIPPET_CATEGORIES,
  SNIPPET_TOKENS,
  SnippetCategory,
  TextSnippet,
  deleteSnippet,
  expandSnippetTokens,
  loadSnippets,
  resetDefaultSnippets,
  upsertSnippet,
} from "../utils/snippetsVault";

interface SnippetsModalProps {
  /** Optional insert handler (Word inserts HTML, PDF drops a text box). */
  onInsertSnippet?: (text: string, snippet: TextSnippet) => void;
  insertLabel?: string;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export const SnippetsModal: React.FC<SnippetsModalProps> = ({
  onInsertSnippet,
  insertLabel = "Insert",
  onNotify,
  onClose,
}) => {
  const [snippets, setSnippets] = useState<TextSnippet[]>(() => loadSnippets());
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"all" | SnippetCategory>("all");
  const [autoExpand, setAutoExpand] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create / Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftCategory, setDraftCategory] = useState<SnippetCategory>("custom");
  const [draftShortcut, setDraftShortcut] = useState("");
  const [draftBody, setDraftBody] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (showEditor) {
          setShowEditor(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showEditor, onClose]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snippets.filter((s) => {
      if (category !== "all" && s.category !== category) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.body.toLowerCase().includes(q) ||
        (s.shortcut || "").toLowerCase().includes(q)
      );
    });
  }, [snippets, search, category]);

  const startNew = () => {
    setEditingId(null);
    setDraftTitle("");
    setDraftCategory(category === "all" ? "custom" : category);
    setDraftShortcut("");
    setDraftBody("");
    setShowEditor(true);
  };

  const startEdit = (s: TextSnippet) => {
    setEditingId(s.id);
    setDraftTitle(s.title);
    setDraftCategory(s.category);
    setDraftShortcut(s.shortcut || "");
    setDraftBody(s.body);
    setShowEditor(true);
  };

  const handleSaveDraft = () => {
    if (!draftTitle.trim() || !draftBody.trim()) {
      onNotify("Enter both a title and body text for your snippet.");
      return;
    }
    const updated = upsertSnippet({
      id: editingId || undefined,
      title: draftTitle,
      category: draftCategory,
      shortcut: draftShortcut,
      body: draftBody,
    });
    setSnippets(updated);
    setShowEditor(false);
    setEditingId(null);
    onNotify(editingId ? "Snippet updated." : "Saved new snippet to your vault!");
  };

  const handleDelete = (id: string, title: string) => {
    const updated = deleteSnippet(id);
    setSnippets(updated);
    onNotify(`Deleted "${title}".`);
  };

  const handleReset = () => {
    const defaults = resetDefaultSnippets();
    setSnippets(defaults);
    onNotify("Restored default office snippets.");
  };

  const getResolvedText = (body: string) =>
    autoExpand ? expandSnippetTokens(body) : body;

  const handleCopy = async (s: TextSnippet) => {
    const text = getResolvedText(s.body);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(s.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === s.id ? null : cur)), 1400);
      onNotify(`Copied "${s.title}" to clipboard.`);
    } catch {
      onNotify("Clipboard unavailable.");
    }
  };

  const handleInsert = (s: TextSnippet) => {
    const text = getResolvedText(s.body);
    onInsertSnippet?.(text, s);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card snippets-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <BookMarked size={18} color="var(--accent)" />
            <div>
              <h3 style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.2 }}>
                Clauses &amp; Snippets Vault
              </h3>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Reusable disclaimers, billing terms, signatures &amp; notes — stored 100% locally
              </div>
            </div>
          </div>
          <button className="mini-icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        {/* Search & Filter Row */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: 1, minWidth: 180 }}>
            <Search
              size={14}
              style={{
                position: "absolute",
                left: 9,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--text-muted)",
              }}
            />
            <input
              autoFocus={!showEditor}
              type="text"
              placeholder="Search snippets or /shortcut..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="form-input"
              style={{ paddingLeft: 30, width: "100%", height: 32, fontSize: 12.5, userSelect: "text" }}
            />
          </div>
          <button className="icon-btn primary" style={{ height: 32 }} onClick={startNew}>
            <Plus size={14} /> New Snippet
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            <button
              className={`pill-btn ${category === "all" ? "active" : ""}`}
              onClick={() => setCategory("all")}
            >
              All ({snippets.length})
            </button>
            {SNIPPET_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                className={`pill-btn ${category === cat.id ? "active" : ""}`}
                onClick={() => setCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--text-secondary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoExpand}
              onChange={(e) => setAutoExpand(e.target.checked)}
            />
            Auto-fill profile tokens
          </label>
        </div>

        {/* Inline Create / Edit Panel */}
        {showEditor && (
          <div className="snippet-editor-card">
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                type="text"
                placeholder="Snippet title (e.g. Warranty Disclaimer)"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="form-input"
                style={{ flex: 2, minWidth: 180, height: 32, fontSize: 12.5, userSelect: "text" }}
              />
              <select
                value={draftCategory}
                onChange={(e) => setDraftCategory(e.target.value as SnippetCategory)}
                className="form-input"
                style={{ width: 110, height: 32, fontSize: 12.5 }}
              >
                {SNIPPET_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="/tag"
                value={draftShortcut}
                onChange={(e) => setDraftShortcut(e.target.value)}
                className="form-input"
                style={{ width: 88, height: 32, fontSize: 12.5, userSelect: "text" }}
                title="Optional quick shortcut tag"
              />
            </div>

            <textarea
              rows={4}
              placeholder="Write reusable text here..."
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              className="form-input"
              style={{ width: "100%", fontSize: 12.5, lineHeight: 1.45, resize: "vertical", userSelect: "text" }}
            />

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Insert token:</span>
                {SNIPPET_TOKENS.map((t) => (
                  <button
                    key={t.token}
                    type="button"
                    className="snippet-token-chip"
                    onClick={() => setDraftBody((b) => (b ? `${b} ${t.token}` : t.token))}
                    title={t.label}
                  >
                    {t.token}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="icon-btn" style={{ height: 30 }} onClick={() => setShowEditor(false)}>
                  Cancel
                </button>
                <button className="icon-btn primary" style={{ height: 30 }} onClick={handleSaveDraft}>
                  Save Snippet
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Snippet List */}
        <div className="snippets-list">
          {filtered.length === 0 ? (
            <div style={{ padding: 28, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
              No snippets match your search.
            </div>
          ) : (
            filtered.map((s) => {
              const preview = getResolvedText(s.body);
              return (
                <div key={s.id} className="snippet-card">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <strong style={{ fontSize: 13, color: "var(--text-primary)" }}>{s.title}</strong>
                      <span className="snippet-cat-badge">{s.category}</span>
                      {s.shortcut && <span className="snippet-shortcut-badge">{s.shortcut}</span>}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                      {onInsertSnippet && (
                        <button
                          className="icon-btn primary"
                          style={{ height: 26, fontSize: 11.5, padding: "0 9px" }}
                          onClick={() => handleInsert(s)}
                        >
                          {insertLabel}
                        </button>
                      )}
                      <button
                        className="icon-btn"
                        style={{ height: 26, fontSize: 11.5, padding: "0 8px" }}
                        onClick={() => handleCopy(s)}
                        title="Copy to clipboard"
                      >
                        {copiedId === s.id ? <Check size={12} color="#16a34a" /> : <Copy size={12} />}
                        {copiedId === s.id ? "Copied" : "Copy"}
                      </button>
                      <button
                        className="mini-icon-btn"
                        onClick={() => startEdit(s)}
                        title="Edit snippet"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        className="mini-icon-btn danger"
                        onClick={() => handleDelete(s.id, s.title)}
                        title="Delete snippet"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="snippet-body-preview">{preview}</div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 4, borderTop: "1px solid var(--border)" }}>
          <button className="icon-btn" style={{ height: 28, fontSize: 11.5 }} onClick={handleReset}>
            <RotateCcw size={12} /> Restore Defaults
          </button>
          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
            Tip: Tokens like <code>{"{{Company}}"}</code> fill from Templates &amp; Auto-Fill profile
          </span>
        </div>
      </div>
    </div>
  );
};
