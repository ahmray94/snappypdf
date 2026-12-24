import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
} from "pdf-lib";

export interface PdfEncryptionOptions {
  userPassword: string;
  ownerPassword?: string;
  allowPrint?: boolean;
  allowCopy?: boolean;
  allowModify?: boolean;
}

// Pure-TS RFC 1321 MD5 implementation (zero external dependencies)
function md5(input: Uint8Array): Uint8Array {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  const origLen = input.length;
  const paddedLen = (((origLen + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[origLen] = 0x80;
  const view = new DataView(buf.buffer);
  const bitLenLo = (origLen << 3) >>> 0;
  const bitLenHi = (origLen >>> 29) >>> 0;
  view.setUint32(paddedLen - 8, bitLenLo, true);
  view.setUint32(paddedLen - 4, bitLenHi, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  return out;
}

// Pure-TS RC4 stream cipher
function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xff;
    const tmp = S[i];
    S[i] = S[j];
    S[j] = tmp;
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + S[i]) & 0xff;
    const tmp = S[i];
    S[i] = S[j];
    S[j] = tmp;
    out[k] = data[k] ^ S[(S[i] + S[j]) & 0xff];
  }
  return out;
}

const PDF_PADDING = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function padPassword(password: string): Uint8Array {
  const bytes = new Uint8Array(32);
  const enc = new TextEncoder().encode(password);
  const len = Math.min(enc.length, 32);
  bytes.set(enc.subarray(0, len), 0);
  if (len < 32) {
    bytes.set(PDF_PADDING.subarray(0, 32 - len), len);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function computeOwnerEntry(ownerPass: string, userPass: string): Uint8Array {
  let hash = md5(padPassword(ownerPass || userPass));
  for (let i = 0; i < 50; i++) {
    hash = md5(hash);
  }
  const key = hash.subarray(0, 16);
  let result = padPassword(userPass);
  for (let i = 0; i < 20; i++) {
    const iterKey = new Uint8Array(16);
    for (let k = 0; k < 16; k++) iterKey[k] = key[k] ^ i;
    result = rc4(iterKey, result);
  }
  return result;
}

function computeEncryptionKey(
  userPass: string,
  ownerEntry: Uint8Array,
  permissions: number,
  fileId: Uint8Array
): Uint8Array {
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, permissions, true);
  let hash = md5(concatBytes(padPassword(userPass), ownerEntry, pBytes, fileId));
  for (let i = 0; i < 50; i++) {
    hash = md5(hash.subarray(0, 16));
  }
  return hash.subarray(0, 16);
}

function computeUserEntry(encKey: Uint8Array, fileId: Uint8Array): Uint8Array {
  const hash = md5(concatBytes(PDF_PADDING, fileId));
  let result = rc4(encKey, hash);
  for (let i = 1; i <= 19; i++) {
    const iterKey = new Uint8Array(16);
    for (let k = 0; k < 16; k++) iterKey[k] = encKey[k] ^ i;
    result = rc4(iterKey, result);
  }
  return concatBytes(result, new Uint8Array(16)); // 16-byte result + 16-byte arbitrary padding
}

function objectKey(encKey: Uint8Array, objNum: number, genNum: number): Uint8Array {
  const suffix = new Uint8Array([
    objNum & 0xff,
    (objNum >> 8) & 0xff,
    (objNum >> 16) & 0xff,
    genNum & 0xff,
    (genNum >> 8) & 0xff,
  ]);
  const digest = md5(concatBytes(encKey, suffix));
  return digest.subarray(0, 16);
}

function encryptPdfValue(val: unknown, key: Uint8Array, encryptRef: PDFRef): void {
  if (!val || typeof val !== "object") return;
  if (val instanceof PDFRef && val === encryptRef) return;

  if (val instanceof PDFString) {
    const raw = val.asBytes();
    const encrypted = rc4(key, raw);
    // Replace internal string value with encrypted bytes encoded cleanly as Latin-1
    let latin1 = "";
    for (let i = 0; i < encrypted.length; i++) latin1 += String.fromCharCode(encrypted[i]);
    (val as unknown as { value: string }).value = latin1;
    return;
  }

  if (val instanceof PDFHexString) {
    const raw = val.asBytes();
    const encrypted = rc4(key, raw);
    (val as unknown as { value: string }).value = bytesToHex(encrypted);
    return;
  }

  if (val instanceof PDFRawStream) {
    const raw = val.contents;
    (val as unknown as { contents: Uint8Array }).contents = rc4(key, raw);
    // Also encrypt any strings in stream's dictionary
    encryptPdfValue(val.dict, key, encryptRef);
    return;
  }

  if (val instanceof PDFArray) {
    const len = val.size();
    for (let i = 0; i < len; i++) {
      encryptPdfValue(val.get(i), key, encryptRef);
    }
    return;
  }

  if (val instanceof PDFDict) {
    for (const [k, v] of val.entries()) {
      if (k === PDFName.of("Encrypt") || k === PDFName.of("ID")) continue;
      encryptPdfValue(v, key, encryptRef);
    }
  }
}

/**
 * Encrypts a PDF using Standard Security Handler Revision 3 (128-bit RC4, PDF 1.4+).
 * Universally supported by Adobe Acrobat, Edge, Chrome, macOS Preview, pdf.js, and SnappyPDF.
 */
export async function encryptPdfBytes(
  pdfBytes: Uint8Array,
  options: PdfEncryptionOptions
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });

  // Build PDF Revision 3 permissions bitmask (bits 1-2 must be 0, bits 7-8 & 13-32 must be 1)
  let perms = -3904; // 0xFFFFF0C0 base (all optional permissions off)
  if (options.allowPrint !== false) {
    perms |= 1 << 2; // bit 3: print
    perms |= 1 << 11; // bit 12: high-res print
  }
  if (options.allowModify) {
    perms |= 1 << 3; // bit 4: modify contents
    perms |= 1 << 5; // bit 6: annotations/forms
    perms |= 1 << 8; // bit 9: fill forms
    perms |= 1 << 10; // bit 11: assemble
  }
  if (options.allowCopy !== false) {
    perms |= 1 << 4; // bit 5: copy/extract
    perms |= 1 << 9; // bit 10: accessibility extract
  }

  // Generate a 16-byte random file ID
  const fileId = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(fileId);
  } else {
    for (let i = 0; i < 16; i++) fileId[i] = Math.floor(Math.random() * 256);
  }

  const userPass = options.userPassword || "";
  const ownerPass = options.ownerPassword || userPass || "SnappyPDFOwner";
  const ownerEntry = computeOwnerEntry(ownerPass, userPass);
  const encKey = computeEncryptionKey(userPass, ownerEntry, perms, fileId);
  const userEntry = computeUserEntry(encKey, fileId);

  const context = doc.context;
  const encryptDict = context.obj({
    Filter: PDFName.of("Standard"),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(128),
    P: PDFNumber.of(perms),
    O: PDFHexString.of(bytesToHex(ownerEntry)),
    U: PDFHexString.of(bytesToHex(userEntry)),
  });
  const encryptRef = context.register(encryptDict);

  // Encrypt every indirect object except the /Encrypt dictionary itself
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (ref === encryptRef) continue;
    const key = objectKey(encKey, ref.objectNumber, ref.generationNumber);
    encryptPdfValue(obj, key, encryptRef);
  }

  const idHex = PDFHexString.of(bytesToHex(fileId));
  const idArray = context.obj([idHex, idHex]);
  context.trailerInfo.Encrypt = encryptRef;
  context.trailerInfo.ID = idArray;

  // Classic xref table (useObjectStreams: false) is required for clean RC4-128 compatibility everywhere
  return await doc.save({ useObjectStreams: false });
}
