import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckSquare,
  Clock,
  Columns2,
  FileCode2,
  FileDiff,
  FileSpreadsheet,
  FileText,
  Files,
  FolderCog,
  HelpCircle,
  Image as ImageIcon,
  Keyboard,
  Layers,
  LayoutTemplate,
  Lock,
  Magnet,
  Palette,
  PenTool,
  Presentation,
  Printer,
  RefreshCw,
  ScanLine,
  ScanText,
  Search,
  Sparkles,
  SquareX,
  Stamp,
  X,
} from "lucide-react";
import {
  HELP_CARDS,
  HELP_CATEGORIES,
  HELP_GUIDE_VERSION,
  HELP_SHORTCUT_GROUPS,
  HelpCategoryId,
  HelpFeatureCard,
} from "../utils/helpGuideData";

interface HelpGuideModalProps {
  onClose: () => void;
  onOpenAppearance?: () => void;
  onOpenScan?: () => void;
  onOpenBatch?: () => void;
  onOpenCompare?: () => void;
  onOpenTemplates?: () => void;
}

function renderCardIcon(name: HelpFeatureCard["iconName"], color: string) {
  const props = { size: 17, color };
  switch (name) {
    case "files":
      return <Files {...props} />;
    case "folder":
      return <FolderCog {...props} />;
    case "printer":
      return <Printer {...props} />;
    case "layers":
      return <Layers {...props} />;
    case "stamp":
      return <Stamp {...props} />;
    case "pen":
      return <PenTool {...props} />;
    case "lock":
      return <Lock {...props} />;
    case "scan":
      return <ScanLine {...props} />;
    case "convert":
      return <ScanText {...props} />;
    case "word":
      return <FileText {...props} />;
    case "excel":
      return <FileSpreadsheet {...props} />;
    case "pptx":
      return <Presentation {...props} />;
    case "tiff":
      return <ImageIcon {...props} />;
    case "notes":
      return <FileCode2 {...props} />;
    case "split":
      return <Columns2 {...props} />;
    case "palette":
      return <Palette {...props} />;
    case "refresh":
      return <RefreshCw {...props} />;
    case "keyboard":
      return <Keyboard {...props} />;
    case "compare":
      return <FileDiff {...props} />;
    case "templates":
      return <LayoutTemplate {...props} />;
  }
}

