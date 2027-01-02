import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookMarked,
  Columns2,
  FileCode2,
  FileDiff,
  FileOutput,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  FolderSearch,
  HelpCircle,
  Info,
  Layers,
  LayoutTemplate,
  Mail,
  Maximize2,
  Moon,
  Package,
  Palette,
  Printer,
  RefreshCw,
  Save,
  ScanLine,
  Search,
  Sparkles,
  Sun,
  UserCheck,
} from "lucide-react";
import { DocumentTab, RecentFile } from "../types/document";
import {
  AppearanceConfig,
  PALETTE_PRESETS,
  SURFACE_STYLES,
  resolveThemeMode,
} from "../utils/themeEngine";

export interface CommandItem {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteModalProps {
  tabs: DocumentTab[];
  recentFiles: RecentFile[];
  hasActiveTab: boolean;
  splitActive: boolean;
  zenMode: boolean;
  appearance: AppearanceConfig;
  onSelectTab: (tabId: string) => void;
  onOpenRecent: (file: RecentFile) => void;
  onBrowseOpen: () => void;
  onOpenScan: () => void;
  onOpenBatch: () => void;
  onOpenFolderSearch: () => void;
  onOpenOfficePack: () => void;
  onNewPdf: () => void;
  onNewWord: () => void;
  onNewExcel: () => void;
  onNewText: () => void;
  onSave: () => void;
  onExportPdf: () => void;
  onPrint: () => void;
  onToggleSplit: () => void;
  onToggleZen: () => void;
  onOpenAppearance: () => void;
  onOpenHelp: () => void;
  onOpenAbout: () => void;
  onOpenCompare: () => void;
  onOpenTemplates: () => void;
  onOpenAutoFill: () => void;
  onOpenMailMerge: () => void;
  onOpenSnippets: () => void;
  onOpenPrintQueue: () => void;
  onNewPresentation: () => void;
  onUpdateAppearance: (next: AppearanceConfig) => void;
  onCheckUpdates: () => void;
  onClose: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  tabs,
  recentFiles,
  hasActiveTab,
  splitActive,
  zenMode,
  appearance,
  onSelectTab,
  onOpenRecent,
  onBrowseOpen,
  onOpenScan,
  onOpenBatch,
  onOpenFolderSearch,
  onOpenOfficePack,
  onNewPdf,
  onNewWord,
  onNewExcel,
  onNewText,
  onSave,
  onExportPdf,
  onPrint,
  onToggleSplit,
  onToggleZen,
  onOpenAppearance,
  onOpenHelp,
  onOpenAbout,
  onOpenCompare,
  onOpenTemplates,
  onOpenAutoFill,
  onOpenMailMerge,
  onOpenSnippets,
  onOpenPrintQueue,
  onNewPresentation,
  onUpdateAppearance,
  onCheckUpdates,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const allItems = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [];

    // Open tabs
    tabs.forEach((t) => {
      list.push({
        id: `tab-${t.id}`,
        group: "Open Tabs",
        label: t.title,
        subtitle: t.path || `${t.kind.toUpperCase()} document`,
        icon: <span className={`tab-kind-pill ${t.kind}`}>{t.kind}</span>,
        run: () => onSelectTab(t.id),
      });
    });

