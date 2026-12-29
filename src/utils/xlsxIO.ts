import * as XLSX from "xlsx";
import { CellNumberFormat, CellStyle, SheetData } from "../types/document";
import {
  DEFAULT_COL_WIDTH,
  MIN_SHEET_COLS,
  evaluateSheetCell,
  padColWidths,
  padSheetRows,
} from "./sheetCore";

export {
  DEFAULT_COL_WIDTH,
  colIndexToLetter,
  evaluateAndFormatSheetCell,
  evaluateSheetCell,
  evaluateSheetGrid,
  formatCellDisplay,
  padColWidths,
  padSheetRows,
} from "./sheetCore";

export function xlsxBytesToSheets(bytes: Uint8Array, isCsv = false): SheetData[] {
  const wb = XLSX.read(bytes, { type: "array", cellFormula: true, cellNF: true, cellStyles: true });
  if (wb.SheetNames.length === 0) {
    return [
      {
        name: "Sheet1",
        rows: padSheetRows([]),
        colWidths: padColWidths(undefined, MIN_SHEET_COLS),
        styles: {},
      },
    ];
  }

  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const ref = ws["!ref"];
    const styles: Record<string, CellStyle> = {};
    let rawRows: string[][] = [];

    if (ref) {
      const range = XLSX.utils.decode_range(ref);
      const rCount = Math.min(2000, range.e.r + 1);
      const cCount = Math.min(100, range.e.c + 1);
      rawRows = Array.from({ length: rCount }, () => Array(cCount).fill(""));

      for (let r = 0; r < rCount; r++) {
        for (let c = 0; c < cCount; c++) {
          const addr = XLSX.utils.encode_cell({ r, c });
          const cell = ws[addr];
          if (!cell) continue;
          if (cell.f) {
            rawRows[r][c] = "=" + cell.f;
          } else if (cell.v !== undefined && cell.v !== null) {
            rawRows[r][c] = String(cell.v);
          } else if (cell.w !== undefined) {
            rawRows[r][c] = String(cell.w);
          }

          const fmt = typeof cell.z === "string" ? cell.z : "";
          if (fmt.includes("$")) {
            styles[`${r}:${c}`] = { numFormat: "currency" };
          } else if (fmt.includes("%")) {
            styles[`${r}:${c}`] = { numFormat: "percent" };
          }
        }
      }
    }

    const padded = padSheetRows(rawRows);
    const colCount = padded[0]?.length || MIN_SHEET_COLS;
    const importedCols = (ws["!cols"] || []).map((col) => {
      if (!col) return DEFAULT_COL_WIDTH;
      if (col.wpx) return Math.max(56, Math.min(420, col.wpx));
      if (col.wch) return Math.max(56, Math.min(420, Math.round(col.wch * 8.2)));
      return DEFAULT_COL_WIDTH;
    });

    return {
      name: isCsv ? "Sheet1" : name,
      rows: padded,
      colWidths: padColWidths(importedCols, colCount),
      styles,
      freezeHeader: false,
    };
  });
}

function numFormatToExcelCode(fmt?: CellNumberFormat): string | undefined {
  if (fmt === "currency") return "$#,##0.00";
  if (fmt === "percent") return "0.0%";
  if (fmt === "number") return "#,##0.00";
  if (fmt === "integer") return "#,##0";
  return undefined;
}

export function sheetsToXlsxBytes(sheets: SheetData[], asCsv = false): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    let lastRow = 0;
    let lastCol = 0;
    sheet.rows.forEach((r, rIdx) => {
      r.forEach((v, cIdx) => {
        if (v !== "") {
          if (rIdx + 1 > lastRow) lastRow = rIdx + 1;
          if (cIdx + 1 > lastCol) lastCol = cIdx + 1;
        }
      });
    });

    const rowLimit = Math.max(1, lastRow);
    const colLimit = Math.max(1, lastCol);
    const ws: XLSX.WorkSheet = {};
    const evalCache = new Map<string, string>();

    for (let r = 0; r < rowLimit; r++) {
      for (let c = 0; c < colLimit; c++) {
        const val = sheet.rows[r]?.[c] ?? "";
        if (val === "") continue;
        const addr = XLSX.utils.encode_cell({ r, c });
        const cellStyle = sheet.styles?.[`${r}:${c}`];
        const z = numFormatToExcelCode(cellStyle?.numFormat);

        if (val.startsWith("=")) {
          const evaluated = evaluateSheetCell(sheet, r, c, 0, evalCache);
          const asNum = Number(evaluated);
          const cellObj: XLSX.CellObject =
            evaluated !== "" && !isNaN(asNum)
              ? { t: "n", f: val.slice(1), v: asNum }
              : { t: "s", f: val.slice(1), v: evaluated };
          if (z) cellObj.z = z;
          ws[addr] = cellObj;
        } else if (!isNaN(Number(val)) && val.trim() !== "") {
          const cellObj: XLSX.CellObject = { t: "n", v: Number(val) };
          if (z) cellObj.z = z;
          ws[addr] = cellObj;
        } else {
          ws[addr] = { t: "s", v: val };
        }
      }
    }

    ws["!ref"] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: rowLimit - 1, c: colLimit - 1 },
    });

    if (sheet.colWidths && sheet.colWidths.length > 0) {
      ws["!cols"] = sheet.colWidths
        .slice(0, colLimit)
        .map((w) => ({ wpx: w, wch: Math.max(6, Math.round(w / 8)) }));
    }

    XLSX.utils.book_append_sheet(wb, ws, sheet.name || "Sheet1");
  }

  if (asCsv) {
    const first = wb.Sheets[wb.SheetNames[0]];
    const csv = XLSX.utils.sheet_to_csv(first);
    return new TextEncoder().encode(csv);
  }
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Uint8Array(out);
}
