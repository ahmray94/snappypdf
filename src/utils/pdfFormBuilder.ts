import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";
import { CustomFormFieldSpec, CustomFormFieldType, PageSpec } from "../types/document";

export const DEFAULT_FIELD_SIZES: Record<CustomFormFieldType, { width: number; height: number }> = {
  text: { width: 0.28, height: 0.036 },
  multiline: { width: 0.42, height: 0.11 },
  checkbox: { width: 0.028, height: 0.022 },
  dropdown: { width: 0.28, height: 0.038 },
  date: { width: 0.2, height: 0.036 },
  signature: { width: 0.34, height: 0.068 },
};

export const FORM_FIELD_TYPE_LABELS: Record<CustomFormFieldType, string> = {
  text: "Text Input",
  multiline: "Multi-line Box",
  checkbox: "Checkbox",
  dropdown: "Dropdown List",
  date: "Date Field",
  signature: "Signature Box",
};

function sanitizeFieldName(raw: string, used: Set<string>, fallbackPrefix: string): string {
  const base = (raw || "").trim().replace(/[^A-Za-z0-9_ .-]/g, "_") || fallbackPrefix;
  let candidate = base;
  let counter = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${counter++}`;
  }
  used.add(candidate);
  return candidate;
}

/**
 * Embeds real standard ISO 32000 AcroForm fields onto the pages of a PDFDocument so
 * the saved file is genuinely fillable in Adobe Acrobat, Edge, Chrome, Preview, and SnappyPDF.
 */
export async function embedCustomFormFields(
  pdfDoc: PDFDocument,
  pageSpecs: PageSpec[],
  customFields: CustomFormFieldSpec[]
): Promise<void> {
  if (!customFields || customFields.length === 0) return;

  const form = pdfDoc.getForm();
  const usedNames = new Set<string>();
  try {
    for (const existing of form.getFields()) {
      usedNames.add(existing.getName());
    }
  } catch {
    // Ignore if no pre-existing fields
  }

  const pageBySpecId = new Map<string, PDFPage>();
  const pdfPages = pdfDoc.getPages();
  for (let i = 0; i < pageSpecs.length && i < pdfPages.length; i++) {
    pageBySpecId.set(pageSpecs[i].id, pdfPages[i]);
  }

  let labelFont: PDFFont | null = null;
  const ensureLabelFont = async () => {
    if (!labelFont) labelFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
    return labelFont;
  };

  for (let idx = 0; idx < customFields.length; idx++) {
    const spec = customFields[idx];
    const page = pageBySpecId.get(spec.pageId);
    if (!page) continue;

    const { width: pageW, height: pageH } = page.getSize();
    const x = Math.max(2, Math.min(pageW - 14, spec.x * pageW));
    const w = Math.max(14, Math.min(pageW - x - 2, spec.width * pageW));
    const h = Math.max(14, Math.min(pageH - 4, spec.height * pageH));
    const yTop = Math.max(2, spec.y * pageH);
    const y = Math.max(2, pageH - yTop - h);

    const uniqueName = sanitizeFieldName(
      spec.name,
      usedNames,
      `${spec.fieldType}_field_${idx + 1}`
    );

    const borderColor = rgb(0.24, 0.38, 0.62);
    const backgroundColor = rgb(0.95, 0.98, 1);

    if (spec.fieldType === "checkbox") {
      const cb = form.createCheckBox(uniqueName);
      const side = Math.max(12, Math.min(w, h));
      cb.addToPage(page, {
        x,
        y,
        width: side,
        height: side,
        borderColor,
        borderWidth: 1,
        backgroundColor,
      });
      if (spec.defaultValue === "true" || spec.defaultValue === "Yes") {
        cb.check();
      }
    } else if (spec.fieldType === "dropdown") {
      const dd = form.createDropdown(uniqueName);
      const options = (spec.options || [])
        .map((o) => o.trim())
        .filter(Boolean);
      const finalOpts = options.length > 0 ? options : ["Option 1", "Option 2", "Option 3"];
      dd.addOptions(finalOpts);
      if (spec.defaultValue && finalOpts.includes(spec.defaultValue)) {
        dd.select(spec.defaultValue);
      }
      dd.addToPage(page, {
        x,
        y,
        width: w,
        height: h,
        borderColor,
        borderWidth: 1,
        backgroundColor,
      });
    } else if (spec.fieldType === "signature") {
      // Draw crisp signature guide line + fillable text field so any PDF viewer can type/sign
      const font = await ensureLabelFont();
      page.drawRectangle({
        x,
        y,
        width: w,
        height: h,
        color: rgb(0.97, 0.99, 0.98),
        borderColor: rgb(0.08, 0.5, 0.28),
        borderWidth: 1,
      });
      page.drawText("X", {
        x: x + 6,
        y: y + 8,
        size: 11,
        font,
        color: rgb(0.08, 0.5, 0.28),
      });
      page.drawLine({
        start: { x: x + 20, y: y + 10 },
        end: { x: x + w - 8, y: y + 10 },
        thickness: 0.75,
        color: rgb(0.55, 0.62, 0.68),
      });
      const sigText = form.createTextField(uniqueName);
      sigText.addToPage(page, {
        x: x + 20,
        y: y + 12,
        width: Math.max(20, w - 28),
        height: Math.max(14, h - 16),
        borderWidth: 0,
        backgroundColor: rgb(0.97, 0.99, 0.98),
      });
      if (spec.defaultValue) sigText.setText(spec.defaultValue);
    } else {
      // "text", "multiline", "date"
      const tf = form.createTextField(uniqueName);
      if (spec.fieldType === "multiline") {
        tf.enableMultiline();
      }
      if (spec.defaultValue) {
        tf.setText(spec.defaultValue);
      } else if (spec.fieldType === "date") {
        tf.setText("MM/DD/YYYY");
      }
      tf.addToPage(page, {
        x,
        y,
        width: w,
        height: h,
        borderColor,
        borderWidth: 1,
        backgroundColor,
      });
      if (spec.fontSize && spec.fontSize >= 6 && spec.fontSize <= 36) {
        try {
          tf.setFontSize(spec.fontSize);
        } catch {
          // Ignore auto-sized fields
        }
      }
    }
  }
}
