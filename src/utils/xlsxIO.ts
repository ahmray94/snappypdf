import * as XLSX from "xlsx";
import { SheetData } from "../types/document";

const MIN_ROWS = 30;
const MIN_COLS = 12;

export function padSheetRows(rawRows: string[][]): string[][] {
  const rowCount = Math.max(MIN_ROWS, rawRows.length + 5);
  let maxCol = MIN_COLS;
  for (const r of rawRows) {
    if (r.length + 2 > maxCol) maxCol = r.length + 2;
  }
  const out: string[][] = [];
  for (let r = 0; r < rowCount; r++) {
    const src = rawRows[r] || [];
    const row: string[] = [];
    for (let c = 0; c < maxCol; c++) {
      row.push(src[c] !== undefined && src[c] !== null ? String(src[c]) : "");
    }
    out.push(row);
  }
  return out;
}

export function xlsxBytesToSheets(bytes: Uint8Array, isCsv = false): SheetData[] {
  const wb = XLSX.read(bytes, { type: "array", raw: false });
  if (wb.SheetNames.length === 0) {
    return [{ name: "Sheet1", rows: padSheetRows([]) }];
  }
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: "",
      raw: false,
    });
    const strRows = aoa.map((row) =>
      (Array.isArray(row) ? row : []).map((v) => (v === undefined || v === null ? "" : String(v)))
    );
    return {
      name: isCsv ? "Sheet1" : name,
      rows: padSheetRows(strRows),
    };
  });
}

export function sheetsToXlsxBytes(sheets: SheetData[], asCsv = false): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    // Trim trailing completely empty rows & cols before saving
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
    const trimmed: unknown[][] = [];
    for (let r = 0; r < Math.max(1, lastRow); r++) {
      const row: unknown[] = [];
      for (let c = 0; c < Math.max(1, lastCol); c++) {
        const val = sheet.rows[r]?.[c] ?? "";
        // Convert plain numeric strings back to numbers for Excel compatibility
        if (val !== "" && !val.startsWith("=") && !isNaN(Number(val))) {
          row.push(Number(val));
        } else {
          row.push(val);
        }
      }
      trimmed.push(row);
    }
    const ws = XLSX.utils.aoa_to_sheet(trimmed);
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

export function colIndexToLetter(index: number): string {
  let n = index;
  let s = "";
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

function letterToColIndex(letters: string): number {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function parseCellRef(ref: string): { r: number; c: number } | null {
  const m = ref.toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  return { c: letterToColIndex(m[1]), r: parseInt(m[2], 10) - 1 };
}

export function evaluateSheetCell(
  sheet: SheetData,
  r: number,
  c: number,
  depth = 0
): string {
  const raw = sheet.rows[r]?.[c] ?? "";
  if (!raw.startsWith("=") || depth > 8) return raw;

  const expr = raw.slice(1).trim();
  const getNum = (rr: number, cc: number): number => {
    const v = evaluateSheetCell(sheet, rr, cc, depth + 1);
    const n = parseFloat(v);
    return isNaN(n) ? 0 : n;
  };

  const expandRange = (rangeStr: string): number[] => {
    const parts = rangeStr.split(":").map((s) => s.trim());
    if (parts.length === 2) {
      const a = parseCellRef(parts[0]);
      const b = parseCellRef(parts[1]);
      if (!a || !b) return [];
      const nums: number[] = [];
      for (let rr = Math.min(a.r, b.r); rr <= Math.max(a.r, b.r); rr++) {
        for (let cc = Math.min(a.c, b.c); cc <= Math.max(a.c, b.c); cc++) {
          const val = evaluateSheetCell(sheet, rr, cc, depth + 1);
          if (val !== "" && !isNaN(Number(val))) nums.push(Number(val));
        }
      }
      return nums;
    }
    const single = parseCellRef(parts[0]);
    if (single) {
      const val = evaluateSheetCell(sheet, single.r, single.c, depth + 1);
      return val !== "" && !isNaN(Number(val)) ? [Number(val)] : [];
    }
    const n = Number(parts[0]);
    return isNaN(n) ? [] : [n];
  };

  try {
    // Handle SUM, AVERAGE, AVG, MIN, MAX, COUNT
    const fnMatch = expr.match(/^(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\((.+)\)$/i);
    if (fnMatch) {
      const fn = fnMatch[1].toUpperCase();
      const args = fnMatch[2].split(",").flatMap((arg) => expandRange(arg.trim()));
      if (fn === "SUM") return String(Number(args.reduce((a, b) => a + b, 0).toFixed(6)));
      if (fn === "AVERAGE" || fn === "AVG")
        return args.length ? String(Number((args.reduce((a, b) => a + b, 0) / args.length).toFixed(6))) : "0";
      if (fn === "MIN") return args.length ? String(Math.min(...args)) : "0";
      if (fn === "MAX") return args.length ? String(Math.max(...args)) : "0";
      if (fn === "COUNT") return String(args.length);
    }

    // Simple arithmetic with cell references e.g. =A1+B1*2
    const replaced = expr.replace(/\b([A-Za-z]+\d+)\b/g, (match) => {
      const ref = parseCellRef(match);
      return ref ? String(getNum(ref.r, ref.c)) : "0";
    });
    if (/^[\d+\-*/().\s]+$/.test(replaced)) {
      // Safe arithmetic evaluation without arbitrary code
      const res = Function(`"use strict"; return (${replaced});`)();
      if (typeof res === "number" && isFinite(res)) {
        return String(Number(res.toFixed(6)));
      }
    }
    return raw;
  } catch {
    return "#ERR";
  }
}
