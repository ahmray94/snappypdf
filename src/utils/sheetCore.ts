import { CellNumberFormat, SheetData } from "../types/document";

export const MIN_SHEET_ROWS = 35;
export const MIN_SHEET_COLS = 14;
export const DEFAULT_COL_WIDTH = 112;

export function padSheetRows(rawRows: string[][]): string[][] {
  const rowCount = Math.max(MIN_SHEET_ROWS, rawRows.length + 8);
  let maxCol = MIN_SHEET_COLS;
  for (const r of rawRows) {
    if (r.length + 3 > maxCol) maxCol = r.length + 3;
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

export function padColWidths(widths: number[] | undefined, colCount: number): number[] {
  const out: number[] = [];
  for (let c = 0; c < colCount; c++) {
    const w = widths?.[c];
    out.push(w && w >= 48 ? Math.round(w) : DEFAULT_COL_WIDTH);
  }
  return out;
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
  const m = ref.replace(/\$/g, "").toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  return { c: letterToColIndex(m[1]), r: parseInt(m[2], 10) - 1 };
}

function splitTopLevelArgs(argStr: string): string[] {
  const args: string[] = [];
  let cur = "";
  let depth = 0;
  let inQuotes = false;
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === '"' && argStr[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      cur += ch;
    } else if (!inQuotes && ch === "(") {
      depth++;
      cur += ch;
    } else if (!inQuotes && ch === ")") {
      depth--;
      cur += ch;
    } else if (!inQuotes && depth === 0 && ch === ",") {
      args.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim() || args.length > 0) args.push(cur.trim());
  return args;
}

function stripQuotes(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function matchesCriteria(cellVal: string, criteriaRaw: string): boolean {
  const crit = stripQuotes(criteriaRaw).trim();
  const cmpMatch = crit.match(/^(>=|<=|<>|!=|>|<|=)(.*)$/);
  if (cmpMatch) {
    const op = cmpMatch[1];
    const rhs = cmpMatch[2].trim();
    const ln = Number(cellVal);
    const rn = Number(rhs);
    const bothNum = cellVal !== "" && rhs !== "" && !isNaN(ln) && !isNaN(rn);
    if (op === "=") return bothNum ? ln === rn : cellVal.toLowerCase() === rhs.toLowerCase();
    if (op === "!=" || op === "<>")
      return bothNum ? ln !== rn : cellVal.toLowerCase() !== rhs.toLowerCase();
    if (!bothNum) return false;
    if (op === ">") return ln > rn;
    if (op === "<") return ln < rn;
    if (op === ">=") return ln >= rn;
    if (op === "<=") return ln <= rn;
  }
  const ln = Number(cellVal);
  const rn = Number(crit);
  if (cellVal !== "" && crit !== "" && !isNaN(ln) && !isNaN(rn)) {
    return ln === rn;
  }
  return cellVal.toLowerCase() === crit.toLowerCase();
}

function evaluateFormulaExpr(
  sheet: SheetData,
  expr: string,
  depth: number,
  cache?: Map<string, string>,
  visiting?: Set<string>
): string {
  if (depth > 14) return "#REF!";
  const trimmed = expr.trim();
  if (!trimmed) return "";

  if (
    trimmed.startsWith('"') &&
    trimmed.endsWith('"') &&
    !trimmed.slice(1, -1).includes('"')
  ) {
    return trimmed.slice(1, -1);
  }

  const getCellRawEval = (rr: number, cc: number): string => {
    return evaluateSheetCell(sheet, rr, cc, depth + 1, cache, visiting);
  };

  const expandRangeCells = (rangeStr: string): string[] => {
    const parts = rangeStr.split(":").map((s) => s.trim());
    if (parts.length === 2) {
      const a = parseCellRef(parts[0]);
      const b = parseCellRef(parts[1]);
      if (!a || !b) return [];
      const sheetMaxR = Math.max(0, sheet.rows.length - 1);
      let sheetMaxC = 0;
      for (let i = 0; i < sheet.rows.length; i++) {
        const len = sheet.rows[i]?.length ?? 0;
        if (len - 1 > sheetMaxC) sheetMaxC = len - 1;
      }
      const r0 = Math.max(0, Math.min(a.r, b.r));
      const r1 = Math.min(Math.max(a.r, b.r), sheetMaxR);
      const c0 = Math.max(0, Math.min(a.c, b.c));
      const c1 = Math.min(Math.max(a.c, b.c), sheetMaxC);
      if (r0 > r1 || c0 > c1) return [];
      const MAX_RANGE_CELLS = 50000;
      const vals: string[] = [];
      let count = 0;
      outer: for (let rr = r0; rr <= r1; rr++) {
        for (let cc = c0; cc <= c1; cc++) {
          vals.push(getCellRawEval(rr, cc));
          count++;
          if (count >= MAX_RANGE_CELLS) break outer;
        }
      }
      return vals;
    }
    const single = parseCellRef(parts[0]);
    if (single) return [getCellRawEval(single.r, single.c)];
    return [evaluateFormulaExpr(sheet, rangeStr, depth + 1, cache, visiting)];
  };

  const expandRangeNums = (rangeStr: string): number[] => {
    return expandRangeCells(rangeStr)
      .filter((v) => v !== "" && !isNaN(Number(v)))
      .map((v) => Number(v));
  };

  const evalCondition = (condStr: string): boolean => {
    const m = condStr.match(/^(.+?)(>=|<=|<>|!=|=|>|<)(.+)$/);
    if (!m) {
      const v = evaluateFormulaExpr(sheet, condStr, depth + 1, cache, visiting).toLowerCase();
      return v === "true" || (v !== "" && v !== "0" && v !== "false");
    }
    const left = evaluateFormulaExpr(sheet, m[1], depth + 1, cache, visiting);
    const op = m[2];
    const right = evaluateFormulaExpr(sheet, m[3], depth + 1, cache, visiting);
    const ln = Number(left);
    const rn = Number(right);
    const bothNum = left !== "" && right !== "" && !isNaN(ln) && !isNaN(rn);
    if (op === "=") return bothNum ? ln === rn : left.toLowerCase() === right.toLowerCase();
    if (op === "!=" || op === "<>")
      return bothNum ? ln !== rn : left.toLowerCase() !== right.toLowerCase();
    if (op === ">") return bothNum ? ln > rn : left > right;
    if (op === "<") return bothNum ? ln < rn : left < right;
    if (op === ">=") return bothNum ? ln >= rn : left >= right;
    if (op === "<=") return bothNum ? ln <= rn : left <= right;
    return false;
  };

  const fnMatch = trimmed.match(/^([A-Z][A-Z0-9_]*)\(([\s\S]*)\)$/i);
  if (fnMatch) {
    let parenDepth = 0;
    let inQuotes = false;
    let wrapsEntire = true;
    const startIdx = trimmed.indexOf("(");
    for (let i = startIdx; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === '"') inQuotes = !inQuotes;
      if (!inQuotes) {
        if (ch === "(") parenDepth++;
        else if (ch === ")") parenDepth--;
        if (parenDepth === 0 && i < trimmed.length - 1) {
          wrapsEntire = false;
          break;
        }
      }
    }

    if (wrapsEntire) {
      const fn = fnMatch[1].toUpperCase();
      const rawArgs = fnMatch[2].trim() ? splitTopLevelArgs(fnMatch[2]) : [];

      if (fn === "TODAY") {
        return new Date().toISOString().slice(0, 10);
      }
      if (fn === "NOW") {
        const d = new Date();
        return `${d.toISOString().slice(0, 10)} ${d.toTimeString().slice(0, 5)}`;
      }
      if (fn === "SUM") {
        const nums = rawArgs.flatMap((a) => expandRangeNums(a));
        return String(Number(nums.reduce((a, b) => a + b, 0).toFixed(6)));
      }
      if (fn === "AVERAGE" || fn === "AVG") {
        const nums = rawArgs.flatMap((a) => expandRangeNums(a));
        return nums.length
          ? String(Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(6)))
          : "0";
      }
      if (fn === "MIN") {
        const nums = rawArgs.flatMap((a) => expandRangeNums(a));
        if (!nums.length) return "0";
        let minVal = nums[0];
        for (let i = 1; i < nums.length; i++) {
          if (nums[i] < minVal) minVal = nums[i];
        }
        return String(minVal);
      }
      if (fn === "MAX") {
        const nums = rawArgs.flatMap((a) => expandRangeNums(a));
        if (!nums.length) return "0";
        let maxVal = nums[0];
        for (let i = 1; i < nums.length; i++) {
          if (nums[i] > maxVal) maxVal = nums[i];
        }
        return String(maxVal);
      }
      if (fn === "COUNT") {
        const nums = rawArgs.flatMap((a) => expandRangeNums(a));
        return String(nums.length);
      }
      if (fn === "COUNTA") {
        const nonEmpty = rawArgs
          .flatMap((a) => expandRangeCells(a))
          .filter((v) => v.trim() !== "");
        return String(nonEmpty.length);
      }
      if (fn === "MEDIAN") {
        const nums = rawArgs.flatMap((a) => expandRangeNums(a)).sort((a, b) => a - b);
        if (!nums.length) return "0";
        const mid = Math.floor(nums.length / 2);
        return nums.length % 2 !== 0
          ? String(nums[mid])
          : String(Number(((nums[mid - 1] + nums[mid]) / 2).toFixed(6)));
      }
      if (fn === "ROUND" && rawArgs.length >= 1) {
        const val = Number(evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting));
        const digits = rawArgs[1]
          ? parseInt(evaluateFormulaExpr(sheet, rawArgs[1], depth + 1, cache, visiting), 10)
          : 0;
        if (isNaN(val)) return "#VALUE!";
        const f = Math.pow(10, isNaN(digits) ? 0 : digits);
        return String(Math.round(val * f) / f);
      }
      if (fn === "ABS" && rawArgs.length >= 1) {
        const val = Number(evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting));
        return isNaN(val) ? "#VALUE!" : String(Math.abs(val));
      }
      if (fn === "SQRT" && rawArgs.length >= 1) {
        const val = Number(evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting));
        return isNaN(val) || val < 0 ? "#NUM!" : String(Number(Math.sqrt(val).toFixed(6)));
      }
      if (fn === "POWER" && rawArgs.length >= 2) {
        const a = Number(evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting));
        const b = Number(evaluateFormulaExpr(sheet, rawArgs[1], depth + 1, cache, visiting));
        return isNaN(a) || isNaN(b) ? "#VALUE!" : String(Number(Math.pow(a, b).toFixed(6)));
      }
      if (fn === "INT" && rawArgs.length >= 1) {
        const val = Number(evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting));
        return isNaN(val) ? "#VALUE!" : String(Math.floor(val));
      }
      if (fn === "IF" && rawArgs.length >= 2) {
        const ok = evalCondition(rawArgs[0]);
        if (ok) return evaluateFormulaExpr(sheet, rawArgs[1], depth + 1, cache, visiting);
        return rawArgs[2] !== undefined
          ? evaluateFormulaExpr(sheet, rawArgs[2], depth + 1, cache, visiting)
          : "FALSE";
      }
      if (fn === "AND") {
        return rawArgs.every((a) => evalCondition(a)) ? "TRUE" : "FALSE";
      }
      if (fn === "OR") {
        return rawArgs.some((a) => evalCondition(a)) ? "TRUE" : "FALSE";
      }
      if (fn === "COUNTIF" && rawArgs.length >= 2) {
        const vals = expandRangeCells(rawArgs[0]);
        const crit = evaluateFormulaExpr(sheet, rawArgs[1], depth + 1, cache, visiting);
        return String(vals.filter((v) => matchesCriteria(v, crit)).length);
      }
      if (fn === "SUMIF" && rawArgs.length >= 2) {
        const critVals = expandRangeCells(rawArgs[0]);
        const crit = evaluateFormulaExpr(sheet, rawArgs[1], depth + 1, cache, visiting);
        const sumVals = rawArgs[2] ? expandRangeCells(rawArgs[2]) : critVals;
        let total = 0;
        for (let i = 0; i < critVals.length; i++) {
          if (matchesCriteria(critVals[i], crit)) {
            const n = Number(sumVals[i]);
            if (!isNaN(n)) total += n;
          }
        }
        return String(Number(total.toFixed(6)));
      }
      if (fn === "CONCAT" || fn === "CONCATENATE") {
        return rawArgs.flatMap((a) => expandRangeCells(a)).join("");
      }
      if (fn === "UPPER" && rawArgs.length >= 1) {
        return evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting).toUpperCase();
      }
      if (fn === "LOWER" && rawArgs.length >= 1) {
        return evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting).toLowerCase();
      }
      if (fn === "TRIM" && rawArgs.length >= 1) {
        return evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting).trim();
      }
      if (fn === "LEN" && rawArgs.length >= 1) {
        return String(evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting).length);
      }
      if (fn === "LEFT" && rawArgs.length >= 1) {
        const s = evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting);
        const n = rawArgs[1]
          ? parseInt(evaluateFormulaExpr(sheet, rawArgs[1], depth + 1, cache, visiting), 10)
          : 1;
        return s.slice(0, Math.max(0, n));
      }
      if (fn === "RIGHT" && rawArgs.length >= 1) {
        const s = evaluateFormulaExpr(sheet, rawArgs[0], depth + 1, cache, visiting);
        const n = rawArgs[1]
          ? parseInt(evaluateFormulaExpr(sheet, rawArgs[1], depth + 1, cache, visiting), 10)
          : 1;
        return n <= 0 ? "" : s.slice(-n);
      }
    }
  }

  const singleRef = parseCellRef(trimmed);
  if (singleRef) {
    return getCellRawEval(singleRef.r, singleRef.c);
  }

  let resolved = trimmed;
  let guard = 0;
  const innerFnRegex = /\b([A-Z][A-Z0-9_]*)\(([^()]*)\)/gi;
  while (innerFnRegex.test(resolved) && guard < 12) {
    guard++;
    resolved = resolved.replace(innerFnRegex, (full) => {
      const val = evaluateFormulaExpr(sheet, full, depth + 1, cache, visiting);
      return val === "" ? "0" : val;
    });
  }

  const replaced = resolved.replace(/\$?[A-Za-z]+\$?\d+\b/g, (match) => {
    const ref = parseCellRef(match);
    if (!ref) return "0";
    const v = getCellRawEval(ref.r, ref.c);
    const n = parseFloat(v);
    return isNaN(n) ? "0" : String(n);
  });

  if (/^[\d+\-*/().\s]+$/.test(replaced)) {
    const res = evalSafeArithmetic(replaced);
    if (res !== null && isFinite(res)) {
      return String(Number(res.toFixed(6)));
    }
    return "#DIV/0!";
  }

  return trimmed;
}