    // Core actions
    list.push(
      {
        id: "act-open",
        group: "Actions",
        label: "Open File...",
        shortcut: "Ctrl+O",
        icon: <FolderOpen size={15} />,
        run: onBrowseOpen,
      },
      {
        id: "act-scan",
        group: "Actions",
        label: "Scan Document to Searchable PDF (WIA)",
        subtitle: "Flatbed or multi-page ADF feeder + OCR",
        icon: <ScanLine size={15} color="var(--accent)" />,
        run: onOpenScan,
      },
      {
        id: "act-batch",
        group: "Actions",
        label: "Batch Convert & Combine Folder to PDF",
        icon: <Layers size={15} />,
        run: onOpenBatch,
      },
      {
        id: "act-folder-search",
        group: "Actions",
        label: "Search Across Folder (Filing Cabinet)...",
        subtitle: "Find text offline across PDF, Word, Excel, PPTX, Outlook & Text",
        shortcut: "Ctrl+Shift+F",
        icon: <FolderSearch size={15} color="#0891b2" />,
        run: onOpenFolderSearch,
      },
      {
        id: "act-office-pack",
        group: "Workspace",
        label: "Office Pack — Export / Import Team Setup (.snappypack)...",
        subtitle: "Clone stamps, snippets, templates, theme & profile to another PC",
        icon: <Package size={15} color="var(--accent)" />,
        run: onOpenOfficePack,
      },
      {
        id: "act-new-pdf",
        group: "Create New",
        label: "New Blank PDF",
        icon: <FilePlus2 size={15} color="#e11d48" />,
        run: onNewPdf,
      },
      {
        id: "act-new-word",
        group: "Create New",
        label: "New Word Document (.docx)",
        icon: <FileText size={15} color="#2563eb" />,
        run: onNewWord,
      },
      {
        id: "act-new-excel",
        group: "Create New",
        label: "New Spreadsheet (.xlsx)",
        icon: <FileSpreadsheet size={15} color="#16a34a" />,
        run: onNewExcel,
      },
      {
        id: "act-new-note",
        group: "Create New",
        label: "New Note / Markdown (.md)",
        icon: <FileCode2 size={15} color="#0d9488" />,
        run: onNewText,
      },
      {
        id: "act-new-pptx",
        group: "Create New",
        label: "New Presentation (.pptx)",
        subtitle: "Editable starter slide deck with title & bullet slides",
        icon: <Layers size={15} color="#ea580c" />,
        run: onNewPresentation,
      },
      {
        id: "act-print-queue",
        group: "Actions",
        label: "Multi-File Print Queue & Booklet Printing...",
        subtitle: "Batch print mixed PDF, Word, Excel, PowerPoint & Images",
        icon: <Printer size={15} color="#059669" />,
        run: onOpenPrintQueue,
      }
    );

    if (hasActiveTab) {
      list.push(
        {
          id: "act-save",
          group: "Document",
          label: "Save Current Document",
          shortcut: "Ctrl+S",
          icon: <Save size={15} />,
          run: onSave,
        },
        {
          id: "act-pdf",
          group: "Document",
          label: "Convert / Save As PDF",
          icon: <FileOutput size={15} />,
          run: onExportPdf,
        },
        {
          id: "act-print",
          group: "Document",
          label: "Print Document",
          shortcut: "Ctrl+P",
          icon: <Printer size={15} />,
          run: onPrint,
        },
        {
          id: "act-split",
          group: "Workspace",
          label: splitActive ? "Close Side-by-Side Split View" : "Open Side-by-Side Split View",
          icon: <Columns2 size={15} />,
          run: onToggleSplit,
        }
      );
    }

    list.push(
      {
        id: "act-zen",
        group: "Workspace",
        label: zenMode ? "Exit Zen Focus Mode" : "Enter Zen Focus Mode",
        shortcut: "Ctrl+\\",
        icon: <Maximize2 size={15} />,
        run: onToggleZen,
      },
      {
        id: "act-help",
        group: "Workspace",
        label: "Open Visual Help & Feature Guide",
        subtitle: "Step-by-step instructions & keyboard shortcuts",
        shortcut: "F1",
        icon: <HelpCircle size={15} color="var(--accent)" />,
        run: onOpenHelp,
      },
      {
        id: "act-about",
        group: "Workspace",
        label: "About SnappyPDF, Licenses & Diagnostics",
        subtitle: "Copy privacy-safe diagnostics, MIT licenses & offline update toggle",
        icon: <Info size={15} color="var(--accent)" />,
        run: onOpenAbout,
      },
      {
        id: "act-compare",
        group: "Actions",
        label: "Visual PDF Compare — Spot the Changes...",
        subtitle: "Compare two PDFs side-by-side & Red/Blue pixel overlay",
        icon: <FileDiff size={15} color="#db2777" />,
        run: onOpenCompare,
      },
      {
        id: "act-templates",
        group: "Create New",
        label: "Office Templates (Fax Cover, Invoice, Checklist, Memo...)",
        subtitle: "Built-in & saved custom office templates",
        icon: <LayoutTemplate size={15} color="#4f46e5" />,
        run: onOpenTemplates,
      },
      {
        id: "act-autofill",
        group: "Actions",
        label: "Office Auto-Fill Profile & Quick PDF Form Fill...",
        subtitle: "Store your office details locally to auto-fill forms in 1 click",
        icon: <UserCheck size={15} color="#16a34a" />,
        run: onOpenAutoFill,
      },
      {
        id: "act-mail-merge",
        group: "Actions",
        label: "Mail Merge Studio (Excel/CSV → PDFs & Word)...",
        subtitle: "Merge spreadsheets into personalized letters, invoices & certificates",
        icon: <Mail size={15} color="#0284c7" />,
        run: onOpenMailMerge,
      },
      {
        id: "act-snippets",
        group: "Actions",
        label: "Clauses & Snippets Vault...",
        subtitle: "Manage reusable disclaimers, billing terms & contact signatures",
        icon: <BookMarked size={15} color="var(--accent)" />,
        run: onOpenSnippets,
      },
      {
        id: "act-appearance",
        group: "Appearance",
        label: "Open Appearance & Palette Studio...",
        subtitle: "4 styles, 8 palettes, custom accent, desk backdrops",
        icon: <Palette size={15} color="var(--accent)" />,
        run: onOpenAppearance,
      },
      {
        id: "act-toggle-mode",
        group: "Appearance",
        label: resolveThemeMode(appearance.mode) === "light" ? "Switch to Dark Mode" : "Switch to Light Mode",
        icon: resolveThemeMode(appearance.mode) === "light" ? <Moon size={15} /> : <Sun size={15} />,
        run: () =>
          onUpdateAppearance({
            ...appearance,
            mode: resolveThemeMode(appearance.mode) === "light" ? "dark" : "light",
          }),
      }
    );

