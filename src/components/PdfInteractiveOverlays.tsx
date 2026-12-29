import React from "react";
import { PdfFormField, PdfTextSpan, ToolType } from "../types/document";

interface PdfTextOverlayProps {
  width: number;
  height: number;
  scale: number;
  tool: ToolType;
  spans: PdfTextSpan[];
  onClickEditSpan: (span: PdfTextSpan) => void;
}

export const PdfTextOverlay: React.FC<PdfTextOverlayProps> = React.memo(({
  width,
  height,
  scale,
  tool,
  spans,
  onClickEditSpan,
}) => {
  const isSelect = tool === "select";
  const isEditText = tool === "whiteout";
  if (!isSelect && !isEditText) return null;
  if (spans.length === 0) return null;

  return (
    <div
      className={`pdf-text-layer ${isEditText ? "edit-text-mode" : ""}`}
      style={{
        position: "absolute",
        inset: 0,
        width,
        height,
        pointerEvents: "none",
        zIndex: isEditText ? 14 : 4,
        overflow: "hidden",
      }}
    >
      {spans.map((sp, idx) => (
        <span
          key={idx}
          className={isEditText ? "pdf-editable-span" : "pdf-selectable-span"}
          title={isEditText ? "Click to edit this text in place" : undefined}
          style={{
            position: "absolute",
            left: sp.x * width,
            top: sp.y * height,
            width: Math.max(8, sp.width * width),
            height: Math.max(10, sp.height * height),
            fontSize: Math.max(8, sp.fontSize * scale),
            lineHeight: 1.05,
            pointerEvents: "auto",
          }}
          onPointerDown={(e) => {
            if (isEditText) {
              e.stopPropagation();
              e.preventDefault();
              onClickEditSpan(sp);
            } else {
              // Allow native text drag-selection without AnnotationLayer clearing selection
              e.stopPropagation();
            }
          }}
        >
          {sp.text}
        </span>
      ))}
    </div>
  );
});

interface PdfFormOverlayProps {
  width: number;
  height: number;
  scale: number;
  tool: ToolType;
  fields: PdfFormField[];
  values: Record<string, string | boolean>;
  onChangeValue: (fieldName: string, value: string | boolean) => void;
}

export const PdfFormOverlay: React.FC<PdfFormOverlayProps> = React.memo(({
  width,
  height,
  scale,
  tool,
  fields,
  values,
  onChangeValue,
}) => {
  if (fields.length === 0) return null;
  const interactive = tool === "select" || tool === "hand";

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        width,
        height,
        pointerEvents: "none",
        zIndex: interactive ? 15 : 5,
      }}
    >
      {fields.map((field) => {
        const currentVal = values[field.name] !== undefined ? values[field.name] : field.defaultValue;
        const left = field.x * width;
        const top = field.y * height;
        const w = Math.max(14, field.width * width);
        const h = Math.max(14, field.height * height);
        const fontPx = Math.max(9, Math.min(20, (field.fontSize || 11) * scale));

        if (field.fieldType === "checkbox") {
          const checked = currentVal === true || currentVal === "Yes" || currentVal === "On" || currentVal === "true";
          return (
            <label
              key={field.id}
              className="pdf-form-check-wrap"
              style={{
                position: "absolute",
                left,
                top,
                width: w,
                height: h,
                pointerEvents: interactive ? "auto" : "none",
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => onChangeValue(field.name, e.target.checked)}
                style={{ width: Math.min(w, h, 20), height: Math.min(w, h, 20), accentColor: "#2563eb", cursor: "pointer" }}
              />
            </label>
          );
        }

        if (field.fieldType === "radio") {
          const checked = String(currentVal ?? "") === String(field.buttonValue ?? "");
          return (
            <label
              key={field.id}
              className="pdf-form-check-wrap"
              style={{
                position: "absolute",
                left,
                top,
                width: w,
                height: h,
                pointerEvents: interactive ? "auto" : "none",
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <input
                type="radio"
                name={`pdf-radio-${field.name}`}
                checked={checked}
                onChange={() => onChangeValue(field.name, field.buttonValue || "Yes")}
                style={{ width: Math.min(w, h, 18), height: Math.min(w, h, 18), accentColor: "#2563eb", cursor: "pointer" }}
              />
            </label>
          );
        }

        if (field.fieldType === "select") {
          return (
            <select
              key={field.id}
              className="pdf-form-input"
              value={String(currentVal ?? "")}
              onChange={(e) => onChangeValue(field.name, e.target.value)}
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                position: "absolute",
                left,
                top,
                width: w,
                height: h,
                fontSize: fontPx,
                pointerEvents: interactive ? "auto" : "none",
              }}
            >
              <option value="" />
              {(field.options || []).map((opt, i) => (
                <option key={i} value={opt.exportValue}>
                  {opt.displayValue}
                </option>
              ))}
            </select>
          );
        }

        if (field.multiline) {
          return (
            <textarea
              key={field.id}
              className="pdf-form-input"
              value={String(currentVal ?? "")}
              onChange={(e) => onChangeValue(field.name, e.target.value)}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              style={{
                position: "absolute",
                left,
                top,
                width: w,
                height: h,
                fontSize: fontPx,
                resize: "none",
                pointerEvents: interactive ? "auto" : "none",
              }}
            />
          );
        }

        return (
          <input
            key={field.id}
            type="text"
            className="pdf-form-input"
            value={String(currentVal ?? "")}
            onChange={(e) => onChangeValue(field.name, e.target.value)}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            style={{
              position: "absolute",
              left,
              top,
              width: w,
              height: h,
              fontSize: fontPx,
              pointerEvents: interactive ? "auto" : "none",
            }}
          />
        );
      })}
    </div>
  );
});
