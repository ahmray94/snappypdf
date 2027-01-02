import { sanitizeHtml } from "./htmlSanitize";
import type { ParsedEml, ParsedEmlAttachment } from "./outlookIO";

const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;
const NOSTREAM = 0xffffffff;
const MAX_STREAM_READ_BYTES = 50 * 1024 * 1024;
const MAX_ATTACHMENTS = 100;
const MAX_RTF_DECOMPRESSED_BYTES = 2 * 1024 * 1024;

interface CfbDirEntry {
  index: number;
  name: string;
  objectType: number; // 1 = storage, 2 = stream, 5 = root
  leftSiblingId: number;
  rightSiblingId: number;
  childId: number;
  startSector: number;
  streamSize: number;
}

interface CfbArchive {
  versionMajor: number;
  sectorSize: number;
  miniSectorSize: number;
  miniStreamCutoff: number;
  fat: number[];
  miniFat: number[];
  entries: CfbDirEntry[];
  miniStream: Uint8Array;
  readStream(entry: CfbDirEntry): Uint8Array;
  getChildren(storageEntry: CfbDirEntry): CfbDirEntry[];
}

function isValidSectorId(id: number): boolean {
  return id < DIFSECT && id !== FREESECT && id !== ENDOFCHAIN && id !== FATSECT;
}

function readSectorSlice(bytes: Uint8Array, sectorId: number, sectorSize: number): Uint8Array {
  const start = (sectorId + 1) * sectorSize;
  if (start < 0 || start >= bytes.byteLength) return new Uint8Array(0);
  const end = Math.min(bytes.byteLength, start + sectorSize);
  return bytes.subarray(start, end);
}

function readChainBytes(
  bytes: Uint8Array,
  fat: number[],
  startSector: number,
  sectorSize: number,
  expectedSize?: number
): Uint8Array {
  if (!isValidSectorId(startSector) || startSector >= fat.length) {
    return new Uint8Array(0);
  }
  const maxBytes =
    expectedSize !== undefined
      ? Math.min(Math.max(0, expectedSize), MAX_STREAM_READ_BYTES)
      : MAX_STREAM_READ_BYTES;
  if (expectedSize === 0) return new Uint8Array(0);

  const chunks: Uint8Array[] = [];
  const visited = new Set<number>();
  let total = 0;
  let cur = startSector;
  const maxSectors = Math.min(fat.length + 1, Math.ceil(maxBytes / sectorSize) + 2);

  for (let i = 0; i < maxSectors; i++) {
    if (!isValidSectorId(cur) || cur >= fat.length || visited.has(cur)) break;
    visited.add(cur);
    const slice = readSectorSlice(bytes, cur, sectorSize);
    if (slice.byteLength === 0) break;
    chunks.push(slice);
    total += slice.byteLength;
    if (expectedSize !== undefined && total >= maxBytes) break;
    cur = fat[cur];
  }

  const outLen = expectedSize !== undefined ? Math.min(total, maxBytes) : total;
  const out = new Uint8Array(outLen);
  let offset = 0;
  for (const ch of chunks) {
    const copyLen = Math.min(ch.byteLength, outLen - offset);
    if (copyLen <= 0) break;
    out.set(ch.subarray(0, copyLen), offset);
    offset += copyLen;
  }
  return out;
}

function readMiniChainBytes(
  miniStream: Uint8Array,
  miniFat: number[],
  startSector: number,
  miniSectorSize: number,
  expectedSize: number
): Uint8Array {
  const maxBytes = Math.min(Math.max(0, expectedSize), MAX_STREAM_READ_BYTES);
  if (maxBytes === 0 || !isValidSectorId(startSector) || miniStream.byteLength === 0) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(maxBytes);
  const visited = new Set<number>();
  let offset = 0;
  let cur = startSector;
  const maxSteps = Math.min(miniFat.length + 1, Math.ceil(maxBytes / miniSectorSize) + 2);

  for (let i = 0; i < maxSteps && offset < maxBytes; i++) {
    if (!isValidSectorId(cur) || cur >= miniFat.length || visited.has(cur)) break;
    visited.add(cur);
    const srcStart = cur * miniSectorSize;
    if (srcStart >= miniStream.byteLength) break;
    const copyLen = Math.min(miniSectorSize, miniStream.byteLength - srcStart, maxBytes - offset);
    out.set(miniStream.subarray(srcStart, srcStart + copyLen), offset);
    offset += copyLen;
    cur = miniFat[cur];
  }

  return offset === maxBytes ? out : out.subarray(0, offset);
}