    SURFACE_STYLES.forEach((s) => {
      list.push({
        id: `surf-${s.id}`,
        group: "Workspace Style",
        label: `Style: ${s.name}`,
        subtitle: s.description,
        icon: <Sparkles size={14} />,
        run: () => onUpdateAppearance({ ...appearance, surface: s.id }),
      });
    });

    PALETTE_PRESETS.forEach((p) => {
      list.push({
        id: `pal-${p.id}`,
        group: "Color Palettes",
        label: `Palette: ${p.name}`,
        subtitle: p.tagline,
        icon: <span className="palette-dot" style={{ background: p.swatch }} />,
        run: () => onUpdateAppearance({ ...appearance, paletteId: p.id }),
      });
    });

    recentFiles.slice(0, 6).forEach((f) => {
      list.push({
        id: `rec-${f.path}`,
        group: "Recent Files",
        label: f.name,
        subtitle: f.path,
        icon: <span className={`tab-kind-pill ${f.kind}`}>{f.kind}</span>,
        run: () => onOpenRecent(f),
      });
    });

    list.push({
      id: "act-update",
      group: "App",
      label: "Check for SnappyPDF Updates",
      icon: <RefreshCw size={15} />,
      run: onCheckUpdates,
    });

    return list;
  }, [
    tabs,
    recentFiles,
    hasActiveTab,
    splitActive,
    zenMode,
    appearance,
    onSelectTab,
    onOpenRecent,
    onBrowseOpen,
    onOpenScan,
    onOpenBatch,
    onOpenFolderSearch,
    onOpenOfficePack,
    onNewPdf,
    onNewWord,
    onNewExcel,
    onNewText,
    onSave,
    onExportPdf,
    onPrint,
    onToggleSplit,
    onToggleZen,
    onOpenAppearance,
    onUpdateAppearance,
    onCheckUpdates,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 18);
    const terms = q.split(/\s+/);
    return allItems.filter((item) => {
      const hay = `${item.label} ${item.subtitle || ""} ${item.group}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(".cmd-item.selected") as HTMLElement | null;
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

  const executeItem = (item?: CommandItem) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div className="modal-backdrop cmd-backdrop" onClick={onClose}>
      <div className="cmd-palette-card" onClick={(e) => e.stopPropagation()}>
        <div className="cmd-input-row">
          <Search size={16} color="var(--text-muted)" />
          <input
            autoFocus
            className="cmd-input"
            placeholder="Jump to tab, run an action, or switch palette..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                executeItem(filtered[selectedIdx]);
              }
            }}
          />
          <kbd className="kbd-chip">Esc</kbd>
        </div>

        <div ref={listRef} className="cmd-list">
          {filtered.length === 0 ? (
            <div style={{ padding: "26px 12px", textAlign: "center", fontSize: 13, color: "var(--text-muted)" }}>
              No matching commands or documents.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;
              return (
                <React.Fragment key={item.id}>
                  {showGroup && <div className="cmd-group-label">{item.group}</div>}
                  <button
                    className={`cmd-item ${idx === selectedIdx ? "selected" : ""}`}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => executeItem(item)}
                  >
                    <span className="cmd-item-icon">{item.icon}</span>
                    <div className="cmd-item-text">
                      <span className="cmd-item-title">{item.label}</span>
                      {item.subtitle && <span className="cmd-item-sub">{item.subtitle}</span>}
                    </div>
                    {item.shortcut && <kbd className="kbd-chip">{item.shortcut}</kbd>}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
