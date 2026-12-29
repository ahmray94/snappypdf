import {
  PDFArray,
  PDFBool,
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

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API (crypto.subtle) is unavailable for AES-256 PDF encryption.");
  }
  return subtle;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex.toUpperCase();
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

async function digestBytes(
  algorithm: "SHA-256" | "SHA-384" | "SHA-512",
  data: Uint8Array
): Promise<Uint8Array> {
  const buf = await getSubtleCrypto().digest(algorithm, toArrayBuffer(data));
  return new Uint8Array(buf);
}

/**
 * Unpadded AES-CBC encryption for exact 16-byte multiples (used by ISO 32000-2 Algorithm 2.B,
 * key wrapping for UE/OE, and single-block Perms encryption).
 */
async function aesCbcEncryptNoPad(
  keyBytes: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array
): Promise<Uint8Array> {
  if (plaintext.length % 16 !== 0) {
    throw new Error("Unpadded AES-CBC input must be a multiple of 16 bytes.");
  }
  const subtle = getSubtleCrypto();
  const key = await subtle.importKey("raw", toArrayBuffer(keyBytes), { name: "AES-CBC" }, false, [
    "encrypt",
  ]);
  const encrypted = new Uint8Array(
    await subtle.encrypt({ name: "AES-CBC", iv: toArrayBuffer(iv) }, key, toArrayBuffer(plaintext))
  );
  // Web Crypto appends a full 16-byte PKCS#7 padding block after exact block multiples; slice it off.
  return encrypted.subarray(0, plaintext.length);
}

/**
 * Standard PDF AES-256-CBC encryption: random 16-byte IV prepended to PKCS#7-padded ciphertext.
 */