// Pure recursive-descent arithmetic evaluator (no Function/eval)
function evalSafeArithmetic(input: string): number | null {
  let pos = 0;
  const skipWs = () => {
    while (pos < input.length && /\s/.test(input[pos])) pos++;
  };
  const parseExpr = (): number => {
    let val = parseTerm();
    while (true) {
      skipWs();
      if (input[pos] === "+") {
        pos++;
        val += parseTerm();
      } else if (input[pos] === "-") {
        pos++;
        val -= parseTerm();
      } else {
        break;
      }
    }
    return val;
  };
  const parseTerm = (): number => {
    let val = parseFactor();
    while (true) {
      skipWs();
      if (input[pos] === "*") {
        pos++;
        val *= parseFactor();
      } else if (input[pos] === "/") {
        pos++;
        const denom = parseFactor();
        val = denom === 0 ? NaN : val / denom;
      } else {
        break;
      }
    }
    return val;
  };
  const parseFactor = (): number => {
    skipWs();
    if (input[pos] === "+") {
      pos++;
      return parseFactor();
    }
    if (input[pos] === "-") {
      pos++;
      return -parseFactor();
    }
    if (input[pos] === "(") {
      pos++;
      const val = parseExpr();
      skipWs();
      if (input[pos] === ")") pos++;
      return val;
    }
    const start = pos;
    while (pos < input.length && /[\d.]/.test(input[pos])) pos++;
    if (pos === start) return NaN;
    return parseFloat(input.slice(start, pos));
  };
  const result = parseExpr();
  skipWs();
  if (pos !== input.length || isNaN(result)) return null;
  return result;
}