function decodeUtf16LeNullTrim(bytes: Uint8Array): string {
  const text = new TextDecoder("utf-16le").decode(bytes);
  const nullIdx = text.indexOf("\0");
  return (nullIdx >= 0 ? text.slice(0, nullIdx) : text).trim();
}

function decodeAnsiNullTrim(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("windows-1252").decode(bytes);
  } catch {
    text = new TextDecoder("iso-8859-1").decode(bytes);
  }
  const nullIdx = text.indexOf("\0");
  return (nullIdx >= 0 ? text.slice(0, nullIdx) : text).trim();
}

function parseCfb(bytes: Uint8Array): CfbArchive {
  if (bytes.byteLength < 512) {
    throw new Error("Not a valid Outlook .msg file (file too small).");
  }
  for (let i = 0; i < CFB_MAGIC.length; i++) {
    if (bytes[i] !== CFB_MAGIC[i]) {
      throw new Error("Not a valid Outlook .msg file (invalid OLE2 signature).");
    }
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const versionMajor = dv.getUint16(26, true);
  const sectorShift = dv.getUint16(30, true);
  const miniSectorShift = dv.getUint16(32, true);
  if (sectorShift < 7 || sectorShift > 16 || miniSectorShift < 4 || miniSectorShift > 12) {
    throw new Error("Not a valid Outlook .msg file (invalid sector dimensions).");
  }

  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const numFatSectors = dv.getUint32(44, true);
  const firstDirSector = dv.getUint32(48, true);
  const miniStreamCutoff = dv.getUint32(56, true) || 4096;
  const firstMiniFatSector = dv.getUint32(60, true);
  const numMiniFatSectors = dv.getUint32(64, true);
  const firstDifatSector = dv.getUint32(68, true);
  const numDifatSectors = dv.getUint32(72, true);

  const maxPossibleSectors = Math.max(1, Math.floor(bytes.byteLength / sectorSize) + 1);

  // Build DIFAT list of FAT sector IDs
  const difat: number[] = [];
  for (let i = 0; i < 109; i++) {
    const id = dv.getUint32(76 + i * 4, true);
    if (id === FREESECT || id === ENDOFCHAIN) break;
    if (isValidSectorId(id)) difat.push(id);
  }

  let nextDifatSec = firstDifatSector;
  const visitedDifat = new Set<number>();
  const entriesPerDifat = Math.max(1, Math.floor(sectorSize / 4) - 1);
  for (let d = 0; d < Math.min(numDifatSectors, maxPossibleSectors); d++) {
    if (!isValidSectorId(nextDifatSec) || visitedDifat.has(nextDifatSec)) break;
    visitedDifat.add(nextDifatSec);
    const sec = readSectorSlice(bytes, nextDifatSec, sectorSize);
    if (sec.byteLength < 8) break;
    const secDv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
    const count = Math.min(entriesPerDifat, Math.floor(sec.byteLength / 4) - 1);
    for (let j = 0; j < count; j++) {
      const id = secDv.getUint32(j * 4, true);
      if (id === FREESECT || id === ENDOFCHAIN) break;
      if (isValidSectorId(id)) difat.push(id);
    }
    nextDifatSec = secDv.getUint32(count * 4, true);
  }

  // Build FAT table
  const fat: number[] = [];
  const fatLimit = Math.min(difat.length, Math.max(numFatSectors, difat.length), maxPossibleSectors);
  for (let i = 0; i < fatLimit; i++) {
    const sec = readSectorSlice(bytes, difat[i], sectorSize);
    if (sec.byteLength < 4) continue;
    const secDv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
    const n = Math.floor(sec.byteLength / 4);
    for (let j = 0; j < n; j++) {
      fat.push(secDv.getUint32(j * 4, true));
    }
  }

  // Build MiniFAT table
  const miniFat: number[] = [];
  if (numMiniFatSectors > 0 && isValidSectorId(firstMiniFatSector)) {
    const miniFatBytes = readChainBytes(
      bytes,
      fat,
      firstMiniFatSector,
      sectorSize,
      Math.min(numMiniFatSectors * sectorSize, MAX_STREAM_READ_BYTES)
    );
    const mfDv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    const n = Math.floor(miniFatBytes.byteLength / 4);
    for (let i = 0; i < n; i++) {
      miniFat.push(mfDv.getUint32(i * 4, true));
    }
  }

  // Parse Directory entries (128 bytes each)
  const dirBytes = readChainBytes(bytes, fat, firstDirSector, sectorSize);
  const entryCount = Math.floor(dirBytes.byteLength / 128);
  const entries: CfbDirEntry[] = [];
  for (let i = 0; i < entryCount; i++) {
    const base = i * 128;
    const eDv = new DataView(dirBytes.buffer, dirBytes.byteOffset + base, 128);
    const nameLen = Math.min(64, eDv.getUint16(64, true));
    const nameBytes =
      nameLen >= 2 ? dirBytes.subarray(base, base + nameLen - 2) : new Uint8Array(0);
    const name = nameBytes.byteLength > 0 ? new TextDecoder("utf-16le").decode(nameBytes) : "";
    const objectType = eDv.getUint8(66);
    const leftSiblingId = eDv.getUint32(68, true);
    const rightSiblingId = eDv.getUint32(72, true);
    const childId = eDv.getUint32(76, true);
    const startSector = eDv.getUint32(116, true);
    const sizeLo = eDv.getUint32(120, true);
    const sizeHi = versionMajor >= 4 ? eDv.getUint32(124, true) : 0;
    const streamSize = sizeHi > 0 ? Math.min(MAX_STREAM_READ_BYTES, sizeLo + sizeHi * 0x100000000) : sizeLo;

    entries.push({
      index: i,
      name,
      objectType,
      leftSiblingId,
      rightSiblingId,
      childId,
      startSector,
      streamSize,
    });
  }

  if (entries.length === 0) {
    throw new Error("Not a valid Outlook .msg file (empty directory).");
  }

  const root = entries[0];
  const miniStream =
    root.objectType === 5 && root.streamSize > 0 && isValidSectorId(root.startSector)
      ? readChainBytes(bytes, fat, root.startSector, sectorSize, root.streamSize)
      : new Uint8Array(0);

  const readStream = (entry: CfbDirEntry): Uint8Array => {
    if (entry.objectType !== 2 || entry.streamSize === 0) return new Uint8Array(0);
    const useMini = entry.streamSize < miniStreamCutoff && miniStream.byteLength > 0 && miniFat.length > 0;
    if (useMini) {
      return readMiniChainBytes(miniStream, miniFat, entry.startSector, miniSectorSize, entry.streamSize);
    }
    return readChainBytes(bytes, fat, entry.startSector, sectorSize, entry.streamSize);
  };

  const getChildren = (storageEntry: CfbDirEntry): CfbDirEntry[] => {
    const out: CfbDirEntry[] = [];
    if (storageEntry.childId === NOSTREAM || storageEntry.childId >= entries.length) return out;
    const stack: number[] = [storageEntry.childId];
    const visited = new Set<number>();
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (id === NOSTREAM || id >= entries.length || visited.has(id)) continue;
      visited.add(id);
      const node = entries[id];
      if (node.objectType !== 0) out.push(node);
      if (node.leftSiblingId !== NOSTREAM && node.leftSiblingId < entries.length) {
        stack.push(node.leftSiblingId);
      }
      if (node.rightSiblingId !== NOSTREAM && node.rightSiblingId < entries.length) {
        stack.push(node.rightSiblingId);
      }
    }
    return out;
  };

  return {
    versionMajor,
    sectorSize,
    miniSectorSize,
    miniStreamCutoff,
    fat,
    miniFat,
    entries,
    miniStream,
    readStream,
    getChildren,
  };
}

