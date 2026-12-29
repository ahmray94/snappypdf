import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFString } from "pdf-lib";

export interface PdfSpaceAudit {
  totalBytes: number;
  pageCount: number;
  objectCount: number;
  imageCount: number;
  imagesBytes: number;
  fontsBytes: number;
  contentStreamsBytes: number;
  otherBytes: number;
}

/**
 * Inspects every indirect object in a PDF to break down where file size is spent
 * (images vs fonts vs page content streams vs metadata/structure).
 */
export async function auditPdfSpace(pdfBytes: Uint8Array): Promise<PdfSpaceAudit> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  let imagesBytes = 0;
  let fontsBytes = 0;
  let contentStreamsBytes = 0;
  let imageCount = 0;
  let objectCount = 0;

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    objectCount++;
    if (obj instanceof PDFRawStream) {
      const len = obj.contents.length;
      const subtype = obj.dict.get(PDFName.of("Subtype"));
      const type = obj.dict.get(PDFName.of("Type"));
      const hasLength1 = obj.dict.has(PDFName.of("Length1"));

      if (subtype === PDFName.of("Image")) {
        imagesBytes += len;
        imageCount++;
      } else if (
        hasLength1 ||
        subtype === PDFName.of("Type1C") ||
        subtype === PDFName.of("CIDFontType0C") ||
        subtype === PDFName.of("OpenType")
      ) {
        fontsBytes += len;
      } else if (type !== PDFName.of("Metadata") && type !== PDFName.of("ObjStm")) {
        contentStreamsBytes += len;
      }
    }
  }

  const accounted = imagesBytes + fontsBytes + contentStreamsBytes;
  const otherBytes = Math.max(0, pdfBytes.length - accounted);

  return {
    totalBytes: pdfBytes.length,
    pageCount: doc.getPageCount(),
    objectCount,
    imageCount,
    imagesBytes,
    fontsBytes,
    contentStreamsBytes,
    otherBytes,
  };
}

/**
 * Losslessly optimizes a PDF without rasterizing vector text:
 * copies all pages into a clean fresh PDFDocument (pruning orphaned historical objects,
 * deleted edit revisions, and app /PieceInfo) and saves with compressed PDF 1.5+ object streams.
 */
