import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Braces,
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  Copy,
  Eye,
  FileOutput,
  Hash,
  Minimize2,
  Pencil,
  Search,
  WrapText,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { DocumentTab } from "../types/document";
import { EditorHandle } from "../types/editor";
import { decodeTextBytes, encodeTextBytes, markdownToHtml } from "../utils/textIO";
import { sanitizeHtml } from "../utils/htmlSanitize";
import { plainTextToPdfBytes, wordHtmlToPdfBytes } from "../utils/pdfExport";
import { getExtension, pickSaveFile, writeFileBytes } from "../utils/tauriBridge";

interface TextEditorProps {
  tab: DocumentTab;
  isFocused?: boolean;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

const CODE_EXTS = new Set(["json", "xml", "yaml", "yml", "ini", "conf", "log", "sql", "js", "ts", "py", "html", "css"]);

export const TextEditor = forwardRef<EditorHandle, TextEditorProps>(
  ({ tab, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
    const ext = getExtension(tab.title);
    const isMarkdown = ext === "md" || ext === "markdown";
    const isJson = ext === "json";
    const isCodeDefault = CODE_EXTS.has(ext);

    const [content, setContent] = useState<string>(() => {
      if (tab.initialText !== undefined) return tab.initialText;
      if (tab.bytes.length > 0) return decodeTextBytes(tab.bytes, tab.title);
      return "";
    });

    const [viewMode, setViewMode] = useState<"edit" | "split" | "preview">(
      isMarkdown ? "split" : "edit"
    );
    const [wordWrap, setWordWrap] = useState(true);
    const [monospace, setMonospace] = useState(isCodeDefault);
    const [showLineNums, setShowLineNums] = useState(isCodeDefault);
    const [fontSize, setFontSize] = useState(14);
    const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1 });

    // Find & Replace
    const [showSearch, setShowSearch] = useState(false);
    const [findQuery, setFindQuery] = useState("");
    const [replaceQuery, setReplaceQuery] = useState("");
    const [caseSensitive, setCaseSensitive] = useState(false);
    const [matchOffsets, setMatchOffsets] = useState<number[]>([]);
    const [matchesCapped, setMatchesCapped] = useState(false);
    const [activeMatchIdx, setActiveMatchIdx] = useState(0);

    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const gutterRef = useRef<HTMLDivElement>(null);
    const [debouncedContent, setDebouncedContent] = useState(content);

    useEffect(() => {
      const timer = window.setTimeout(() => setDebouncedContent(content), 180);
      return () => window.clearTimeout(timer);
    }, [content]);

    const linesCount = useMemo(() => {
      if (!debouncedContent) return 1;
      let count = 1;
      for (let i = 0; i < debouncedContent.length; i++) {
        if (debouncedContent.charCodeAt(i) === 10) count++;
      }
      return count;
    }, [debouncedContent]);
    const showGutter = showLineNums && linesCount <= 25000;
    const lineNumbersText = useMemo(() => {
      if (!showGutter) return "";
      const nums = new Array<string>(linesCount);
      for (let i = 0; i < linesCount; i++) nums[i] = String(i + 1);
      return nums.join("\n");
    }, [linesCount, showGutter]);
    const wordCount = useMemo(() => {
      const trimmed = debouncedContent.trim();
      return trimmed ? trimmed.split(/\s+/).length : 0;
    }, [debouncedContent]);

    const jsonStatus = useMemo(() => {
      if (!isJson || !debouncedContent.trim()) return null;
      try {
        JSON.parse(debouncedContent);
        return { valid: true, error: "" };
      } catch (err) {
        return { valid: false, error: String(err) };
      }
    }, [isJson, debouncedContent]);

    const renderedMarkdown = useMemo(() => {
      if (viewMode === "edit") return "";
      return sanitizeHtml(markdownToHtml(debouncedContent), { allowCheckboxes: true });
    }, [debouncedContent, viewMode]);

    // Track matches on debounced text with a hard cap so 5 MB logs stay snappy
    useEffect(() => {
      if (!showSearch || !findQuery) {
        setMatchOffsets([]);
        setMatchesCapped(false);
        setActiveMatchIdx(0);
        return;
      }
      const MAX_TEXT_MATCHES = 10000;
      const haystack = caseSensitive ? debouncedContent : debouncedContent.toLowerCase();
      const needle = caseSensitive ? findQuery : findQuery.toLowerCase();
      const offsets: number[] = [];
      let capped = false;
      let pos = 0;
      while (pos <= haystack.length) {
        const idx = haystack.indexOf(needle, pos);
        if (idx === -1) break;
        if (offsets.length >= MAX_TEXT_MATCHES) {
          capped = true;
          break;
        }
        offsets.push(idx);
        pos = idx + Math.max(1, needle.length);
      }
      setMatchOffsets(offsets);
      setMatchesCapped(capped);
      setActiveMatchIdx(0);
    }, [showSearch, findQuery, caseSensitive, debouncedContent]);

    const selectMatchAt = (idx: number) => {
      if (matchOffsets.length === 0) return;
      const wrapped = ((idx % matchOffsets.length) + matchOffsets.length) % matchOffsets.length;
      setActiveMatchIdx(wrapped);
      const start = matchOffsets[wrapped];
      const end = start + findQuery.length;
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(start, end);
      }
    };