const SUBSTG_RE = /^__substg1\.0_([0-9A-Fa-f]{4})([0-9A-Fa-f]{4})$/;

interface PropEntry {
  propType: string;
  raw: Uint8Array;
}

function collectSubstgProps(archive: CfbArchive, children: CfbDirEntry[]): Map<string, PropEntry> {
  const map = new Map<string, PropEntry>();
  for (const child of children) {
    if (child.objectType !== 2) continue;
    const m = child.name.match(SUBSTG_RE);
    if (!m) continue;
    const id = m[1].toUpperCase();
    const type = m[2].toUpperCase();
    const raw = archive.readStream(child);
    // Prefer UTF-16LE (001F) over ANSI (001E) if both exist
    const existing = map.get(id);
    if (!existing || (type === "001F" && existing.propType !== "001F")) {
      map.set(id, { propType: type, raw });
    }
  }
  return map;
}

function getPropString(props: Map<string, PropEntry>, id: string): string {
  const p = props.get(id.toUpperCase());
  if (!p || p.raw.byteLength === 0) return "";
  if (p.propType === "001F") return decodeUtf16LeNullTrim(p.raw);
  if (p.propType === "001E") return decodeAnsiNullTrim(p.raw);
  // Some Outlook senders store HTML or headers as binary UTF-8 (0102)
  if (p.propType === "0102") {
    try {
      return new TextDecoder("utf-8").decode(p.raw).replace(/\0+$/, "").trim();
    } catch {
      return decodeAnsiNullTrim(p.raw);
    }
  }
  return "";
}

