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
  AlignLeft,
  AlignRight,
  Bold,
  FileOutput,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Redo2,
  Table,
  Underline,
  Undo2,
} from "lucide-react";
import { DocumentTab } from "../types/document";
import { EditorHandle } from "./PdfEditor";
import { docxBytesToHtml, htmlToDocxBytes } from "../utils/docxIO";
import { wordHtmlToPdfBytes } from "../utils/pdfExport";
import { pickSaveFile, writeFileBytes } from "../utils/tauriBridge";

interface WordEditorProps {
  tab: DocumentTab;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

export const WordEditor = forwardRef<EditorHandle, WordEditorProps>(
  ({ tab, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
    const editorRef = useRef<HTMLDivElement>(null);
    const [loading, setLoading] = useState(true);
    const [wordCount, setWordCount] = useState(0);

    const updateWordCount = () => {
      const text = editorRef.current?.innerText || "";
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      setWordCount(words);
    };

    useEffect(() => {
      let alive = true;
      const load = async () => {
        setLoading(true);
        try {
          let html = tab.initialHtml;
          if (html === undefined) {
            html = tab.bytes.length > 0 ? await docxBytesToHtml(tab.bytes) : "<h1>Untitled Document</h1><p>Start typing here...</p>";
          }
          if (!alive) return;
          if (editorRef.current) {
            editorRef.current.innerHTML = html;
            updateWordCount();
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
    }, [tab.id]);

    const exec = (cmd: string, val?: string) => {
      editorRef.current?.focus();
      document.execCommand(cmd, false, val);
      onMarkDirty(true);
      updateWordCount();
    };

    const insertQuickTable = () => {
      const html =
        "<table><thead><tr><th>Column 1</th><th>Column 2</th><th>Column 3</th></tr></thead><tbody><tr><td>Cell 1</td><td>Cell 2</td><td>Cell 3</td></tr><tr><td>Cell 4</td><td>Cell 5</td><td>Cell 6</td></tr></tbody></table><p><br/></p>";
      exec("insertHTML", html);
    };

    const handleSave = useCallback(
      async (saveAs = false) => {
        try {
          const html = editorRef.current?.innerHTML || "<p></p>";
          const bytes = await htmlToDocxBytes(html);
          let targetPath = saveAs ? null : tab.path;
          if (!targetPath) {
            const defName = tab.title.toLowerCase().endsWith(".docx") ? tab.title : `${tab.title}.docx`;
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
      [tab.path, tab.title, onUpdateTabMeta, onNotify]
    );

    const handleExportPdf = useCallback(async () => {
      try {
        const html = editorRef.current?.innerHTML || "<p></p>";
        const base = tab.title.replace(/\.docx$/i, "");
        const pdfBytes = await wordHtmlToPdfBytes(html, base);
        onOpenNewPdfTab(`${base}.pdf`, pdfBytes);
        onNotify("Converted Word document to PDF in a new tab!");
      } catch (err) {
        onNotify(`PDF export failed: ${String(err)}`);
      }
    }, [tab.title, onOpenNewPdfTab, onNotify]);

    useImperativeHandle(
      ref,
      () => ({
        save: handleSave,
        exportPdf: handleExportPdf,
        print: () => window.print(),
      }),
      [handleSave, handleExportPdf]
    );

    return (
      <div className="editor-shell">
        <div className="editor-subbar">
          <div className="subbar-group">
            <button className="icon-btn" onClick={() => exec("undo")} title="Undo">
              <Undo2 size={15} />
            </button>
            <button className="icon-btn" onClick={() => exec("redo")} title="Redo">
              <Redo2 size={15} />
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={() => exec("formatBlock", "H1")} title="Heading 1">
              <Heading1 size={15} />
            </button>
            <button className="icon-btn" onClick={() => exec("formatBlock", "H2")} title="Heading 2">
              <Heading2 size={15} />
            </button>
            <button className="icon-btn" onClick={() => exec("formatBlock", "P")} title="Normal Paragraph" style={{ fontSize: 12 }}>
              P
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={() => exec("bold")} title="Bold (Ctrl+B)">
              <Bold size={15} />
            </button>
            <button className="icon-btn" onClick={() => exec("italic")} title="Italic (Ctrl+I)">
              <Italic size={15} />
            </button>
            <button className="icon-btn" onClick={() => exec("underline")} title="Underline (Ctrl+U)">
              <Underline size={15} />
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={() => exec("insertUnorderedList")} title="Bullet List">
              <List size={15} />
            </button>
            <button className="icon-btn" onClick={() => exec("insertOrderedList")} title="Numbered List">
              <ListOrdered size={15} />
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={() => exec("justifyLeft")} title="Align Left">
              <AlignLeft size={15} />
            </button>
            <button className="icon-btn" onClick={() => exec("justifyCenter")} title="Align Center">
              <AlignCenter size={15} />
            </button>
            <button className="icon-btn" onClick={() => exec("justifyRight")} title="Align Right">
              <AlignRight size={15} />
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={insertQuickTable} title="Insert Table">
              <Table size={15} /> Table
            </button>
          </div>

          <div className="subbar-group">
            <span style={{ color: "var(--text-muted)", fontSize: 12 }}>{wordCount} words</span>
            <div className="divider-v" />
            <button className="icon-btn primary" style={{ height: 28 }} onClick={handleExportPdf}>
              <FileOutput size={14} /> Convert to PDF
            </button>
          </div>
        </div>

        <div className="word-viewport">
          {loading && (
            <div style={{ position: "absolute", top: 70, color: "var(--text-muted)", fontSize: 13 }}>
              Opening document...
            </div>
          )}
          <div
            ref={editorRef}
            className="word-paper"
            contentEditable
            suppressContentEditableWarning
            onInput={() => {
              onMarkDirty(true);
              updateWordCount();
            }}
          />
        </div>
      </div>
    );
  }
);
