import forge from "node-forge";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  rgb,
} from "pdf-lib";

export interface ParsedPfxInfo {
  commonName: string;
  organization: string;
  email: string;
  issuerName: string;
  validFrom: string;
  validTo: string;
  serialNumber: string;
  privateKey: forge.pki.rsa.PrivateKey;
  certificate: forge.pki.Certificate;
  certChain: forge.pki.Certificate[];
}

export interface SignPdfOptions {
  reason?: string;
  location?: string;
  contactInfo?: string;
  addVisibleSeal?: boolean;
  sealPageIndex?: number; // 0-based
  tsaUrl?: string; // Optional RFC 3161 Time Stamping Authority URL
}

export interface SignatureVerifyResult {
  hasSignature: boolean;
  valid: boolean;
  signerName?: string;
  issuerName?: string;
  reason?: string;
  signingTime?: string;
  message: string;
}

function uint8ToBinaryStr(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return chunks.join("");
}

function binaryStrToUint8(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

function bytesToAscii(bytes: Uint8Array): string {
  return uint8ToBinaryStr(bytes);
}

function formatPdfDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(
    d.getUTCHours()
  )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

export function parsePfxCertificate(pfxBytes: Uint8Array, password: string): ParsedPfxInfo {
  const p12Der = uint8ToBinaryStr(pfxBytes);
  const p12Asn1 = forge.asn1.fromDer(p12Der);
  const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, password);

  const keyBags =
    p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ||
    [];
  const plainKeyBags =
    p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [];
  const certBags =
    p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];

  const privateKey = (keyBags[0]?.key || plainKeyBags[0]?.key) as forge.pki.rsa.PrivateKey | undefined;
  const certs = certBags.map((b) => b.cert).filter((c): c is forge.pki.Certificate => Boolean(c));

  if (!privateKey || certs.length === 0) {
    throw new Error("Could not find a private key and certificate inside this PFX/P12 file.");
  }

  // Match the leaf certificate whose public key matches the private key (fallback to first cert)
  const leafCert =
    certs.find((c) => {
      try {
        const pub = c.publicKey as forge.pki.rsa.PublicKey;
        return pub.n && privateKey.n && pub.n.equals(privateKey.n);
      } catch {
        return false;
      }
    }) || certs[0];

  const getAttr = (attrs: forge.pki.CertificateField[], shortName: string): string => {
    const found = attrs.find((a) => a.shortName === shortName || a.name === shortName);
    return found && typeof found.value === "string" ? found.value : "";
  };

  const commonName = getAttr(leafCert.subject.attributes, "CN") || "Unknown Signer";
  const organization = getAttr(leafCert.subject.attributes, "O") || "";
  const email = getAttr(leafCert.subject.attributes, "E") || getAttr(leafCert.subject.attributes, "emailAddress") || "";
  const issuerName = getAttr(leafCert.issuer.attributes, "CN") || getAttr(leafCert.issuer.attributes, "O") || "Self-Signed";

  return {
    commonName,
    organization,
    email,
    issuerName,
    validFrom: leafCert.validity.notBefore.toLocaleDateString(),
    validTo: leafCert.validity.notAfter.toLocaleDateString(),
    serialNumber: leafCert.serialNumber,
    privateKey,
    certificate: leafCert,
    certChain: certs,
  };
}

export function generateSelfSignedPfx(opts: {
  commonName: string;
  organization?: string;
  email?: string;
  password: string;
  validYears?: number;
}): Uint8Array {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01" + forge.util.bytesToHex(forge.random.getBytesSync(8));
  const now = new Date();
  cert.validity.notBefore = now;
  cert.validity.notAfter = new Date(now);
  cert.validity.notAfter.setFullYear(now.getFullYear() + (opts.validYears || 3));

  const attrs: forge.pki.CertificateField[] = [
    { name: "commonName", value: opts.commonName.trim() },
  ];
  if (opts.organization?.trim()) {
    attrs.push({ name: "organizationName", value: opts.organization.trim() });
  }
  if (opts.email?.trim()) {
    attrs.push({ name: "emailAddress", value: opts.email.trim() });
  }
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    {
      name: "keyUsage",
      digitalSignature: true,
      nonRepudiation: true,
    },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], opts.password, {
    algorithm: "3des",
    friendlyName: opts.commonName.trim(),
  });
  const der = forge.asn1.toDer(p12Asn1).getBytes();
  return binaryStrToUint8(der);
}

const SIG_HEX_LEN = 16384; // 8192 bytes reserved for PKCS#7 DER signature (ample for cert chains)
const BYTERANGE_PLACEHOLDER_NUM = 9999999999;