function filetimeToDateString(ft: bigint): string | null {
  const EPOCH_DIFF = 116444736000000000n;
  if (ft <= EPOCH_DIFF) return null;
  const msBig = (ft - EPOCH_DIFF) / 10000n;
  const ms = Number(msBig);
  if (!Number.isFinite(ms)) return null;
  const dt = new Date(ms);
  const year = dt.getUTCFullYear();
  if (year < 1980 || year > 2100) return null;
  return dt.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function extractDateFromPropertiesStream(archive: CfbArchive, children: CfbDirEntry[]): string {
  const propStreamEntry = children.find(
    (c) => c.objectType === 2 && c.name.toLowerCase() === "__properties_version1.0"
  );
  if (!propStreamEntry) return "";
  const data = archive.readStream(propStreamEntry);
  // Top-level message __properties_version1.0 has a 32-byte header followed by 16-byte records
  if (data.byteLength < 48) return "";
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);

  let submitDate: string | null = null;
  let deliveryDate: string | null = null;
  for (let off = 32; off + 16 <= data.byteLength; off += 16) {
    const propType = dv.getUint16(off, true);
    const propId = dv.getUint16(off + 2, true);
    if (propType === 0x0040 && (propId === 0x0039 || propId === 0x0e06)) {
      const lo = BigInt(dv.getUint32(off + 8, true));
      const hi = BigInt(dv.getUint32(off + 12, true));
      const ft = lo | (hi << 32n);
      const formatted = filetimeToDateString(ft);
      if (propId === 0x0039 && formatted) submitDate = formatted;
      if (propId === 0x0e06 && formatted) deliveryDate = formatted;
    }
  }
  return submitDate || deliveryDate || "";
}

function parseTransportHeaders(rawHeaders: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!rawHeaders) return map;
  const unfolded = rawHeaders.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key && !map.has(key)) map.set(key, val);
  }
  return map;
}

const RTF_PREBUFFER =
  "{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx";

