import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  BookMarked,
  Calendar,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Columns3,
  FileOutput,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Mail,
  Maximize2,
  Minus,
  Palette,
  PanelTop,
  Quote,
  Redo2,
  RemoveFormatting,
  Rows3,
  Search,
  SeparatorHorizontal,
  Strikethrough,
  Table,
  Trash2,
  Underline,
  Undo2,
  Wand2,
  X,
} from "lucide-react";
import { DocumentTab } from "../types/document";
import { EditorHandle } from "../types/editor";
import {
  DEFAULT_WORD_HEADER_FOOTER,
  WordHeaderFooterConfig,
  WordPageNumFormat,
  WordPageNumPos,
  docxBytesToHtml,
  extractDocxHeaderFooter,
  getEffectiveHeaderFooterSlots,
  htmlToDocxBytes,
  resolveHeaderFooterSlotText,
  sanitizeDocumentHtml,
} from "../utils/docxIO";
import { wordHtmlToPdfBytes } from "../utils/pdfExport";
import { formatTodayLong, loadAutoFillProfile } from "../utils/templatesAndAutofill";
import { snippetTextToHtml } from "../utils/snippetsVault";
import { SnippetsModal } from "./SnippetsModal";
import {
  AUTOCOMPLETE_WORD_FORMS,
  AutoCompleteWordFormId,
  WORD_FORM_BLOCKS,
  applyProfileToWordHtml,
  buildAutoCompleteWordFormHtml,
} from "../utils/wordForms";
import { pickOpenFiles, pickSaveFile, writeFileBytes } from "../utils/tauriBridge";

interface WordEditorProps {
  tab: DocumentTab;
  isFocused?: boolean;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onOpenNewWordTab?: (title: string, html: string) => void;
  onOpenAutoFill?: () => void;
  onOpenMailMerge?: (ctx: { html: string; title: string; headerFooter?: WordHeaderFooterConfig }) => void;
  onNotify: (msg: string) => void;
}

const FONT_FAMILIES = [
  { label: "Segoe UI", value: "Segoe UI" },
  { label: "Arial", value: "Arial" },
  { label: "Calibri", value: "Calibri" },
  { label: "Georgia", value: "Georgia" },
  { label: "Times New Roman", value: "Times New Roman" },
  { label: "Courier New", value: "Courier New" },
];

const FONT_SIZES = [
  { label: "10", px: "12px", cmd: "1" },
  { label: "11", px: "14px", cmd: "2" },
  { label: "12", px: "15px", cmd: "3" },
  { label: "14", px: "18px", cmd: "4" },
  { label: "18", px: "22px", cmd: "5" },
  { label: "24", px: "28px", cmd: "6" },
  { label: "32", px: "36px", cmd: "7" },
];

