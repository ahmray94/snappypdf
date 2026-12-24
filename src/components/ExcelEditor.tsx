import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useState,
} from "react";
import {
  ArrowDownAZ,
  ArrowUpZA,
  Columns3,
  FileOutput,
  Plus,
  Rows3,
  Trash2,
} from "lucide-react";
import { DocumentTab, SheetData } from "../types/document";
import { EditorHandle } from "./PdfEditor";
import {
  colIndexToLetter,
  evaluateSheetCell,
  padSheetRows,
  sheetsToXlsxBytes,
  xlsxBytesToSheets,
} from "../utils/xlsxIO";
import { sheetsToPdfBytes } from "../utils/pdfExport";
import { getExtension, pickSaveFile, writeFileBytes } from "../utils/tauriBridge";

interface ExcelEditorProps {
  tab: DocumentTab;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

export const ExcelEditor = forwardRef<EditorHandle, ExcelEditorProps>(
  ({ tab, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
    const [sheets, setSheets] = useState<SheetData[]>(() => {
      if (tab.initialSheets && tab.initialSheets.length > 0) return tab.initialSheets;
      if (tab.bytes.length > 0) {
        try {
          return xlsxBytesToSheets(tab.bytes, getExtension(tab.title) === "csv");
        } catch {
          return [{ name: "Sheet1", rows: padSheetRows([]) }];
        }
      }
      return [{ name: "Sheet1", rows: padSheetRows([]) }];
    });

    const [activeSheetIdx, setActiveSheetIdx] = useState(0);
    const [selected, setSelected] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
    const [editingCell, setEditingCell] = useState<{ r: number; c: number } | null>(null);
    const [filterText, setFilterText] = useState("");

    useEffect(() => {
      if (activeSheetIdx >= sheets.length) {
        setActiveSheetIdx(0);
      }
    }, [sheets.length, activeSheetIdx]);

    const currentSheet = sheets[activeSheetIdx] || { name: "Sheet1", rows: padSheetRows([]) };
    const selectedRawValue = currentSheet.rows[selected.r]?.[selected.c] ?? "";
    const cellRefLabel = `${colIndexToLetter(selected.c)}${selected.r + 1}`;

    const setCellValue = (r: number, c: number, val: string) => {
      setSheets((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const nextRows = sh.rows.map((row, ri) => {
            if (ri !== r) return row;
            const copy = [...row];
            copy[c] = val;
            return copy;
          });
          return { ...sh, rows: nextRows };
        })
      );
      onMarkDirty(true);
    };

    const addRow = () => {
      setSheets((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const colCount = sh.rows[0]?.length || 12;
          const nextRows = [...sh.rows];
          nextRows.splice(selected.r + 1, 0, Array(colCount).fill(""));
          return { ...sh, rows: nextRows };
        })
      );
      onMarkDirty(true);
    };

    const deleteRow = () => {
      if (currentSheet.rows.length <= 1) return;
      setSheets((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const nextRows = sh.rows.filter((_, ri) => ri !== selected.r);
          return { ...sh, rows: nextRows };
        })
      );
      onMarkDirty(true);
    };