function findSubarray(haystack: Uint8Array, needle: Uint8Array, fromIndex = 0): number {
  outer: for (let i = fromIndex; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

async function preparePdfForDetachedSigning(
  pdfBytes: Uint8Array,
  signerMeta: { commonName: string; issuerName: string },
  opts: SignPdfOptions = {}
): Promise<{
  mutable: Uint8Array;
  contentsStart: number;
  signedPayload: Uint8Array;
  now: Date;
}> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const targetIdx = Math.max(0, Math.min(pages.length - 1, opts.sealPageIndex ?? pages.length - 1));
  const targetPage = pages[targetIdx];
  const now = new Date();

  let sealRect: [number, number, number, number] = [0, 0, 0, 0];
  if (opts.addVisibleSeal !== false && targetPage) {
    const { width } = targetPage.getSize();
    const boxW = 225;
    const boxH = 54;
    const x = Math.max(24, width - boxW - 28);
    const y = 26;
    sealRect = [x, y, x + boxW, y + boxH];

    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const regular = await doc.embedFont(StandardFonts.Helvetica);

    targetPage.drawRectangle({
      x,
      y,
      width: boxW,
      height: boxH,
      color: rgb(0.97, 0.99, 0.97),
      borderColor: rgb(0.08, 0.5, 0.24),
      borderWidth: 1.2,
    });

    const safe = (s: string) => s.replace(/[^\x20-\x7E]/g, "?");
    targetPage.drawText(
      opts.tsaUrl?.trim() ? "DIGITALLY SIGNED (PKCS#7 + TSA)" : "DIGITALLY SIGNED (PKCS#7 SHA-256)",
      {
        x: x + 8,
        y: y + boxH - 13,
        size: 7.5,
        font: bold,
        color: rgb(0.08, 0.5, 0.24),
      }
    );
    targetPage.drawText(safe(`Signer: ${signerMeta.commonName}`).slice(0, 36), {
      x: x + 8,
      y: y + boxH - 25,
      size: 9,
      font: bold,
      color: rgb(0.1, 0.12, 0.16),
    });
    const detail = [
      opts.reason?.trim() ? opts.reason.trim() : "",
      now.toISOString().slice(0, 16).replace("T", " ") + " UTC",
    ]
      .filter(Boolean)
      .join(" • ");
    targetPage.drawText(safe(detail).slice(0, 44), {
      x: x + 8,
      y: y + boxH - 38,
      size: 7.5,
      font: regular,
      color: rgb(0.32, 0.36, 0.42),
    });
    targetPage.drawText(safe(`Issuer: ${signerMeta.issuerName}`).slice(0, 44), {
      x: x + 8,
      y: y + 6,
      size: 7,
      font: regular,
      color: rgb(0.42, 0.45, 0.5),
    });
  }

  const context = doc.context;
  const placeholderHex = "0".repeat(SIG_HEX_LEN);

  const byteRangeArr = PDFArray.withContext(context);
  byteRangeArr.push(PDFNumber.of(0));
  byteRangeArr.push(PDFNumber.of(BYTERANGE_PLACEHOLDER_NUM));
  byteRangeArr.push(PDFNumber.of(BYTERANGE_PLACEHOLDER_NUM));
  byteRangeArr.push(PDFNumber.of(BYTERANGE_PLACEHOLDER_NUM));

  const sigDict = context.obj({
    Type: PDFName.of("Sig"),
    Filter: PDFName.of("Adobe.PPKLite"),
    SubFilter: PDFName.of("adbe.pkcs7.detached"),
    ByteRange: byteRangeArr,
    Contents: PDFHexString.of(placeholderHex),
    Name: PDFString.of(signerMeta.commonName),
    M: PDFString.of(formatPdfDate(now)),
    Reason: PDFString.of(opts.reason?.trim() || "Digitally signed with SnappyPDF"),
    ...(opts.location?.trim() ? { Location: PDFString.of(opts.location.trim()) } : {}),
    ...(opts.contactInfo?.trim() ? { ContactInfo: PDFString.of(opts.contactInfo.trim()) } : {}),
  });
  const sigDictRef = context.register(sigDict);

  const widgetDict = context.obj({
    Type: PDFName.of("Annot"),
    Subtype: PDFName.of("Widget"),
    FT: PDFName.of("Sig"),
    Rect: sealRect,
    V: sigDictRef,
    T: PDFString.of(`SnappyPDF_Signature_${Date.now()}`),
    F: PDFNumber.of(4),
    P: targetPage.ref,
  });
  const widgetRef = context.register(widgetDict);

  const existingAnnots = targetPage.node.lookup(PDFName.of("Annots"));
  if (existingAnnots instanceof PDFArray) {
    existingAnnots.push(widgetRef);
  } else {
    targetPage.node.set(PDFName.of("Annots"), context.obj([widgetRef]));
  }

  const existingAcro = doc.catalog.lookup(PDFName.of("AcroForm"));
  if (existingAcro instanceof PDFDict) {
    existingAcro.set(PDFName.of("SigFlags"), PDFNumber.of(3));
    const fields = existingAcro.lookup(PDFName.of("Fields"));
    if (fields instanceof PDFArray) {
      fields.push(widgetRef);
    } else {
      existingAcro.set(PDFName.of("Fields"), context.obj([widgetRef]));
    }
  } else {
    const acro = context.obj({
      Fields: [widgetRef],
      SigFlags: PDFNumber.of(3),
    });
    doc.catalog.set(PDFName.of("AcroForm"), context.register(acro));
  }

  const rawPdf = await doc.save({ useObjectStreams: false });
  const mutable = new Uint8Array(rawPdf);

  const needleHex = new TextEncoder().encode(`<${placeholderHex}>`);
  const contentsStart = findSubarray(mutable, needleHex);
  if (contentsStart < 0) {
    throw new Error("Could not locate signature placeholder in PDF stream.");
  }
  const contentsEnd = contentsStart + needleHex.length;

  const brMarker = new TextEncoder().encode("/ByteRange");
  const searchStart = Math.max(0, contentsStart - 512);
  let brPos = findSubarray(mutable, brMarker, searchStart);
  if (brPos < 0) brPos = findSubarray(mutable, brMarker, 0);
  if (brPos < 0) throw new Error("Could not locate /ByteRange in PDF.");

  const openBracket = mutable.indexOf(0x5b, brPos);
  const closeBracket = mutable.indexOf(0x5d, openBracket);
  if (openBracket < 0 || closeBracket < 0) {
    throw new Error("Malformed /ByteRange array in PDF.");
  }

  const slotLen = closeBracket - openBracket + 1;
  const part2Offset = contentsEnd;
  const part2Len = mutable.length - contentsEnd;
  const realByteRange = `[0 ${contentsStart} ${part2Offset} ${part2Len}]`;
  if (realByteRange.length > slotLen) {
    throw new Error("ByteRange exceeded placeholder width.");
  }
  const paddedByteRange = realByteRange + " ".repeat(slotLen - realByteRange.length);
  mutable.set(new TextEncoder().encode(paddedByteRange), openBracket);

  const signedPayload = new Uint8Array(contentsStart + part2Len);
  signedPayload.set(mutable.subarray(0, contentsStart), 0);
  signedPayload.set(mutable.subarray(contentsEnd), contentsStart);

  return { mutable, contentsStart, signedPayload, now };
}

function injectDetachedSigHex(mutable: Uint8Array, contentsStart: number, sigHexUpper: string): Uint8Array {
  if (sigHexUpper.length > SIG_HEX_LEN) {
    throw new Error("Certificate chain signature exceeded reserved PDF signature buffer.");
  }
  const paddedSigHex = sigHexUpper + "0".repeat(SIG_HEX_LEN - sigHexUpper.length);
  mutable.set(new TextEncoder().encode(`<${paddedSigHex}>`), contentsStart);
  return mutable;
}

/**
 * Cryptographically signs a PDF with a PKCS#12 (.pfx/.p12) certificate using
 * standard Adobe.PPKLite / adbe.pkcs7.detached SHA-256 CMS detached signature
 * (plus optional RFC 3161 trusted timestamp).
 */
export async function signPdfWithPfx(
  pdfBytes: Uint8Array,
  pfxBytes: Uint8Array,
  password: string,
  opts: SignPdfOptions = {}
): Promise<{ signedBytes: Uint8Array; signer: ParsedPfxInfo; timestamped: boolean }> {
  const parsed = parsePfxCertificate(pfxBytes, password);
  const { mutable, contentsStart, signedPayload, now } = await preparePdfForDetachedSigning(
    pdfBytes,
    { commonName: parsed.commonName, issuerName: parsed.issuerName },
    opts
  );

  // Compute real detached PKCS#7 / CMS SHA-256 signature via node-forge
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(uint8ToBinaryStr(signedPayload));
  for (const c of parsed.certChain) {
    p7.addCertificate(c);
  }
  p7.addSigner({
    key: parsed.privateKey,
    certificate: parsed.certificate,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: now as unknown as string },
    ],
  });
  p7.sign({ detached: true });

  const p7Asn1 = p7.toAsn1();
  let timestamped = false;

  // Optional RFC 3161 Trusted Timestamp (attaches id-smime-aa-timeStampToken as unauthenticatedAttribute)
  if (opts.tsaUrl?.trim()) {
    try {
      const topVal = Array.isArray(p7Asn1.value) ? (p7Asn1.value as forge.asn1.Asn1[]) : undefined;
      const contentWrapper = topVal?.[1];
      const contentSeq =
        contentWrapper && Array.isArray(contentWrapper.value)
          ? (contentWrapper.value[0] as forge.asn1.Asn1 | undefined)
          : undefined;
      const signerInfos =
        contentSeq && Array.isArray(contentSeq.value)
          ? (contentSeq.value as forge.asn1.Asn1[])
          : undefined;
      const signerInfosSet = signerInfos?.[signerInfos.length - 1];
      const firstSignerInfo =
        signerInfosSet && Array.isArray(signerInfosSet.value)
          ? (signerInfosSet.value[0] as forge.asn1.Asn1 | undefined)
          : undefined;
      const siFields =
        firstSignerInfo && Array.isArray(firstSignerInfo.value)
          ? (firstSignerInfo.value as forge.asn1.Asn1[])
          : undefined;
      // Find the encryptedDigest OCTET STRING inside SignerInfo
      const sigOctet = siFields
        ? [...siFields].reverse().find((n) => n.type === forge.asn1.Type.OCTETSTRING)
        : undefined;

      if (sigOctet && typeof sigOctet.value === "string" && siFields) {
        const md = forge.md.sha256.create();
        md.update(sigOctet.value, "raw");
        const digestHex = md.digest().toHex();
        const { fetchRfc3161Timestamp } = await import("./tauriBridge");
        const tokenDerHex = await fetchRfc3161Timestamp(opts.tsaUrl.trim(), digestHex);
        const tokenAsn1 = forge.asn1.fromDer(forge.util.hexToBytes(tokenDerHex));

        // UnauthenticatedAttributes [1] IMPLICIT SET OF Attribute { OID 1.2.840.113549.1.9.16.2.14, SET { TimeStampToken } }
        const tsAttr = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
          forge.asn1.create(
            forge.asn1.Class.UNIVERSAL,
            forge.asn1.Type.OID,
            false,
            forge.asn1.oidToDer("1.2.840.113549.1.9.16.2.14").getBytes()
          ),
          forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, [tokenAsn1]),
        ]);
        const unauthAttrs = forge.asn1.create(forge.asn1.Class.CONTEXT_SPECIFIC, 1, true, [tsAttr]);
        siFields.push(unauthAttrs);
        timestamped = true;
      }
    } catch {
      // Keep signature valid even if TSA endpoint is unreachable
    }
  }

  const derBytes = forge.asn1.toDer(p7Asn1).getBytes();
  const sigHex = forge.util.bytesToHex(derBytes).toUpperCase();
  return {
    signedBytes: injectDetachedSigHex(mutable, contentsStart, sigHex),
    signer: parsed,
    timestamped,
  };
}

