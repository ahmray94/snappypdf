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
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUpZA,
  BarChart3,
  Bold,
  ChevronDown,
  ChevronUp,
  Columns3,
  Copy,
  DollarSign,
  Eraser,
  FileOutput,
  Hash,
  Italic,
  PaintBucket,
  Palette,
  Percent,
  Plus,
  Redo2,
  Rows3,
  Search,
  Snowflake,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  CellStyle,
  CondFormatOp,
  DocumentTab,
  SheetChartKind,
  SheetCondFormatRule,
  SheetData,
} from "../types/document";
import { EditorHandle, JumpToTargetSpec } from "../types/editor";
import {
  DEFAULT_COL_WIDTH,
  colIndexToLetter,
  evaluateAndFormatSheetCell,
  evaluateSheetGrid,
  formatCellDisplay,
  padColWidths,
  padSheetRows,
  sheetsToXlsxBytes,
  xlsxBytesToSheets,
} from "../utils/xlsxIO";
import { evaluateCondFormatForCell } from "../utils/sheetCore";
import { ExcelChartPanel } from "./ExcelChartPanel";
import { sheetsToPdfBytes } from "../utils/pdfExport";
import { getExtension, pickSaveFile, writeFileBytes } from "../utils/tauriBridge";

interface ExcelEditorProps {
  tab: DocumentTab;
  isFocused?: boolean;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

interface CellPos {
  r: number;
  c: number;
}

function cloneSheets(sheets: SheetData[]): SheetData[] {
  return sheets.map((s) => ({
    name: s.name,
    rows: s.rows.map((r) => [...r]),
    colWidths: s.colWidths ? [...s.colWidths] : undefined,
    styles: s.styles ? { ...s.styles } : {},
    freezeHeader: s.freezeHeader,
    condFormats: s.condFormats ? s.condFormats.map((cf) => ({ ...cf })) : undefined,
    charts: s.charts ? s.charts.map((ch) => ({ ...ch })) : undefined,
  }));
}

function maxUndoForSheets(sheets: SheetData[]): number {
  let totalCells = 0;
  for (const sh of sheets) {
    totalCells += sh.rows.length * (sh.rows[0]?.length || 0);
  }
  return totalCells > 15000 ? 8 : 30;
}

export const ExcelEditor = forwardRef<EditorHandle, ExcelEditorProps>(
  ({ tab, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
    const [sheets, setSheets] = useState<SheetData[]>(() => {
      if (tab.initialSheets && tab.initialSheets.length > 0) {
        return tab.initialSheets.map((s) => ({
          ...s,
          colWidths: padColWidths(s.colWidths, s.rows[0]?.length || 14),
          styles: s.styles || {},
        }));
      }
      if (tab.bytes.length > 0) {
        try {
          return xlsxBytesToSheets(tab.bytes, getExtension(tab.title) === "csv");
        } catch {
          return [{ name: "Sheet1", rows: padSheetRows([]), colWidths: padColWidths(undefined, 14), styles: {} }];
        }
      }
      return [{ name: "Sheet1", rows: padSheetRows([]), colWidths: padColWidths(undefined, 14), styles: {} }];
    });

    const [activeSheetIdx, setActiveSheetIdx] = useState(0);
    const [selStart, setSelStart] = useState<CellPos>({ r: 0, c: 0 });
    const [selEnd, setSelEnd] = useState<CellPos>({ r: 0, c: 0 });
    const [isDraggingSel, setIsDraggingSel] = useState(false);
    const [editingCell, setEditingCell] = useState<CellPos | null>(null);
    const [filterText, setFilterText] = useState("");

    // Undo / Redo
    const undoStackRef = useRef<SheetData[][]>([]);
    const redoStackRef = useRef<SheetData[][]>([]);
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);

    // Rename sheet state
    const [renamingSheetIdx, setRenamingSheetIdx] = useState<number | null>(null);
    const [renameDraft, setRenameDraft] = useState("");

    // Find & Replace
    const [showSearch, setShowSearch] = useState(false);
    const [findQuery, setFindQuery] = useState("");
    const [replaceQuery, setReplaceQuery] = useState("");
    const [searchMatches, setSearchMatches] = useState<CellPos[]>([]);
    const [activeMatchIdx, setActiveMatchIdx] = useState(0);

    // Conditional formatting popover
    const [showCondPop, setShowCondPop] = useState(false);
    const [condThreshold, setCondThreshold] = useState("100");
    const [condContains, setCondContains] = useState("Overdue");

    // Column resize drag state & row virtualization viewport tracking
    const resizeRef = useRef<{ col: number; startX: number; startW: number } | null>(null);
    const gridWrapRef = useRef<HTMLDivElement>(null);
    const scrollRafRef = useRef<number | null>(null);
    const [gridScrollTop, setGridScrollTop] = useState(0);
    const [gridViewportHeight, setGridViewportHeight] = useState(640);

    useEffect(() => {
      const el = gridWrapRef.current;
      if (!el) return;
      setGridViewportHeight(el.clientHeight || 640);
      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver((entries) => {
        const h = entries[0]?.contentRect.height;
        if (h && h > 0) setGridViewportHeight(h);
      });
      ro.observe(el);
      return () => {
        ro.disconnect();
        if (scrollRafRef.current !== null) {
          window.cancelAnimationFrame(scrollRafRef.current);
          scrollRafRef.current = null;
        }
      };
    }, []);

    useEffect(() => {
      if (activeSheetIdx >= sheets.length) {
        setActiveSheetIdx(0);
      }
    }, [sheets.length, activeSheetIdx]);

    useEffect(() => {
      const onMouseUp = () => {
        setIsDraggingSel(false);
        resizeRef.current = null;
      };
      const onMouseMove = (e: MouseEvent) => {
        if (!resizeRef.current) return;
        const { col, startX, startW } = resizeRef.current;
        const nextW = Math.max(48, Math.min(480, Math.round(startW + (e.clientX - startX))));
        setSheets((prev) =>
          prev.map((sh, idx) => {
            if (idx !== activeSheetIdx) return sh;
            const widths = padColWidths(sh.colWidths, sh.rows[0]?.length || 14);
            widths[col] = nextW;
            return { ...sh, colWidths: widths };
          })
        );
      };
      window.addEventListener("mouseup", onMouseUp);
      window.addEventListener("mousemove", onMouseMove);
      return () => {
        window.removeEventListener("mouseup", onMouseUp);
        window.removeEventListener("mousemove", onMouseMove);
      };
    }, [activeSheetIdx]);

    const currentSheet = sheets[activeSheetIdx] || {
      name: "Sheet1",
      rows: padSheetRows([]),
      colWidths: padColWidths(undefined, 14),
      styles: {},
    };
    const rowCount = currentSheet.rows.length;
    const colCount = currentSheet.rows[0]?.length || 14;
    const colWidths = useMemo(
      () => padColWidths(currentSheet.colWidths, colCount),
      [currentSheet.colWidths, colCount]
    );

    // Precompute all formula values once per rows change with shared memoization
    const evaluatedGrid = useMemo(() => evaluateSheetGrid(currentSheet), [currentSheet.rows]);

    const minR = Math.min(selStart.r, selEnd.r);
    const maxR = Math.max(selStart.r, selEnd.r);
    const minC = Math.min(selStart.c, selEnd.c);
    const maxC = Math.max(selStart.c, selEnd.c);

    const selectedRawValue = currentSheet.rows[selStart.r]?.[selStart.c] ?? "";
    const selectedStyle = currentSheet.styles?.[`${selStart.r}:${selStart.c}`] || {};
    const cellRefLabel =
      minR === maxR && minC === maxC
        ? `${colIndexToLetter(selStart.c)}${selStart.r + 1}`
        : `${colIndexToLetter(minC)}${minR + 1}:${colIndexToLetter(maxC)}${maxR + 1}`;

    const commitMutation = useCallback(
      (updater: (prev: SheetData[]) => SheetData[], recordUndo = true) => {
        setSheets((prev) => {
          if (recordUndo) {
            const cap = maxUndoForSheets(prev);
            undoStackRef.current = [
              ...undoStackRef.current.slice(-(cap - 1)),
              cloneSheets(prev),
            ];
            redoStackRef.current = [];
            setCanUndo(true);
            setCanRedo(false);
          }
          return updater(prev);
        });
        onMarkDirty(true);
      },
      [onMarkDirty]
    );

    const pushUndoSnapshot = useCallback(() => {
      const cap = maxUndoForSheets(sheets);
      undoStackRef.current = [
        ...undoStackRef.current.slice(-(cap - 1)),
        cloneSheets(sheets),
      ];
      redoStackRef.current = [];
      setCanUndo(true);
      setCanRedo(false);
    }, [sheets]);

    const handleUndo = useCallback(() => {
      if (undoStackRef.current.length === 0) return;
      const previous = undoStackRef.current.pop()!;
      setSheets((cur) => {
        const cap = maxUndoForSheets(cur);
        redoStackRef.current = [...redoStackRef.current.slice(-(cap - 1)), cloneSheets(cur)];
        return previous;
      });
      setCanUndo(undoStackRef.current.length > 0);
      setCanRedo(true);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const handleRedo = useCallback(() => {
      if (redoStackRef.current.length === 0) return;
      const next = redoStackRef.current.pop()!;
      setSheets((cur) => {
        const cap = maxUndoForSheets(cur);
        undoStackRef.current = [...undoStackRef.current.slice(-(cap - 1)), cloneSheets(cur)];
        return next;
      });
      setCanUndo(true);
      setCanRedo(redoStackRef.current.length > 0);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const setCellValue = useCallback(
      (r: number, c: number, val: string, recordUndo = true) => {
        commitMutation(
          (prev) =>
            prev.map((sh, idx) => {
              if (idx !== activeSheetIdx) return sh;
              const nextRows = sh.rows.map((row, ri) => {
                if (ri !== r) return row;
                const copy = [...row];
                copy[c] = val;
                return copy;
              });
              return { ...sh, rows: nextRows };
            }),
          recordUndo
        );
      },
      [activeSheetIdx, commitMutation]
    );

    const applyStyleToSelection = useCallback(
      (patch: Partial<CellStyle> | null) => {
        commitMutation((prev) =>
          prev.map((sh, idx) => {
            if (idx !== activeSheetIdx) return sh;
            const nextStyles = { ...(sh.styles || {}) };
            for (let r = minR; r <= maxR; r++) {
              for (let c = minC; c <= maxC; c++) {
                const key = `${r}:${c}`;
                if (patch === null) {
                  delete nextStyles[key];
                } else {
                  nextStyles[key] = { ...(nextStyles[key] || {}), ...patch };
                }
              }
            }
            return { ...sh, styles: nextStyles };
          })
        );
      },
      [activeSheetIdx, commitMutation, minR, maxR, minC, maxC]
    );

    const clearSelectedCells = useCallback(() => {
      commitMutation((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const nextRows = sh.rows.map((row, ri) => {
            if (ri < minR || ri > maxR) return row;
            const copy = [...row];
            for (let c = minC; c <= maxC; c++) copy[c] = "";
            return copy;
          });
          return { ...sh, rows: nextRows };
        })
      );
    }, [activeSheetIdx, commitMutation, minR, maxR, minC, maxC]);

    // Copy / Paste TSV (compatible with MS Excel & Google Sheets)
    const copySelectionToClipboard = useCallback(
      async (cut = false) => {
        const lines: string[] = [];
        for (let r = minR; r <= maxR; r++) {
          const cols: string[] = [];
          for (let c = minC; c <= maxC; c++) {
            cols.push(currentSheet.rows[r]?.[c] ?? "");
          }
          lines.push(cols.join("\t"));
        }
        try {
          await navigator.clipboard.writeText(lines.join("\n"));
          if (cut) clearSelectedCells();
          onNotify(cut ? "Cut cells to clipboard" : "Copied selection");
        } catch {
          onNotify("Clipboard write unavailable");
        }
      },
      [minR, maxR, minC, maxC, currentSheet.rows, clearSelectedCells, onNotify]
    );

    const pasteFromText = useCallback(
      (text: string) => {
        const pastedRows = text
          .replace(/\r\n/g, "\n")
          .replace(/\r/g, "\n")
          .split("\n");
        if (pastedRows.length > 1 && pastedRows[pastedRows.length - 1] === "") {
          pastedRows.pop();
        }
        const grid = pastedRows.map((line) => line.split("\t"));
        if (grid.length === 0) return;

        commitMutation((prev) =>
          prev.map((sh, idx) => {
            if (idx !== activeSheetIdx) return sh;
            const neededRows = Math.max(sh.rows.length, selStart.r + grid.length + 2);
            const neededCols = Math.max(
              sh.rows[0]?.length || 14,
              selStart.c + Math.max(...grid.map((g) => g.length)) + 2
            );
            const nextRows = Array.from({ length: neededRows }, (_, r) => {
              const base = sh.rows[r] || [];
              return Array.from({ length: neededCols }, (_, c) => base[c] ?? "");
            });
            for (let dr = 0; dr < grid.length; dr++) {
              for (let dc = 0; dc < grid[dr].length; dc++) {
                nextRows[selStart.r + dr][selStart.c + dc] = grid[dr][dc];
              }
            }
            return {
              ...sh,
              rows: nextRows,
              colWidths: padColWidths(sh.colWidths, neededCols),
            };
          })
        );
        setSelEnd({
          r: selStart.r + grid.length - 1,
          c: selStart.c + Math.max(1, grid[0].length) - 1,
        });
      },
      [activeSheetIdx, commitMutation, selStart]
    );

    const addRow = () => {
      commitMutation((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const cols = sh.rows[0]?.length || 14;
          const nextRows = [...sh.rows];
          nextRows.splice(selStart.r + 1, 0, Array(cols).fill(""));
          // Shift styles below inserted row
          const nextStyles: Record<string, CellStyle> = {};
          for (const [k, st] of Object.entries(sh.styles || {})) {
            const [rs, cs] = k.split(":").map(Number);
            nextStyles[rs > selStart.r ? `${rs + 1}:${cs}` : k] = st;
          }
          return { ...sh, rows: nextRows, styles: nextStyles };
        })
      );
    };

    const deleteRow = () => {
      if (currentSheet.rows.length <= 1) return;
      commitMutation((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const nextRows = sh.rows.filter((_, ri) => ri !== selStart.r);
          const nextStyles: Record<string, CellStyle> = {};
          for (const [k, st] of Object.entries(sh.styles || {})) {
            const [rs, cs] = k.split(":").map(Number);
            if (rs === selStart.r) continue;
            nextStyles[rs > selStart.r ? `${rs - 1}:${cs}` : k] = st;
          }
          return { ...sh, rows: nextRows, styles: nextStyles };
        })
      );
      setSelStart((s) => ({ ...s, r: Math.max(0, Math.min(s.r, rowCount - 2)) }));
      setSelEnd((s) => ({ ...s, r: Math.max(0, Math.min(s.r, rowCount - 2)) }));
    };

    const addColumn = () => {
      commitMutation((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const nextRows = sh.rows.map((row) => {
            const copy = [...row];
            copy.splice(selStart.c + 1, 0, "");
            return copy;
          });
          const widths = padColWidths(sh.colWidths, sh.rows[0]?.length || 14);
          widths.splice(selStart.c + 1, 0, DEFAULT_COL_WIDTH);
          const nextStyles: Record<string, CellStyle> = {};
          for (const [k, st] of Object.entries(sh.styles || {})) {
            const [rs, cs] = k.split(":").map(Number);
            nextStyles[cs > selStart.c ? `${rs}:${cs + 1}` : k] = st;
          }
          return { ...sh, rows: nextRows, colWidths: widths, styles: nextStyles };
        })
      );
    };

    const deleteColumn = () => {
      if (colCount <= 1) return;
      commitMutation((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const nextRows = sh.rows.map((row) => row.filter((_, ci) => ci !== selStart.c));
          const widths = padColWidths(sh.colWidths, colCount).filter((_, ci) => ci !== selStart.c);
          const nextStyles: Record<string, CellStyle> = {};
          for (const [k, st] of Object.entries(sh.styles || {})) {
            const [rs, cs] = k.split(":").map(Number);
            if (cs === selStart.c) continue;
            nextStyles[cs > selStart.c ? `${rs}:${cs - 1}` : k] = st;
          }
          return { ...sh, rows: nextRows, colWidths: widths, styles: nextStyles };
        })
      );
      setSelStart((s) => ({ ...s, c: Math.max(0, Math.min(s.c, colCount - 2)) }));
      setSelEnd((s) => ({ ...s, c: Math.max(0, Math.min(s.c, colCount - 2)) }));
    };

    const autoFitColumn = (colIdx: number) => {
      let maxLen = 6;
      for (let r = 0; r < currentSheet.rows.length; r++) {
        const display = evaluateAndFormatSheetCell(currentSheet, r, colIdx);
        if (display.length > maxLen) maxLen = display.length;
      }
      const nextW = Math.max(68, Math.min(360, Math.round(maxLen * 7.8 + 20)));
      setSheets((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const widths = padColWidths(sh.colWidths, colCount);
          widths[colIdx] = nextW;
          return { ...sh, colWidths: widths };
        })
      );
    };

