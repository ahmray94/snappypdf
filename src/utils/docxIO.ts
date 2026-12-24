import mammoth from "mammoth";
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

export async function docxBytesToHtml(bytes: Uint8Array): Promise<string> {
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const result = await mammoth.convertToHtml({ arrayBuffer });
  return result.value || "<p></p>";
}

function extractRuns(node: Node, style = { bold: false, italic: false, underline: false }): TextRun[] {
  const runs: TextRun[] = [];
  if (node.nodeType === Node.TEXT_NODE) {
    const txt = node.textContent || "";
    if (txt) {
      runs.push(
        new TextRun({
          text: txt,
          bold: style.bold,
          italics: style.italic,
          underline: style.underline ? {} : undefined,
        })
      );
    }
    return runs;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return runs;
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const nextStyle = {
    bold: style.bold || tag === "strong" || tag === "b",
    italic: style.italic || tag === "em" || tag === "i",
    underline: style.underline || tag === "u",
  };
  if (tag === "br") {
    runs.push(new TextRun({ break: 1 }));
    return runs;
  }
  el.childNodes.forEach((child) => {
    runs.push(...extractRuns(child, nextStyle));
  });
  return runs;
}

export async function htmlToDocxBytes(html: string): Promise<Uint8Array> {
  const container = document.createElement("div");
  container.innerHTML = html;

  const children: Array<Paragraph | Table> = [];

  const handleElement = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || "").trim();
      if (txt) children.push(new Paragraph({ children: [new TextRun(txt)] }));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === "h1") {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          children: extractRuns(el),
        })
      );
    } else if (tag === "h2") {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          children: extractRuns(el),
        })
      );
    } else if (tag === "h3") {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_3,
          children: extractRuns(el),
        })
      );
    } else if (tag === "ul" || tag === "ol") {
      const lis = Array.from(el.children).filter((c) => c.tagName.toLowerCase() === "li");
      lis.forEach((li, idx) => {
        const prefix = tag === "ol" ? `${idx + 1}. ` : "• ";
        children.push(
          new Paragraph({
            children: [new TextRun(prefix), ...extractRuns(li)],
          })
        );
      });
    } else if (tag === "table") {
      const trs = Array.from(el.querySelectorAll("tr"));
      const tableRows = trs.map((tr) => {
        const cells = Array.from(tr.querySelectorAll("th, td"));
        return new TableRow({
          children: cells.map(
            (cell) =>
              new TableCell({
                children: [new Paragraph({ children: extractRuns(cell) })],
              })
          ),
        });
      });
      if (tableRows.length > 0) {
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
          })
        );
      }
    } else if (tag === "p" || tag === "div" || tag === "blockquote") {
      const hasBlockChildren = Array.from(el.children).some((c) =>
        ["P", "DIV", "H1", "H2", "H3", "UL", "OL", "TABLE"].includes(c.tagName)
      );
      if (hasBlockChildren) {
        el.childNodes.forEach(handleElement);
      } else {
        children.push(new Paragraph({ children: extractRuns(el) }));
      }
    } else {
      el.childNodes.forEach(handleElement);
    }
  };

  container.childNodes.forEach(handleElement);
  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun("")] }));
  }

  const doc = new Document({
    sections: [{ children }],
  });
  const blob = await Packer.toBlob(doc);
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}