export const HelpGuideModal: React.FC<HelpGuideModalProps> = ({
  onClose,
  onOpenAppearance,
  onOpenScan,
  onOpenBatch,
  onOpenCompare,
  onOpenTemplates,
}) => {
  const [activeCategory, setActiveCategory] = useState<HelpCategoryId>("merge");
  const [search, setSearch] = useState("");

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

  const query = search.trim().toLowerCase();

  const visibleCards = useMemo(() => {
    if (!query) {
      return HELP_CARDS.filter((c) => c.category === activeCategory);
    }
    return HELP_CARDS.filter((c) => {
      const hay = [
        c.title,
        c.summary,
        c.tip || "",
        ...(c.flowSteps || []),
        ...(c.bullets || []).flatMap((b) => [b.label, b.detail, b.shortcut || ""]),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(query);
    });
  }, [activeCategory, query]);

  const filteredShortcuts = useMemo(() => {
    if (!query) return HELP_SHORTCUT_GROUPS;
    return HELP_SHORTCUT_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (it) =>
          it.keys.toLowerCase().includes(query) ||
          it.desc.toLowerCase().includes(query)
      ),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  const currentCatMeta =
    HELP_CATEGORIES.find((c) => c.id === activeCategory) || HELP_CATEGORIES[0];

  const showShortcutsSection =
    (!query && activeCategory === "workspace") ||
    (Boolean(query) && filteredShortcuts.length > 0);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card help-guide-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="help-guide-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="help-guide-badge-icon">
              <HelpCircle size={18} />
            </div>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h3 style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}>
                  SnappyPDF Visual Guide
                </h3>
                <span className="help-version-pill">v{HELP_GUIDE_VERSION}</span>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 1 }}>
                Simple step-by-step instructions for every tool in SnappyPDF
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div className="help-search-box">
              <Search size={14} color="var(--text-muted)" />
              <input
                type="text"
                placeholder="Search features (e.g. merge, print, stamp, scan)..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  className="mini-icon-btn"
                  style={{ width: 18, height: 18 }}
                  onClick={() => setSearch("")}
                  title="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <button className="mini-icon-btn" onClick={onClose} title="Close (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body: Left visual category nav + Right visual cards */}
        <div className="help-guide-body">
          <nav className="help-guide-nav">
            {HELP_CATEGORIES.map((cat) => {
              const active = !query && activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  className={`help-nav-btn ${active ? "active" : ""}`}
                  onClick={() => {
                    setSearch("");
                    setActiveCategory(cat.id);
                  }}
                >
                  <span className="help-nav-title">{cat.shortLabel}</span>
                  <span className="help-nav-count">
                    {HELP_CARDS.filter((c) => c.category === cat.id).length}
                  </span>
                </button>
              );
            })}

            <div style={{ flex: 1 }} />

            <div className="help-quick-legend">
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-muted)", marginBottom: 6 }}>
                Quick Stamp Icons
              </div>
              <div className="help-legend-row">
                <CheckSquare size={14} color="#15803d" />
                <span>Finished item</span>
              </div>
              <div className="help-legend-row">
                <SquareX size={14} color="#dc2626" />
                <span>Not finished</span>
              </div>
              <div className="help-legend-row">
                <Clock size={14} color="#d97706" />
                <span>In Progress</span>
              </div>
              <div className="help-legend-row">
                <Magnet size={14} color="var(--accent)" />
                <span>Snap to lines</span>
              </div>
            </div>
          </nav>

          <div className="help-guide-content">
            {!query ? (
              <div className="help-section-banner">
                <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <BookOpen size={15} color="var(--accent)" />
                  <span style={{ fontSize: 14, fontWeight: 700 }}>{currentCatMeta.label}</span>
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
                  {currentCatMeta.description}
                </div>
              </div>
            ) : (
              <div className="help-section-banner">
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                  Search results for &ldquo;{search}&rdquo; ({visibleCards.length} topic
                  {visibleCards.length === 1 ? "" : "s"})
                </div>
              </div>
            )}

            {visibleCards.length === 0 && !showShortcutsSection && (
              <div
                style={{
                  padding: 32,
                  textAlign: "center",
                  color: "var(--text-muted)",
                  fontSize: 13,
                }}
              >
                No matching guide topics found. Try searching &ldquo;merge&rdquo;, &ldquo;print&rdquo;, &ldquo;stamp&rdquo;, &ldquo;scan&rdquo;, or &ldquo;excel&rdquo;.
              </div>
            )}

            <div className="help-cards-stack">
              {visibleCards.map((card) => (
                <div key={card.id} className="help-card">
                  <div className="help-card-top">
                    <div
                      className="help-card-icon"
                      style={{
                        background: `${card.accent}18`,
                        borderColor: `${card.accent}35`,
                      }}
                    >
                      {renderCardIcon(card.iconName, card.accent)}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                        <span className="help-card-title">{card.title}</span>
                        {card.badge && (
                          <span
                            className="help-card-badge"
                            style={{
                              background: `${card.accent}1a`,
                              color: card.accent,
                            }}
                          >
                            {card.badge}
                          </span>
                        )}
                      </div>
                      <p className="help-card-summary">{card.summary}</p>
                    </div>
                  </div>

                  {/* Visual Step-by-Step Flow Diagram */}
                  {card.flowSteps && card.flowSteps.length > 0 && (
                    <div className="help-flow-strip">
                      {card.flowSteps.map((step, idx) => (
                        <React.Fragment key={idx}>
                          <div className="help-flow-step">
                            <span
                              className="help-flow-num"
                              style={{ background: card.accent }}
                            >
                              {idx + 1}
                            </span>
                            <span>{step}</span>
                          </div>
                          {idx < card.flowSteps!.length - 1 && (
                            <ArrowRight size={13} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  )}

                  {/* Clean Feature Bullets */}
                  {card.bullets && card.bullets.length > 0 && (
                    <div className="help-bullets-grid">
                      {card.bullets.map((b, i) => (
                        <div key={i} className="help-bullet-item">
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                            <span className="help-bullet-label">{b.label}</span>
                            {b.shortcut && <span className="kbd-chip">{b.shortcut}</span>}
                          </div>
                          <div className="help-bullet-detail">{b.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Tip + Optional Quick Launch Action */}
                  {(card.tip ||
                    (card.id === "explorer-right-click" && onOpenAppearance) ||
                    (card.id === "appearance-studio" && onOpenAppearance) ||
                    (card.id === "direct-scanner" && onOpenScan) ||
                    (card.id === "batch-combine" && onOpenBatch) ||
                    (card.id === "visual-pdf-compare" && onOpenCompare) ||
                    (card.id === "office-templates-autofill" && onOpenTemplates)) && (
                    <div className="help-card-footer">
                      {card.tip ? (
                        <div className="help-tip-line">
                          <Sparkles size={13} color={card.accent} style={{ flexShrink: 0 }} />
                          <span>{card.tip}</span>
                        </div>
                      ) : (
                        <div />
                      )}

                      {(card.id === "explorer-right-click" || card.id === "appearance-studio") &&
                        onOpenAppearance && (
                          <button
                            className="icon-btn"
                            style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                            onClick={() => {
                              onClose();
                              onOpenAppearance();
                            }}
                          >
                            <Palette size={12} /> Open Settings
                          </button>
                        )}
                      {card.id === "direct-scanner" && onOpenScan && (
                        <button
                          className="icon-btn"
                          style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                          onClick={() => {
                            onClose();
                            onOpenScan();
                          }}
                        >
                          <ScanLine size={12} /> Open Scanner
                        </button>
                      )}
                      {card.id === "batch-combine" && onOpenBatch && (
                        <button
                          className="icon-btn"
                          style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                          onClick={() => {
                            onClose();
                            onOpenBatch();
                          }}
                        >
                          <Layers size={12} /> Open Batch
                        </button>
                      )}
                      {card.id === "visual-pdf-compare" && onOpenCompare && (
                        <button
                          className="icon-btn"
                          style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                          onClick={() => {
                            onClose();
                            onOpenCompare();
                          }}
                        >
                          <FileDiff size={12} /> Open Compare
                        </button>
                      )}
                      {card.id === "office-templates-autofill" && onOpenTemplates && (
                        <button
                          className="icon-btn"
                          style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                          onClick={() => {
                            onClose();
                            onOpenTemplates();
                          }}
                        >
                          <LayoutTemplate size={12} /> Open Templates
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {/* Keyboard Shortcuts Cheat Sheet */}
              {showShortcutsSection && (
                <div className="help-card">
                  <div className="help-card-top">
                    <div
                      className="help-card-icon"
                      style={{
                        background: "rgba(37, 99, 235, 0.12)",
                        borderColor: "rgba(37, 99, 235, 0.28)",
                      }}
                    >
                      <Keyboard size={17} color="#2563eb" />
                    </div>
                    <div>
                      <span className="help-card-title">Keyboard Shortcuts Cheat Sheet</span>
                      <p className="help-card-summary">
                        Speed through daily PDF, Word, Excel, and PowerPoint work.
                      </p>
                    </div>
                  </div>
                  <div className="help-shortcuts-cols">
                    {filteredShortcuts.map((grp) => (
                      <div key={grp.group} className="help-shortcut-group">
                        <div className="help-shortcut-group-title">{grp.group}</div>
                        {grp.items.map((it, idx) => (
                          <div key={idx} className="help-shortcut-row">
                            <span style={{ fontSize: 12, color: "var(--text-primary)" }}>
                              {it.desc}
                            </span>
                            <span className="kbd-chip">{it.keys}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: 6,
            borderTop: "1px solid var(--border)",
            fontSize: 12,
            color: "var(--text-muted)",
          }}
        >
          <span>Press F1 anytime to open this guide • Press Ctrl+K for Quick Command Bar</span>
          <button className="icon-btn primary" onClick={onClose}>
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