    const addColumn = () => {
      setSheets((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const nextRows = sh.rows.map((row) => {
            const copy = [...row];
            copy.splice(selected.c + 1, 0, "");
            return copy;
          });
          return { ...sh, rows: nextRows };
        })
      );
      onMarkDirty(true);
    };

    const sortBySelectedColumn = (asc: boolean) => {
      setSheets((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          // Keep row 0 as header, sort non-empty rows below it
          const header = sh.rows[0];
          const body = sh.rows.slice(1);
          const nonEmpty = body.filter((row) => row.some((v) => v.trim() !== ""));
          const empty = body.filter((row) => !row.some((v) => v.trim() !== ""));
          nonEmpty.sort((a, b) => {
            const va = a[selected.c] ?? "";
            const vb = b[selected.c] ?? "";
            const na = Number(va);
            const nb = Number(vb);
            if (va !== "" && vb !== "" && !isNaN(na) && !isNaN(nb)) {
              return asc ? na - nb : nb - na;
            }
            return asc ? va.localeCompare(vb) : vb.localeCompare(va);
          });
          return { ...sh, rows: [header, ...nonEmpty, ...empty] };
        })
      );
      onMarkDirty(true);
    };

    const addNewSheet = () => {
      const nextNum = sheets.length + 1;
      setSheets((prev) => [...prev, { name: `Sheet${nextNum}`, rows: padSheetRows([]) }]);
      setActiveSheetIdx(sheets.length);
      onMarkDirty(true);
    };

    const handleSave = useCallback(
      async (saveAs = false) => {
        try {
          let targetPath = saveAs ? null : tab.path;
          if (!targetPath) {
            const defName = /\.(xlsx|csv)$/i.test(tab.title) ? tab.title : `${tab.title}.xlsx`;
            targetPath = await pickSaveFile(defName, ["xlsx", "csv"], "Spreadsheet");
            if (!targetPath) return;
          }
          const isCsv = getExtension(targetPath) === "csv";
          const bytes = sheetsToXlsxBytes(sheets, isCsv);
          await writeFileBytes(targetPath, bytes);
          const newTitle = targetPath.split(/[/\\]/).pop() || tab.title;
          onUpdateTabMeta({ path: targetPath, title: newTitle, bytes, dirty: false });
          onNotify(`Saved ${newTitle}`);
        } catch (err) {
          onNotify(`Save failed: ${String(err)}`);
        }
      },
      [sheets, tab.path, tab.title, onUpdateTabMeta, onNotify]
    );

    const handleExportPdf = useCallback(async () => {
      try {
        const base = tab.title.replace(/\.(xlsx|xls|csv)$/i, "");
        const pdfBytes = await sheetsToPdfBytes(sheets, base, evaluateSheetCell);
        onOpenNewPdfTab(`${base}.pdf`, pdfBytes);
        onNotify("Converted spreadsheet to PDF in a new tab!");
      } catch (err) {
        onNotify(`PDF export failed: ${String(err)}`);
      }
    }, [sheets, tab.title, onOpenNewPdfTab, onNotify]);

    useImperativeHandle(
      ref,
      () => ({
        save: handleSave,
        exportPdf: handleExportPdf,
        print: () => window.print(),
      }),
      [handleSave, handleExportPdf]
    );

    const colCount = currentSheet.rows[0]?.length || 12;
    const filterLower = filterText.trim().toLowerCase();

    return (
      <div className="editor-shell">
        <div className="editor-subbar">
          <div className="subbar-group">
            <button className="icon-btn" onClick={addRow} title="Insert Row Below">
              <Rows3 size={15} /> + Row
            </button>
            <button className="icon-btn" onClick={deleteRow} title="Delete Selected Row">
              <Trash2 size={14} /> Del Row
            </button>
            <button className="icon-btn" onClick={addColumn} title="Insert Column Right">
              <Columns3 size={15} /> + Col
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={() => sortBySelectedColumn(true)} title="Sort Column A → Z">
              <ArrowDownAZ size={15} />
            </button>
            <button className="icon-btn" onClick={() => sortBySelectedColumn(false)} title="Sort Column Z → A">
              <ArrowUpZA size={15} />
            </button>
          </div>

          <div className="subbar-group">
            <input
              type="text"
              placeholder="Quick filter rows..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              style={{
                height: 26,
                width: 150,
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg-surface)",
                padding: "0 8px",
                fontSize: 12,
                outline: "none",
                userSelect: "text",
              }}
            />
            <div className="divider-v" />
            <button className="icon-btn primary" style={{ height: 28 }} onClick={handleExportPdf}>
              <FileOutput size={14} /> Convert to PDF
            </button>
          </div>
        </div>

        {/* Formula Bar */}
        <div className="excel-formula-bar">
          <div className="cell-ref-box">{cellRefLabel}</div>
          <span style={{ color: "var(--text-muted)", fontSize: 12, fontStyle: "italic" }}>fx</span>
          <input
            className="formula-input"
            value={selectedRawValue}
            placeholder="Value or formula (e.g. =SUM(A1:A5), =A1+B1)"
            onChange={(e) => setCellValue(selected.r, selected.c, e.target.value)}
          />
        </div>

        {/* Spreadsheet Grid */}
        <div className="excel-grid-wrap">
          <table className="excel-table">
            <thead>
              <tr>
                <th className="corner-hdr" />
                {Array.from({ length: colCount }, (_, c) => (
                  <th key={c}>{colIndexToLetter(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {currentSheet.rows.map((row, r) => {
                if (filterLower && r > 0) {
                  const matches = row.some((v) => v.toLowerCase().includes(filterLower));
                  if (!matches) return null;
                }
                return (
                  <tr key={r}>
                    <th className="row-hdr">{r + 1}</th>
                    {row.map((rawVal, c) => {
                      const isSel = selected.r === r && selected.c === c;
                      const isEdit = editingCell?.r === r && editingCell?.c === c;
                      const displayVal = rawVal.startsWith("=")
                        ? evaluateSheetCell(currentSheet, r, c)
                        : rawVal;
                      return (
                        <td
                          key={c}
                          className={isSel ? "selected" : ""}
                          onClick={() => {
                            setSelected({ r, c });
                            if (editingCell && (editingCell.r !== r || editingCell.c !== c)) {
                              setEditingCell(null);
                            }
                          }}
                          onDoubleClick={() => {
                            setSelected({ r, c });
                            setEditingCell({ r, c });
                          }}
                        >
                          {isEdit ? (
                            <input
                              autoFocus
                              className="excel-cell-input"
                              value={rawVal}
                              onChange={(e) => setCellValue(r, c, e.target.value)}
                              onBlur={() => setEditingCell(null)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  setEditingCell(null);
                                  setSelected({ r: Math.min(currentSheet.rows.length - 1, r + 1), c });
                                } else if (e.key === "Tab") {
                                  e.preventDefault();
                                  setEditingCell(null);
                                  setSelected({ r, c: Math.min(colCount - 1, c + 1) });
                                } else if (e.key === "Escape") {
                                  setEditingCell(null);
                                }
                              }}
                            />
                          ) : (
                            <div
                              className="excel-cell-display"
                              style={{
                                fontWeight: r === 0 ? 600 : 400,
                                justifyContent:
                                  displayVal !== "" && !isNaN(Number(displayVal)) ? "flex-end" : "flex-start",
                              }}
                              title={rawVal}
                            >
                              {displayVal}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Sheet Tabs Bar */}
        <div className="sheet-tabs-bar">
          {sheets.map((sh, idx) => (
            <button
              key={idx}
              className={`sheet-tab-btn ${idx === activeSheetIdx ? "active" : ""}`}
              onClick={() => {
                setActiveSheetIdx(idx);
                setSelected({ r: 0, c: 0 });
                setEditingCell(null);
              }}
            >
              {sh.name}
            </button>
          ))}
          <button className="mini-icon-btn" onClick={addNewSheet} title="Add Sheet">
            <Plus size={14} />
          </button>
        </div>
      </div>
    );
  }
);