/**
 * Cryptographically signs a PDF using a certificate in the Windows Personal Certificate Store
 * (including hardware tokens / smart cards) via native Win32 CryptoAPI `CryptSignMessage`.
 */
export async function signPdfWithWindowsCert(
  pdfBytes: Uint8Array,
  cert: { thumbprint: string; subject_name: string; issuer_name: string },
  opts: SignPdfOptions = {}
): Promise<{ signedBytes: Uint8Array; signerName: string }> {
  const { mutable, contentsStart, signedPayload } = await preparePdfForDetachedSigning(
    pdfBytes,
    { commonName: cert.subject_name, issuerName: cert.issuer_name },
    opts
  );

  const { signBytesWithWindowsCert } = await import("./tauriBridge");
  const sigHex = await signBytesWithWindowsCert(cert.thumbprint, signedPayload);
  return {
    signedBytes: injectDetachedSigHex(mutable, contentsStart, sigHex.toUpperCase()),
    signerName: cert.subject_name,
  };
}

/**
 * Verifies an embedded PKCS#7 detached signature in a PDF (integrity + certificate extraction).
 */
export function verifyPdfDigitalSignature(pdfBytes: Uint8Array): SignatureVerifyResult {
  const text = bytesToAscii(pdfBytes);
  const brMatch = text.match(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
  if (!brMatch) {
    return { hasSignature: false, valid: false, message: "No digital signature found in this PDF." };
  }

  const b0 = parseInt(brMatch[1], 10);
  const l0 = parseInt(brMatch[2], 10);
  const b1 = parseInt(brMatch[3], 10);
  const l1 = parseInt(brMatch[4], 10);

  if (b0 !== 0 || l0 <= 0 || b1 <= l0 || b1 + l1 !== pdfBytes.length) {
    return { hasSignature: true, valid: false, message: "Invalid signature ByteRange." };
  }

  // Extract hex contents between < and >
  const contentsSlice = text.slice(l0, b1).trim();
  const hexMatch = contentsSlice.match(/^<([0-9A-Fa-f]+)>$/);
  if (!hexMatch) {
    return { hasSignature: true, valid: false, message: "Could not parse signature /Contents." };
  }

  try {
    const rawDerBin = forge.util.hexToBytes(hexMatch[1]);
    // Trim trailing 0x00 padding from PDF /Contents using exact DER outer SEQUENCE length
    let derBin = rawDerBin;
    if (rawDerBin.length > 4 && rawDerBin.charCodeAt(0) === 0x30) {
      const lenByte = rawDerBin.charCodeAt(1);
      if ((lenByte & 0x80) === 0) {
        derBin = rawDerBin.slice(0, 2 + lenByte);
      } else {
        const count = lenByte & 0x7f;
        let contentLen = 0;
        for (let i = 0; i < count; i++) {
          contentLen = (contentLen << 8) | rawDerBin.charCodeAt(2 + i);
        }
        const totalDerLen = 2 + count + contentLen;
        if (totalDerLen > 0 && totalDerLen <= rawDerBin.length) {
          derBin = rawDerBin.slice(0, totalDerLen);
        }
      }
    }
    const asn1 = forge.asn1.fromDer(derBin);
    const p7 = forge.pkcs7.messageFromAsn1(asn1) as unknown as {
      certificates?: forge.pki.Certificate[];
      rawCapture?: {
        authenticatedAttributes?: forge.asn1.Asn1[];
        signature?: string;
        digestAlgorithm?: string;
      };
    };

    const cert = p7.certificates?.[0];
    if (!cert) {
      return { hasSignature: true, valid: false, message: "No signer certificate found in PKCS#7." };
    }

    // Recompute SHA-256 over the exact ByteRange slices
    const md = forge.md.sha256.create();
    md.update(uint8ToBinaryStr(pdfBytes.subarray(b0, b0 + l0)));
    md.update(uint8ToBinaryStr(pdfBytes.subarray(b1, b1 + l1)));
    const expectedDigest = md.digest().getBytes();

    // Check messageDigest authenticated attribute + RSA signature over authenticatedAttributes
    const rawCap = p7.rawCapture;
    let digestMatches = false;
    let sigMatches = false;

    if (rawCap?.authenticatedAttributes && rawCap.signature) {
      for (const attr of rawCap.authenticatedAttributes) {
        const values = attr.value as forge.asn1.Asn1[];
        if (Array.isArray(values) && values.length >= 2) {
          const oid = forge.asn1.derToOid(values[0].value as string);
          if (oid === forge.pki.oids.messageDigest) {
            const setVal = values[1].value as forge.asn1.Asn1[];
            if (Array.isArray(setVal) && setVal[0]?.value === expectedDigest) {
              digestMatches = true;
            }
          }
        }
      }

      // Per RFC 5652, verify RSA signature over DER-encoded SET OF authenticatedAttributes
      const attrsSet = forge.asn1.create(
        forge.asn1.Class.UNIVERSAL,
        forge.asn1.Type.SET,
        true,
        rawCap.authenticatedAttributes
      );
      const attrsDer = forge.asn1.toDer(attrsSet).getBytes();
      const attrMd = forge.md.sha256.create();
      attrMd.update(attrsDer);
      const pubKey = cert.publicKey as forge.pki.rsa.PublicKey;
      sigMatches = pubKey.verify(attrMd.digest().getBytes(), rawCap.signature);
    }

    const cnAttr = cert.subject.attributes.find((a) => a.shortName === "CN");
    const issuerAttr = cert.issuer.attributes.find((a) => a.shortName === "CN" || a.shortName === "O");
    const signerName = typeof cnAttr?.value === "string" ? cnAttr.value : "Unknown";
    const issuerName = typeof issuerAttr?.value === "string" ? issuerAttr.value : "Unknown";

    const valid = digestMatches && sigMatches;
    return {
      hasSignature: true,
      valid,
      signerName,
      issuerName,
      message: valid
        ? `Signature matches the document bytes. Claimed signer: ${signerName}. Certificate trust has not been verified.`
        : "Signature integrity check failed — document may have been modified after signing.",
    };
  } catch (err) {
    return {
      hasSignature: true,
      valid: false,
      message: `Signature verification error: ${String(err)}`,
    };
  }
}