async function aes256CbcEncryptWithIv(key: CryptoKey, plaintext: Uint8Array): Promise<Uint8Array> {
  const iv = randomBytes(16);
  const encrypted = new Uint8Array(
    await getSubtleCrypto().encrypt(
      { name: "AES-CBC", iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(plaintext)
    )
  );
  return concatBytes(iv, encrypted);
}

function normalizeUtf8Password(password: string): Uint8Array {
  const encoded = new TextEncoder().encode(password);
  return encoded.length > 127 ? encoded.subarray(0, 127) : encoded;
}

/**
 * ISO 32000-2 Algorithm 2.B hardened password hash (PDF 2.0 Revision 6).
 */
async function computeHash2B(
  password: Uint8Array,
  input: Uint8Array,
  userBytes: Uint8Array
): Promise<Uint8Array> {
  let k: Uint8Array = (await digestBytes("SHA-256", input)).subarray(0, 32);
  let e: Uint8Array = new Uint8Array([0]);
  let i = 0;

  while (i < 64 || e[e.length - 1] > i - 32) {
    const combinedLen = password.length + k.length + userBytes.length;
    const combined = new Uint8Array(combinedLen);
    combined.set(password, 0);
    combined.set(k, password.length);
    combined.set(userBytes, password.length + k.length);

    const k1 = new Uint8Array(combinedLen * 64);
    for (let j = 0, pos = 0; j < 64; j++, pos += combinedLen) {
      k1.set(combined, pos);
    }

    e = await aesCbcEncryptNoPad(k.subarray(0, 16), k.subarray(16, 32), k1);

    // Since 256 ≡ 1 (mod 3), the big-endian 128-bit integer E[0..16] mod 3 equals sum(E[0..16]) mod 3.
    let sum = 0;
    for (let b = 0; b < 16; b++) sum += e[b];
    const rem = sum % 3;

    if (rem === 0) {
      k = await digestBytes("SHA-256", e);
    } else if (rem === 1) {
      k = await digestBytes("SHA-384", e);
    } else {
      k = await digestBytes("SHA-512", e);
    }
    i++;
  }

  return k.subarray(0, 32);
}

/**
 * Builds the 16-byte encrypted /Perms entry required by ISO 32000-2 (PDF 2.0 R=6).
 */
async function computePermsEntry(
  fileEncryptionKey: Uint8Array,
  permissions: number,
  encryptMetadata: boolean
): Promise<Uint8Array> {
  const block = new Uint8Array(16);
  const view = new DataView(block.buffer);
  view.setInt32(0, permissions, true);
  block[4] = 0xff;
  block[5] = 0xff;
  block[6] = 0xff;
  block[7] = 0xff;
  block[8] = encryptMetadata ? 0x54 : 0x46; // 'T' or 'F'
  block[9] = 0x61; // 'a'
  block[10] = 0x64; // 'd'
  block[11] = 0x62; // 'b'
  block.set(randomBytes(4), 12);

  // Single 16-byte block AES-256-ECB === AES-256-CBC with zero IV and no padding
  return await aesCbcEncryptNoPad(fileEncryptionKey, new Uint8Array(16), block);
}

async function encryptPdfValue(
  val: unknown,
  fekKey: CryptoKey,
  encryptRef: PDFRef
): Promise<void> {
  if (!val || typeof val !== "object") return;
  if (val instanceof PDFRef && val === encryptRef) return;

  if (val instanceof PDFRawStream) {
    const encrypted = await aes256CbcEncryptWithIv(fekKey, val.contents);
    (val as unknown as { contents: Uint8Array }).contents = encrypted;
    val.dict.set(PDFName.of("Length"), PDFNumber.of(encrypted.length));
    await encryptPdfValue(val.dict, fekKey, encryptRef);
    return;
  }

  if (val instanceof PDFArray) {
    const len = val.size();
    for (let i = 0; i < len; i++) {
      const item = val.get(i);
      if (item instanceof PDFString || item instanceof PDFHexString) {
        const encrypted = await aes256CbcEncryptWithIv(fekKey, item.asBytes());
        val.set(i, PDFHexString.of(bytesToHex(encrypted)));
      } else {
        await encryptPdfValue(item, fekKey, encryptRef);
      }
    }
    return;
  }

  if (val instanceof PDFDict) {
    for (const [k, v] of Array.from(val.entries())) {
      if (k === PDFName.of("Encrypt") || k === PDFName.of("ID")) continue;
      if (v instanceof PDFString || v instanceof PDFHexString) {
        const encrypted = await aes256CbcEncryptWithIv(fekKey, v.asBytes());
        val.set(k, PDFHexString.of(bytesToHex(encrypted)));
      } else {
        await encryptPdfValue(v, fekKey, encryptRef);
      }
    }
  }
}

/**
 * Encrypts a PDF using Standard Security Handler Revision 6 (AES-256, PDF 2.0 / ISO 32000-2).
 * Supported by Adobe Acrobat, Edge, Chrome, macOS Preview, pdf.js, and SnappyPDF.
 */
export async function encryptPdfBytes(
  pdfBytes: Uint8Array,
  options: PdfEncryptionOptions
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });

  // Build PDF permissions bitmask (bits 1-2 must be 0, bits 7-8 & 13-32 must be 1)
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

  const fileId = randomBytes(16);
  const fileEncryptionKey = randomBytes(32);
  const zeroIv = new Uint8Array(16);
  const emptyBytes = new Uint8Array(0);

  const userPass = normalizeUtf8Password(options.userPassword || "");
  const ownerPass = normalizeUtf8Password(
    options.ownerPassword || options.userPassword || "SnappyPDFOwner"
  );

  // Compute /U (48 bytes) and /UE (32 bytes)
  const userValidationSalt = randomBytes(8);
  const userKeySalt = randomBytes(8);
  const userHash = await computeHash2B(
    userPass,
    concatBytes(userPass, userValidationSalt),
    emptyBytes
  );
  const userEntry = concatBytes(userHash, userValidationSalt, userKeySalt);
  const userWrapKey = await computeHash2B(
    userPass,
    concatBytes(userPass, userKeySalt),
    emptyBytes
  );
  const userEncryptedKey = await aesCbcEncryptNoPad(userWrapKey, zeroIv, fileEncryptionKey);

  // Compute /O (48 bytes) and /OE (32 bytes)
  const ownerValidationSalt = randomBytes(8);
  const ownerKeySalt = randomBytes(8);
  const ownerHash = await computeHash2B(
    ownerPass,
    concatBytes(ownerPass, ownerValidationSalt, userEntry),
    userEntry
  );
  const ownerEntry = concatBytes(ownerHash, ownerValidationSalt, ownerKeySalt);
  const ownerWrapKey = await computeHash2B(
    ownerPass,
    concatBytes(ownerPass, ownerKeySalt, userEntry),
    userEntry
  );
  const ownerEncryptedKey = await aesCbcEncryptNoPad(ownerWrapKey, zeroIv, fileEncryptionKey);

  // Compute /Perms (16 bytes)
  const encryptMetadata = true;
  const permsEncrypted = await computePermsEntry(fileEncryptionKey, perms, encryptMetadata);

  const context = doc.context;
  const stdCfDict = context.obj({
    AuthEvent: PDFName.of("DocOpen"),
    CFM: PDFName.of("AESV3"),
    Length: PDFNumber.of(32),
  });
  const cfDict = context.obj({
    StdCF: stdCfDict,
  });
  const encryptDict = context.obj({
    Filter: PDFName.of("Standard"),
    V: PDFNumber.of(5),
    R: PDFNumber.of(6),
    Length: PDFNumber.of(256),
    P: PDFNumber.of(perms),
    O: PDFHexString.of(bytesToHex(ownerEntry)),
    U: PDFHexString.of(bytesToHex(userEntry)),
    OE: PDFHexString.of(bytesToHex(ownerEncryptedKey)),
    UE: PDFHexString.of(bytesToHex(userEncryptedKey)),
    Perms: PDFHexString.of(bytesToHex(permsEncrypted)),
    EncryptMetadata: PDFBool.True,
    CF: cfDict,
    StmF: PDFName.of("StdCF"),
    StrF: PDFName.of("StdCF"),
  });
  const encryptRef = context.register(encryptDict);

  const fekKey = await getSubtleCrypto().importKey(
    "raw",
    toArrayBuffer(fileEncryptionKey),
    { name: "AES-CBC" },
    false,
    ["encrypt"]
  );

  // Encrypt every indirect object except the /Encrypt dictionary itself
  for (const [ref, obj] of Array.from(context.enumerateIndirectObjects())) {
    if (ref === encryptRef) continue;
    if (obj instanceof PDFString || obj instanceof PDFHexString) {
      const encrypted = await aes256CbcEncryptWithIv(fekKey, obj.asBytes());
      context.assign(ref, PDFHexString.of(bytesToHex(encrypted)));
    } else {
      await encryptPdfValue(obj, fekKey, encryptRef);
    }
  }

  const idHex = PDFHexString.of(bytesToHex(fileId));
  const idArray = context.obj([idHex, idHex]);
  context.trailerInfo.Encrypt = encryptRef;
  context.trailerInfo.ID = idArray;

  // Classic xref table + updateFieldAppearances:false so pdf-lib never injects unencrypted streams after encryption
  return await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