function decompressCompressedRtf(bytes: Uint8Array): string {
  if (bytes.byteLength < 16) return "";
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const compSize = dv.getUint32(0, true);
  const rawSize = dv.getUint32(4, true);
  const compType = dv.getUint32(8, true);

  if (compType === 0x414c454d) {
    // Uncompressed MELA
    const end = Math.min(bytes.byteLength, 16 + Math.min(rawSize, MAX_RTF_DECOMPRESSED_BYTES));
    return decodeAnsiNullTrim(bytes.subarray(16, end));
  }
  if (compType !== 0x75465a4c) {
    return "";
  }

  const targetSize = Math.min(rawSize, MAX_RTF_DECOMPRESSED_BYTES);
  const dict = new Uint8Array(4096);
  for (let i = 0; i < RTF_PREBUFFER.length && i < 4096; i++) {
    dict[i] = RTF_PREBUFFER.charCodeAt(i) & 0xff;
  }
  let writePos = RTF_PREBUFFER.length;
  const out = new Uint8Array(targetSize);
  let outPos = 0;
  let inPos = 16;
  const inEnd = Math.min(bytes.byteLength, 4 + compSize);
  let flagCount = 0;
  let flags = 0;

  while (inPos < inEnd && outPos < targetSize) {
    if (flagCount === 0) {
      flags = bytes[inPos++];
      flagCount = 8;
    }
    const isRef = (flags & 1) === 1;
    flags >>= 1;
    flagCount--;

    if (!isRef) {
      const b = bytes[inPos++];
      out[outPos++] = b;
      dict[writePos] = b;
      writePos = (writePos + 1) & 4095;
    } else {
      if (inPos + 1 >= inEnd) break;
      const hi = bytes[inPos++];
      const lo = bytes[inPos++];
      const offset = (hi << 4) | (lo >> 4);
      const length = (lo & 0x0f) + 2;
      if (offset === writePos) break;
      let readPos = offset;
      for (let k = 0; k < length && outPos < targetSize; k++) {
        const b = dict[readPos & 4095];
        readPos++;
        out[outPos++] = b;
        dict[writePos] = b;
        writePos = (writePos + 1) & 4095;
      }
    }
  }

  return new TextDecoder("windows-1252").decode(out.subarray(0, outPos));
}

function stripRtfToPlainText(rtf: string): string {
  if (!rtf || !rtf.trimStart().startsWith("{\\rtf")) return "";
  let out = "";
  let groupDepth = 0;
  let skipDepth = -1;
  const skipDestinations = new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "xmlnstbl",
    "listtable",
    "listoverridetable",
    "rsidtbl",
    "generator",
    "datastore",
    "themedata",
    "colorschememapping",
    "htmltag",
  ]);

  let i = 0;
  while (i < rtf.length) {
    const ch = rtf[i];
    if (ch === "{") {
      groupDepth++;
      i++;
      continue;
    }
    if (ch === "}") {
      if (skipDepth === groupDepth) skipDepth = -1;
      groupDepth = Math.max(0, groupDepth - 1);
      i++;
      continue;
    }
    if (ch === "\\") {
      i++;
      if (i >= rtf.length) break;
      const next = rtf[i];
      if (next === "\\" || next === "{" || next === "}") {
        if (skipDepth < 0) out += next;
        i++;
        continue;
      }
      if (next === "'") {
        const hex = rtf.slice(i + 1, i + 3);
        if (/^[0-9A-Fa-f]{2}$/.test(hex) && skipDepth < 0) {
          out += String.fromCharCode(parseInt(hex, 16));
        }
        i += 3;
        continue;
      }
      if (next === "*") {
        skipDepth = skipDepth < 0 ? groupDepth : skipDepth;
        i++;
        continue;
      }
      let word = "";
      while (i < rtf.length && /[a-zA-Z]/.test(rtf[i])) {
        word += rtf[i++];
      }
      let param = "";
      if (i < rtf.length && (rtf[i] === "-" || /[0-9]/.test(rtf[i]))) {
        param += rtf[i++];
        while (i < rtf.length && /[0-9]/.test(rtf[i])) param += rtf[i++];
      }
      if (i < rtf.length && rtf[i] === " ") i++;

      if (skipDestinations.has(word) && skipDepth < 0) {
        skipDepth = groupDepth;
      } else if (skipDepth < 0) {
        if (word === "par" || word === "line") out += "\n";
        else if (word === "tab") out += "\t";
        else if (word === "u" && param) {
          const code = parseInt(param, 10);
          if (!Number.isNaN(code)) {
            out += String.fromCharCode(code < 0 ? code + 65536 : code);
            // Skip fallback character
            if (i < rtf.length && rtf[i] === "?") i++;
          }
        }
      }
      continue;
    }
    if (ch !== "\r" && ch !== "\n" && skipDepth < 0) {
      out += ch;
    }
    i++;
  }

  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isX500Dn(val: string): boolean {
  return /^\/[Oo]=/i.test(val.trim()) || /\/CN=/i.test(val);
}