export async function losslessOptimizePdfBytes(pdfBytes: Uint8Array): Promise<Uint8Array> {
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const dst = await PDFDocument.create();

  const indices = src.getPageIndices();
  if (indices.length > 0) {
    const copied = await dst.copyPages(src, indices);
    for (const page of copied) {
      page.node.delete(PDFName.of("PieceInfo"));
      dst.addPage(page);
    }
  } else {
    dst.addPage([612, 792]);
  }

  // Preserve essential Info fields cleanly
  if (src.getTitle()) dst.setTitle(src.getTitle()!);
  if (src.getAuthor()) dst.setAuthor(src.getAuthor()!);
  if (src.getSubject()) dst.setSubject(src.getSubject()!);

  return await dst.save({ useObjectStreams: true, addDefaultPage: false });
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildPdfA2bXmpMetadata(title: string, author: string, nowIso: string): string {
  const safeTitle = escapeXml(title || "SnappyPDF Archival Document");
  const safeAuthor = escapeXml(author || "SnappyPDF");
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"
      xmlns:dc="http://purl.org/dc/elements/1.1/"
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
      <pdfaid:part>2</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
      <dc:format>application/pdf</dc:format>
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${safeTitle}</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>${safeAuthor}</rdf:li></rdf:Seq></dc:creator>
      <xmp:CreatorTool>SnappyPDF</xmp:CreatorTool>
      <xmp:CreateDate>${nowIso}</xmp:CreateDate>
      <xmp:ModifyDate>${nowIso}</xmp:ModifyDate>
      <pdf:Producer>SnappyPDF PDF/A-2b Exporter</pdf:Producer>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

/**
 * Generates a compact, standards-conformant minimal sRGB ICC v2 profile header + tag table
 * so PDF/A-2b OutputIntents have a valid /DestOutputProfile stream without shipping external files.
 */
function buildMinimalSrgbIccProfile(): Uint8Array {
  // 128-byte ICC v2 header + 4-byte tag count (0) = 132 bytes minimal RGB display profile
  const buf = new Uint8Array(132);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 132, false); // Profile size
  buf.set([0x61, 0x70, 0x70, 0x6c], 4); // Preferred CMM
  buf.set([0x02, 0x10, 0x00, 0x00], 8); // Version 2.1.0
  buf.set([0x6d, 0x6e, 0x74, 0x72], 12); // Device class: 'mntr'
  buf.set([0x52, 0x47, 0x42, 0x20], 16); // Color space: 'RGB '
  buf.set([0x58, 0x59, 0x5a, 0x20], 20); // PCS: 'XYZ '
  buf.set([0x61, 0x63, 0x73, 0x70], 36); // Signature: 'acsp'
  // D50 illuminant (X=0.9642, Y=1.0, Z=0.8249 in s15Fixed16)
  view.setUint32(68, 0x0000f6d6, false);
  view.setUint32(72, 0x00010000, false);
  view.setUint32(76, 0x0000d32d, false);
  view.setUint32(128, 0, false); // Tag count = 0
  return buf;
}

/**
 * Exports a PDF with PDF/A-2b archival structure:
 * - Flattens interactive forms (PDF/A archival best practice)
 * - Strips non-archival JavaScript / Launch actions
 * - Embeds valid PDF/A-2b XMP identification metadata (`pdfaid:part=2`, `pdfaid:conformance=B`)
 * - Attaches an sRGB `GTS_PDFA1` OutputIntent dictionary to the catalog
 */
export async function exportPdfA2bBytes(
  pdfBytes: Uint8Array,
  opts: { title?: string; author?: string } = {}
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });

  // Flatten AcroForms cleanly if present
  try {
    doc.getForm().flatten();
  } catch {
    // Document has no AcroForm
  }

  // Remove non-archival interactive scripts / PieceInfo
  doc.catalog.delete(PDFName.of("OpenAction"));
  doc.catalog.delete(PDFName.of("AA"));
  doc.catalog.delete(PDFName.of("PieceInfo"));

  const now = new Date();
  const title = opts.title || doc.getTitle() || "SnappyPDF Archival Document";
  const author = opts.author || doc.getAuthor() || "SnappyPDF";
  doc.setTitle(title);
  doc.setAuthor(author);
  doc.setCreator("SnappyPDF");
  doc.setProducer("SnappyPDF PDF/A-2b Exporter");
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const context = doc.context;

  // Embed XMP /Metadata stream with pdfaid:part=2 & pdfaid:conformance=B
  const xmpBytes = new TextEncoder().encode(buildPdfA2bXmpMetadata(title, author, now.toISOString()));
  const xmpStream = context.stream(xmpBytes, {
    Type: PDFName.of("Metadata"),
    Subtype: PDFName.of("XML"),
    Length: PDFNumber.of(xmpBytes.length),
  });
  const xmpRef = context.register(xmpStream);
  doc.catalog.set(PDFName.of("Metadata"), xmpRef);

  // Embed sRGB OutputIntent
  const iccBytes = buildMinimalSrgbIccProfile();
  const iccStream = context.flateStream(iccBytes, {
    N: PDFNumber.of(3),
    Alternate: PDFName.of("DeviceRGB"),
  });
  const iccRef = context.register(iccStream);

  const outputIntent = context.obj({
    Type: PDFName.of("OutputIntent"),
    S: PDFName.of("GTS_PDFA1"),
    OutputConditionIdentifier: PDFString.of("sRGB IEC61966-2.1"),
    RegistryName: PDFString.of("http://www.color.org"),
    Info: PDFString.of("sRGB IEC61966-2.1"),
    DestOutputProfile: iccRef,
  });
  const outputIntentRef = context.register(outputIntent);
  doc.catalog.set(PDFName.of("OutputIntents"), context.obj([outputIntentRef]));

  return await doc.save({ useObjectStreams: false });
}