export function evaluateSheetCell(
  sheet: SheetData,
  r: number,
  c: number,
  depth = 0,
  cache?: Map<string, string>,
  visiting?: Set<string>
): string {
  const raw = sheet.rows[r]?.[c] ?? "";
  if (!raw.startsWith("=")) return raw;
  if (depth > 14) return "#REF!";

  const key = `${r}:${c}`;
  if (cache?.has(key)) {
    return cache.get(key)!;
  }
  if (visiting?.has(key)) {
    return "#REF!";
  }

  const activeVisiting = visiting || new Set<string>();
  activeVisiting.add(key);
  let result: string;
  try {
    result = evaluateFormulaExpr(sheet, raw.slice(1), depth, cache, activeVisiting);
  } catch {
    result = "#ERR";
  } finally {
    activeVisiting.delete(key);
  }

  cache?.set(key, result);
  return result;
}

/**
 * Evaluates all cells in a sheet once with shared memoization so chained formulas
 * execute in linear time instead of exponential recursion.
 */
export function evaluateSheetGrid(sheet: SheetData): string[][] {
  const cache = new Map<string, string>();
  const visiting = new Set<string>();
  const rows = sheet.rows;
  const out: string[][] = new Array(rows.length);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const evalRow: string[] = new Array(row.length);
    for (let c = 0; c < row.length; c++) {
      const raw = row[c] ?? "";
      evalRow[c] = raw.startsWith("=")
        ? evaluateSheetCell(sheet, r, c, 0, cache, visiting)
        : raw;
    }
    out[r] = evalRow;
  }
  return out;
}

export function formatCellDisplay(evaluated: string, numFormat?: CellNumberFormat): string {
  if (!numFormat || numFormat === "general" || evaluated === "") return evaluated;
  const n = Number(evaluated);
  if (isNaN(n)) return evaluated;

  if (numFormat === "currency") {
    return n.toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  if (numFormat === "percent") {
    return `${(n * 100).toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    })}%`;
  }
  if (numFormat === "number") {
    return n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  if (numFormat === "integer") {
    return Math.round(n).toLocaleString("en-US");
  }
  return evaluated;
}

export function evaluateAndFormatSheetCell(
  sheet: SheetData,
  r: number,
  c: number,
  cache?: Map<string, string>
): string {
  const evaluated = evaluateSheetCell(sheet, r, c, 0, cache);
  const style = sheet.styles?.[`${r}:${c}`];
  return formatCellDisplay(evaluated, style?.numFormat);
}