/**
 * Parses a Microsoft Outlook binary `.msg` (OLE2 / Compound File Binary) file
 * into a unified `ParsedEml` object for viewing, searching, and PDF conversion.
 */
export function parseMsgBytes(bytes: Uint8Array): ParsedEml {
  const archive = parseCfb(bytes);
  const root = archive.entries[0];
  const rootChildren = archive.getChildren(root);
  const props = collectSubstgProps(archive, rootChildren);

  const rawHeaders = getPropString(props, "007D");
  const hdrs = parseTransportHeaders(rawHeaders);

  const subject =
    getPropString(props, "0037") ||
    getPropString(props, "0E1D") ||
    hdrs.get("subject") ||
    "(No Subject)";

  const senderName = getPropString(props, "0C1A");
  const smtpCandidates = [
    getPropString(props, "5D01"),
    getPropString(props, "0C1F"),
    getPropString(props, "0065"),
  ].filter((v) => v && !isX500Dn(v));
  const senderEmail = smtpCandidates[0] || "";

  let from = "";
  if (senderName && senderEmail && !senderName.includes(senderEmail)) {
    from = `${senderName} <${senderEmail}>`;
  } else if (senderName) {
    from = hdrs.get("from") || senderName;
  } else {
    from = senderEmail || hdrs.get("from") || "";
  }

  const to = getPropString(props, "0E04") || hdrs.get("to") || "";
  const cc = getPropString(props, "0E03") || hdrs.get("cc") || "";
  const date = extractDateFromPropertiesStream(archive, rootChildren) || hdrs.get("date") || "";

  let textBody = getPropString(props, "1000").replace(/\r\n/g, "\n").trim();
  const rawHtml = getPropString(props, "1013");
  let htmlBody: string | null = rawHtml ? sanitizeHtml(rawHtml) : null;

  if (!textBody && !htmlBody) {
    const rtfEntry = props.get("1009");
    if (rtfEntry && rtfEntry.raw.byteLength > 0) {
      try {
        const rtfText = decompressCompressedRtf(rtfEntry.raw);
        const extracted = stripRtfToPlainText(rtfText);
        if (extracted) textBody = extracted;
      } catch {
        // Leave body empty cleanly if compressed RTF is malformed
      }
    }
  }

  const attachments: ParsedEmlAttachment[] = [];
  for (const child of rootChildren) {
    if (attachments.length >= MAX_ATTACHMENTS) break;
    if (child.objectType !== 1 || !/^__attach_version1\.0_#/i.test(child.name)) continue;
    const attChildren = archive.getChildren(child);
    const attProps = collectSubstgProps(archive, attChildren);
    const dataProp = attProps.get("3701");
    if (!dataProp || dataProp.raw.byteLength === 0) continue;
    const filename =
      getPropString(attProps, "3707") ||
      getPropString(attProps, "3704") ||
      `attachment_${attachments.length + 1}`;
    const contentType = getPropString(attProps, "370E") || "application/octet-stream";
    attachments.push({
      filename,
      contentType,
      bytes: dataProp.raw,
      size: dataProp.raw.byteLength,
    });
  }

  return {
    kind: "eml",
    sourceFormat: "msg",
    subject,
    from,
    to,
    cc,
    date,
    htmlBody,
    textBody,
    attachments,
  };
}