function bytesToDataUrl(bytes: Uint8Array, name: string): string {
  const lower = name.toLowerCase();
  const mime = lower.endsWith(".jpg") || lower.endsWith(".jpeg")
    ? "image/jpeg"
    : lower.endsWith(".gif")
    ? "image/gif"
    : lower.endsWith(".webp")
    ? "image/webp"
    : "image/png";
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

export const WordEditor = forwardRef<EditorHandle, WordEditorProps>(
  (
    {
      tab,
      onMarkDirty,
      onUpdateTabMeta,
      onOpenNewPdfTab,
      onOpenNewWordTab,
      onOpenAutoFill,
      onOpenMailMerge,
      onNotify,
    },
    ref
  ) => {
    const editorRef = useRef<HTMLDivElement>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const [loading, setLoading] = useState(true);
    const [wordCount, setWordCount] = useState(0);
    const [charCount, setCharCount] = useState(0);
    const [inTable, setInTable] = useState(false);

    // Formatting states
    const [fontFamily, setFontFamily] = useState("Segoe UI");
    const [fontSize, setFontSize] = useState("15px");
    const [textColor, setTextColor] = useState("#14171f");
    const [highlightColor, setHighlightColor] = useState("#fef08a");

    // Link popover
    const [showLinkPop, setShowLinkPop] = useState(false);
    const [linkUrl, setLinkUrl] = useState("https://");

    // Find & Replace
    const [showSearch, setShowSearch] = useState(false);
    const [findQuery, setFindQuery] = useState("");
    const [replaceQuery, setReplaceQuery] = useState("");
    const [matchCount, setMatchCount] = useState(0);

    // Forms Builder & QoL states
    const [showFormsMenu, setShowFormsMenu] = useState(false);
    const formsBtnRef = useRef<HTMLButtonElement>(null);
    const [formsMenuPos, setFormsMenuPos] = useState<{ top: number; left: number } | null>(null);
    const [lineSpacing, setLineSpacing] = useState("1.6");
    const [widePage, setWidePage] = useState(false);

    // Header / Footer & Snippets state
    const [headerFooter, setHeaderFooter] = useState<WordHeaderFooterConfig>(() => ({
      ...DEFAULT_WORD_HEADER_FOOTER,
    }));
    const [showHfBar, setShowHfBar] = useState(false);
    const [showSnippets, setShowSnippets] = useState(false);

    const countTimerRef = useRef<number | null>(null);

    const updateCountsNow = useCallback(() => {
      const text = editorRef.current?.textContent || "";
      const trimmed = text.trim();
      setWordCount(trimmed ? trimmed.split(/\s+/).length : 0);
      setCharCount(text.replace(/\r?\n/g, "").length);
    }, []);

    const updateCounts = useCallback(() => {
      if (countTimerRef.current !== null) {
        window.clearTimeout(countTimerRef.current);
      }
      countTimerRef.current = window.setTimeout(() => {
        countTimerRef.current = null;
        updateCountsNow();
      }, 200);
    }, [updateCountsNow]);

    useEffect(() => {
      return () => {
        if (countTimerRef.current !== null) {
          window.clearTimeout(countTimerRef.current);
        }
      };
    }, []);

    const detectSelectionContext = useCallback(() => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !editorRef.current) {
        setInTable(false);
        return;
      }
      const range = sel.getRangeAt(0);
      if (editorRef.current.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
        let node: Node | null = range.startContainer;
        let foundTable = false;
        while (node && node !== editorRef.current) {
          if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName === "TABLE") {
            foundTable = true;
            break;
          }
          node = node.parentNode;
        }
        setInTable(foundTable);
      }
    }, []);

    useEffect(() => {
      let alive = true;
      const load = async () => {
        setLoading(true);
        try {
          let html = tab.initialHtml;
          if (html === undefined) {
            html =
              tab.bytes.length > 0
                ? await docxBytesToHtml(tab.bytes)
                : "<h1>Untitled Document</h1><p>Start typing here...</p>";
          }
          if (!alive) return;
          if (editorRef.current) {
            editorRef.current.innerHTML = sanitizeDocumentHtml(html);
            updateCountsNow();
          }
          if (tab.bytes.length > 0 && !tab.initialHtml) {
            const extractedHf = await extractDocxHeaderFooter(tab.bytes);
            if (alive && extractedHf) {
              setHeaderFooter(extractedHf);
            }
          }
        } catch (err) {
          onNotify(`Could not open Word file: ${String(err)}`);
        } finally {
          if (alive) setLoading(false);
        }
      };
      load();
      return () => {
        alive = false;
      };
    }, [tab.id, updateCounts]);

    const restoreSelection = () => {
      editorRef.current?.focus();
      if (savedRangeRef.current) {
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(savedRangeRef.current);
        }
      }
    };

    const exec = (cmd: string, val?: string) => {
      editorRef.current?.focus();
      document.execCommand(cmd, false, val);
      onMarkDirty(true);
      updateCounts();
      detectSelectionContext();
    };

    const applyFontSize = (px: string) => {
      setFontSize(px);
      restoreSelection();
      const entry = FONT_SIZES.find((s) => s.px === px);
      if (!entry) return;
      document.execCommand("fontSize", false, entry.cmd);
      // Replace legacy <font size=".."> tags with clean CSS font-size spans
      if (editorRef.current) {
        editorRef.current.querySelectorAll("font[size]").forEach((fontEl) => {
          const span = document.createElement("span");
          const szAttr = fontEl.getAttribute("size");
          const mapped = FONT_SIZES.find((f) => f.cmd === szAttr)?.px || px;
          span.style.fontSize = mapped;
          while (fontEl.firstChild) span.appendChild(fontEl.firstChild);
          fontEl.parentNode?.replaceChild(span, fontEl);
        });
      }
      onMarkDirty(true);
    };

    const applyFontFamily = (family: string) => {
      setFontFamily(family);
      restoreSelection();
      document.execCommand("fontName", false, family);
      onMarkDirty(true);
    };

    const applyTextColor = (color: string) => {
      setTextColor(color);
      restoreSelection();
      document.execCommand("foreColor", false, color);
      onMarkDirty(true);
    };

    const applyHighlight = (color: string) => {
      setHighlightColor(color);
      restoreSelection();
      document.execCommand("hiliteColor", false, color);
      onMarkDirty(true);
    };

    const clearHighlight = () => {
      restoreSelection();
      document.execCommand("hiliteColor", false, "transparent");
      onMarkDirty(true);
    };

    const insertQuickTable = () => {
      const html =
        "<table><thead><tr><th>Column 1</th><th>Column 2</th><th>Column 3</th></tr></thead><tbody><tr><td>Cell 1</td><td>Cell 2</td><td>Cell 3</td></tr><tr><td>Cell 4</td><td>Cell 5</td><td>Cell 6</td></tr></tbody></table><p><br/></p>";
      exec("insertHTML", html);
    };

    const findCurrentCell = (): { table: HTMLTableElement; row: HTMLTableRowElement; cellIndex: number } | null => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !editorRef.current) return null;
      let node: Node | null = sel.getRangeAt(0).startContainer;
      let cell: HTMLTableCellElement | null = null;
      while (node && node !== editorRef.current) {
        if (
          node.nodeType === Node.ELEMENT_NODE &&
          ((node as HTMLElement).tagName === "TD" || (node as HTMLElement).tagName === "TH")
        ) {
          cell = node as HTMLTableCellElement;
          break;
        }
        node = node.parentNode;
      }
      if (!cell) return null;
      const row = cell.closest("tr");
      const table = cell.closest("table");
      if (!row || !table) return null;
      return { table, row, cellIndex: cell.cellIndex };
    };

    const tableAddRow = () => {
      const ctx = findCurrentCell();
      if (!ctx) return;
      const colCount = ctx.row.cells.length || 3;
      const newRow = document.createElement("tr");
      for (let i = 0; i < colCount; i++) {
        const td = document.createElement("td");
        td.innerHTML = "<br/>";
        newRow.appendChild(td);
      }
      ctx.row.parentNode?.insertBefore(newRow, ctx.row.nextSibling);
      onMarkDirty(true);
    };

    const tableDeleteRow = () => {
      const ctx = findCurrentCell();
      if (!ctx) return;
      if (ctx.table.rows.length <= 1) {
        ctx.table.remove();
        setInTable(false);
      } else {
        ctx.row.remove();
      }
      onMarkDirty(true);
    };

    const tableAddCol = () => {
      const ctx = findCurrentCell();
      if (!ctx) return;
      Array.from(ctx.table.rows).forEach((r) => {
        const isHeaderRow = r.parentElement?.tagName === "THEAD";
        const cell = document.createElement(isHeaderRow ? "th" : "td");
        cell.textContent = isHeaderRow ? "Column" : "";
        const refCell = r.cells[ctx.cellIndex + 1] || null;
        r.insertBefore(cell, refCell);
      });
      onMarkDirty(true);
    };

    const tableDeleteCol = () => {
      const ctx = findCurrentCell();
      if (!ctx) return;
      if (ctx.row.cells.length <= 1) {
        ctx.table.remove();
        setInTable(false);
      } else {
        Array.from(ctx.table.rows).forEach((r) => {
          if (r.cells[ctx.cellIndex]) r.deleteCell(ctx.cellIndex);
        });
      }
      onMarkDirty(true);
    };

    const tableDeleteWhole = () => {
      const ctx = findCurrentCell();
      if (!ctx) return;
      ctx.table.remove();
      setInTable(false);
      onMarkDirty(true);
    };

    const handleInsertImage = async () => {
      const picked = await pickOpenFiles(false, "image");
      if (!picked[0]) return;
      const file = picked[0];
      if (/\.tiff?$/i.test(file.name)) {
        onNotify("Please use PNG, JPG, GIF, or WebP images inside Word documents.");
        return;
      }
      const dataUrl = bytesToDataUrl(file.bytes, file.name);
      restoreSelection();
      exec("insertHTML", `<p><img src="${dataUrl}" style="max-width:100%;height:auto;border-radius:4px;" /></p>`);
    };

    const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((it) => it.type.startsWith("image/"));
      if (imgItem) {
        e.preventDefault();
        const file = imgItem.getAsFile();
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            exec("insertHTML", `<img src="${reader.result}" style="max-width:100%;height:auto;border-radius:4px;" />`);
          }
        };
        reader.readAsDataURL(file);
        return;
      }
      const htmlClip = e.clipboardData?.getData("text/html");
      if (htmlClip) {
        e.preventDefault();
        exec("insertHTML", sanitizeDocumentHtml(htmlClip));
      }
    };

    const handleInsertLink = () => {
      const url = linkUrl.trim();
      if (!url) return;
      if (!/^(https?:\/\/|mailto:)/i.test(url)) {
        onNotify("Links must start with https://, http://, or mailto:");
        return;
      }
      const safeHref = url.replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      restoreSelection();
      const sel = window.getSelection();
      if (sel && sel.toString().trim()) {
        exec("createLink", url);
      } else {
        exec("insertHTML", `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeHref}</a>`);
      }
      setShowLinkPop(false);
      setLinkUrl("https://");
    };

    const insertPageBreak = () => {
      exec("insertHTML", `<hr class="word-page-break" /><p><br/></p>`);
    };

    const insertDividerLine = () => {
      exec("insertHTML", `<hr style="border:none;border-top:1px solid #cbd5e1;margin:14px 0;" /><p><br/></p>`);
    };

    const insertTodayDate = () => {
      exec("insertHTML", `<span class="wf-field" data-wf-field="date">${formatTodayLong()}</span>`);
    };

    const toggleFormsMenu = () => {
      setShowFormsMenu((open) => {
        if (!open && formsBtnRef.current) {
          const rect = formsBtnRef.current.getBoundingClientRect();
          const menuW = 285;
          setFormsMenuPos({
            top: Math.min(rect.bottom + 4, window.innerHeight - 160),
            left: Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8)),
          });
        }
        return !open;
      });
    };

    const handleInsertFormBlock = (html: string) => {
      setShowFormsMenu(false);
      restoreSelection();
      exec("insertHTML", sanitizeDocumentHtml(html));
      updateCounts();
    };

    const handleLoadAutoCompleteForm = (id: AutoCompleteWordFormId, fileName: string, title: string) => {
      setShowFormsMenu(false);
      const profile = loadAutoFillProfile();
      const formHtml = buildAutoCompleteWordFormHtml(id, profile);
      if (onOpenNewWordTab) {
        onOpenNewWordTab(fileName, formHtml);
        onNotify(`Opened "${title}" — click Auto-Fill anytime after updating your Office Profile.`);
      } else if (editorRef.current) {
        editorRef.current.innerHTML = sanitizeDocumentHtml(formHtml);
        onMarkDirty(true);
        updateCountsNow();
        onNotify(`Loaded "${title}" into editor.`);
      }
    };

    const handleAutoFillWord = () => {
      if (!editorRef.current) return;
      const profile = loadAutoFillProfile();
      const hasAny = Object.values(profile).some((v) => v.trim().length > 0);
      const { html, filledCount } = applyProfileToWordHtml(editorRef.current.innerHTML, profile);
      if (filledCount > 0) {
        editorRef.current.innerHTML = sanitizeDocumentHtml(html);
        onMarkDirty(true);
        updateCountsNow();
        onNotify(`Auto-filled ${filledCount} field(s) from your Office Profile!`);
      } else if (!hasAny && onOpenAutoFill) {
        onOpenAutoFill();
      } else {
        onNotify("No matching form fields found — insert fields from the Forms menu first.");
      }
    };

    const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.classList.contains("wf-check")) {
        e.preventDefault();
        const isChecked = target.textContent?.includes("☑");
        target.textContent = isChecked ? "☐" : "☑";
        onMarkDirty(true);
        return;
      }
      // Allow toggling inline Unicode checkboxes inside tables/paragraphs too
      if (target.textContent && target.textContent.length <= 2) {
        if (target.textContent.trim() === "☐") {
          target.textContent = "☑";
          onMarkDirty(true);
        } else if (target.textContent.trim() === "☑") {
          target.textContent = "☐";
          onMarkDirty(true);
        }
      }
    };

    // Find & Replace helpers
    useEffect(() => {
      if (!showSearch || !findQuery.trim() || !editorRef.current) {
        setMatchCount(0);
        return;
      }
      const text = editorRef.current.innerText || "";
      const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const matches = text.match(new RegExp(escaped, "gi"));
      setMatchCount(matches ? matches.length : 0);
    }, [showSearch, findQuery, wordCount]);

    const handleFindStep = (backwards = false) => {
      if (!findQuery.trim()) return;
      // Browser native window.find moves selection cleanly inside contentEditable
      const w = window as unknown as {
        find?: (
          str: string,
          caseSensitive?: boolean,
          backwards?: boolean,
          wrapAround?: boolean
        ) => boolean;
      };
      w.find?.(findQuery, false, backwards, true);
    };

    const handleReplaceOne = () => {
      if (!findQuery.trim()) return;
      const sel = window.getSelection();
      if (sel && sel.toString().toLowerCase() === findQuery.toLowerCase()) {
        exec("insertText", replaceQuery);
        handleFindStep(false);
      } else {
        handleFindStep(false);
      }
    };

    const handleReplaceAll = () => {
      if (!findQuery.trim() || !editorRef.current) return;
      const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "gi");
      let count = 0;
      const walker = document.createTreeWalker(editorRef.current, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let cur = walker.nextNode();
      while (cur) {
        nodes.push(cur as Text);
        cur = walker.nextNode();
      }
      for (const tNode of nodes) {
        if (tNode.nodeValue && regex.test(tNode.nodeValue)) {
          regex.lastIndex = 0;
          tNode.nodeValue = tNode.nodeValue.replace(regex, () => {
            count++;
            return replaceQuery;
          });
        }
      }
      if (count > 0) {
        onMarkDirty(true);
        updateCounts();
        onNotify(`Replaced ${count} occurrence(s)`);
      } else {
        onNotify("No matches found");
      }
    };

    const handleSave = useCallback(
      async (saveAs = false) => {
        try {
          const html = editorRef.current?.innerHTML || "<p></p>";
          const bytes = await htmlToDocxBytes(html, headerFooter);
          let targetPath = saveAs ? null : tab.path;
          // Force Save As .docx when opened from .dotx/.docm/.dotm so templates & macros are never overwritten
          if (targetPath && !/\.docx$/i.test(targetPath)) {
            targetPath = null;
          }
          if (!targetPath) {
            const stem = tab.title.replace(/\.(docx|dotx|docm|dotm)$/i, "");
            const defName = `${stem}.docx`;
            targetPath = await pickSaveFile(defName, ["docx"], "Word Document");
            if (!targetPath) return;
          }
          await writeFileBytes(targetPath, bytes);
          const newTitle = targetPath.split(/[/\\]/).pop() || tab.title;
          onUpdateTabMeta({ path: targetPath, title: newTitle, bytes, dirty: false });
          onNotify(`Saved ${newTitle}`);
        } catch (err) {
          onNotify(`Save failed: ${String(err)}`);
        }
      },
      [tab.path, tab.title, headerFooter, onUpdateTabMeta, onNotify]
    );

    const handleExportPdf = useCallback(async () => {
      try {
        const html = editorRef.current?.innerHTML || "<p></p>";
        const base = tab.title.replace(/\.(docx|dotx|docm|dotm)$/i, "");
        const pdfBytes = await wordHtmlToPdfBytes(html, base, headerFooter);
        onOpenNewPdfTab(`${base}.pdf`, pdfBytes);
        onNotify("Converted Word document to PDF in a new tab!");
      } catch (err) {
        onNotify(`PDF export failed: ${String(err)}`);
      }
    }, [tab.title, headerFooter, onOpenNewPdfTab, onNotify]);

    const applyProfileToHeaderFooter = () => {
      const p = loadAutoFillProfile();
      const company = p.company.trim() || tab.title.replace(/\.(docx|dotx|docm|dotm)$/i, "");
      const rightInfo = [p.phone.trim(), p.email.trim()].filter(Boolean).join("  •  ");
      setHeaderFooter((prev) => ({
        ...prev,
        enabled: true,
        headerLeft: company,
        headerRight: formatTodayLong(),
        footerLeft: rightInfo || prev.footerLeft || "Confidential",
        showPageNumbers: true,
      }));
      onMarkDirty(true);
      onNotify("Filled header & footer from your Office Profile.");
    };

    const insertSnippetText = (text: string) => {
      restoreSelection();
      const html = snippetTextToHtml(text);
      if (html) {
        exec("insertHTML", html);
        onNotify("Inserted snippet.");
      }
    };

    useImperativeHandle(
      ref,
      () => ({
        save: handleSave,
        exportPdf: handleExportPdf,
        print: () => window.print(),
        toggleSearch: () => setShowSearch((s) => !s),
        getSessionDraft: async () =>
          loading ? null : { draftHtml: editorRef.current?.innerHTML || "<p></p>" },
      }),
      [handleSave, handleExportPdf, loading]
    );

    const estPages = Math.max(1, Math.ceil(wordCount / 380));

    return (
      <div className="editor-shell">
        <div className="editor-subbar" style={{ overflowX: "auto", flexWrap: "nowrap" }}>
          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <button className="icon-btn" onClick={() => exec("undo")} title="Undo (Ctrl+Z)">
              <Undo2 size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("redo")} title="Redo (Ctrl+Y)">
              <Redo2 size={14} />
            </button>
            <div className="divider-v" />

            <select
              className="subbar-select"
              defaultValue="P"
              onChange={(e) => {
                exec("formatBlock", e.target.value);
              }}
              title="Paragraph Style"
              style={{ width: 96 }}
            >
              <option value="P">Normal</option>
              <option value="H1">Heading 1</option>
              <option value="H2">Heading 2</option>
              <option value="H3">Heading 3</option>
              <option value="BLOCKQUOTE">Quote</option>
            </select>

            <select
              className="subbar-select"
              value={fontFamily}
              onChange={(e) => applyFontFamily(e.target.value)}
              title="Font Family"
              style={{ width: 112 }}
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>

            <select
              className="subbar-select"
              value={fontSize}
              onChange={(e) => applyFontSize(e.target.value)}
              title="Font Size"
              style={{ width: 56 }}
            >
              {FONT_SIZES.map((s) => (
                <option key={s.px} value={s.px}>
                  {s.label}
                </option>
              ))}
            </select>

            <div className="divider-v" />
            <button className="icon-btn" onClick={() => exec("bold")} title="Bold (Ctrl+B)">
              <Bold size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("italic")} title="Italic (Ctrl+I)">
              <Italic size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("underline")} title="Underline (Ctrl+U)">
              <Underline size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("strikeThrough")} title="Strikethrough">
              <Strikethrough size={14} />
            </button>

            <label className="icon-btn" title="Text Color" style={{ position: "relative", padding: "0 6px" }}>
              <Palette size={14} style={{ color: textColor }} />
              <input
                type="color"
                value={textColor}
                onChange={(e) => applyTextColor(e.target.value)}
                style={{ position: "absolute", opacity: 0, inset: 0, cursor: "pointer" }}
              />
            </label>

            <label className="icon-btn" title="Highlight Color" style={{ position: "relative", padding: "0 6px" }}>
              <Highlighter size={14} />
              <span
                style={{
                  position: "absolute",
                  bottom: 4,
                  left: 7,
                  right: 7,
                  height: 3,
                  borderRadius: 2,
                  background: highlightColor,
                }}
              />
              <input
                type="color"
                value={highlightColor}
                onChange={(e) => applyHighlight(e.target.value)}
                style={{ position: "absolute", opacity: 0, inset: 0, cursor: "pointer" }}
              />
            </label>
            <button
              className="mini-icon-btn"
              onClick={clearHighlight}
              title="Clear Highlight"
              style={{ fontSize: 10, fontWeight: 700 }}
            >
              ×
            </button>

            <div className="divider-v" />
            <button className="icon-btn" onClick={() => exec("justifyLeft")} title="Align Left">
              <AlignLeft size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("justifyCenter")} title="Align Center">
              <AlignCenter size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("justifyRight")} title="Align Right">
              <AlignRight size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("justifyFull")} title="Justify">
              <AlignJustify size={14} />
            </button>

            <div className="divider-v" />
            <button className="icon-btn" onClick={() => exec("insertUnorderedList")} title="Bullet List">
              <List size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("insertOrderedList")} title="Numbered List">
              <ListOrdered size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("formatBlock", "BLOCKQUOTE")} title="Quote Block">
              <Quote size={14} />
            </button>

            <div className="divider-v" />
            <button className="icon-btn" onClick={handleInsertImage} title="Insert Image (or Ctrl+V paste)">
              <ImagePlus size={14} />
            </button>
            <button
              className={`icon-btn ${showLinkPop ? "active" : ""}`}
              onClick={() => setShowLinkPop((s) => !s)}
              title="Insert Hyperlink"
            >
              <Link2 size={14} />
            </button>
            <button className="icon-btn" onClick={insertQuickTable} title="Insert Table">
              <Table size={14} />
            </button>
            <button className="icon-btn" onClick={() => exec("removeFormat")} title="Clear Formatting">
              <RemoveFormatting size={14} />
            </button>
            <button className="icon-btn" onClick={insertTodayDate} title="Insert Today's Date">
              <Calendar size={14} />
            </button>
            <button className="icon-btn" onClick={insertDividerLine} title="Insert Horizontal Divider">
              <Minus size={14} />
            </button>
            <button className="icon-btn" onClick={insertPageBreak} title="Insert Page Break">
              <SeparatorHorizontal size={14} />
            </button>
            <select
              className="subbar-select"
              value={lineSpacing}
              onChange={(e) => setLineSpacing(e.target.value)}
              title="Line Spacing"
              style={{ width: 54 }}
            >
              <option value="1.0">1.0</option>
              <option value="1.25">1.25</option>
              <option value="1.6">1.6</option>
              <option value="2.0">2.0</option>
            </select>
            <button
              className={`icon-btn ${widePage ? "active" : ""}`}
              onClick={() => setWidePage((w) => !w)}
              title="Toggle Standard / Wide Page Width"
            >
              <Maximize2 size={13} />
            </button>
            <div className="divider-v" />
            <button
              ref={formsBtnRef}
              className={`icon-btn ${showFormsMenu ? "active" : ""}`}
              onClick={toggleFormsMenu}
              title="Insert Form Fields or Launch Auto-Complete Office Forms"
              style={{ fontWeight: 600 }}
            >
              <ClipboardList size={14} color="var(--accent)" /> Forms
            </button>
            <button
              className="icon-btn"
              onClick={handleAutoFillWord}
              title="Auto-fill form fields & [Name]/[Company]/[Address] tokens from your saved Office Profile"
              style={{ color: "#15803d", fontWeight: 600 }}
            >
              <Wand2 size={14} /> Auto-Fill
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${showHfBar || headerFooter.enabled ? "active" : ""}`}
              onClick={() => setShowHfBar((s) => !s)}
              title="Header, Footer & Automatic Page Numbers (saved to .docx & PDF)"
            >
              <PanelTop size={14} /> Header/Footer
            </button>
            <button
              className="icon-btn"
              onClick={() => setShowSnippets(true)}
              title="Insert Reusable Clause or Text Snippet"
            >
              <BookMarked size={14} /> Snippets
            </button>
            {onOpenMailMerge && (
              <button
                className="icon-btn"
                onClick={() =>
                  onOpenMailMerge({
                    html: editorRef.current?.innerHTML || "<p></p>",
                    title: tab.title,
                    headerFooter,
                  })
                }
                title="Mail Merge this Word document with an Excel or CSV list"
              >
                <Mail size={14} /> Merge
              </button>
            )}
          </div>

          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <button
              className={`icon-btn ${showSearch ? "active" : ""}`}
              onClick={() => setShowSearch((s) => !s)}
              title="Find & Replace (Ctrl+F)"
            >
              <Search size={14} />
            </button>
            <button className="icon-btn primary" style={{ height: 28 }} onClick={handleExportPdf}>
              <FileOutput size={14} /> PDF
            </button>
          </div>
        </div>

        {/* Word Form Builder & Auto-Complete Forms Dropdown */}
        {showFormsMenu && formsMenuPos && (
          <div
            className="tools-dropdown"
            style={{
              position: "fixed",
              top: formsMenuPos.top,
              left: formsMenuPos.left,
              width: 285,
              maxHeight: "75vh",
              overflowY: "auto",
              zIndex: 80,
            }}
            onMouseLeave={() => setShowFormsMenu(false)}
          >
            <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-muted)", padding: "4px 8px 2px" }}>
              Insert Form Block
            </div>
            {WORD_FORM_BLOCKS.map((blk) => (
              <button
                key={blk.id}
                className="tools-dropdown-item"
                style={{ flexDirection: "column", alignItems: "flex-start", gap: 1, padding: "5px 9px" }}
                onClick={() => handleInsertFormBlock(blk.html)}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>{blk.label}</span>
                <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{blk.description}</span>
              </button>
            ))}
            <div style={{ height: 1, background: "var(--border)", margin: "5px 6px" }} />
            <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-muted)", padding: "3px 8px 2px" }}>
              Auto-Complete Office Forms
            </div>
            {AUTOCOMPLETE_WORD_FORMS.map((form) => (
              <button
                key={form.id}
                className="tools-dropdown-item"
                style={{ flexDirection: "column", alignItems: "flex-start", gap: 1, padding: "5px 9px" }}
                onClick={() => handleLoadAutoCompleteForm(form.id, form.fileName, form.title)}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>{form.title}</span>
                <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{form.subtitle}</span>
              </button>
            ))}
            <div style={{ height: 1, background: "var(--border)", margin: "5px 6px" }} />
            <button
              className="tools-dropdown-item"
              style={{ flexDirection: "column", alignItems: "flex-start", gap: 1, padding: "5px 9px" }}
              onClick={() => handleInsertFormBlock("{{FieldName}}")}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>Insert {"{{MergeField}}"}</span>
              <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>Placeholder for Excel/CSV Mail Merge</span>
            </button>
          </div>
        )}

        {/* Collapsible Word Header / Footer & Page Numbers Bar */}
        {showHfBar && (
          <div className="word-hf-bar">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={headerFooter.enabled}
                  onChange={(e) => {
                    setHeaderFooter((prev) => ({ ...prev, enabled: e.target.checked }));
                    onMarkDirty(true);
                  }}
                />
                Enable Header &amp; Footer (saves to .docx &amp; PDF)
              </label>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ height: 24, fontSize: 11 }}
                  onClick={applyProfileToHeaderFooter}
                >
                  <Wand2 size={12} /> Use My Profile
                </button>
                <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11.5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={headerFooter.showPageNumbers}
                    onChange={(e) => {
                      setHeaderFooter((prev) => ({ ...prev, enabled: true, showPageNumbers: e.target.checked }));
                      onMarkDirty(true);
                    }}
                  />
                  Page #
                </label>
                <select
                  className="subbar-select"
                  style={{ width: 112, height: 24, fontSize: 11 }}
                  value={headerFooter.pageNumberPosition}
                  onChange={(e) => {
                    setHeaderFooter((prev) => ({
                      ...prev,
                      enabled: true,
                      pageNumberPosition: e.target.value as WordPageNumPos,
                    }));
                    onMarkDirty(true);
                  }}
                >
                  <option value="footer-right">Footer Right</option>
                  <option value="footer-center">Footer Center</option>
                  <option value="footer-left">Footer Left</option>
                  <option value="header-right">Header Right</option>
                </select>
                <select
                  className="subbar-select"
                  style={{ width: 102, height: 24, fontSize: 11 }}
                  value={headerFooter.pageNumberFormat}
                  onChange={(e) => {
                    setHeaderFooter((prev) => ({
                      ...prev,
                      enabled: true,
                      pageNumberFormat: e.target.value as WordPageNumFormat,
                    }));
                    onMarkDirty(true);
                  }}
                >
                  <option value="page-of">Page 1 of N</option>
                  <option value="page-only">Page 1</option>
                  <option value="number-only">1</option>
                </select>
                <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11.5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={headerFooter.differentFirstPage}
                    onChange={(e) => {
                      setHeaderFooter((prev) => ({ ...prev, differentFirstPage: e.target.checked }));
                      onMarkDirty(true);
                    }}
                  />
                  Skip Page 1
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11.5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={headerFooter.showDividerLine}
                    onChange={(e) => {
                      setHeaderFooter((prev) => ({ ...prev, showDividerLine: e.target.checked }));
                      onMarkDirty(true);
                    }}
                  />
                  Divider
                </label>
                <button className="mini-icon-btn" onClick={() => setShowHfBar(false)} title="Hide Header/Footer Bar">
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="word-hf-inputs">
              <input
                placeholder="Header Left (e.g. Company Name)"
                value={headerFooter.headerLeft}
                onChange={(e) => {
                  setHeaderFooter((prev) => ({ ...prev, enabled: true, headerLeft: e.target.value }));
                  onMarkDirty(true);
                }}
              />
              <input
                placeholder="Header Center"
                value={headerFooter.headerCenter}
                onChange={(e) => {
                  setHeaderFooter((prev) => ({ ...prev, enabled: true, headerCenter: e.target.value }));
                  onMarkDirty(true);
                }}
              />
              <input
                placeholder="Header Right (e.g. Date)"
                value={headerFooter.headerRight}
                onChange={(e) => {
                  setHeaderFooter((prev) => ({ ...prev, enabled: true, headerRight: e.target.value }));
                  onMarkDirty(true);
                }}
              />
              <input
                placeholder="Footer Left (e.g. Confidential)"
                value={headerFooter.footerLeft}
                onChange={(e) => {
                  setHeaderFooter((prev) => ({ ...prev, enabled: true, footerLeft: e.target.value }));
                  onMarkDirty(true);
                }}
              />
              <input
                placeholder="Footer Center"
                value={headerFooter.footerCenter}
                onChange={(e) => {
                  setHeaderFooter((prev) => ({ ...prev, enabled: true, footerCenter: e.target.value }));
                  onMarkDirty(true);
                }}
              />
              <input
                placeholder="Footer Right (use {page} / {total})"
                value={headerFooter.footerRight}
                onChange={(e) => {
                  setHeaderFooter((prev) => ({ ...prev, enabled: true, footerRight: e.target.value }));
                  onMarkDirty(true);
                }}
              />
            </div>
          </div>
        )}

        {/* Contextual Table Ribbon (only appears when cursor is inside a table) */}
        {inTable && (
          <div className="fax-tools-bar" style={{ padding: "4px 12px" }}>
            <span style={{ fontWeight: 700, color: "var(--accent)", fontSize: 11.5 }}>Table Tools:</span>
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={tableAddRow}>
              <Rows3 size={13} /> + Row
            </button>
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={tableDeleteRow}>
              <Trash2 size={12} /> Del Row
            </button>
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={tableAddCol}>
              <Columns3 size={13} /> + Col
            </button>
            <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={tableDeleteCol}>
              <Trash2 size={12} /> Del Col
            </button>
            <div className="divider-v" />
            <button
              className="icon-btn"
              style={{ height: 26, fontSize: 11.5, color: "#ef4444" }}
              onClick={tableDeleteWhole}
            >
              <Trash2 size={12} /> Remove Table
            </button>
          </div>
        )}

        {/* Insert Link Popover */}
        {showLinkPop && (
          <div className="search-popover" style={{ right: 16, top: 48 }}>
            <Link2 size={14} color="var(--accent)" />
            <input
              autoFocus
              type="url"
              placeholder="https://example.com"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleInsertLink();
                if (e.key === "Escape") setShowLinkPop(false);
              }}
              style={{ width: 220, userSelect: "text" }}
            />
            <button className="icon-btn primary" style={{ height: 26, fontSize: 11.5 }} onClick={handleInsertLink}>
              Insert
            </button>
            <button className="mini-icon-btn" onClick={() => setShowLinkPop(false)}>
              <X size={14} />
            </button>
          </div>
        )}

        {/* Find & Replace Popover */}
        {showSearch && (
          <div
            className="search-popover"
            style={{ flexDirection: "column", alignItems: "stretch", gap: 6, width: 320 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <input
                autoFocus
                placeholder="Find..."
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleFindStep(e.shiftKey);
                  if (e.key === "Escape") setShowSearch(false);
                }}
                style={{ flex: 1, userSelect: "text" }}
              />
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 32, textAlign: "center" }}>
                {matchCount}
              </span>
              <button className="mini-icon-btn" onClick={() => handleFindStep(true)} title="Previous">
                <ChevronUp size={14} />
              </button>
              <button className="mini-icon-btn" onClick={() => handleFindStep(false)} title="Next">
                <ChevronDown size={14} />
              </button>
              <button className="mini-icon-btn" onClick={() => setShowSearch(false)} title="Close">
                <X size={14} />
              </button>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <input
                placeholder="Replace with..."
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleReplaceOne();
                }}
                style={{ flex: 1, userSelect: "text" }}
              />
              <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={handleReplaceOne}>
                Replace
              </button>
              <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={handleReplaceAll}>
                All
              </button>
            </div>
          </div>
        )}

        <div className="word-viewport">
          {loading && (
            <div style={{ position: "absolute", top: 70, color: "var(--text-muted)", fontSize: 13 }}>
              Opening document...
            </div>
          )}
          <div className={`word-paper-stack ${widePage ? "wide" : ""}`}>
            {headerFooter.enabled && (() => {
              const { header } = getEffectiveHeaderFooterSlots(headerFooter);
              const l = resolveHeaderFooterSlotText(header[0], 1, estPages);
              const c = resolveHeaderFooterSlotText(header[1], 1, estPages);
              const r = resolveHeaderFooterSlotText(header[2], 1, estPages);
              if (!l && !c && !r) return null;
              return (
                <div
                  className={`word-paper-hf-preview top ${headerFooter.showDividerLine ? "with-line" : ""}`}
                  onClick={() => setShowHfBar(true)}
                  title="Click to edit Header"
                >
                  <span>{l}</span>
                  <span>{c}</span>
                  <span>{r}</span>
                </div>
              );
            })()}
            <div
              ref={editorRef}
              className={`word-paper ${widePage ? "wide" : ""}`}
              style={{ lineHeight: lineSpacing }}
              contentEditable
              suppressContentEditableWarning
              onPaste={handlePaste}
              onClick={handleEditorClick}
              onMouseUp={detectSelectionContext}
              onKeyUp={detectSelectionContext}
              onInput={() => {
                onMarkDirty(true);
                updateCounts();
              }}
            />
            {headerFooter.enabled && (() => {
              const { footer } = getEffectiveHeaderFooterSlots(headerFooter);
              const l = resolveHeaderFooterSlotText(footer[0], 1, estPages);
              const c = resolveHeaderFooterSlotText(footer[1], 1, estPages);
              const r = resolveHeaderFooterSlotText(footer[2], 1, estPages);
              if (!l && !c && !r) return null;
              return (
                <div
                  className={`word-paper-hf-preview bottom ${headerFooter.showDividerLine ? "with-line" : ""}`}
                  onClick={() => setShowHfBar(true)}
                  title="Click to edit Footer"
                >
                  <span>{l}</span>
                  <span>{c}</span>
                  <span>{r}</span>
                </div>
              );
            })()}
          </div>
        </div>

        {showSnippets && (
          <SnippetsModal
            insertLabel="Insert"
            onInsertSnippet={(text) => insertSnippetText(text)}
            onNotify={onNotify}
            onClose={() => setShowSnippets(false)}
          />
        )}

        {/* Clean Status Bar */}
        <div className="editor-statusbar">
          <span>
            {wordCount.toLocaleString()} words &nbsp;•&nbsp; {charCount.toLocaleString()} chars &nbsp;•&nbsp; ~
            {estPages} {estPages === 1 ? "page" : "pages"}
          </span>
          <span style={{ color: "var(--text-muted)" }}>
            Tip: Click ☐ checkboxes to toggle • Forms menu for Auto-Complete templates • Ctrl+V pastes images
          </span>
        </div>
      </div>
    );
  }
);