    const handleReplaceOne = () => {
      if (!findQuery || matchOffsets.length === 0) return;
      const start = matchOffsets[activeMatchIdx] ?? matchOffsets[0];
      const next = content.slice(0, start) + replaceQuery + content.slice(start + findQuery.length);
      setContent(next);
      onMarkDirty(true);
    };

    const handleReplaceAll = () => {
      if (!findQuery) return;
      const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(escaped, caseSensitive ? "g" : "gi");
      let count = 0;
      const next = content.replace(re, () => {
        count++;
        return replaceQuery;
      });
      if (count > 0) {
        setContent(next);
        onMarkDirty(true);
        onNotify(`Replaced ${count} occurrence(s)`);
      } else {
        onNotify("No matches found");
      }
    };

    const updateCursor = () => {
      const ta = textareaRef.current;
      if (!ta) return;
      const before = ta.value.slice(0, ta.selectionStart);
      const split = before.split("\n");
      setCursorInfo({ line: split.length, col: split[split.length - 1].length + 1 });
    };

    const handleFormatJson = (minify: boolean) => {
      try {
        const parsed = JSON.parse(content);
        const formatted = JSON.stringify(parsed, null, minify ? 0 : 2);
        setContent(formatted);
        onMarkDirty(true);
        onNotify(minify ? "Minified JSON" : "Formatted JSON");
      } catch (err) {
        onNotify(`Invalid JSON: ${String(err)}`);
      }
    };

    const handleCopyAll = async () => {
      try {
        await navigator.clipboard.writeText(content);
        onNotify("Copied all text to clipboard");
      } catch {
        onNotify("Clipboard write unavailable");
      }
    };

    const handleSave = useCallback(
      async (saveAs = false) => {
        try {
          let targetPath = saveAs ? null : tab.path;
          if (!targetPath) {
            const defExt = ext || "txt";
            const defName = tab.title.includes(".") ? tab.title : `${tab.title}.${defExt}`;
            targetPath = await pickSaveFile(
              defName,
              ["txt", "md", "rtf", "json", "log"],
              "Text / Markdown / RTF"
            );
            if (!targetPath) return;
          }
          const bytes = encodeTextBytes(content, targetPath);
          await writeFileBytes(targetPath, bytes);
          const newTitle = targetPath.split(/[/\\]/).pop() || tab.title;
          onUpdateTabMeta({ path: targetPath, title: newTitle, bytes, dirty: false });
          onNotify(`Saved ${newTitle}`);
        } catch (err) {
          onNotify(`Save failed: ${String(err)}`);
        }
      },
      [content, ext, tab.path, tab.title, onUpdateTabMeta, onNotify]
    );

