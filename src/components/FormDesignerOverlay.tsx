import React, { useRef } from "react";
import { Trash2 } from "lucide-react";
import { CustomFormFieldSpec, CustomFormFieldType } from "../types/document";
import { DEFAULT_FIELD_SIZES, FORM_FIELD_TYPE_LABELS } from "../utils/pdfFormBuilder";

interface FormDesignerOverlayProps {
  pageId: string;
  active: boolean;
  placementType: CustomFormFieldType | null;
  fields: CustomFormFieldSpec[];
  selectedFieldId: string | null;
  onSelectField: (id: string | null) => void;
  onPlaceField: (spec: CustomFormFieldSpec) => void;
  onUpdateField: (id: string, patch: Partial<CustomFormFieldSpec>) => void;
  onDeleteField: (id: string) => void;
}

export const FormDesignerOverlay: React.FC<FormDesignerOverlayProps> = ({
  pageId,
  active,
  placementType,
  fields,
  selectedFieldId,
  onSelectField,
  onPlaceField,
  onUpdateField,
  onDeleteField,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  if (!active && fields.length === 0) return null;

  const handleBackgroundClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!active || !placementType || !containerRef.current) return;
    if (e.target !== containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const defaults = DEFAULT_FIELD_SIZES[placementType];
    const clickX = (e.clientX - rect.left) / rect.width;
    const clickY = (e.clientY - rect.top) / rect.height;
    const x = Math.max(0.01, Math.min(1 - defaults.width - 0.01, clickX - defaults.width / 2));
    const y = Math.max(0.01, Math.min(1 - defaults.height - 0.01, clickY - defaults.height / 2));

    const newField: CustomFormFieldSpec = {
      id: `cf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      pageId,
      name: `${placementType}_${fields.length + 1}`,
      fieldType: placementType,
      x,
      y,
      width: defaults.width,
      height: defaults.height,
      defaultValue: "",
      options: placementType === "dropdown" ? ["Option 1", "Option 2", "Option 3"] : undefined,
      fontSize: 11,
    };
    onPlaceField(newField);
    onSelectField(newField.id);
  };

  const startDrag = (
    e: React.MouseEvent,
    field: CustomFormFieldSpec,
    mode: "move" | "resize"
  ) => {
    if (!active || !containerRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectField(field.id);

    const rect = containerRef.current.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = field.x;
    const origY = field.y;
    const origW = field.width;
    const origH = field.height;

    const onMove = (mv: MouseEvent) => {
      const dx = (mv.clientX - startX) / rect.width;
      const dy = (mv.clientY - startY) / rect.height;
      if (mode === "move") {
        onUpdateField(field.id, {
          x: Math.max(0, Math.min(1 - origW, origX + dx)),
          y: Math.max(0, Math.min(1 - origH, origY + dy)),
        });
      } else {
        onUpdateField(field.id, {
          width: Math.max(0.025, Math.min(1 - origX, origW + dx)),
          height: Math.max(0.02, Math.min(1 - origY, origH + dy)),
        });
      }
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      ref={containerRef}
      onClick={handleBackgroundClick}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: active ? 28 : 14,
        pointerEvents: active ? "auto" : "none",
        cursor: active && placementType ? "crosshair" : "default",
      }}
    >
      {fields.map((f) => {
        const selected = active && selectedFieldId === f.id;
        const isSig = f.fieldType === "signature";
        return (
          <div
            key={f.id}
            onMouseDown={(e) => startDrag(e, f, "move")}
            onClick={(e) => {
              e.stopPropagation();
              if (active) onSelectField(f.id);
            }}
            style={{
              position: "absolute",
              left: `${f.x * 100}%`,
              top: `${f.y * 100}%`,
              width: `${f.width * 100}%`,
              height: `${f.height * 100}%`,
              border: selected
                ? "2px solid var(--accent)"
                : isSig
                ? "1.5px dashed #15803d"
                : "1.5px dashed #2563eb",
              background: isSig ? "rgba(22, 163, 74, 0.12)" : "rgba(37, 99, 235, 0.12)",
              borderRadius: 4,
              pointerEvents: active ? "auto" : "none",
              cursor: active ? "move" : "default",
              display: "flex",
              alignItems: "center",
              padding: "0 5px",
              overflow: "hidden",
              userSelect: "none",
              boxSizing: "border-box",
            }}
            title={`${FORM_FIELD_TYPE_LABELS[f.fieldType]}: ${f.name}`}
          >
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                color: isSig ? "#166534" : "#1d4ed8",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {f.fieldType === "checkbox" ? "☑" : `${f.name} (${f.fieldType})`}
            </span>

            {selected && (
              <>
                <button
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteField(f.id);
                  }}
                  title="Delete Form Field"
                  style={{
                    position: "absolute",
                    top: -2,
                    right: -2,
                    width: 18,
                    height: 18,
                    border: "none",
                    borderRadius: 4,
                    background: "#ef4444",
                    color: "#fff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <Trash2 size={10} />
                </button>
                <div
                  onMouseDown={(e) => startDrag(e, f, "resize")}
                  title="Drag to resize field"
                  style={{
                    position: "absolute",
                    right: -2,
                    bottom: -2,
                    width: 10,
                    height: 10,
                    borderRadius: 2,
                    background: "var(--accent)",
                    cursor: "nwse-resize",
                  }}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};