    const sortBySelectedColumn = (asc: boolean) => {
      commitMutation((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const header = sh.rows[0];
          const body = sh.rows.slice(1);
          const nonEmpty = body.filter((row) => row.some((v) => v.trim() !== ""));
          const empty = body.filter((row) => !row.some((v) => v.trim() !== ""));
          nonEmpty.sort((a, b) => {
            const va = a[selStart.c] ?? "";
            const vb = b[selStart.c] ?? "";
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
    };

    const toggleFreezeHeader = () => {
      setSheets((prev) =>
        prev.map((sh, idx) =>
          idx === activeSheetIdx ? { ...sh, freezeHeader: !sh.freezeHeader } : sh
        )
      );
    };

    const addNewSheet = () => {
      const nextNum = sheets.length + 1;
      commitMutation((prev) => [
        ...prev,
        {
          name: `Sheet${nextNum}`,
          rows: padSheetRows([]),
          colWidths: padColWidths(undefined, 14),
          styles: {},
        },
      ]);
      setActiveSheetIdx(sheets.length);
    };

    const duplicateCurrentSheet = () => {
      commitMutation((prev) => {
        const copy = cloneSheets([prev[activeSheetIdx]])[0];
        copy.name = `${copy.name} (Copy)`;
        const next = [...prev];
        next.splice(activeSheetIdx + 1, 0, copy);
        return next;
      });
      setActiveSheetIdx(activeSheetIdx + 1);
    };

    const deleteSheet = (idxToDel: number) => {
      if (sheets.length <= 1) return;
      commitMutation((prev) => prev.filter((_, i) => i !== idxToDel));
      setActiveSheetIdx((cur) => Math.max(0, cur >= idxToDel ? cur - 1 : cur));
    };

    const commitSheetRename = () => {
      if (renamingSheetIdx === null) return;
      const clean = renameDraft.trim() || `Sheet${renamingSheetIdx + 1}`;
      commitMutation((prev) =>
        prev.map((sh, i) => (i === renamingSheetIdx ? { ...sh, name: clean } : sh))
      );
      setRenamingSheetIdx(null);
    };

    // Find & Replace (debounced & reads precomputed evaluatedGrid in O(1))
    useEffect(() => {
      if (!showSearch || !findQuery.trim()) {
        setSearchMatches([]);
        setActiveMatchIdx(0);
        return;
      }
      const timer = window.setTimeout(() => {
        const q = findQuery.toLowerCase();
        const found: CellPos[] = [];
        currentSheet.rows.forEach((row, r) => {
          const evalRow = evaluatedGrid[r];
          row.forEach((raw, c) => {
            const evalVal = evalRow?.[c] ?? raw;
            const disp = formatCellDisplay(evalVal, currentSheet.styles?.[`${r}:${c}`]?.numFormat);
            if (raw.toLowerCase().includes(q) || disp.toLowerCase().includes(q)) {
              found.push({ r, c });
            }
          });
        });
        setSearchMatches(found);
        setActiveMatchIdx(0);
      }, 140);
      return () => window.clearTimeout(timer);
    }, [showSearch, findQuery, currentSheet, evaluatedGrid]);

    const jumpToMatch = (idx: number) => {
      if (searchMatches.length === 0) return;
      const wrapped = ((idx % searchMatches.length) + searchMatches.length) % searchMatches.length;
      setActiveMatchIdx(wrapped);
      const pos = searchMatches[wrapped];
      setSelStart(pos);
      setSelEnd(pos);
    };

    const handleReplaceOne = () => {
      if (!findQuery.trim()) return;
      const curRaw = currentSheet.rows[selStart.r]?.[selStart.c] ?? "";
      const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(escaped, "i");
      if (re.test(curRaw)) {
        setCellValue(selStart.r, selStart.c, curRaw.replace(re, replaceQuery));
        jumpToMatch(activeMatchIdx + 1);
      } else if (searchMatches.length > 0) {
        jumpToMatch(activeMatchIdx);
      }
    };

    const handleReplaceAll = () => {
      if (!findQuery.trim()) return;
      const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(escaped, "gi");
      let count = 0;
      commitMutation((prev) =>
        prev.map((sh, idx) => {
          if (idx !== activeSheetIdx) return sh;
          const nextRows = sh.rows.map((row) =>
            row.map((cell) => {
              if (!re.test(cell)) return cell;
              re.lastIndex = 0;
              return cell.replace(re, () => {
                count++;
                return replaceQuery;
              });
            })
          );
          return { ...sh, rows: nextRows };
        })
      );
      onNotify(count > 0 ? `Replaced ${count} match(es)` : "No matches found");
    };

    // Selection summary stats (Count / Sum / Avg) — O(1) lookup from precomputed grid
    const selectionStats = useMemo(() => {
      const cellsCount = (maxR - minR + 1) * (maxC - minC + 1);
      let nonEmpty = 0;
      let numCount = 0;
      let sum = 0;
      for (let r = minR; r <= maxR; r++) {
        const evalRow = evaluatedGrid[r];
        for (let c = minC; c <= maxC; c++) {
          const val = evalRow?.[c] ?? "";
          if (val.trim() !== "") {
            nonEmpty++;
            const n = Number(val);
            if (!isNaN(n)) {
              numCount++;
              sum += n;
            }
          }
        }
      }
      return { cellsCount, nonEmpty, numCount, sum, avg: numCount > 0 ? sum / numCount : 0 };
    }, [evaluatedGrid, minR, maxR, minC, maxC]);

    // Grid keyboard handler (navigation, copy/paste, undo/redo, quick type-to-edit)
    const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (editingCell) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (ctrl && k === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (ctrl && k === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (ctrl && k === "c") {
        e.preventDefault();
        copySelectionToClipboard(false);
        return;
      }
      if (ctrl && k === "x") {
        e.preventDefault();
        copySelectionToClipboard(true);
        return;
      }
      if (ctrl && k === "b") {
        e.preventDefault();
        applyStyleToSelection({ bold: !selectedStyle.bold });
        return;
      }
      if (ctrl && k === "i") {
        e.preventDefault();
        applyStyleToSelection({ italic: !selectedStyle.italic });
        return;
      }

      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        const dr = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
        const dc = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (e.shiftKey) {
          setSelEnd((prev) => ({
            r: Math.max(0, Math.min(rowCount - 1, prev.r + dr)),
            c: Math.max(0, Math.min(colCount - 1, prev.c + dc)),
          }));
        } else {
          const next = {
            r: Math.max(0, Math.min(rowCount - 1, selStart.r + dr)),
            c: Math.max(0, Math.min(colCount - 1, selStart.c + dc)),
          };
          setSelStart(next);
          setSelEnd(next);
        }
        return;
      }

      if (e.key === "Tab") {
        e.preventDefault();
        const nextC = Math.max(0, Math.min(colCount - 1, selStart.c + (e.shiftKey ? -1 : 1)));
        const next = { r: selStart.r, c: nextC };
        setSelStart(next);
        setSelEnd(next);
        return;
      }

      if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        pushUndoSnapshot();
        setEditingCell({ ...selStart });
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        clearSelectedCells();
        return;
      }

      // Start typing directly into selected cell (Excel-style)
      if (!ctrl && !e.altKey && e.key.length === 1) {
        e.preventDefault();
        setCellValue(selStart.r, selStart.c, e.key);
        setEditingCell({ ...selStart });
      }
    };

    const handleGridPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      if (editingCell) return;
      const text = e.clipboardData?.getData("text/plain");
      if (text) {
        e.preventDefault();
        pasteFromText(text);
      }
    };

    const handleSave = useCallback(
      async (saveAs = false) => {
        try {
          let targetPath = saveAs ? null : tab.path;
          // Force Save As .xlsx when opened from .xlsm/.xlsb/.xltx/.xltm/.xls so templates & macros are never overwritten
          if (targetPath && !/\.(xlsx|csv)$/i.test(targetPath)) {
            targetPath = null;
          }
          if (!targetPath) {
            const stem = tab.title.replace(/\.(xlsx|xls|xlsm|xlsb|xltx|xltm|csv)$/i, "");
            const defName = /\.csv$/i.test(tab.title) ? `${stem}.csv` : `${stem}.xlsx`;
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
        const base = tab.title.replace(/\.(xlsx|xls|xlsm|xlsb|xltx|xltm|csv)$/i, "");
        const pdfBytes = await sheetsToPdfBytes(sheets, base, evaluateAndFormatSheetCell);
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
        toggleSearch: () => setShowSearch((s) => !s),
        jumpToTarget: (target: JumpToTargetSpec) => {
          if (target.sheetIndex !== undefined && sheets[target.sheetIndex]) {
            setActiveSheetIdx(target.sheetIndex);
          }
          if (target.searchQuery) {
            setShowSearch(true);
            setFilterText(target.searchQuery);
          }
        },
        getSessionDraft: async () => ({ draftSheets: sheets }),
      }),
      [handleSave, handleExportPdf, sheets]
    );

    const filterLower = filterText.trim().toLowerCase();
    const rowHeight =
      typeof document !== "undefined" &&
      document.documentElement.getAttribute("data-density") === "compact"
        ? 22
        : 26;

    const visibleRowIndices = useMemo(() => {
      if (!filterLower) {
        const all = new Array<number>(currentSheet.rows.length);
        for (let i = 0; i < all.length; i++) all[i] = i;
        return all;
      }
      const out: number[] = [];
      for (let r = 0; r < currentSheet.rows.length; r++) {
        if (r === 0 || currentSheet.rows[r].some((v) => v.toLowerCase().includes(filterLower))) {
          out.push(r);
        }
      }
      return out;
    }, [currentSheet.rows, filterLower]);

    const shouldVirtualize = visibleRowIndices.length > 250;
    const pinnedRowIdx =
      shouldVirtualize && currentSheet.freezeHeader && visibleRowIndices[0] === 0 ? 0 : null;
    const bodyRowIndices =
      pinnedRowIdx !== null ? visibleRowIndices.slice(1) : visibleRowIndices;

    const { virtStart, virtEnd, topSpacerH, bottomSpacerH } = useMemo(() => {
      if (!shouldVirtualize) {
        return {
          virtStart: 0,
          virtEnd: bodyRowIndices.length,
          topSpacerH: 0,
          bottomSpacerH: 0,
        };
      }
      const overscan = 25;
      const start = Math.max(0, Math.floor(gridScrollTop / rowHeight) - overscan);
      const end = Math.min(
        bodyRowIndices.length,
        Math.ceil((gridScrollTop + gridViewportHeight) / rowHeight) + overscan
      );
      return {
        virtStart: start,
        virtEnd: end,
        topSpacerH: start * rowHeight,
        bottomSpacerH: Math.max(0, (bodyRowIndices.length - end) * rowHeight),
      };
    }, [shouldVirtualize, bodyRowIndices.length, gridScrollTop, gridViewportHeight, rowHeight]);

    const renderedBodyIndices = shouldVirtualize
      ? bodyRowIndices.slice(virtStart, virtEnd)
      : bodyRowIndices;

    const ensureRowVisible = useCallback(
      (targetRow: number) => {
        if (!shouldVirtualize) return;
        const wrap = gridWrapRef.current;
        if (!wrap) return;
        const pos = bodyRowIndices.indexOf(targetRow);
        if (pos < 0) return;
        const rowTop = pos * rowHeight;
        const rowBottom = rowTop + rowHeight;
        const visibleTop = wrap.scrollTop;
        const visibleBottom = visibleTop + (wrap.clientHeight || gridViewportHeight) - rowHeight * 2;
        if (rowTop < visibleTop) {
          wrap.scrollTop = Math.max(0, rowTop);
        } else if (rowBottom > visibleBottom) {
          wrap.scrollTop = Math.max(0, rowBottom - (wrap.clientHeight || gridViewportHeight) + rowHeight * 3);
        }
      },
      [shouldVirtualize, bodyRowIndices, rowHeight, gridViewportHeight]
    );

    const handleGridScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
      const nextTop = e.currentTarget.scrollTop;
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null;
        setGridScrollTop(nextTop);
      });
    }, []);

    useEffect(() => {
      ensureRowVisible(selStart.r);
    }, [selStart.r, ensureRowVisible]);

    const addCondRule = (op: CondFormatOp, value: string, bg: string, color: string, bold = true) => {
      const rule: SheetCondFormatRule = {
        id: `cf-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        range: cellRefLabel,
        op,
        value,
        bg,
        color,
        bold,
      };
      commitMutation((prev) =>
        prev.map((sh, idx) =>
          idx === activeSheetIdx ? { ...sh, condFormats: [...(sh.condFormats || []), rule] } : sh
        )
      );
      onNotify(`Added conditional format on ${cellRefLabel}`);
    };

    const removeCondRule = (ruleId: string) => {
      commitMutation((prev) =>
        prev.map((sh, idx) =>
          idx === activeSheetIdx
            ? { ...sh, condFormats: (sh.condFormats || []).filter((r) => r.id !== ruleId) }
            : sh
        )
      );
    };

    const addChartFromSelection = (kind: SheetChartKind = "bar") => {
      let labelRange = "";
      let valueRange = cellRefLabel;
      if (maxC > minC) {
        labelRange = `${colIndexToLetter(minC)}${minR + 1}:${colIndexToLetter(minC)}${maxR + 1}`;
        valueRange = `${colIndexToLetter(minC + 1)}${minR + 1}:${colIndexToLetter(minC + 1)}${maxR + 1}`;
      } else {
        // Single column selected: use column A as labels if available and different
        if (minC > 0) {
          labelRange = `A${minR + 1}:A${maxR + 1}`;
        }
        valueRange = `${colIndexToLetter(minC)}${minR + 1}:${colIndexToLetter(minC)}${maxR + 1}`;
      }
      const chartId = `ch-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      commitMutation((prev) =>
        prev.map((sh, idx) =>
          idx === activeSheetIdx
            ? {
                ...sh,
                charts: [
                  ...(sh.charts || []),
                  {
                    id: chartId,
                    title: `${sh.name} Chart ${(sh.charts?.length || 0) + 1}`,
                    kind,
                    labelRange,
                    valueRange,
                  },
                ],
              }
            : sh
        )
      );
      onNotify(`Created ${kind.toUpperCase()} chart from ${valueRange}!`);
    };

    const changeChartKind = (chartId: string, kind: SheetChartKind) => {
      commitMutation((prev) =>
        prev.map((sh, idx) =>
          idx === activeSheetIdx
            ? {
                ...sh,
                charts: (sh.charts || []).map((ch) => (ch.id === chartId ? { ...ch, kind } : ch)),
              }
            : sh
        )
      );
    };

    const removeChart = (chartId: string) => {
      commitMutation((prev) =>
        prev.map((sh, idx) =>
          idx === activeSheetIdx
            ? { ...sh, charts: (sh.charts || []).filter((ch) => ch.id !== chartId) }
            : sh
        )
      );
    };

    const renderGridRow = (r: number) => {
      const row = currentSheet.rows[r];
      if (!row) return null;
      const isFrozenRow = Boolean(currentSheet.freezeHeader && r === 0);
      return (
        <tr key={r} className={isFrozenRow ? "excel-frozen-row" : undefined}>
          <th
            className="row-hdr"
            style={{
              background: r >= minR && r <= maxR ? "var(--accent-soft)" : undefined,
              color: r >= minR && r <= maxR ? "var(--accent)" : undefined,
            }}
          >
            {r + 1}
          </th>
          {row.map((rawVal, c) => {
            const isAnchor = selStart.r === r && selStart.c === c;
            const inRange = r >= minR && r <= maxR && c >= minC && c <= maxC;
            const isEdit = editingCell?.r === r && editingCell?.c === c;
            const cellStyle = currentSheet.styles?.[`${r}:${c}`];
            const rawEvaluated = evaluatedGrid[r]?.[c] ?? rawVal;
            const condStyle = evaluateCondFormatForCell(currentSheet, r, c, rawEvaluated);
            const displayVal = formatCellDisplay(rawEvaluated, cellStyle?.numFormat);
            const isNumeric = rawEvaluated !== "" && !isNaN(Number(rawEvaluated));
            const justify =
              cellStyle?.align === "center"
                ? "center"
                : cellStyle?.align === "right"
                ? "flex-end"
                : cellStyle?.align === "left"
                ? "flex-start"
                : isNumeric
                ? "flex-end"
                : "flex-start";

            return (
              <td
                key={c}
                className={`${isAnchor ? "selected" : ""} ${inRange && !isAnchor ? "in-range" : ""}`}
                style={{
                  width: colWidths[c],
                  minWidth: colWidths[c],
                  background:
                    condStyle?.bg ||
                    cellStyle?.bg ||
                    (isFrozenRow ? "var(--bg-subtle)" : undefined),
                }}
                onMouseDown={(e) => {
                  if (editingCell && (editingCell.r !== r || editingCell.c !== c)) {
                    setEditingCell(null);
                  }
                  if (e.shiftKey) {
                    setSelEnd({ r, c });
                  } else {
                    setSelStart({ r, c });
                    setSelEnd({ r, c });
                    setIsDraggingSel(true);
                  }
                }}
                onMouseEnter={() => {
                  if (isDraggingSel) {
                    setSelEnd({ r, c });
                  }
                }}
                onDoubleClick={() => {
                  pushUndoSnapshot();
                  setSelStart({ r, c });
                  setSelEnd({ r, c });
                  setEditingCell({ r, c });
                }}
              >
                {isEdit ? (
                  <input
                    autoFocus
                    className="excel-cell-input"
                    value={rawVal}
                    onChange={(e) => setCellValue(r, c, e.target.value, false)}
                    onBlur={() => setEditingCell(null)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        setEditingCell(null);
                        const next = { r: Math.min(rowCount - 1, r + 1), c };
                        setSelStart(next);
                        setSelEnd(next);
                        gridWrapRef.current?.focus();
                      } else if (e.key === "Tab") {
                        e.preventDefault();
                        setEditingCell(null);
                        const next = { r, c: Math.min(colCount - 1, c + (e.shiftKey ? -1 : 1)) };
                        setSelStart(next);
                        setSelEnd(next);
                        gridWrapRef.current?.focus();
                      } else if (e.key === "Escape") {
                        setEditingCell(null);
                        gridWrapRef.current?.focus();
                      }
                    }}
                  />
                ) : (
                  <div
                    className="excel-cell-display"
                    style={{
                      fontWeight:
                        condStyle?.bold !== undefined
                          ? condStyle.bold
                            ? 700
                            : 400
                          : cellStyle?.bold !== undefined
                          ? cellStyle.bold
                            ? 700
                            : 400
                          : r === 0
                          ? 600
                          : 400,
                      fontStyle: cellStyle?.italic ? "italic" : "normal",
                      color: condStyle?.color || cellStyle?.color || undefined,
                      justifyContent: justify,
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
    };

    return (
      <div className="editor-shell">
        <div className="editor-subbar" style={{ overflowX: "auto", flexWrap: "nowrap" }}>
          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <button className="icon-btn" onClick={handleUndo} disabled={!canUndo} title="Undo (Ctrl+Z)">
              <Undo2 size={14} />
            </button>
            <button className="icon-btn" onClick={handleRedo} disabled={!canRedo} title="Redo (Ctrl+Y)">
              <Redo2 size={14} />
            </button>
            <div className="divider-v" />

            <button
              className={`icon-btn ${selectedStyle.bold ? "active" : ""}`}
              onClick={() => applyStyleToSelection({ bold: !selectedStyle.bold })}
              title="Bold (Ctrl+B)"
            >
              <Bold size={14} />
            </button>
            <button
              className={`icon-btn ${selectedStyle.italic ? "active" : ""}`}
              onClick={() => applyStyleToSelection({ italic: !selectedStyle.italic })}
              title="Italic (Ctrl+I)"
            >
              <Italic size={14} />
            </button>

            <label className="icon-btn" title="Text Color" style={{ position: "relative", padding: "0 6px" }}>
              <Palette size={14} style={{ color: selectedStyle.color || "var(--text-primary)" }} />
              <input
                type="color"
                value={selectedStyle.color || "#14171f"}
                onChange={(e) => applyStyleToSelection({ color: e.target.value })}
                style={{ position: "absolute", opacity: 0, inset: 0, cursor: "pointer" }}
              />
            </label>
            <label className="icon-btn" title="Cell Fill Color" style={{ position: "relative", padding: "0 6px" }}>
              <PaintBucket size={14} />
              <span
                style={{
                  position: "absolute",
                  bottom: 4,
                  left: 7,
                  right: 7,
                  height: 3,
                  borderRadius: 2,
                  background: selectedStyle.bg || "#fef08a",
                }}
              />
              <input
                type="color"
                value={selectedStyle.bg || "#fef08a"}
                onChange={(e) => applyStyleToSelection({ bg: e.target.value })}
                style={{ position: "absolute", opacity: 0, inset: 0, cursor: "pointer" }}
              />
            </label>
            <button
              className="icon-btn"
              onClick={() => applyStyleToSelection(null)}
              title="Clear Formatting"
            >
              <Eraser size={13} />
            </button>

            <div className="divider-v" />
            <button
              className={`icon-btn ${selectedStyle.align === "left" ? "active" : ""}`}
              onClick={() => applyStyleToSelection({ align: "left" })}
              title="Align Left"
            >
              <AlignLeft size={14} />
            </button>
            <button
              className={`icon-btn ${selectedStyle.align === "center" ? "active" : ""}`}
              onClick={() => applyStyleToSelection({ align: "center" })}
              title="Align Center"
            >
              <AlignCenter size={14} />
            </button>
            <button
              className={`icon-btn ${selectedStyle.align === "right" ? "active" : ""}`}
              onClick={() => applyStyleToSelection({ align: "right" })}
              title="Align Right"
            >
              <AlignRight size={14} />
            </button>

            <div className="divider-v" />
            <button
              className={`icon-btn ${selectedStyle.numFormat === "currency" ? "active" : ""}`}
              onClick={() =>
                applyStyleToSelection({
                  numFormat: selectedStyle.numFormat === "currency" ? "general" : "currency",
                })
              }
              title="Format as Currency ($)"
            >
              <DollarSign size={14} />
            </button>
            <button
              className={`icon-btn ${selectedStyle.numFormat === "percent" ? "active" : ""}`}
              onClick={() =>
                applyStyleToSelection({
                  numFormat: selectedStyle.numFormat === "percent" ? "general" : "percent",
                })
              }
              title="Format as Percent (%)"
            >
              <Percent size={13} />
            </button>
            <button
              className={`icon-btn ${selectedStyle.numFormat === "number" ? "active" : ""}`}
              onClick={() =>
                applyStyleToSelection({
                  numFormat: selectedStyle.numFormat === "number" ? "general" : "number",
                })
              }
              title="Format as Number (1,234.56)"
            >
              <Hash size={13} />
            </button>

            <div className="divider-v" />
            <button className="icon-btn" onClick={addRow} title="Insert Row Below">
              <Rows3 size={14} /> +Row
            </button>
            <button className="icon-btn" onClick={deleteRow} title="Delete Selected Row">
              <Trash2 size={13} /> Row
            </button>
            <button className="icon-btn" onClick={addColumn} title="Insert Column Right">
              <Columns3 size={14} /> +Col
            </button>
            <button className="icon-btn" onClick={deleteColumn} title="Delete Selected Column">
              <Trash2 size={13} /> Col
            </button>

            <div className="divider-v" />
            <button className="icon-btn" onClick={() => sortBySelectedColumn(true)} title="Sort Column A → Z">
              <ArrowDownAZ size={14} />
            </button>
            <button className="icon-btn" onClick={() => sortBySelectedColumn(false)} title="Sort Column Z → A">
              <ArrowUpZA size={14} />
            </button>
            <button
              className={`icon-btn ${currentSheet.freezeHeader ? "active" : ""}`}
              onClick={toggleFreezeHeader}
              title="Freeze Top Header Row"
            >
              <Snowflake size={14} />
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${showCondPop ? "active" : ""}`}
              onClick={() => setShowCondPop((s) => !s)}
              title="Conditional Formatting (auto-highlight values in selected range)"
            >
              <Sparkles size={13} /> Format
            </button>
            <button
              className="icon-btn"
              onClick={() => addChartFromSelection("bar")}
              title="Create a Bar / Line / Pie Chart from selected range (exports to PDF!)"
            >
              <BarChart3 size={14} /> Chart
            </button>
          </div>

          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <input
              type="text"
              placeholder="Filter rows..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              style={{
                height: 26,
                width: 120,
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg-surface)",
                padding: "0 8px",
                fontSize: 12,
                outline: "none",
                userSelect: "text",
              }}
            />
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

        {/* Formula Bar */}
        <div className="excel-formula-bar">
          <div className="cell-ref-box">{cellRefLabel}</div>
          <span style={{ color: "var(--text-muted)", fontSize: 12, fontStyle: "italic" }}>fx</span>
          <input
            className="formula-input"
            value={selectedRawValue}
            placeholder="Value or formula (e.g. =SUM(A1:A5), =IF(B2>100,&quot;High&quot;,&quot;OK&quot;), =SUMIF(...))"
            onChange={(e) => setCellValue(selStart.r, selStart.c, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                gridWrapRef.current?.focus();
              }
            }}
          />
        </div>

        {/* Find & Replace Popover */}
        {showSearch && (
          <div
            className="search-popover"
            style={{ top: 82, flexDirection: "column", alignItems: "stretch", gap: 6, width: 320 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <input
                autoFocus
                placeholder="Find in sheet..."
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") jumpToMatch(activeMatchIdx + (e.shiftKey ? -1 : 1));
                  if (e.key === "Escape") setShowSearch(false);
                }}
                style={{ flex: 1, userSelect: "text" }}
              />
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 38, textAlign: "center" }}>
                {searchMatches.length > 0 ? `${activeMatchIdx + 1}/${searchMatches.length}` : "0"}
              </span>
              <button className="mini-icon-btn" onClick={() => jumpToMatch(activeMatchIdx - 1)} title="Previous">
                <ChevronUp size={14} />
              </button>
              <button className="mini-icon-btn" onClick={() => jumpToMatch(activeMatchIdx + 1)} title="Next">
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

        {/* Conditional Formatting Bar */}
        {showCondPop && (
          <div className="excel-cond-bar">
            <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--accent)" }}>
              Range {cellRefLabel}:
            </span>
            <button
              className="icon-btn"
              style={{ height: 24, fontSize: 11, color: "#b91c1c" }}
              onClick={() => addCondRule("neg", "0", "#fee2e2", "#991b1b")}
            >
              Negative Red
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <input
                type="number"
                value={condThreshold}
                onChange={(e) => setCondThreshold(e.target.value)}
                style={{ width: 60, height: 24, fontSize: 11, padding: "0 5px", borderRadius: 5, border: "1px solid var(--border)", background: "var(--bg-surface)", userSelect: "text" }}
              />
              <button
                className="icon-btn"
                style={{ height: 24, fontSize: 11, color: "#15803d" }}
                onClick={() => addCondRule("gt", condThreshold, "#dcfce7", "#166534")}
              >
                &gt; Green
              </button>
              <button
                className="icon-btn"
                style={{ height: 24, fontSize: 11, color: "#b45309" }}
                onClick={() => addCondRule("lt", condThreshold, "#fef3c7", "#92400e")}
              >
                &lt; Amber
              </button>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <input
                type="text"
                value={condContains}
                onChange={(e) => setCondContains(e.target.value)}
                placeholder="text..."
                style={{ width: 78, height: 24, fontSize: 11, padding: "0 5px", borderRadius: 5, border: "1px solid var(--border)", background: "var(--bg-surface)", userSelect: "text" }}
              />
              <button
                className="icon-btn"
                style={{ height: 24, fontSize: 11, color: "#1d4ed8" }}
                onClick={() => addCondRule("contains", condContains, "#dbeafe", "#1e40af")}
              >
                Contains Blue
              </button>
            </div>
            {(currentSheet.condFormats || []).map((rule) => (
              <span key={rule.id} className="merge-field-chip" style={{ background: rule.bg, color: rule.color, borderColor: rule.color }}>
                {rule.range} ({rule.op} {rule.value})
                <button
                  type="button"
                  style={{ border: "none", background: "transparent", cursor: "pointer", padding: "0 0 0 3px", color: "inherit", fontWeight: 700 }}
                  onClick={() => removeCondRule(rule.id)}
                >
                  ×
                </button>
              </span>
            ))}
            <button className="mini-icon-btn" style={{ marginLeft: "auto" }} onClick={() => setShowCondPop(false)}>
              <X size={13} />
            </button>
          </div>
        )}

        {/* Active Sheet Charts */}
        <ExcelChartPanel
          sheet={currentSheet}
          evaluatedGrid={evaluatedGrid}
          onChangeKind={changeChartKind}
          onRemoveChart={removeChart}
        />

        {/* Spreadsheet Grid */}
        <div
          ref={gridWrapRef}
          className="excel-grid-wrap"
          tabIndex={0}
          onKeyDown={handleGridKeyDown}
          onPaste={handleGridPaste}
          onScroll={handleGridScroll}
          style={{ outline: "none" }}
        >
          <table className="excel-table">
            <colgroup>
              <col style={{ width: 42 }} />
              {colWidths.map((w, c) => (
                <col key={c} style={{ width: w }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th className="corner-hdr" />
                {Array.from({ length: colCount }, (_, c) => (
                  <th
                    key={c}
                    style={{
                      position: "sticky",
                      top: 0,
                      width: colWidths[c],
                      minWidth: colWidths[c],
                      background: c >= minC && c <= maxC ? "var(--accent-soft)" : undefined,
                      color: c >= minC && c <= maxC ? "var(--accent)" : undefined,
                    }}
                  >
                    {colIndexToLetter(c)}
                    <div
                      className="col-resize-handle"
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        resizeRef.current = { col: c, startX: e.clientX, startW: colWidths[c] };
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        autoFitColumn(c);
                      }}
                      title="Drag to resize • Double-click to auto-fit"
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pinnedRowIdx !== null && renderGridRow(pinnedRowIdx)}
              {topSpacerH > 0 && (
                <tr aria-hidden="true" style={{ height: topSpacerH }}>
                  <td colSpan={colCount + 1} style={{ padding: 0, border: 0, height: topSpacerH }} />
                </tr>
              )}
              {renderedBodyIndices.map((r) => renderGridRow(r))}
              {bottomSpacerH > 0 && (
                <tr aria-hidden="true" style={{ height: bottomSpacerH }}>
                  <td colSpan={colCount + 1} style={{ padding: 0, border: 0, height: bottomSpacerH }} />
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Sheet Tabs + Selection Summary Status Bar */}
        <div className="sheet-tabs-bar" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 4, overflowX: "auto" }}>
            {sheets.map((sh, idx) => (
              <div key={idx} style={{ display: "flex", alignItems: "center", gap: 2 }}>
                {renamingSheetIdx === idx ? (
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={commitSheetRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitSheetRename();
                      if (e.key === "Escape") setRenamingSheetIdx(null);
                    }}
                    style={{
                      height: 24,
                      width: 92,
                      fontSize: 12,
                      padding: "0 6px",
                      borderRadius: 5,
                      border: "1px solid var(--accent)",
                      background: "var(--bg-surface)",
                      outline: "none",
                      userSelect: "text",
                    }}
                  />
                ) : (
                  <button
                    className={`sheet-tab-btn ${idx === activeSheetIdx ? "active" : ""}`}
                    onClick={() => {
                      setActiveSheetIdx(idx);
                      setSelStart({ r: 0, c: 0 });
                      setSelEnd({ r: 0, c: 0 });
                      setEditingCell(null);
                    }}
                    onDoubleClick={() => {
                      setRenamingSheetIdx(idx);
                      setRenameDraft(sh.name);
                    }}
                    title="Double-click to rename sheet"
                  >
                    {sh.name}
                  </button>
                )}
                {sheets.length > 1 && idx === activeSheetIdx && (
                  <button
                    className="mini-icon-btn danger"
                    onClick={() => deleteSheet(idx)}
                    title={`Delete ${sh.name}`}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            ))}
            <button className="mini-icon-btn" onClick={addNewSheet} title="Add Sheet">
              <Plus size={14} />
            </button>
            <button className="mini-icon-btn" onClick={duplicateCurrentSheet} title="Duplicate Current Sheet">
              <Copy size={12} />
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 11.5, color: "var(--text-secondary)", flexShrink: 0 }}>
            {selectionStats.cellsCount > 1 && (
              <>
                <span>Count: <strong>{selectionStats.nonEmpty}</strong></span>
                {selectionStats.numCount > 0 && (
                  <>
                    <span>Sum: <strong>{Number(selectionStats.sum.toFixed(4)).toLocaleString()}</strong></span>
                    <span>Avg: <strong>{Number(selectionStats.avg.toFixed(4)).toLocaleString()}</strong></span>
                  </>
                )}
              </>
            )}
            <span style={{ color: "var(--text-muted)" }}>
              Double-click sheet to rename • Ctrl+C/V ranges
            </span>
          </div>
        </div>
      </div>
    );
  }
);