    const handleExportPdf = useCallback(async () => {
      try {
        const base = tab.title.replace(/\.[^.]+$/, "");
        const pdfBytes = isMarkdown
          ? await wordHtmlToPdfBytes(markdownToHtml(content), base)
          : await plainTextToPdfBytes(content, base, monospace);
        onOpenNewPdfTab(`${base}.pdf`, pdfBytes);
        onNotify("Converted to PDF in a new tab!");
      } catch (err) {
        onNotify(`PDF export failed: ${String(err)}`);
      }
    }, [content, isMarkdown, monospace, tab.title, onOpenNewPdfTab, onNotify]);

    useImperativeHandle(
      ref,
      () => ({
        save: handleSave,
        exportPdf: handleExportPdf,
        print: () => window.print(),
        toggleSearch: () => setShowSearch((s) => !s),
        getSessionDraft: async () => ({ draftText: content }),
      }),
      [handleSave, handleExportPdf, content]
    );

    return (
      <div className="editor-shell">
        <div className="editor-subbar" style={{ overflowX: "auto", flexWrap: "nowrap" }}>
          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <button
              className={`icon-btn ${viewMode === "edit" ? "active" : ""}`}
              onClick={() => setViewMode("edit")}
              title="Editor Only"
            >
              <Pencil size={13} /> Edit
            </button>
            <button
              className={`icon-btn ${viewMode === "split" ? "active" : ""}`}
              onClick={() => setViewMode("split")}
              title="Split Edit + Markdown Preview"
            >
              <Columns2 size={13} /> Split
            </button>
            <button
              className={`icon-btn ${viewMode === "preview" ? "active" : ""}`}
              onClick={() => setViewMode("preview")}
              title="Markdown Preview"
            >
              <Eye size={13} /> Preview
            </button>

            <div className="divider-v" />
            <button
              className={`icon-btn ${wordWrap ? "active" : ""}`}
              onClick={() => setWordWrap((w) => !w)}
              title="Toggle Word Wrap"
            >
              <WrapText size={14} />
            </button>
            <button
              className={`icon-btn ${monospace ? "active" : ""}`}
              onClick={() => setMonospace((m) => !m)}
              title="Toggle Monospace Font"
            >
              <Code2 size={14} />
            </button>
            <button
              className={`icon-btn ${showLineNums ? "active" : ""}`}
              onClick={() => setShowLineNums((n) => !n)}
              title="Toggle Line Numbers"
            >
              <Hash size={13} />
            </button>

            <div className="divider-v" />
            <button
              className="icon-btn"
              onClick={() => setFontSize((s) => Math.max(10, s - 1))}
              title="Decrease Font Size"
            >
              <ZoomOut size={14} />
            </button>
            <span style={{ fontSize: 11.5, minWidth: 28, textAlign: "center", color: "var(--text-secondary)" }}>
              {fontSize}px
            </span>
            <button
              className="icon-btn"
              onClick={() => setFontSize((s) => Math.min(28, s + 1))}
              title="Increase Font Size"
            >
              <ZoomIn size={14} />
            </button>

            {isJson && (
              <>
                <div className="divider-v" />
                <button className="icon-btn" onClick={() => handleFormatJson(false)} title="Pretty-Print JSON">
                  <Braces size={14} /> Format
                </button>
                <button className="icon-btn" onClick={() => handleFormatJson(true)} title="Minify JSON">
                  <Minimize2 size={13} /> Minify
                </button>
                {jsonStatus && (
                  <span
                    className={`sig-badge ${jsonStatus.valid ? "valid" : "invalid"}`}
                    title={jsonStatus.error || "Valid JSON"}
                  >
                    {jsonStatus.valid ? "Valid JSON" : "Invalid JSON"}
                  </span>
                )}
              </>
            )}
          </div>

          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <button className="icon-btn" onClick={handleCopyAll} title="Copy All Text">
              <Copy size={13} /> Copy
            </button>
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

        {/* Find & Replace Popover */}
        {showSearch && (
          <div
            className="search-popover"
            style={{ flexDirection: "column", alignItems: "stretch", gap: 6, width: 340 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <input
                autoFocus
                placeholder="Find..."
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") selectMatchAt(activeMatchIdx + (e.shiftKey ? -1 : 1));
                  if (e.key === "Escape") setShowSearch(false);
                }}
                style={{ flex: 1, userSelect: "text" }}
              />
              <button
                className={`inline-bar-chip ${caseSensitive ? "active" : ""}`}
                onClick={() => setCaseSensitive((c) => !c)}
                title="Match Case"
              >
                Aa
              </button>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 44, textAlign: "center" }}>
                {matchOffsets.length > 0
                  ? `${activeMatchIdx + 1}/${matchOffsets.length.toLocaleString()}${matchesCapped ? "+" : ""}`
                  : "0"}
              </span>
              <button className="mini-icon-btn" onClick={() => selectMatchAt(activeMatchIdx - 1)}>
                <ChevronUp size={14} />
              </button>
              <button className="mini-icon-btn" onClick={() => selectMatchAt(activeMatchIdx + 1)}>
                <ChevronDown size={14} />
              </button>
              <button className="mini-icon-btn" onClick={() => setShowSearch(false)}>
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

        {/* Main Editor / Preview Body */}
        <div className="text-editor-body">
          {viewMode !== "preview" && (
            <div className="text-editor-pane">
              {showGutter && (
                <div
                  ref={gutterRef}
                  className="text-line-gutter"
                  style={{ fontSize, lineHeight: 1.6, whiteSpace: "pre" }}
                >
                  {lineNumbersText}
                </div>
              )}
              <textarea
                ref={textareaRef}
                className="text-editor-textarea"
                value={content}
                spellCheck={!isCodeDefault}
                style={{
                  fontSize,
                  fontFamily: monospace
                    ? '"Cascadia Code", "Consolas", "Courier New", monospace'
                    : '"Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif',
                  whiteSpace: wordWrap ? "pre-wrap" : "pre",
                  overflowX: wordWrap ? "hidden" : "auto",
                }}
                onChange={(e) => {
                  setContent(e.target.value);
                  onMarkDirty(true);
                  updateCursor();
                }}
                onScroll={(e) => {
                  if (gutterRef.current) {
                    gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                  }
                }}
                onClick={updateCursor}
                onKeyUp={updateCursor}
                onKeyDown={(e) => {
                  // Insert 2 spaces on Tab instead of losing focus
                  if (e.key === "Tab") {
                    e.preventDefault();
                    const ta = e.currentTarget;
                    const start = ta.selectionStart;
                    const end = ta.selectionEnd;
                    const next = content.slice(0, start) + "  " + content.slice(end);
                    setContent(next);
                    onMarkDirty(true);
                    requestAnimationFrame(() => {
                      ta.selectionStart = ta.selectionEnd = start + 2;
                      updateCursor();
                    });
                  }
                }}
              />
            </div>
          )}

          {viewMode !== "edit" && (
            <div
              className="markdown-preview-pane"
              dangerouslySetInnerHTML={{ __html: renderedMarkdown }}
            />
          )}
        </div>

        {/* Status Bar */}
        <div className="editor-statusbar">
          <span>
            Ln {cursorInfo.line}, Col {cursorInfo.col} &nbsp;•&nbsp; {linesCount.toLocaleString()} lines
            &nbsp;•&nbsp; {wordCount.toLocaleString()} words &nbsp;•&nbsp; {content.length.toLocaleString()} chars
          </span>
          <span style={{ textTransform: "uppercase", fontWeight: 600, color: "var(--text-muted)" }}>
            {ext || "txt"} • UTF-8
          </span>
        </div>
      </div>
    );
  }
);
