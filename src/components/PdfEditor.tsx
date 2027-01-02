import React, {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { pdfjsLib } from "../utils/pdfjsInit";
import {
  Archive,
  BookMarked,
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Columns2,
  CopyPlus,
  Crop,
  Droplets,
  EyeOff,
  FileDiff,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Files,
  FormInput,
  Image as ImageIcon,
  Lock,
  Magnet,
  Maximize2,
  Minimize,
  Minimize2,
  MoreHorizontal,
  PanelLeft,
  PenTool,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  ScanText,
  Scissors,
  Search,
  ShieldAlert,
  ShieldCheck,
  SquareX,
  Stamp,
  StickyNote,
  Trash2,
  Undo2,
  UserCheck,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Annotation,
  BatesNumberConfig,
  CustomFormFieldSpec,
  CustomFormFieldType,
  DocumentTab,
  OcrLanguageInfo,
  OcrLineResult,
  PageNumberConfig,
  PageSpec,
  PdfFormField,
  PdfOutlineNode,
  PdfTextSpan,
  SheetData,
  StampPlacementMeta,
  ToolStyle,
  ToolType,
  WatermarkConfig,
  WinCertInfo,
} from "../types/document";
import { AnnotationLayer } from "./AnnotationLayer";
import { FormDesignerOverlay } from "./FormDesignerOverlay";
import { FloatingToolbar } from "./FloatingToolbar";
import {
  StampModal,
  createCheckBoxStampMeta,
  createInProgressStampMeta,
  createXBoxStampMeta,
} from "./StampModal";
import type { CompressPreset } from "./PdfToolsModals";
import { PdfFormOverlay, PdfTextOverlay } from "./PdfInteractiveOverlays";
import {
  buildEditedPdfBytes,
  parsePageRanges,
  streamCompressPdfToBytes,
} from "../utils/pdfExport";
import {
  extractSpansFromPdfPage,
  spansByPageToExcelSheets,
  spansByPageToWordHtml,
} from "../utils/pdfConvert";
import { encryptPdfBytes } from "../utils/pdfSecurity";
import type { SignatureVerifyResult } from "../utils/pdfDigitalSign";
import {
  PatternSearchOptions,
  RedactionMatch,
  findPatternMatchesOnPage,
  redactionMatchesToAnnotations,
} from "../utils/patternRedact";
import { FORM_FIELD_TYPE_LABELS } from "../utils/pdfFormBuilder";
import {
  createTableOfContentsPdfBytes,
  formatBatesNumber,
  shiftOutlinePageIndices,
} from "../utils/pdfBookmarksAndBates";
import { exportPdfA2bBytes, losslessOptimizePdfBytes } from "../utils/pdfOptimizeAndArchive";
import {
  canvasToPngBytes,
  detectDocKind,
  isTauriEnv,
  listOcrLanguages,
  pickFolder,
  pickOpenFiles,
  pickSaveFile,
  runOcrOnPngBytes,
  writeFileBytes,
} from "../utils/tauriBridge";
import {
  DropInsertPosition,
  convertFileToPdfBytes,
  naturalSortByName,
} from "../utils/fileToPdf";
import {
  cloneAnnotationWithOffset,
  isBoxAnnotation,
  loadSnapEnabled,
  saveSnapEnabled,
} from "../utils/snapGuides";
import { ReviewItemStatus, summarizeReviewItems } from "../utils/stampLibrary";
import { SignatureLineTarget, findSignatureLinesInSpans } from "../utils/signatureVault";
import {
  computeSplitGroupsByBlankSeparators,
  isCanvasBlankPage,
} from "../utils/scanCleanup";
import {
  PdfDefaultZoom,
  loadDefaultPdfZoom,
  saveDefaultPdfZoom,
} from "../utils/dropPrefs";
import {
  OfficeAutoFillProfile,
  loadAutoFillProfile,
  matchFormFieldToProfile,
} from "../utils/templatesAndAutofill";
import { SessionDraftPayload } from "../utils/sessionStore";
import {
  AppendFilesOptions,
  AppendFilesResult,
  AppendableFile,
  EditorHandle,
  JumpToTargetSpec,
} from "../types/editor";
import { useInViewport } from "../hooks/useInViewport";

export type { AppendableFile, AppendFilesResult, EditorHandle };

const SignatureModal = lazy(() =>
  import("./SignatureModal").then((m) => ({ default: m.SignatureModal }))
);
const SnippetsModal = lazy(() =>
  import("./SnippetsModal").then((m) => ({ default: m.SnippetsModal }))
);
const DigitalSignModal = lazy(() =>
  import("./DigitalSignModal").then((m) => ({ default: m.DigitalSignModal }))
);
const OcrModal = lazy(() =>
  import("./OcrModal").then((m) => ({ default: m.OcrModal }))
);
const PrintStudioModal = lazy(() =>
  import("./PrintStudioModal").then((m) => ({ default: m.PrintStudioModal }))
);
const CompressPdfModal = lazy(() =>
  import("./PdfToolsModals").then((m) => ({ default: m.CompressPdfModal }))
);
const ExportImagesModal = lazy(() =>
  import("./PdfToolsModals").then((m) => ({ default: m.ExportImagesModal }))
);
const ProtectPdfModal = lazy(() =>
  import("./PdfToolsModals").then((m) => ({ default: m.ProtectPdfModal }))
);
const SplitPdfModal = lazy(() =>
  import("./PdfToolsModals").then((m) => ({ default: m.SplitPdfModal }))
);
const WatermarkPageNumModal = lazy(() =>
  import("./PdfToolsModals").then((m) => ({ default: m.WatermarkPageNumModal }))
);
const SmartRedactModal = lazy(() =>
  import("./SmartRedactModal").then((m) => ({ default: m.SmartRedactModal }))
);
const PdfPageGeometryModal = lazy(() =>
  import("./PdfPageGeometryModal").then((m) => ({ default: m.PdfPageGeometryModal }))
);

const EMPTY_ANNOTATIONS: Annotation[] = [];
const EMPTY_CUSTOM_FIELDS: CustomFormFieldSpec[] = [];

/** Fast ASCII scan for `/ByteRange` so node-forge is only loaded on actually signed PDFs. */
function hasPdfByteRange(bytes: Uint8Array): boolean {
  const needle = [47, 66, 121, 116, 101, 82, 97, 110, 103, 101]; // "/ByteRange"
  const limit = bytes.length - needle.length;
  for (let i = 0; i <= limit; i++) {
    if (bytes[i] !== 47) continue;
    let match = true;
    for (let j = 1; j < needle.length; j++) {
      if (bytes[i + j] !== needle[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

interface PdfEditorProps {
  tab: DocumentTab;
  isFocused?: boolean;
  dropMergeAuto?: boolean;
  onToggleDropMergeAuto?: () => void;
  onOpenCompare?: () => void;
  onOpenAutoFill?: () => void;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onOpenNewWordTab?: (title: string, html: string) => void;
  onOpenNewExcelTab?: (title: string, sheets: SheetData[]) => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_STYLE: ToolStyle = {
  color: "#e11d48",
  fillColor: "transparent",
  strokeWidth: 2.5,
  opacity: 1,
  fontSize: 15,
  fontFamily: "Helvetica",
  bold: false,
  italic: false,
  textBg: "transparent",
};

function mergeTextSpansIntoLines(raw: PdfTextSpan[]): PdfTextSpan[] {
  if (raw.length === 0) return [];
  const sorted = [...raw].sort((a, b) => (Math.abs(a.y - b.y) > 0.006 ? a.y - b.y : a.x - b.x));
  const merged: PdfTextSpan[] = [];

  for (const item of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - item.y) <= Math.max(prev.height, item.height) * 0.55 &&
      item.x >= prev.x - 0.01 &&
      item.x - (prev.x + prev.width) <= Math.max(prev.height * 1.6, 0.025)
    ) {
      const gap = item.x - (prev.x + prev.width);
      const needsSpace = gap > prev.height * 0.18 && !prev.text.endsWith(" ") && !item.text.startsWith(" ");
      const right = Math.max(prev.x + prev.width, item.x + item.width);
      prev.text = prev.text + (needsSpace ? " " : "") + item.text;
      prev.width = right - prev.x;
      prev.height = Math.max(prev.height, item.height);
      prev.y = Math.min(prev.y, item.y);
      prev.fontSize = Math.max(prev.fontSize, item.fontSize);
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

const DEFAULT_WATERMARK: WatermarkConfig = {
  enabled: false,
  text: "CONFIDENTIAL",
  color: "#dc2626",
  opacity: 0.2,
  fontSize: 56,
  angle: 45,
};

const DEFAULT_PAGE_NUMBERS: PageNumberConfig = {
  enabled: false,
  format: "page-of",
  prefix: "",
  position: "bottom-center",
  startNumber: 1,
  skipFirstPage: false,
  fontSize: 10,
  color: "#4b5563",
};

const DEFAULT_BATES_NUMBERS: BatesNumberConfig = {
  enabled: false,
  prefix: "EXH-",
  suffix: "",
  startNumber: 1,
  digits: 5,
  position: "bottom-right",
  skipFirstPage: false,
  fontSize: 10,
  color: "#1e293b",
};

async function resolveOutlineItems(
  proxy: pdfjsLib.PDFDocumentProxy,
  rawItems: unknown[]
): Promise<PdfOutlineNode[]> {
  const out: PdfOutlineNode[] = [];
  for (const item of rawItems) {
    const it = item as { title?: string; dest?: unknown; items?: unknown[] };
    let pageIndex: number | null = null;
    try {
      let dest = it.dest;
      if (typeof dest === "string") {
        dest = await proxy.getDestination(dest);
      }
      if (Array.isArray(dest) && dest[0]) {
        if (typeof dest[0] === "number") {
          pageIndex = dest[0];
        } else {
          pageIndex = await proxy.getPageIndex(dest[0] as Parameters<typeof proxy.getPageIndex>[0]);
        }
      }
    } catch {
      pageIndex = null;
    }
    const children = Array.isArray(it.items) && it.items.length > 0
      ? await resolveOutlineItems(proxy, it.items)
      : [];
    out.push({
      title: it.title || "Untitled Section",
      pageIndex,
      items: children,
    });
  }
  return out;
}

interface PdfPageCardProps {
  spec: PageSpec;
  index: number;
  totalPages: number;
  pdfProxy: pdfjsLib.PDFDocumentProxy | null;
  scale: number;
  tool: ToolType;
  style: ToolStyle;
  watermark: WatermarkConfig;
  pageNumbers: PageNumberConfig;
  batesNumbers: BatesNumberConfig;
  formDesignerActive: boolean;
  formPlaceType: CustomFormFieldType | null;
  customFormFields: CustomFormFieldSpec[];
  selectedFormFieldId: string | null;
  onSelectFormField: (id: string | null) => void;
  onPlaceFormField: (spec: CustomFormFieldSpec) => void;
  onUpdateFormField: (id: string, patch: Partial<CustomFormFieldSpec>) => void;
  onDeleteFormField: (id: string) => void;
  annotations: Annotation[];
  selectedId: string | null;
  forceEditId: string | null;
  pendingStampUrl: string | null;
  pendingStampMeta: StampPlacementMeta | null;
  snapEnabled: boolean;
  isSearchMatch: boolean;
  ocrLines?: OcrLineResult[];
  formValues: Record<string, string | boolean>;
  onFormValueChange: (fieldName: string, value: string | boolean) => void;
  onReportFormCount: (pageId: string, count: number, fieldNames?: string[]) => void;
  onReportBaseSize: (pageId: string, w: number, h: number) => void;
  onClickEditSpan: (pageId: string, span: PdfTextSpan) => void;
  onBeginTransform: () => void;
  onSelect: (id: string | null) => void;
  onAdd: (ann: Annotation) => void;
  onUpdate: (id: string, patch: Partial<Annotation>, recordHistory?: boolean) => void;
  onDelete: (id: string) => void;
  onSwitchTool: (t: ToolType) => void;
}

const PdfPageCard: React.FC<PdfPageCardProps> = React.memo(
  ({
    spec,
    index,
    totalPages,
    pdfProxy,
    scale,
    tool,
    style,
    watermark,
    pageNumbers,
    batesNumbers,
    formDesignerActive,
    formPlaceType,
    customFormFields,
    selectedFormFieldId,
    onSelectFormField,
    onPlaceFormField,
    onUpdateFormField,
    onDeleteFormField,
    annotations,
    selectedId,
    forceEditId,
    pendingStampUrl,
    pendingStampMeta,
    snapEnabled,
    isSearchMatch,
    ocrLines,
    formValues,
    onFormValueChange,
    onReportFormCount,
    onReportBaseSize,
    onClickEditSpan,
    onBeginTransform,
    onSelect,
    onAdd,
    onUpdate,
    onDelete,
    onSwitchTool,
  }) => {
    const frameRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const extractedKeyRef = useRef<string>("");
    const baseSizeRef = useRef<{ w: number; h: number }>({
      w: spec.width || 612,
      h: spec.height || 792,
    });
    const isVisible = useInViewport(frameRef, "800px 0px", index < 2);
    const [dims, setDims] = useState<{ w: number; h: number }>({
      w: Math.round((spec.width || 612) * scale),
      h: Math.round((spec.height || 792) * scale),
    });
    const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);
    const [formFields, setFormFields] = useState<PdfFormField[]>([]);

    // 1. Canvas render effect: renders only when within viewport buffer and releases off-screen backing store
    useEffect(() => {
      let cancelled = false;
      let renderTask: pdfjsLib.RenderTask | null = null;

      if (!isVisible) {
        const cssW = Math.round(baseSizeRef.current.w * scale);
        const cssH = Math.round(baseSizeRef.current.h * scale);
        setDims((prev) => (prev.w === cssW && prev.h === cssH ? prev : { w: cssW, h: cssH }));
        const canvas = canvasRef.current;
        if (canvas && (canvas.width > 0 || canvas.height > 0)) {
          canvas.width = 0;
          canvas.height = 0;
        }
        return;
      }

      const render = async () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (spec.sourceId === "blank" || spec.sourcePageIndex < 0 || !pdfProxy) {
          const isSwapped = Math.abs(spec.rotation) % 180 === 90;
          const baseW = isSwapped ? spec.height || 792 : spec.width || 612;
          const baseH = isSwapped ? spec.width || 612 : spec.height || 792;
          baseSizeRef.current = { w: baseW, h: baseH };
          onReportBaseSize(spec.id, baseW, baseH);
          const cssW = Math.round(baseW * scale);
          const cssH = Math.round(baseH * scale);
          setDims((prev) => (prev.w === cssW && prev.h === cssH ? prev : { w: cssW, h: cssH }));
          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          return;
        }

        try {
          const page = await pdfProxy.getPage(spec.sourcePageIndex + 1);
          if (cancelled) return;
          const rot = (page.rotate + spec.rotation) % 360;
          const baseVp = page.getViewport({ scale: 1, rotation: rot });
          baseSizeRef.current = { w: baseVp.width, h: baseVp.height };
          onReportBaseSize(spec.id, baseVp.width, baseVp.height);

          const viewport = page.getViewport({ scale, rotation: rot });
          const cssW = Math.round(viewport.width);
          const cssH = Math.round(viewport.height);
          setDims((prev) => (prev.w === cssW && prev.h === cssH ? prev : { w: cssW, h: cssH }));

          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;

          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          renderTask = page.render({ canvasContext: ctx, viewport });
          await renderTask.promise;
        } catch {
          // cancelled or re-rendering
        }
      };

      render();
      return () => {
        cancelled = true;
        renderTask?.cancel();
      };
    }, [
      isVisible,
      pdfProxy,
      spec.id,
      spec.sourceId,
      spec.sourcePageIndex,
      spec.rotation,
      spec.width,
      spec.height,
      scale,
      onReportBaseSize,
    ]);

    // 2. Scale-independent text & AcroForm extraction: runs once per page/rotation (never re-runs on zoom!)
    useEffect(() => {
      if (!isVisible) return;
      const key = `${spec.sourceId}:${spec.sourcePageIndex}:${spec.rotation}:${Boolean(pdfProxy)}`;
      if (extractedKeyRef.current === key) return;

      let cancelled = false;

      if (spec.sourceId === "blank" || spec.sourcePageIndex < 0 || !pdfProxy) {
        extractedKeyRef.current = key;
        setTextSpans([]);
        setFormFields([]);
        return;
      }

      const extract = async () => {
        try {
          const page = await pdfProxy.getPage(spec.sourcePageIndex + 1);
          if (cancelled) return;
          const rot = (page.rotate + spec.rotation) % 360;
          const baseVp = page.getViewport({ scale: 1, rotation: rot });

          const textContent = await page.getTextContent();
          if (cancelled) return;
          const rawSpans: PdfTextSpan[] = [];
          for (const item of textContent.items) {
            if (!("str" in item) || !item.str.trim()) continue;
            const tx = pdfjsLib.Util.transform(baseVp.transform, item.transform);
            const fontH = Math.max(
              6,
              Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || item.height || 11
            );
            const x = tx[4] / baseVp.width;
            const y = (tx[5] - fontH * 0.88) / baseVp.height;
            const w = Math.max((item.width || item.str.length * fontH * 0.5) / baseVp.width, 0.01);
            const h = (fontH * 1.18) / baseVp.height;
            if (x >= -0.05 && x <= 1.05 && y >= -0.05 && y <= 1.05) {
              rawSpans.push({
                text: item.str,
                x: Math.max(0, x),
                y: Math.max(0, y),
                width: Math.min(1 - Math.max(0, x), w),
                height: Math.min(1 - Math.max(0, y), h),
                fontSize: Math.round(fontH),
              });
            }
          }
          setTextSpans(mergeTextSpansIntoLines(rawSpans));

          const rawAnns = await page.getAnnotations();
          if (cancelled) return;
          const extractedFields: PdfFormField[] = [];
          for (let i = 0; i < rawAnns.length; i++) {
            const ann = rawAnns[i] as Record<string, unknown>;
            if (ann.subtype !== "Widget" || !ann.fieldName || !Array.isArray(ann.rect)) continue;
            const rect = baseVp.convertToViewportRectangle(ann.rect as number[]);
            const left = Math.min(rect[0], rect[2]) / baseVp.width;
            const top = Math.min(rect[1], rect[3]) / baseVp.height;
            const widthNorm = Math.abs(rect[2] - rect[0]) / baseVp.width;
            const heightNorm = Math.abs(rect[3] - rect[1]) / baseVp.height;
            const name = String(ann.fieldName);
            const fType = String(ann.fieldType || "");

            if (fType === "Tx") {
              extractedFields.push({
                id: `${spec.id}-f-${i}`,
                name,
                fieldType: "text",
                x: left,
                y: top,
                width: widthNorm,
                height: heightNorm,
                multiline: Boolean(ann.multiLine),
                defaultValue: typeof ann.fieldValue === "string" ? ann.fieldValue : "",
                fontSize: Math.max(9, Math.min(15, Math.round(heightNorm * baseVp.height * 0.62))),
              });
            } else if (fType === "Btn" && ann.checkBox) {
              extractedFields.push({
                id: `${spec.id}-f-${i}`,
                name,
                fieldType: "checkbox",
                x: left,
                y: top,
                width: widthNorm,
                height: heightNorm,
                defaultValue:
                  ann.fieldValue === "Yes" || ann.fieldValue === "On" || ann.fieldValue === true,
              });
            } else if (fType === "Btn" && ann.radioButton) {
              extractedFields.push({
                id: `${spec.id}-f-${i}`,
                name,
                fieldType: "radio",
                x: left,
                y: top,
                width: widthNorm,
                height: heightNorm,
                buttonValue: String(ann.buttonValue || "Yes"),
                defaultValue: typeof ann.fieldValue === "string" ? ann.fieldValue : "",
              });
            } else if (fType === "Ch") {
              const opts = Array.isArray(ann.options)
                ? (ann.options as Array<{ exportValue?: string; displayValue?: string }>).map(
                    (o) => ({
                      exportValue: String(o.exportValue ?? o.displayValue ?? ""),
                      displayValue: String(o.displayValue ?? o.exportValue ?? ""),
                    })
                  )
                : [];
              extractedFields.push({
                id: `${spec.id}-f-${i}`,
                name,
                fieldType: "select",
                x: left,
                y: top,
                width: widthNorm,
                height: heightNorm,
                options: opts,
                defaultValue: Array.isArray(ann.fieldValue)
                  ? String(ann.fieldValue[0] || "")
                  : String(ann.fieldValue || ""),
              });
            }
          }
          extractedKeyRef.current = key;
          setFormFields(extractedFields);
          onReportFormCount(
            spec.id,
            extractedFields.length,
            extractedFields.map((f) => f.name)
          );
        } catch {
          // ignore cancelled extraction
        }
      };

      extract();
      return () => {
        cancelled = true;
      };
    }, [
      isVisible,
      pdfProxy,
      spec.id,
      spec.sourceId,
      spec.sourcePageIndex,
      spec.rotation,
      onReportFormCount,
    ]);

    const effectiveSpans: PdfTextSpan[] = useMemo(
      () =>
        textSpans.length > 0
          ? textSpans
          : (ocrLines || []).map((l) => ({
              text: l.text,
              x: l.x,
              y: l.y,
              width: l.width,
              height: l.height,
              fontSize: Math.max(9, Math.round(((l.height * dims.h) / Math.max(scale, 0.2)) * 0.78)),
            })),
      [textSpans, ocrLines, dims.h, scale]
    );

    const layoutLines = useMemo(
      () => (ocrLines && ocrLines.length > 0 ? [...textSpans, ...ocrLines] : textSpans),
      [textSpans, ocrLines]
    );

    const handleEditSpanForPage = useCallback(
      (sp: PdfTextSpan) => onClickEditSpan(spec.id, sp),
      [onClickEditSpan, spec.id]
    );

    return (
      <div
        ref={frameRef}
        id={`pdf-page-${spec.id}`}
        className="pdf-page-frame"
        style={{
          width: dims.w,
          height: dims.h,
          outline: isSearchMatch ? "3px solid #f59e0b" : undefined,
        }}
      >
        <div className="pdf-page-badge">
          Page {index + 1}
          {ocrLines && ocrLines.length > 0 ? " • OCR Active" : ""}
        </div>
        <canvas ref={canvasRef} style={{ display: "block" }} />

        {/* Live non-destructive Watermark preview */}
        {watermark.enabled && watermark.text.trim() && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
              overflow: "hidden",
              zIndex: 3,
            }}
          >
            <span
              style={{
                color: watermark.color,
                opacity: watermark.opacity,
                fontSize: watermark.fontSize * scale,
                fontWeight: 800,
                transform: `rotate(${-watermark.angle}deg)`,
                whiteSpace: "nowrap",
                letterSpacing: "0.06em",
              }}
            >
              {watermark.text}
            </span>
          </div>
        )}

        {/* Live non-destructive Page Number preview */}
        {pageNumbers.enabled && !(pageNumbers.skipFirstPage && index === 0) && (() => {
          const num = index + pageNumbers.startNumber;
          const tot = totalPages + pageNumbers.startNumber - 1;
          const part =
            pageNumbers.format === "page-of"
              ? `Page ${num} of ${tot}`
              : pageNumbers.format === "page-only"
              ? `Page ${num}`
              : `${num}`;
          const text = pageNumbers.prefix.trim() ? `${pageNumbers.prefix.trim()}  •  ${part}` : part;
          const isTop = pageNumbers.position.startsWith("top");
          const align = pageNumbers.position.endsWith("left")
            ? "flex-start"
            : pageNumbers.position.endsWith("right")
            ? "flex-end"
            : "center";
          return (
            <div
              style={{
                position: "absolute",
                left: 36 * scale,
                right: 36 * scale,
                top: isTop ? 18 * scale : undefined,
                bottom: isTop ? undefined : 18 * scale,
                display: "flex",
                justifyContent: align,
                pointerEvents: "none",
                zIndex: 3,
                fontSize: pageNumbers.fontSize * scale,
                color: pageNumbers.color,
              }}
            >
              <span>{text}</span>
            </div>
          );
        })()}

        <PdfTextOverlay
          width={dims.w}
          height={dims.h}
          scale={scale}
          tool={tool}
          spans={effectiveSpans}
          onClickEditSpan={handleEditSpanForPage}
        />

        <PdfFormOverlay
          width={dims.w}
          height={dims.h}
          scale={scale}
          tool={tool}
          fields={formFields}
          values={formValues}
          onChangeValue={onFormValueChange}
        />

        {/* Live non-destructive Bates Number preview */}
        {batesNumbers.enabled && !(batesNumbers.skipFirstPage && index === 0) && (() => {
          const text = formatBatesNumber(batesNumbers, index);
          const isTop = batesNumbers.position.startsWith("top");
          const align = batesNumbers.position.endsWith("left")
            ? "flex-start"
            : batesNumbers.position.endsWith("right")
            ? "flex-end"
            : "center";
          return (
            <div
              style={{
                position: "absolute",
                left: 28 * scale,
                right: 28 * scale,
                [isTop ? "top" : "bottom"]: 14 * scale,
                display: "flex",
                justifyContent: align,
                pointerEvents: "none",
                zIndex: 4,
                fontFamily: "monospace",
                fontWeight: 700,
                fontSize: Math.max(8, batesNumbers.fontSize * scale),
                color: batesNumbers.color,
              }}
            >
              {text}
            </div>
          );
        })()}

        <AnnotationLayer
          pageId={spec.id}
          width={dims.w}
          height={dims.h}
          scale={scale}
          tool={tool}
          style={style}
          annotations={annotations}
          selectedId={selectedId}
          forceEditId={forceEditId}
          pendingStampUrl={pendingStampUrl}
          pendingStampMeta={pendingStampMeta}
          snapEnabled={snapEnabled}
          layoutLines={layoutLines}
          onBeginTransform={onBeginTransform}
          onSelect={onSelect}
          onAdd={onAdd}
          onUpdate={onUpdate}
          onDelete={onDelete}
          onSwitchTool={onSwitchTool}
        />

        <FormDesignerOverlay
          pageId={spec.id}
          active={formDesignerActive}
          placementType={formPlaceType}
          fields={customFormFields}
          selectedFieldId={selectedFormFieldId}
          onSelectField={onSelectFormField}
          onPlaceField={onPlaceFormField}
          onUpdateField={onUpdateFormField}
          onDeleteField={onDeleteFormField}
        />
      </div>
    );
  }
);

const PageThumb: React.FC<{
  spec: PageSpec;
  pdfProxy: pdfjsLib.PDFDocumentProxy | null;
}> = React.memo(({ spec, pdfProxy }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const isVisible = useInViewport(ref, "300px 0px", false);

  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    const draw = async () => {
      const canvas = ref.current;
      if (!canvas) return;
      if (spec.sourceId === "blank" || spec.sourcePageIndex < 0 || !pdfProxy) {
        canvas.width = 112;
        canvas.height = 145;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }
      try {
        const page = await pdfProxy.getPage(spec.sourcePageIndex + 1);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1, rotation: (page.rotate + spec.rotation) % 360 });
        const thumbScale = Math.min(120 / baseVp.width, 155 / baseVp.height);
        const vp = page.getViewport({ scale: thumbScale, rotation: (page.rotate + spec.rotation) % 360 });
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        renderTask = page.render({ canvasContext: ctx, viewport: vp });
        await renderTask.promise;
      } catch {
        // ignore cancelled render
      }
    };
    draw();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [isVisible, pdfProxy, spec.sourceId, spec.sourcePageIndex, spec.rotation]);

  return <canvas ref={ref} style={{ display: "block", minWidth: 96, minHeight: 120 }} />;
});

export const PdfEditor = forwardRef<EditorHandle, PdfEditorProps>(
  (
    {
      tab,
      isFocused = true,
      dropMergeAuto = false,
      onToggleDropMergeAuto,
      onOpenCompare,
      onOpenAutoFill,
      onMarkDirty,
      onUpdateTabMeta,
      onOpenNewPdfTab,
      onOpenNewWordTab,
      onOpenNewExcelTab,
      onNotify,
    },
    ref
  ) => {
    const [sources, setSources] = useState<Map<string, Uint8Array>>(() => {
      const m = new Map<string, Uint8Array>();
      m.set("main", tab.bytes);
      return m;
    });
    const [proxies, setProxies] = useState<Map<string, pdfjsLib.PDFDocumentProxy>>(new Map());
    const [pages, setPages] = useState<PageSpec[]>([]);
    const [activePageId, setActivePageId] = useState<string | null>(null);
    const [selectedPageIds, setSelectedPageIds] = useState<Set<string>>(new Set());
    const lastClickedIdxRef = useRef<number | null>(null);
    const sourcesRef = useRef(sources);
    const proxiesRef = useRef(proxies);
    const activePageIdRef = useRef(activePageId);
    sourcesRef.current = sources;
    proxiesRef.current = proxies;
    activePageIdRef.current = activePageId;

    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    const [undoStack, setUndoStack] = useState<Array<{ pages: PageSpec[]; annotations: Annotation[] }>>([]);
    const [redoStack, setRedoStack] = useState<Array<{ pages: PageSpec[]; annotations: Annotation[] }>>([]);
    const pagesRef = useRef(pages);
    const annotationsRef = useRef(annotations);
    const undoStackRef = useRef(undoStack);
    const redoStackRef = useRef(redoStack);
    const isMountedRef = useRef(true);
    const searchSeqRef = useRef(0);
    const searchDebounceRef = useRef<number | null>(null);
    const pageTextCacheRef = useRef<Map<string, string>>(new Map());
    pagesRef.current = pages;
    annotationsRef.current = annotations;
    undoStackRef.current = undoStack;
    redoStackRef.current = redoStack;

    // Destroy all pdf.js worker proxies cleanly when this PDF tab unmounts
    useEffect(() => {
      isMountedRef.current = true;
      return () => {
        isMountedRef.current = false;
        searchSeqRef.current++;
        if (searchDebounceRef.current !== null) {
          window.clearTimeout(searchDebounceRef.current);
          searchDebounceRef.current = null;
        }
        pageTextCacheRef.current.clear();
        proxiesRef.current.forEach((p) => {
          p.destroy().catch(() => {});
        });
      };
    }, []);

    // Fillable Forms state
    const [formValues, setFormValues] = useState<Record<string, string | boolean>>({});
    const [formCountsByPage, setFormCountsByPage] = useState<Record<string, number>>({});
    const formFieldNamesRef = useRef<Map<string, string[]>>(new Map());
    const [flattenFormsOnSave, setFlattenFormsOnSave] = useState(false);

    // Offline Windows OCR state
    const [ocrLayersByPage, setOcrLayersByPage] = useState<Record<string, OcrLineResult[]>>({});
    const [ocrBusy, setOcrBusy] = useState(false);
    const [ocrModalData, setOcrModalData] = useState<{
      title: string;
      text: string;
      lineCount: number;
      pageCount: number;
    } | null>(null);

    const [scale, setScale] = useState(1.15);
    const [defaultPdfZoom, setDefaultPdfZoom] = useState<PdfDefaultZoom>(() =>
      loadDefaultPdfZoom()
    );
    const [tool, setTool] = useState<ToolType>("select");
    const [style, setStyle] = useState<ToolStyle>(DEFAULT_STYLE);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [forceEditId, setForceEditId] = useState<string | null>(null);
    const [showSidebar, setShowSidebar] = useState(false);
    const [sidebarTab, setSidebarTab] = useState<"pages" | "review" | "outline">("pages");
    const [reviewFilter, setReviewFilter] = useState<"all" | ReviewItemStatus>("all");
    const [outlineNodes, setOutlineNodes] = useState<PdfOutlineNode[]>([]);
    const outlineNodesRef = useRef(outlineNodes);
    outlineNodesRef.current = outlineNodes;
    const [outlinesModified, setOutlinesModified] = useState(false);
    const [showSmartRedactModal, setShowSmartRedactModal] = useState(false);
    const [formDesignerActive, setFormDesignerActive] = useState(false);
    const [formPlaceType, setFormPlaceType] = useState<CustomFormFieldType>("text");
    const [customFormFields, setCustomFormFields] = useState<CustomFormFieldSpec[]>([]);
    const [selectedFormFieldId, setSelectedFormFieldId] = useState<string | null>(null);
    const [batesNumbers, setBatesNumbers] = useState<BatesNumberConfig>(DEFAULT_BATES_NUMBERS);
    const [ocrLanguages, setOcrLanguages] = useState<OcrLanguageInfo[]>([]);
    const [selectedOcrLang, setSelectedOcrLang] = useState<string>("");

    useEffect(() => {
      if (!isTauriEnv()) return;
      listOcrLanguages().then((langs) => {
        setOcrLanguages(langs);
        if (langs.length > 0) setSelectedOcrLang(langs[0].tag);
      });
    }, []);
    const [showToolsMenu, setShowToolsMenu] = useState(false);
    const toolsBtnRef = useRef<HTMLButtonElement>(null);
    const [toolsMenuPos, setToolsMenuPos] = useState<{ top: number; left: number } | null>(null);

    const toggleToolsMenu = () => {
      setShowToolsMenu((open) => {
        if (!open && toolsBtnRef.current) {
          const rect = toolsBtnRef.current.getBoundingClientRect();
          const menuWidth = 264;
          const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
          const top = Math.min(rect.bottom + 4, window.innerHeight - 120);
          setToolsMenuPos({ top, left });
        }
        return !open;
      });
    };
    const [showSignatureModal, setShowSignatureModal] = useState(false);
    const [showSnippetsModal, setShowSnippetsModal] = useState(false);
    const [showStampModal, setShowStampModal] = useState(false);
    const [showPrintStudio, setShowPrintStudio] = useState(false);
    const [showGeometryModal, setShowGeometryModal] = useState(false);
    const [signTargets, setSignTargets] = useState<SignatureLineTarget[]>([]);
    const [signTargetIdx, setSignTargetIdx] = useState(0);
    const [findingSignLines, setFindingSignLines] = useState(false);
    const [showCompressModal, setShowCompressModal] = useState(false);
    const [compressBusy, setCompressBusy] = useState(false);
    const [compressProgress, setCompressProgress] = useState("");
    const [showProtectModal, setShowProtectModal] = useState(false);
    const [protectBusy, setProtectBusy] = useState(false);
    const [showWatermarkModal, setShowWatermarkModal] = useState(false);
    const [showSplitModal, setShowSplitModal] = useState(false);
    const [splitBusy, setSplitBusy] = useState(false);
    const [showExportImagesModal, setShowExportImagesModal] = useState(false);
    const [exportImagesBusy, setExportImagesBusy] = useState(false);
    const [exportImagesProgress, setExportImagesProgress] = useState("");
    const [convertingOffice, setConvertingOffice] = useState(false);
    const [showDigitalSignModal, setShowDigitalSignModal] = useState(false);
    const [digitalSignBusy, setDigitalSignBusy] = useState(false);
    const [sigVerify, setSigVerify] = useState<SignatureVerifyResult | null>(null);
    const [twoPageView, setTwoPageView] = useState(false);
    const [coverPageAlone, setCoverPageAlone] = useState(true);
    const [watermark, setWatermark] = useState<WatermarkConfig>(DEFAULT_WATERMARK);
    const [pageNumbers, setPageNumbers] = useState<PageNumberConfig>(DEFAULT_PAGE_NUMBERS);
    const [pendingStampUrl, setPendingStampUrl] = useState<string | null>(null);
    const [pendingStampMeta, setPendingStampMeta] = useState<StampPlacementMeta | null>(null);
    const [snapEnabled, setSnapEnabled] = useState<boolean>(() => loadSnapEnabled());
    const clipboardAnnRef = useRef<Annotation | null>(null);

    const toggleSnap = () => {
      setSnapEnabled((prev) => {
        const next = !prev;
        saveSnapEnabled(next);
        onNotify(next ? "Smart Layout Snap ON (hold Alt to bypass)" : "Smart Layout Snap OFF");
        return next;
      });
    };

    // Password-protected PDF unlock state
    const [passwordRequired, setPasswordRequired] = useState(false);
    const [passwordInput, setPasswordInput] = useState("");
    const [passwordError, setPasswordError] = useState("");
    const [unlockAttempt, setUnlockAttempt] = useState<string | undefined>(undefined);

    // Search state
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchMatches, setSearchMatches] = useState<string[]>([]);
    const [searchIdx, setSearchIdx] = useState(0);

    const dragIndexRef = useRef<number | null>(null);
    const viewportRef = useRef<HTMLDivElement>(null);
    const pageBaseSizesRef = useRef<Map<string, { w: number; h: number }>>(new Map());

    const totalFormFields = Object.values(formCountsByPage).reduce((a, b) => a + b, 0);

    // Initial PDF load (supports unlocking password-protected PDFs + extracting Bookmarks/Outline!)
    useEffect(() => {
      let alive = true;
      const load = async () => {
        try {
          const loadingTask = pdfjsLib.getDocument({
            data: tab.bytes.slice(),
            password: unlockAttempt,
          });
          const proxy = await loadingTask.promise;
          if (!alive) {
            proxy.destroy().catch(() => {});
            return;
          }
          setPasswordRequired(false);
          setPasswordError("");
          pageTextCacheRef.current.clear();
          const prevMain = proxiesRef.current.get("main");
          if (prevMain && prevMain !== proxy) {
            prevMain.destroy().catch(() => {});
          }
          const nextProxies = new Map<string, pdfjsLib.PDFDocumentProxy>();
          nextProxies.set("main", proxy);
          setProxies(nextProxies);

          const specs: PageSpec[] = [];
          for (let i = 0; i < proxy.numPages; i++) {
            specs.push({
              id: `p-main-${i}-${Date.now()}`,
              sourceId: "main",
              sourcePageIndex: i,
              rotation: 0,
            });
          }

          // Apply persisted Default PDF Zoom once on initial open (no flash or loop)
          const zoomPref = loadDefaultPdfZoom();
          if (zoomPref === "100") {
            setScale(1.0);
          } else if (zoomPref === "115") {
            setScale(1.15);
          } else if (proxy.numPages > 0) {
            try {
              const firstPage = await proxy.getPage(1);
              const firstVp = firstPage.getViewport({ scale: 1 });
              if (!alive) return;
              const vpEl = viewportRef.current;
              if (vpEl && vpEl.clientWidth > 100) {
                const availW = Math.max(320, vpEl.clientWidth - 72);
                if (zoomPref === "fit-width") {
                  setScale(
                    Math.max(0.35, Math.min(2.5, Number((availW / firstVp.width).toFixed(2))))
                  );
                } else {
                  const availH = Math.max(320, vpEl.clientHeight - 135);
                  setScale(
                    Math.max(
                      0.4,
                      Math.min(
                        2.5,
                        Number(Math.min(availW / firstVp.width, availH / firstVp.height).toFixed(2))
                      )
                    )
                  );
                }
              }
            } catch {
              // Keep initial scale if page 1 metrics aren't available
            }
          }

          setPages(specs);
          setActivePageId(specs[0]?.id || null);

          // Pre-index all AcroForm field names document-wide so Form badge & Auto-Fill include off-screen pages
          try {
            const fieldObjs = await proxy.getFieldObjects();
            if (alive && fieldObjs) {
              const byPageIdx = new Map<number, string[]>();
              for (const [fieldName, widgets] of Object.entries(fieldObjs)) {
                if (!Array.isArray(widgets)) continue;
                for (const w of widgets as Array<{ page?: number }>) {
                  const pIdx = typeof w?.page === "number" ? w.page : 0;
                  const list = byPageIdx.get(pIdx);
                  if (list) list.push(fieldName);
                  else byPageIdx.set(pIdx, [fieldName]);
                }
              }
              const initialCounts: Record<string, number> = {};
              byPageIdx.forEach((names, pIdx) => {
                const pageSpec = specs[pIdx];
                if (!pageSpec) return;
                formFieldNamesRef.current.set(pageSpec.id, names);
                initialCounts[pageSpec.id] = names.length;
              });
              if (Object.keys(initialCounts).length > 0) {
                setFormCountsByPage(initialCounts);
              }
            }
          } catch {
            // Non-critical: visible pages still report forms individually
          }

          // Check if PDF carries an embedded cryptographic PKCS#7 digital signature
          // Only load node-forge when raw bytes actually contain `/ByteRange`
          if (hasPdfByteRange(tab.bytes)) {
            try {
              const { verifyPdfDigitalSignature } = await import("../utils/pdfDigitalSign");
              const verify = verifyPdfDigitalSignature(tab.bytes);
              if (alive) setSigVerify(verify.hasSignature ? verify : null);
            } catch {
              if (alive) setSigVerify(null);
            }
          } else if (alive) {
            setSigVerify(null);
          }

          // Load Bookmarks / Table of Contents if present
          try {
            const rawOutline = await proxy.getOutline();
            if (alive && rawOutline && rawOutline.length > 0) {
              const resolved = await resolveOutlineItems(proxy, rawOutline);
              if (alive) setOutlineNodes(resolved);
            } else if (alive) {
              setOutlineNodes([]);
            }
          } catch {
            if (alive) setOutlineNodes([]);
          }
        } catch (err) {
          if (!alive) return;
          const e = err as { name?: string; code?: number };
          if (e?.name === "PasswordException") {
            setPasswordRequired(true);
            setPasswordError(e.code === 2 ? "Incorrect password. Please try again." : "");
          } else {
            onNotify(`Could not render PDF: ${String(err)}`);
          }
        }
      };
      load();
      return () => {
        alive = false;
      };
    }, [tab.id, unlockAttempt]);

    // Ctrl + Mouse Wheel smooth zoom (rAF-coalesced so fast wheel ticks don't spam canvas re-renders)
    useEffect(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      let pendingDelta = 0;
      let rafId: number | null = null;
      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        pendingDelta += e.deltaY < 0 ? 0.12 : -0.12;
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          const d = pendingDelta;
          pendingDelta = 0;
          setScale((s) => Math.max(0.4, Math.min(3.5, Number((s + d).toFixed(2)))));
        });
      };
      vp.addEventListener("wheel", onWheel, { passive: false });
      return () => {
        vp.removeEventListener("wheel", onWheel);
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }, []);

    const fitWidth = useCallback(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const targetId = activePageId || pages[0]?.id;
      const base = (targetId && pageBaseSizesRef.current.get(targetId)) || { w: 612, h: 792 };
      const availW = Math.max(320, vp.clientWidth - 72);
      const divisor = twoPageView && pages.length > 1 ? base.w * 2 + 24 : base.w;
      setScale(Math.max(0.35, Math.min(3, Number((availW / divisor).toFixed(2)))));
    }, [activePageId, pages, twoPageView]);

    const fitPage = useCallback(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const targetId = activePageId || pages[0]?.id;
      const base = (targetId && pageBaseSizesRef.current.get(targetId)) || { w: 612, h: 792 };
      const availW = Math.max(320, vp.clientWidth - 72);
      const availH = Math.max(320, vp.clientHeight - 135);
      const next = Math.min(availW / base.w, availH / base.h);
      setScale(Math.max(0.4, Math.min(3, Number(next.toFixed(2)))));
    }, [activePageId, pages]);

    const handleReportBaseSize = useCallback((pageId: string, w: number, h: number) => {
      pageBaseSizesRef.current.set(pageId, { w, h });
    }, []);

    const handleReportFormCount = useCallback(
      (pageId: string, count: number, fieldNames?: string[]) => {
        if (fieldNames) {
          formFieldNamesRef.current.set(pageId, fieldNames);
        }
        setFormCountsByPage((prev) => (prev[pageId] === count ? prev : { ...prev, [pageId]: count }));
      },
      []
    );

    const handleFormValueChange = useCallback(
      (fieldName: string, value: string | boolean) => {
        setFormValues((prev) => ({ ...prev, [fieldName]: value }));
        onMarkDirty(true);
      },
      [onMarkDirty]
    );

    const pushHistory = useCallback(() => {
      const snapshot = { pages: pagesRef.current, annotations: annotationsRef.current };
      setUndoStack((prev) => [...prev.slice(-39), snapshot]);
      setRedoStack([]);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const handleUndo = useCallback(() => {
      const stack = undoStackRef.current;
      if (stack.length === 0) return;
      const last = stack[stack.length - 1];
      setUndoStack((prev) => prev.slice(0, -1));
      setRedoStack((r) => [...r, { pages: pagesRef.current, annotations: annotationsRef.current }]);
      setPages(last.pages);
      setAnnotations(last.annotations);
      setSelectedId(null);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const handleRedo = useCallback(() => {
      const stack = redoStackRef.current;
      if (stack.length === 0) return;
      const next = stack[stack.length - 1];
      setRedoStack((prev) => prev.slice(0, -1));
      setUndoStack((u) => [...u, { pages: pagesRef.current, annotations: annotationsRef.current }]);
      setPages(next.pages);
      setAnnotations(next.annotations);
      setSelectedId(null);
      onMarkDirty(true);
    }, [onMarkDirty]);

    const annotationsByPage = useMemo(() => {
      const map = new Map<string, Annotation[]>();
      for (const ann of annotations) {
        const list = map.get(ann.pageId);
        if (list) list.push(ann);
        else map.set(ann.pageId, [ann]);
      }
      return map;
    }, [annotations]);

    const customFormFieldsByPage = useMemo(() => {
      const map = new Map<string, CustomFormFieldSpec[]>();
      for (const f of customFormFields) {
        const list = map.get(f.pageId);
        if (list) list.push(f);
        else map.set(f.pageId, [f]);
      }
      return map;
    }, [customFormFields]);

    const handlePlaceFormField = useCallback(
      (f: CustomFormFieldSpec) => {
        setCustomFormFields((prev) => [...prev, f]);
        onMarkDirty(true);
      },
      [onMarkDirty]
    );

    const handleUpdateFormField = useCallback(
      (id: string, patch: Partial<CustomFormFieldSpec>) => {
        setCustomFormFields((prev) =>
          prev.map((f) => (f.id === id ? { ...f, ...patch } : f))
        );
        onMarkDirty(true);
      },
      [onMarkDirty]
    );

    const handleDeleteFormField = useCallback(
      (id: string) => {
        setCustomFormFields((prev) => prev.filter((f) => f.id !== id));
        setSelectedFormFieldId((cur) => (cur === id ? null : cur));
        onMarkDirty(true);
      },
      [onMarkDirty]
    );

    const searchMatchSet = useMemo(() => new Set(searchMatches), [searchMatches]);

    const handleActivatePage = useCallback((pageId: string) => {
      if (activePageIdRef.current !== pageId) {
        setActivePageId(pageId);
      }
    }, []);

    const handleAddAnnotation = useCallback(
      (ann: Annotation) => {
        pushHistory();
        setAnnotations((prev) => [...prev, ann]);
      },
      [pushHistory]
    );

    const handleUpdateAnnotation = useCallback(
      (id: string, patch: Partial<Annotation>, record = true) => {
        if (record) pushHistory();
        else onMarkDirty(true);
        setAnnotations((prev) =>
          prev.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a))
        );
      },
      [pushHistory, onMarkDirty]
    );

    const handleDeleteAnnotation = useCallback(
      (id: string) => {
        pushHistory();
        setAnnotations((prev) => prev.filter((a) => a.id !== id));
        setSelectedId((cur) => (cur === id ? null : cur));
      },
      [pushHistory]
    );

    // Click-to-Edit Existing PDF Text in place!
    const handleClickEditSpan = useCallback(
      (pageId: string, span: PdfTextSpan) => {
        pushHistory();
        const padX = 0.004;
        const padY = 0.002;
        const wx = Math.max(0, span.x - padX);
        const wy = Math.max(0, span.y - padY);
        const ww = Math.min(1 - wx, span.width + padX * 2.5);
        const wh = Math.min(1 - wy, span.height + padY * 2.5);

        const whiteoutId = "wo-" + Math.random().toString(36).slice(2, 9);
        const textId = "tx-" + Math.random().toString(36).slice(2, 9);

        setAnnotations((prev) => [
          ...prev,
          {
            id: whiteoutId,
            pageId,
            kind: "whiteout",
            x: wx,
            y: wy,
            width: ww,
            height: wh,
            color: "#ffffff",
            fillColor: "#ffffff",
            strokeWidth: 1,
            opacity: 1,
          },
          {
            id: textId,
            pageId,
            kind: "text",
            x: wx,
            y: wy,
            width: Math.max(ww + 0.04, 0.16),
            height: Math.max(wh, 0.032),
            text: span.text,
            color: "#111827",
            backgroundColor: "transparent",
            fontSize: Math.max(8, Math.min(36, span.fontSize)),
            fontFamily: style.fontFamily,
            bold: false,
            italic: false,
            opacity: 1,
          },
        ]);
        setSelectedId(textId);
        setForceEditId(textId);
      },
      [pushHistory, style.fontFamily]
    );

    // Run Windows Native Offline OCR on current page or all pages
    const renderPageForOcr = async (spec: PageSpec): Promise<HTMLCanvasElement> => {
      const off = document.createElement("canvas");
      const proxy = proxies.get(spec.sourceId);
      if (spec.sourceId === "blank" || spec.sourcePageIndex < 0 || !proxy) {
        off.width = 612;
        off.height = 792;
        const ctx = off.getContext("2d")!;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, off.width, off.height);
        return off;
      }
      const page = await proxy.getPage(spec.sourcePageIndex + 1);
      const vp = page.getViewport({ scale: 2.0, rotation: (page.rotate + spec.rotation) % 360 });
      off.width = Math.round(vp.width);
      off.height = Math.round(vp.height);
      const ctx = off.getContext("2d")!;
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      return off;
    };

    const runOcr = async (allPages = false) => {
      if (ocrBusy || pages.length === 0) return;
      setOcrBusy(true);
      try {
        const targets = allPages
          ? pages
          : [pages.find((p) => p.id === activePageId) || pages[0]];

        const nextLayers: Record<string, OcrLineResult[]> = { ...ocrLayersByPage };
        const texts: string[] = [];
        let totalLines = 0;

        for (let i = 0; i < targets.length; i++) {
          const spec = targets[i];
          const canvas = await renderPageForOcr(spec);
          let res: Awaited<ReturnType<typeof runOcrOnPngBytes>>;
          try {
            const pngBytes = await canvasToPngBytes(canvas);
            res = await runOcrOnPngBytes(pngBytes, selectedOcrLang || undefined);
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
          nextLayers[spec.id] = res.lines;
          totalLines += res.lines.length;
          if (targets.length > 1) {
            const pageNum = pages.findIndex((p) => p.id === spec.id) + 1;
            texts.push(`--- Page ${pageNum} ---\n${res.text}`);
          } else {
            texts.push(res.text);
          }
        }

        setOcrLayersByPage(nextLayers);
        onMarkDirty(true);
        setOcrModalData({
          title: allPages ? `OCR Results — All ${targets.length} Pages` : "OCR Results — Current Page",
          text: texts.join("\n\n").trim(),
          lineCount: totalLines,
          pageCount: targets.length,
        });
      } catch (err) {
        onNotify(`OCR failed: ${String(err)}`);
      } finally {
        setOcrBusy(false);
      }
    };

    const createSearchablePdfFromOcr = async () => {
      try {
        const bytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          flattenFormsOnSave,
          ocrLayersByPage,
          watermark,
          pageNumbers,
          { unlockedProxies: proxiesRef.current }
        );
        const base = tab.title.replace(/\.pdf$/i, "");
        onOpenNewPdfTab(`${base}_searchable.pdf`, bytes);
        setOcrModalData(null);
        onNotify("Created searchable PDF with embedded OCR text layer!");
      } catch (err) {
        onNotify(`Could not create searchable PDF: ${String(err)}`);
      }
    };

    const handleCompressPdf = async (preset: CompressPreset) => {
      if (compressBusy || pages.length === 0) return;
      setCompressBusy(true);
      try {
        // First produce current edited PDF bytes so annotations/watermarks/forms are included
        setCompressProgress("Preparing document...");
        const editedBytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          preset !== "lossless",
          ocrLayersByPage,
          watermark,
          pageNumbers,
          {
            unlockedProxies: proxiesRef.current,
            batesNumbers,
            customFormFields,
            outlines: outlineNodes,
            outlinesModified,
          }
        );

        let compressedBytes: Uint8Array;
        if (preset === "lossless") {
          setCompressProgress("Optimizing object streams & pruning unused data (keeping vector text)...");
          compressedBytes = await losslessOptimizePdfBytes(editedBytes);
        } else {
          const targetDpi = preset === "small" ? 110 : preset === "balanced" ? 150 : 200;
          const jpegQ = preset === "small" ? 0.62 : preset === "balanced" ? 0.76 : 0.86;
          const renderScale = targetDpi / 72;
          const tempProxy = await pdfjsLib.getDocument({ data: editedBytes.slice() }).promise;
          try {
            compressedBytes = await streamCompressPdfToBytes(
              tempProxy.numPages,
              async (i) => {
                setCompressProgress(`Compressing page ${i + 1} of ${tempProxy.numPages}...`);
                const page = await tempProxy.getPage(i + 1);
                const baseVp = page.getViewport({ scale: 1 });
                const vp = page.getViewport({ scale: renderScale });
                const c = document.createElement("canvas");
                c.width = Math.round(vp.width);
                c.height = Math.round(vp.height);
                try {
                  const ctx = c.getContext("2d")!;
                  ctx.fillStyle = "#ffffff";
                  ctx.fillRect(0, 0, c.width, c.height);
                  await page.render({ canvasContext: ctx, viewport: vp }).promise;
                } catch (err) {
                  c.width = 0;
                  c.height = 0;
                  throw err;
                }
                return {
                  canvas: c,
                  pageWidthPt: baseVp.width,
                  pageHeightPt: baseVp.height,
                  ocrLines: pages[i] ? ocrLayersByPage[pages[i].id] : undefined,
                };
              },
              jpegQ
            );
          } finally {
            await tempProxy.destroy().catch(() => {});
          }
        }
        const origMb = (tab.bytes.length / (1024 * 1024)).toFixed(2);
        const newMb = (compressedBytes.length / (1024 * 1024)).toFixed(2);
        const pct = Math.max(0, Math.round((1 - compressedBytes.length / Math.max(tab.bytes.length, 1)) * 100));
        const base = tab.title.replace(/\.pdf$/i, "");
        onOpenNewPdfTab(
          `${base}_${preset === "lossless" ? "optimized" : "compressed"}.pdf`,
          compressedBytes
        );
        setShowCompressModal(false);
        onNotify(
          `${preset === "lossless" ? "Losslessly optimized" : "Compressed"} PDF: ${origMb} MB → ${newMb} MB (${pct}% smaller)`
        );
      } catch (err) {
        onNotify(`Compression failed: ${String(err)}`);
      } finally {
        setCompressBusy(false);
        setCompressProgress("");
      }
    };

    const handleProtectPdf = async (opts: {
      userPassword: string;
      ownerPassword: string;
      allowPrint: boolean;
      allowCopy: boolean;
      allowModify: boolean;
    }) => {
      if (protectBusy) return;
      setProtectBusy(true);
      try {
        const base = tab.title.replace(/\.pdf$/i, "");
        const targetPath = await pickSaveFile(`${base}_protected.pdf`, ["pdf"], "Protected PDF");
        if (!targetPath) return;
        const editedBytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          flattenFormsOnSave,
          ocrLayersByPage,
          watermark,
          pageNumbers,
          { unlockedProxies: proxiesRef.current }
        );
        const encryptedBytes = await encryptPdfBytes(editedBytes, opts);
        await writeFileBytes(targetPath, encryptedBytes);
        const savedName = targetPath.split(/[/\\]/).pop() || `${base}_protected.pdf`;
        setShowProtectModal(false);
        onNotify(`Saved password-protected PDF: ${savedName}`);
      } catch (err) {
        onNotify(`Encryption failed: ${String(err)}`);
      } finally {
        setProtectBusy(false);
      }
    };

    const handleSanitizeMetadata = async () => {
      try {
        const base = tab.title.replace(/\.pdf$/i, "");
        const targetPath = await pickSaveFile(`${base}_sanitized.pdf`, ["pdf"], "Sanitized PDF");
        if (!targetPath) return;
        const cleanBytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          flattenFormsOnSave,
          ocrLayersByPage,
          watermark,
          pageNumbers,
          { sanitizeMetadata: true, unlockedProxies: proxiesRef.current }
        );
        await writeFileBytes(targetPath, cleanBytes);
        const savedName = targetPath.split(/[/\\]/).pop() || `${base}_sanitized.pdf`;
        onNotify(`Saved sanitized PDF (metadata & XMP scrubbed): ${savedName}`);
      } catch (err) {
        onNotify(`Sanitize failed: ${String(err)}`);
      }
    };

    const handleExportPdfA = async () => {
      try {
        const base = tab.title.replace(/\.pdf$/i, "");
        const targetPath = await pickSaveFile(`${base}_PDFA.pdf`, ["pdf"], "PDF/A-2b Archival PDF");
        if (!targetPath) return;
        const editedBytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          true,
          ocrLayersByPage,
          watermark,
          pageNumbers,
          {
            unlockedProxies: proxiesRef.current,
            batesNumbers,
            customFormFields,
            outlines: outlineNodes,
            outlinesModified,
          }
        );
        const pdfaBytes = await exportPdfA2bBytes(editedBytes, { title: base });
        await writeFileBytes(targetPath, pdfaBytes);
        const savedName = targetPath.split(/[/\\]/).pop() || `${base}_PDFA.pdf`;
        onNotify(`Exported archival PDF/A-2b: ${savedName}`);
      } catch (err) {
        onNotify(`PDF/A export failed: ${String(err)}`);
      }
    };

    const handleScanSmartRedact = async (options: PatternSearchOptions): Promise<RedactionMatch[]> => {
      const allMatches: RedactionMatch[] = [];
      for (let i = 0; i < pages.length; i++) {
        const spec = pages[i];
        const proxy = proxiesRef.current.get(spec.sourceId);
        let spans: Array<PdfTextSpan | OcrLineResult> = [];
        if (proxy && spec.sourceId !== "blank" && spec.sourcePageIndex >= 0) {
          try {
            const pdfPage = await proxy.getPage(spec.sourcePageIndex + 1);
            const vp = pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + spec.rotation) % 360 });
            const tc = await pdfPage.getTextContent();
            for (const rawItem of tc.items) {
              const it = rawItem as { str?: string; transform?: number[]; width?: number; height?: number };
              if (!it.str || !it.transform) continue;
              const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
              const fontH = Math.hypot(tx[2], tx[3]) || it.height || 10;
              const wPx = (it.width || it.str.length * fontH * 0.5) * 1;
              spans.push({
                text: it.str,
                x: Math.max(0, Math.min(1, tx[4] / vp.width)),
                y: Math.max(0, Math.min(1, (tx[5] - fontH * 0.85) / vp.height)),
                width: Math.max(0.005, Math.min(1, wPx / vp.width)),
                height: Math.max(0.008, Math.min(0.2, (fontH * 1.15) / vp.height)),
                fontSize: fontH,
              });
            }
          } catch {
            // Fall through to OCR lines if present
          }
        }
        const ocr = ocrLayersByPage[spec.id];
        if (ocr && ocr.length > 0 && spans.length === 0) {
          spans = ocr;
        }
        allMatches.push(...findPatternMatchesOnPage(spec.id, i + 1, spans, options));
      }
      return allMatches;
    };

    const handleApplySmartRedact = (selected: RedactionMatch[]) => {
      if (selected.length === 0) return;
      pushHistory();
      const newAnns = redactionMatchesToAnnotations(selected);
      setAnnotations((prev) => [...prev, ...newAnns]);
      onMarkDirty(true);
      onNotify(
        `Marked ${selected.length} match${selected.length === 1 ? "" : "es"} for permanent redaction. Save PDF to burn out permanently.`
      );
    };

    const addBookmarkForCurrentPage = () => {
      const idx = Math.max(0, pages.findIndex((p) => p.id === activePageId));
      const label = window.prompt("Bookmark title:", `Section ${outlineNodes.length + 1} (Page ${idx + 1})`);
      if (!label || !label.trim()) return;
      setOutlineNodes((prev) => [...prev, { title: label.trim(), pageIndex: idx, items: [] }]);
      setOutlinesModified(true);
      onMarkDirty(true);
    };

    const renameBookmarkAt = (idx: number) => {
      const cur = outlineNodes[idx];
      if (!cur) return;
      const next = window.prompt("Rename bookmark:", cur.title);
      if (!next || !next.trim()) return;
      setOutlineNodes((prev) => prev.map((n, i) => (i === idx ? { ...n, title: next.trim() } : n)));
      setOutlinesModified(true);
      onMarkDirty(true);
    };

    const moveBookmarkAt = (idx: number, delta: number) => {
      const target = idx + delta;
      if (target < 0 || target >= outlineNodes.length) return;
      setOutlineNodes((prev) => {
        const copy = [...prev];
        const [moved] = copy.splice(idx, 1);
        copy.splice(target, 0, moved);
        return copy;
      });
      setOutlinesModified(true);
      onMarkDirty(true);
    };

    const deleteBookmarkAt = (idx: number) => {
      setOutlineNodes((prev) => prev.filter((_, i) => i !== idx));
      setOutlinesModified(true);
      onMarkDirty(true);
    };

    const handleGenerateTocFromOutlines = async () => {
      if (outlineNodes.length === 0) {
        onNotify("Add at least one bookmark first to generate a Table of Contents page.");
        return;
      }
      try {
        const { tocBytes, tocPageCount } = await createTableOfContentsPdfBytes(
          outlineNodes,
          `${tab.title.replace(/\.pdf$/i, "")} — Table of Contents`
        );
        const tocSourceId = `toc-${Date.now()}`;
        const tocProxy = await pdfjsLib.getDocument({ data: tocBytes.slice() }).promise;
        setSources((prev) => new Map(prev).set(tocSourceId, tocBytes));
        setProxies((prev) => new Map(prev).set(tocSourceId, tocProxy));

        const tocSpecs: PageSpec[] = [];
        for (let i = 0; i < tocPageCount; i++) {
          tocSpecs.push({
            id: `p-${tocSourceId}-${i}`,
            sourceId: tocSourceId,
            sourcePageIndex: i,
            rotation: 0,
            width: 612,
            height: 792,
          });
        }
        pushHistory();
        setPages((prev) => [...tocSpecs, ...prev]);
        setOutlineNodes((prev) => shiftOutlinePageIndices(prev, tocPageCount));
        setOutlinesModified(true);
        setActivePageId(tocSpecs[0].id);
        onMarkDirty(true);
        onNotify(`Inserted ${tocPageCount}-page Table of Contents at Page 1!`);
      } catch (err) {
        onNotify(`Could not generate Table of Contents: ${String(err)}`);
      }
    };

    const handleDigitalSignPdf = async (
      pfxBytes: Uint8Array,
      password: string,
      opts: {
        reason: string;
        location: string;
        addVisibleSeal: boolean;
        sealPageIndex: number;
        tsaUrl?: string;
      }
    ) => {
      if (digitalSignBusy) return;
      setDigitalSignBusy(true);
      try {
        const base = tab.title.replace(/\.pdf$/i, "");
        const targetPath = await pickSaveFile(`${base}_signed.pdf`, ["pdf"], "Digitally Signed PDF");
        if (!targetPath) {
          setDigitalSignBusy(false);
          return;
        }
        const editedBytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          true,
          ocrLayersByPage,
          watermark,
          pageNumbers,
          {
            unlockedProxies: proxiesRef.current,
            batesNumbers,
            customFormFields,
            outlines: outlineNodes,
            outlinesModified,
          }
        );
        const { signPdfWithPfx } = await import("../utils/pdfDigitalSign");
        const { signedBytes, signer, timestamped } = await signPdfWithPfx(
          editedBytes,
          pfxBytes,
          password,
          opts
        );
        await writeFileBytes(targetPath, signedBytes);
        const savedName = targetPath.split(/[/\\]/).pop() || `${base}_signed.pdf`;
        setShowDigitalSignModal(false);
        onOpenNewPdfTab(savedName, signedBytes);
        onNotify(
          `Cryptographically signed by ${signer.commonName}${
            timestamped ? " (RFC 3161 timestamped)" : ""
          } & saved as ${savedName}`
        );
      } catch (err) {
        onNotify(`Digital signing failed: ${String(err)}`);
      } finally {
        setDigitalSignBusy(false);
      }
    };

    const handleDigitalSignWithWindowsCert = async (
      cert: WinCertInfo,
      opts: { reason: string; location: string; addVisibleSeal: boolean; sealPageIndex: number }
    ) => {
      if (digitalSignBusy) return;
      setDigitalSignBusy(true);
      try {
        const base = tab.title.replace(/\.pdf$/i, "");
        const targetPath = await pickSaveFile(`${base}_signed.pdf`, ["pdf"], "Digitally Signed PDF");
        if (!targetPath) {
          setDigitalSignBusy(false);
          return;
        }
        const editedBytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          true,
          ocrLayersByPage,
          watermark,
          pageNumbers,
          {
            unlockedProxies: proxiesRef.current,
            batesNumbers,
            customFormFields,
            outlines: outlineNodes,
            outlinesModified,
          }
        );
        const { signPdfWithWindowsCert } = await import("../utils/pdfDigitalSign");
        const { signedBytes, signerName } = await signPdfWithWindowsCert(editedBytes, cert, opts);
        await writeFileBytes(targetPath, signedBytes);
        const savedName = targetPath.split(/[/\\]/).pop() || `${base}_signed.pdf`;
        setShowDigitalSignModal(false);
        onOpenNewPdfTab(savedName, signedBytes);
        onNotify(`Signed via Windows Certificate Store (${signerName}) & saved as ${savedName}`);
      } catch (err) {
        onNotify(`Windows Certificate signing failed: ${String(err)}`);
      } finally {
        setDigitalSignBusy(false);
      }
    };

    const handleSplitPdf = async (
      ranges: Array<{ label: string; indices: number[] }>,
      saveToFolder: boolean
    ) => {
      if (splitBusy || ranges.length === 0) return;
      setSplitBusy(true);
      try {
        let outDir: string | null = null;
        if (saveToFolder) {
          outDir = await pickFolder();
          if (!outDir) {
            setSplitBusy(false);
            return;
          }
        }
        const base = tab.title.replace(/\.pdf$/i, "");
        for (let i = 0; i < ranges.length; i++) {
          const r = ranges[i];
          const subset = r.indices.map((idx) => pages[idx]).filter(Boolean);
          if (subset.length === 0) continue;
          const bytes = await buildEditedPdfBytes(
            sources,
            subset,
            annotations,
            formValues,
            true,
            ocrLayersByPage,
            watermark,
            pageNumbers,
            { unlockedProxies: proxiesRef.current }
          );
          const fileName = `${base}_part${i + 1}_${r.label}.pdf`;
          if (saveToFolder && outDir) {
            const sep = outDir.endsWith("\\") || outDir.endsWith("/") ? "" : "\\";
            await writeFileBytes(`${outDir}${sep}${fileName}`, bytes);
          } else {
            onOpenNewPdfTab(fileName, bytes);
          }
        }
        setShowSplitModal(false);
        onNotify(
          saveToFolder
            ? `Split into ${ranges.length} PDF file(s) in ${outDir}`
            : `Split into ${ranges.length} new tab(s).`
        );
      } catch (err) {
        onNotify(`Split failed: ${String(err)}`);
      } finally {
        setSplitBusy(false);
      }
    };

    const detectCurrentBlankPageIndices = async (): Promise<number[]> => {
      const blanks: number[] = [];
      for (let i = 0; i < pages.length; i++) {
        const spec = pages[i];
        if (spec.sourceId === "blank" || spec.sourcePageIndex < 0) {
          blanks.push(i);
          continue;
        }
        const proxy = proxiesRef.current.get(spec.sourceId);
        if (!proxy) continue;
        const page = await proxy.getPage(spec.sourcePageIndex + 1);
        const vp = page.getViewport({ scale: 0.45, rotation: (page.rotate + spec.rotation) % 360 });
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        try {
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) continue;
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          if (isCanvasBlankPage(c)) blanks.push(i);
        } finally {
          c.width = 0;
          c.height = 0;
        }
      }
      return blanks;
    };

    const handleRemoveBlankPages = async () => {
      if (pages.length <= 1) {
        onNotify("Document only has 1 page.");
        return;
      }
      try {
        onNotify("Scanning pages for blank sheets...");
        const blanks = await detectCurrentBlankPageIndices();
        if (blanks.length === 0) {
          onNotify("No blank pages detected.");
          return;
        }
        if (blanks.length >= pages.length) {
          onNotify("All pages appear blank — kept pages so document isn't empty.");
          return;
        }
        const blankSet = new Set(blanks);
        const removedIds = new Set(pages.filter((_, i) => blankSet.has(i)).map((p) => p.id));
        pushHistory();
        const kept = pages.filter((_, i) => !blankSet.has(i));
        setPages(kept);
        setAnnotations((prev) => prev.filter((a) => !removedIds.has(a.pageId)));
        if (activePageId && removedIds.has(activePageId)) {
          setActivePageId(kept[0].id);
        }
        onMarkDirty(true);
        onNotify(`Removed ${blanks.length} blank page(s) (Ctrl+Z to undo).`);
      } catch (err) {
        onNotify(`Blank-page scan failed: ${String(err)}`);
      }
    };

    const handleSplitByBlankPages = async () => {
      if (splitBusy || pages.length === 0) return;
      setSplitBusy(true);
      try {
        const blanks = await detectCurrentBlankPageIndices();
        if (blanks.length === 0) {
          onNotify("No blank separator pages found in this PDF.");
          return;
        }
        const groups = computeSplitGroupsByBlankSeparators(pages.length, new Set(blanks));
        if (groups.length === 0) {
          onNotify("All pages appeared blank — nothing to split.");
          return;
        }
        setSplitBusy(false);
        await handleSplitPdf(groups, true);
      } catch (err) {
        onNotify(`Blank-separator split failed: ${String(err)}`);
      } finally {
        setSplitBusy(false);
      }
    };

    const runOcrFallbackForSpec = useCallback(
      async (spec: PageSpec): Promise<OcrLineResult[]> => {
        try {
          const canvas = await renderPageForOcr(spec);
          const pngBytes = await canvasToPngBytes(canvas);
          const res = await runOcrOnPngBytes(pngBytes, selectedOcrLang || undefined);
          return res.lines;
        } catch {
          return [];
        }
      },
      [renderPageForOcr]
    );

    const handleConvertToWord = async () => {
      if (convertingOffice || pages.length === 0 || !onOpenNewWordTab) return;
      setConvertingOffice(true);
      onNotify("Extracting text & layout to Word (using OCR on scanned pages)...");
      try {
        const pagesSpans = [];
        for (const spec of pages) {
          const spans = await extractSpansFromPdfPage({
            spec,
            pdfProxy: proxies.get(spec.sourceId) || null,
            ocrLines: ocrLayersByPage[spec.id],
            runOcrFallback: runOcrFallbackForSpec,
          });
          pagesSpans.push(spans);
        }
        const html = spansByPageToWordHtml(pagesSpans);
        const base = tab.title.replace(/\.pdf$/i, "");
        onOpenNewWordTab(`${base}.docx`, html);
        onNotify(`Converted ${pages.length}-page PDF to editable Word document!`);
      } catch (err) {
        onNotify(`PDF to Word conversion failed: ${String(err)}`);
      } finally {
        setConvertingOffice(false);
      }
    };

    const handleConvertToExcel = async () => {
      if (convertingOffice || pages.length === 0 || !onOpenNewExcelTab) return;
      setConvertingOffice(true);
      onNotify("Extracting tables & columns to Excel (using OCR on scanned pages)...");
      try {
        const pagesSpans = [];
        for (const spec of pages) {
          const spans = await extractSpansFromPdfPage({
            spec,
            pdfProxy: proxies.get(spec.sourceId) || null,
            ocrLines: ocrLayersByPage[spec.id],
            runOcrFallback: runOcrFallbackForSpec,
          });
          pagesSpans.push(spans);
        }
        const sheets = spansByPageToExcelSheets(pagesSpans);
        const base = tab.title.replace(/\.pdf$/i, "");
        onOpenNewExcelTab(`${base}.xlsx`, sheets);
        onNotify(`Extracted ${sheets.length} page(s) to editable Excel workbook!`);
      } catch (err) {
        onNotify(`PDF to Excel conversion failed: ${String(err)}`);
      } finally {
        setConvertingOffice(false);
      }
    };

    const handleExportImages = async (opts: {
      format: "png" | "jpg";
      dpi: number;
      scope: "all" | "current" | "selected" | "custom";
      customRange: string;
    }) => {
      if (exportImagesBusy || pages.length === 0) return;
      const outDir = await pickFolder();
      if (!outDir) return;

      let targetIndices: number[] = [];
      if (opts.scope === "all") {
        targetIndices = pages.map((_, i) => i);
      } else if (opts.scope === "current") {
        targetIndices = [activeIdx];
      } else if (opts.scope === "selected") {
        targetIndices = pages
          .map((p, i) => (selectedPageIds.has(p.id) ? i : -1))
          .filter((i) => i >= 0);
      } else {
        const parsed = parsePageRanges(opts.customRange, pages.length);
        const uniq = new Set<number>();
        parsed.forEach((r) => r.indices.forEach((idx) => uniq.add(idx)));
        targetIndices = Array.from(uniq).sort((a, b) => a - b);
      }
      if (targetIndices.length === 0) {
        onNotify("No valid pages selected to export.");
        return;
      }

      setExportImagesBusy(true);
      try {
        setExportImagesProgress("Preparing edited pages...");
        const editedBytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          true,
          ocrLayersByPage,
          watermark,
          pageNumbers,
          { unlockedProxies: proxiesRef.current }
        );
        const tempProxy = await pdfjsLib.getDocument({ data: editedBytes.slice() }).promise;
        try {
          const renderScale = opts.dpi / 72;
          const base = tab.title.replace(/\.pdf$/i, "");
          const sep = outDir.endsWith("\\") || outDir.endsWith("/") ? "" : "\\";
          const mime = opts.format === "jpg" ? "image/jpeg" : "image/png";

          for (let k = 0; k < targetIndices.length; k++) {
            const idx = targetIndices[k];
            setExportImagesProgress(
              `Exporting page ${idx + 1} (${k + 1} / ${targetIndices.length}) at ${opts.dpi} DPI...`
            );
            const page = await tempProxy.getPage(idx + 1);
            const vp = page.getViewport({ scale: renderScale });
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(vp.width);
            canvas.height = Math.round(vp.height);
            try {
              const ctx = canvas.getContext("2d")!;
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({ canvasContext: ctx, viewport: vp }).promise;

              const blob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, mime, opts.format === "jpg" ? 0.92 : undefined)
              );
              if (!blob) continue;
              const bytes = new Uint8Array(await blob.arrayBuffer());
              const numStr = String(idx + 1).padStart(2, "0");
              await writeFileBytes(`${outDir}${sep}${base}_page_${numStr}.${opts.format}`, bytes);
            } finally {
              canvas.width = 0;
              canvas.height = 0;
            }
          }
        } finally {
          await tempProxy.destroy().catch(() => {});
        }
        setShowExportImagesModal(false);
        onNotify(
          `Exported ${targetIndices.length} page(s) as ${opts.format.toUpperCase()} to ${outDir}`
        );
      } catch (err) {
        onNotify(`Image export failed: ${String(err)}`);
      } finally {
        setExportImagesBusy(false);
        setExportImagesProgress("");
      }
    };

    // Keyboard shortcuts within PDF Editor (only when this tab is focused)
    useEffect(() => {
      if (!isFocused) return;
      const onKey = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

        const ctrl = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();

        if (ctrl && k === "z") {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if (ctrl && k === "y") {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (ctrl && (e.key === "=" || e.key === "+")) {
          e.preventDefault();
          setScale((s) => Math.min(3.5, Number((s + 0.15).toFixed(2))));
          return;
        }
        if (ctrl && e.key === "-") {
          e.preventDefault();
          setScale((s) => Math.max(0.4, Number((s - 0.15).toFixed(2))));
          return;
        }
        if (ctrl && e.key === "0") {
          e.preventDefault();
          setScale(1.15);
          return;
        }
        if (ctrl && k === "d" && selectedId) {
          e.preventDefault();
          const orig = annotations.find((a) => a.id === selectedId);
          if (orig) {
            const cloneId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
            handleAddAnnotation(cloneAnnotationWithOffset(orig, cloneId, 0.025, 0.025));
            setSelectedId(cloneId);
          }
          return;
        }
        if (ctrl && k === "c" && selectedId) {
          const textSel = window.getSelection()?.toString();
          if (!textSel) {
            const orig = annotations.find((a) => a.id === selectedId);
            if (orig) {
              e.preventDefault();
              clipboardAnnRef.current = orig;
              onNotify("Copied annotation (Ctrl+V to paste)");
            }
          }
          return;
        }
        if (ctrl && k === "v" && clipboardAnnRef.current) {
          const orig = clipboardAnnRef.current;
          const targetPageId = activePageId || pages[0]?.id || orig.pageId;
          e.preventDefault();
          const cloneId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
          handleAddAnnotation(cloneAnnotationWithOffset(orig, cloneId, 0.02, 0.02, targetPageId));
          setSelectedId(cloneId);
          return;
        }
        if (e.key === "Delete" || e.key === "Backspace") {
          if (selectedId) {
            e.preventDefault();
            handleDeleteAnnotation(selectedId);
          }
          return;
        }
        if (
          selectedId &&
          !ctrl &&
          ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
        ) {
          const targetAnn = annotations.find((a) => a.id === selectedId);
          if (targetAnn && isBoxAnnotation(targetAnn)) {
            e.preventDefault();
            const step = e.shiftKey ? 0.015 : 0.0025;
            const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
            const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
            handleUpdateAnnotation(
              selectedId,
              {
                x: Math.max(-0.05, Math.min(0.98, targetAnn.x + dx)),
                y: Math.max(-0.05, Math.min(0.98, targetAnn.y + dy)),
              } as Partial<Annotation>,
              true
            );
          }
          return;
        }
        if (ctrl || e.altKey) return;
        if (k === "v") setTool("select");
        else if (k === "h") setTool("hand");
        else if (k === "p") setTool("pen");
        else if (k === "m") setTool("highlighter");
        else if (k === "t") setTool("text");
        else if (k === "n") setTool("stickyNote");
        else if (k === "e") setTool("whiteout");
        else if (k === "r") setTool("redact");
        else if (k === "x") setTool("eraser");
        else if (k === "escape") {
          setTool("select");
          setPendingStampMeta(null);
          setSelectedId(null);
          setShowSearch(false);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [
      isFocused,
      selectedId,
      annotations,
      activePageId,
      pages,
      handleUndo,
      handleRedo,
      handleDeleteAnnotation,
      handleAddAnnotation,
      handleUpdateAnnotation,
      onNotify,
    ]);

    // Search text across all PDF pages (debounced, cancellable, and cached per page)
    const runSearch = useCallback(
      (q: string) => {
        setSearchQuery(q);
        if (searchDebounceRef.current !== null) {
          window.clearTimeout(searchDebounceRef.current);
          searchDebounceRef.current = null;
        }
        const seq = ++searchSeqRef.current;
        const trimmed = q.trim().toLowerCase();
        if (!trimmed) {
          setSearchMatches([]);
          setSearchIdx(0);
          return;
        }
        searchDebounceRef.current = window.setTimeout(async () => {
          searchDebounceRef.current = null;
          if (seq !== searchSeqRef.current) return;
          const matchedIds: string[] = [];
          for (const spec of pages) {
            if (seq !== searchSeqRef.current) return;
            // Check OCR layer first if present
            const ocr = ocrLayersByPage[spec.id];
            if (ocr && ocr.some((l) => l.text.toLowerCase().includes(trimmed))) {
              matchedIds.push(spec.id);
              continue;
            }
            if (spec.sourceId === "blank" || spec.sourcePageIndex < 0) continue;
            const proxy = proxies.get(spec.sourceId);
            if (!proxy) continue;
            try {
              const cacheKey = `${spec.sourceId}:${spec.sourcePageIndex}`;
              let fullText = pageTextCacheRef.current.get(cacheKey);
              if (fullText === undefined) {
                const page = await proxy.getPage(spec.sourcePageIndex + 1);
                if (seq !== searchSeqRef.current) return;
                const txtContent = await page.getTextContent();
                if (seq !== searchSeqRef.current) return;
                fullText = txtContent.items
                  .map((it) => ("str" in it ? it.str : ""))
                  .join(" ")
                  .toLowerCase();
                pageTextCacheRef.current.set(cacheKey, fullText);
              }
              if (fullText.includes(trimmed)) {
                matchedIds.push(spec.id);
              }
            } catch {
              // skip
            }
          }
          if (seq !== searchSeqRef.current) return;
          for (const ann of annotations) {
            if (ann.kind === "text" && ann.text.toLowerCase().includes(trimmed)) {
              if (!matchedIds.includes(ann.pageId)) matchedIds.push(ann.pageId);
            }
          }
          setSearchMatches(matchedIds);
          setSearchIdx(0);
          if (matchedIds[0]) {
            document.getElementById(`pdf-page-${matchedIds[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }, 160);
      },
      [pages, proxies, annotations, ocrLayersByPage]
    );

    const jumpSearchMatch = (delta: number) => {
      if (searchMatches.length === 0) return;
      const next = (searchIdx + delta + searchMatches.length) % searchMatches.length;
      setSearchIdx(next);
      document
        .getElementById(`pdf-page-${searchMatches[next]}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    // Page operations (single + multi-select batch)
    const rotatePage = (pageId: string, delta: number) => {
      pushHistory();
      setPages((prev) =>
        prev.map((p) => (p.id === pageId ? { ...p, rotation: (p.rotation + delta + 360) % 360 } : p))
      );
    };

    const rotateAllPages = (delta: number) => {
      pushHistory();
      setPages((prev) =>
        prev.map((p) => ({ ...p, rotation: (p.rotation + delta + 360) % 360 }))
      );
      onNotify(`Rotated all ${pages.length} page(s) ${delta > 0 ? "clockwise" : "counter-clockwise"}.`);
    };

    const rotateSelectedPages = (delta: number) => {
      if (selectedPageIds.size === 0) return;
      pushHistory();
      setPages((prev) =>
        prev.map((p) =>
          selectedPageIds.has(p.id) ? { ...p, rotation: (p.rotation + delta + 360) % 360 } : p
        )
      );
      onNotify(`Rotated ${selectedPageIds.size} selected page(s).`);
    };

    const deleteSelectedPages = () => {
      if (selectedPageIds.size === 0) return;
      if (pages.length - selectedPageIds.size < 1) {
        onNotify("A PDF must keep at least one page.");
        return;
      }
      pushHistory();
      setPages((prev) => prev.filter((p) => !selectedPageIds.has(p.id)));
      setAnnotations((prev) => prev.filter((a) => !selectedPageIds.has(a.pageId)));
      setSelectedPageIds(new Set());
    };

    const extractSelectedPages = async () => {
      const targets =
        selectedPageIds.size > 0
          ? pages.filter((p) => selectedPageIds.has(p.id))
          : [pages.find((p) => p.id === activePageId) || pages[0]].filter(Boolean);
      if (targets.length === 0) return;
      const bytes = await buildEditedPdfBytes(
        sources,
        targets,
        annotations,
        formValues,
        true,
        ocrLayersByPage,
        undefined,
        undefined,
        { unlockedProxies: proxiesRef.current }
      );
      const base = tab.title.replace(/\.pdf$/i, "");
      const suffix = targets.length === 1 ? `page_${pages.findIndex((p) => p.id === targets[0].id) + 1}` : `${targets.length}_pages`;
      onOpenNewPdfTab(`${base}_${suffix}.pdf`, bytes);
      onNotify(`Extracted ${targets.length} page(s) to a new tab.`);
    };

    const deletePage = (pageId: string) => {
      if (pages.length <= 1) {
        onNotify("A PDF must have at least one page.");
        return;
      }
      pushHistory();
      setPages((prev) => prev.filter((p) => p.id !== pageId));
      setAnnotations((prev) => prev.filter((a) => a.pageId !== pageId));
      setSelectedPageIds((prev) => {
        const n = new Set(prev);
        n.delete(pageId);
        return n;
      });
    };

    const duplicatePage = (pageId: string) => {
      const idx = pages.findIndex((p) => p.id === pageId);
      if (idx < 0) return;
      pushHistory();
      const orig = pages[idx];
      const copy: PageSpec = { ...orig, id: `p-dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` };
      const next = [...pages];
      next.splice(idx + 1, 0, copy);
      setPages(next);
    };

    const insertBlankPage = () => {
      pushHistory();
      const blank: PageSpec = {
        id: `p-blank-${Date.now()}`,
        sourceId: "blank",
        sourcePageIndex: -1,
        rotation: 0,
        width: 612,
        height: 792,
      };
      const idx = pages.findIndex((p) => p.id === activePageId);
      const next = [...pages];
      next.splice(idx >= 0 ? idx + 1 : next.length, 0, blank);
      setPages(next);
      setActivePageId(blank.id);
    };

    const pushHistoryRef = useRef(pushHistory);
    pushHistoryRef.current = pushHistory;
    const passwordRequiredRef = useRef(passwordRequired);
    passwordRequiredRef.current = passwordRequired;

    const appendFiles = useCallback(
      async (
        files: AppendableFile[],
        positionOrOptions: DropInsertPosition | AppendFilesOptions = "end"
      ): Promise<AppendFilesResult> => {
        if (files.length === 0) {
          return { addedPages: 0, mergedFiles: 0, failedFiles: [] };
        }
        if (passwordRequiredRef.current) {
          onNotify("Unlock this password-protected PDF before merging files into it.");
          return {
            addedPages: 0,
            mergedFiles: 0,
            failedFiles: files.map((f) => f.name),
          };
        }

        const opts: AppendFilesOptions =
          typeof positionOrOptions === "string"
            ? { position: positionOrOptions, addBookmarks: true, addTocPage: false, addPageNumbers: false }
            : positionOrOptions;
        const position: DropInsertPosition = opts.position || "end";
        const addBookmarks = opts.addBookmarks ?? true;
        const addTocPage = Boolean(opts.addTocPage);
        const addPageNumbers = Boolean(opts.addPageNumbers);

        const nextSources = new Map(sourcesRef.current);
        const nextProxies = new Map(proxiesRef.current);
        const newProxies: pdfjsLib.PDFDocumentProxy[] = [];
        const addedPages: PageSpec[] = [];
        const mergedEntries: Array<{ title: string; offsetInAdded: number; pageCount: number }> = [];
        const failedFiles: string[] = [];
        let mergedFiles = 0;

        for (const file of files) {
          try {
            const kind = detectDocKind(file.name);
            if (!kind) {
              failedFiles.push(file.name);
              continue;
            }
            const pdfBytes = await convertFileToPdfBytes(file.name, kind, file.bytes);
            const srcId = `merge-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const proxy = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
            if (!isMountedRef.current) {
              proxy.destroy().catch(() => {});
              continue;
            }
            const offsetInAdded = addedPages.length;
            newProxies.push(proxy);
            nextSources.set(srcId, pdfBytes);
            nextProxies.set(srcId, proxy);
            for (let i = 0; i < proxy.numPages; i++) {
              addedPages.push({
                id: `p-${srcId}-${i}`,
                sourceId: srcId,
                sourcePageIndex: i,
                rotation: 0,
              });
            }
            mergedEntries.push({
              title: file.name.replace(/\.[^.]+$/, ""),
              offsetInAdded,
              pageCount: proxy.numPages,
            });
            mergedFiles++;
          } catch {
            failedFiles.push(file.name);
          }
        }

        if (!isMountedRef.current) {
          for (const p of newProxies) {
            p.destroy().catch(() => {});
          }
          return { addedPages: 0, mergedFiles: 0, failedFiles: [] };
        }

        if (addedPages.length > 0) {
          const prevPages = pagesRef.current;
          let insertIdx = prevPages.length;
          if (position === "afterCurrent" && activePageIdRef.current) {
            const foundIdx = prevPages.findIndex((p) => p.id === activePageIdRef.current);
            if (foundIdx >= 0) insertIdx = foundIdx + 1;
          }

          let combinedPages = [...prevPages];
          combinedPages.splice(insertIdx, 0, ...addedPages);

          let nextOutlines: PdfOutlineNode[] | null = null;
          let tocFirstPageId: string | null = null;

          if (addBookmarks || addTocPage) {
            const existingOutlines = outlineNodesRef.current;
            const seeded: PdfOutlineNode[] =
              existingOutlines.length > 0
                ? existingOutlines.map((n) => ({
                    ...n,
                    pageIndex:
                      n.pageIndex !== null && n.pageIndex >= insertIdx
                        ? n.pageIndex + addedPages.length
                        : n.pageIndex,
                    items: n.items ? shiftOutlinePageIndices(n.items, 0) : [],
                  }))
                : prevPages.length > 0
                ? [{ title: tab.title.replace(/\.[^.]+$/, ""), pageIndex: 0, items: [] }]
                : [];

            const addedNodes: PdfOutlineNode[] = mergedEntries.map((entry) => ({
              title: entry.title || "Merged File",
              pageIndex: insertIdx + entry.offsetInAdded,
              items: [],
            }));

            nextOutlines = [...seeded, ...addedNodes].sort(
              (a, b) => (a.pageIndex ?? 0) - (b.pageIndex ?? 0)
            );

            if (addTocPage && nextOutlines.length > 0) {
              try {
                const { tocBytes, tocPageCount } = await createTableOfContentsPdfBytes(
                  nextOutlines,
                  opts.tocTitle || "Packet Table of Contents"
                );
                const tocSrcId = `toc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                const tocProxy = await pdfjsLib.getDocument({ data: tocBytes.slice() }).promise;
                if (isMountedRef.current) {
                  newProxies.push(tocProxy);
                  nextSources.set(tocSrcId, tocBytes);
                  nextProxies.set(tocSrcId, tocProxy);
                  const tocSpecs: PageSpec[] = Array.from({ length: tocPageCount }, (_, i) => ({
                    id: `p-${tocSrcId}-${i}`,
                    sourceId: tocSrcId,
                    sourcePageIndex: i,
                    rotation: 0,
                  }));
                  tocFirstPageId = tocSpecs[0]?.id || null;
                  combinedPages = [...tocSpecs, ...combinedPages];
                  nextOutlines = shiftOutlinePageIndices(nextOutlines, tocPageCount);
                } else {
                  tocProxy.destroy().catch(() => {});
                }
              } catch {
                // Keep merged pages & bookmarks even if TOC generation fails
              }
            }
          }

          if (!isMountedRef.current) {
            for (const p of newProxies) {
              p.destroy().catch(() => {});
            }
            return { addedPages: 0, mergedFiles: 0, failedFiles: [] };
          }

          pushHistoryRef.current();
          setSources(nextSources);
          setProxies(nextProxies);
          setPages(combinedPages);
          if (nextOutlines) {
            setOutlineNodes(nextOutlines);
            setOutlinesModified(true);
          }
          if (addPageNumbers) {
            setPageNumbers((prev) => ({
              ...prev,
              enabled: true,
              skipFirstPage: addTocPage && Boolean(tocFirstPageId),
            }));
          }
          if (tocFirstPageId) {
            setActivePageId(tocFirstPageId);
          }
        }

        return { addedPages: addedPages.length, mergedFiles, failedFiles };
      },
      [onNotify, tab.title]
    );

    const mergeAnotherPdf = async () => {
      const picked = await pickOpenFiles(true, "all");
      if (picked.length === 0) return;
      const ordered = naturalSortByName(picked);
      const res = await appendFiles(
        ordered.map((f) => ({ name: f.name, bytes: f.bytes })),
        "end"
      );
      if (res.addedPages > 0) {
        onNotify(
          `Merged ${res.mergedFiles} file(s) (+${res.addedPages} pages) into ${tab.title}` +
            (res.failedFiles.length > 0 ? ` (${res.failedFiles.length} skipped)` : "")
        );
      } else if (res.failedFiles.length > 0) {
        onNotify(`Could not merge: ${res.failedFiles.join(", ")}`);
      }
    };

    const activateQuickStamp = (meta: StampPlacementMeta) => {
      if (tool === "imageStamp" && pendingStampMeta?.label === meta.label) {
        setTool("select");
        setPendingStampMeta(null);
        return;
      }
      setPendingStampMeta(meta);
      setPendingStampUrl(meta.dataUrl);
      setTool("imageStamp");
      onNotify(
        meta.keepToolActive
          ? `Click items to stamp ${meta.label} (press Esc when done).`
          : `Click anywhere on a page to place "${meta.label}" stamp.`
      );
    };

    const handleInsertImageStamp = async () => {
      const picked = await pickOpenFiles(false, "image");
      if (!picked[0]) return;
      const ext = picked[0].name.split(".").pop()?.toLowerCase();
      const mime = ext === "png" ? "image/png" : "image/jpeg";
      const blob = new Blob([picked[0].bytes as unknown as BlobPart], { type: mime });
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setPendingStampMeta(null);
          setPendingStampUrl(reader.result);
          setTool("imageStamp");
          onNotify("Click anywhere on a page to place the image.");
        }
      };
      reader.readAsDataURL(blob);
    };

    const saveDocument = useCallback(
      async (saveAs = false) => {
        try {
          const { PDFDocument } = await import("pdf-lib");
          for (const source of sources.values()) {
            const document = await PDFDocument.load(source, { ignoreEncryption: true });
            if (document.isEncrypted) {
              onNotify("Use Password Protect PDF to save edits to a password-protected copy.");
              return;
            }
          }
          const redactedPageIds = new Set(
            annotations.filter((a) => a.kind === "redact").map((a) => a.pageId)
          );
          const bytes = await buildEditedPdfBytes(
            sources,
            pages,
            annotations,
            formValues,
            flattenFormsOnSave,
            ocrLayersByPage,
            watermark,
            pageNumbers,
            {
              unlockedProxies: proxiesRef.current,
              batesNumbers,
              customFormFields,
              outlines: outlineNodes,
              outlinesModified,
            }
          );
          let targetPath = saveAs ? null : tab.path;
          if (!targetPath) {
            const defaultName = tab.title.toLowerCase().endsWith(".pdf") ? tab.title : `${tab.title}.pdf`;
            targetPath = await pickSaveFile(defaultName, ["pdf"], "PDF Document");
            if (!targetPath) return;
          }
          await writeFileBytes(targetPath, bytes);
          const newTitle = targetPath.split(/[/\\]/).pop() || tab.title;
          onUpdateTabMeta({ path: targetPath, title: newTitle, bytes, dirty: false });
          if (redactedPageIds.size > 0) {
            onNotify(
              `Saved ${newTitle} — permanently redacted ${redactedPageIds.size} page${
                redactedPageIds.size === 1 ? "" : "s"
              } & scrubbed metadata`
            );
          } else {
            onNotify(`Saved ${newTitle}`);
          }
        } catch (err) {
          onNotify(`Save failed: ${String(err)}`);
        }
      },
      [
        sources,
        pages,
        annotations,
        formValues,
        flattenFormsOnSave,
        ocrLayersByPage,
        watermark,
        pageNumbers,
        batesNumbers,
        customFormFields,
        outlineNodes,
        outlinesModified,
        tab.path,
        tab.title,
        onUpdateTabMeta,
        onNotify,
      ]
    );

    const getSessionDraft = useCallback(async (): Promise<SessionDraftPayload | null> => {
      const hasRedactions = annotations.some((annotation) => annotation.kind === "redact");
      try {
        if (passwordRequired || pages.length === 0) {
          return hasRedactions ? { skipCheckpoint: true } : { bytes: tab.bytes };
        }
        const bytes = await buildEditedPdfBytes(
          sources,
          pages,
          annotations,
          formValues,
          flattenFormsOnSave,
          ocrLayersByPage,
          watermark,
          pageNumbers,
          { permanentRedaction: true }
        );
        return { bytes };
      } catch {
        return hasRedactions ? { skipCheckpoint: true } : { bytes: tab.bytes };
      }
    }, [
      passwordRequired,
      tab.bytes,
      sources,
      pages,
      annotations,
      formValues,
      flattenFormsOnSave,
      ocrLayersByPage,
      watermark,
      pageNumbers,
    ]);

    const autoFillProfile = useCallback(
      (profile: OfficeAutoFillProfile): number => {
        const allFieldNames = new Set<string>();
        formFieldNamesRef.current.forEach((names) => {
          for (const n of names) allFieldNames.add(n);
        });
        let filled = 0;
        const updates: Record<string, string> = {};
        allFieldNames.forEach((fieldName) => {
          const val = matchFormFieldToProfile(fieldName, profile);
          if (val) {
            updates[fieldName] = val;
            filled++;
          }
        });
        if (filled > 0) {
          setFormValues((prev) => ({ ...prev, ...updates }));
          onMarkDirty(true);
          onNotify(`Auto-filled ${filled} PDF form field(s) from your Office Profile!`);
        } else if (allFieldNames.size === 0) {
          onNotify(
            "This PDF has no fillable form fields — use the '+ Name / Company / Address' buttons in Auto-Fill to drop text boxes directly onto the page."
          );
        } else {
          onNotify("No matching profile details found — fill out your Office Auto-Fill Profile first.");
        }
        return filled;
      },
      [onMarkDirty, onNotify]
    );

    const insertTextAnnotation = useCallback(
      (text: string) => {
        const targetPageId = activePageIdRef.current || pages[0]?.id;
        if (!targetPageId || !text.trim()) return;
        pushHistoryRef.current();
        const id = `af-txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const estWidth = Math.max(0.14, Math.min(0.75, text.length * 0.0125 + 0.04));
        setAnnotations((prev) => [
          ...prev,
          {
            id,
            pageId: targetPageId,
            kind: "text",
            x: 0.14,
            y: 0.18,
            width: estWidth,
            height: 0.036,
            text,
            color: "#111827",
            backgroundColor: "transparent",
            fontSize: 13,
            fontFamily: "Helvetica",
            bold: false,
            italic: false,
            opacity: 1,
          },
        ]);
        setTool("select");
        setSelectedId(id);
        onNotify(`Placed "${text.slice(0, 32)}" — drag it into position with Smart Snap.`);
      },
      [pages, onNotify]
    );

    const jumpToTarget = useCallback(
      (target: JumpToTargetSpec) => {
        if (target.pageIndex !== undefined) {
          const pg = pagesRef.current[target.pageIndex];
          if (pg) {
            setActivePageId(pg.id);
            document
              .getElementById(`pdf-page-${pg.id}`)
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        }
        if (target.searchQuery) {
          setShowSearch(true);
          runSearch(target.searchQuery);
        }
      },
      [runSearch]
    );

    useImperativeHandle(
      ref,
      () => ({
        save: saveDocument,
        exportPdf: () => saveDocument(true),
        print: () => {
          if (pages.length > 0 && !passwordRequiredRef.current) {
            setShowPrintStudio(true);
          } else {
            window.print();
          }
        },
        toggleSearch: () => setShowSearch((s) => !s),
        toggleSidebar: () => setShowSidebar((s) => !s),
        openCompress: () => setShowCompressModal(true),
        getSessionDraft,
        appendFiles,
        jumpToTarget,
        autoFillProfile,
        insertTextAnnotation,
      }),
      [
        saveDocument,
        getSessionDraft,
        appendFiles,
        jumpToTarget,
        autoFillProfile,
        insertTextAnnotation,
        pages.length,
      ]
    );

    const scrollToPage = (pageId: string) => {
      setActivePageId(pageId);
      document.getElementById(`pdf-page-${pageId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const handleFindSignatureLines = async () => {
      if (findingSignLines || pages.length === 0) return;
      setFindingSignLines(true);
      try {
        const found: SignatureLineTarget[] = [];
        for (let i = 0; i < pages.length; i++) {
          const spec = pages[i];
          if (spec.sourceId === "blank" || spec.sourcePageIndex < 0) continue;
          const proxy = proxiesRef.current.get(spec.sourceId);
          if (!proxy) continue;
          const spans = await extractSpansFromPdfPage({
            spec,
            pdfProxy: proxy,
            ocrLines: ocrLayersByPage[spec.id],
          });
          found.push(...findSignatureLinesInSpans(spec.id, i + 1, spans));
        }
        if (found.length === 0) {
          setSignTargets([]);
          onNotify("No signature or initials lines detected in embedded text (use OCR first for scanned PDFs).");
          return;
        }
        setSignTargets(found);
        setSignTargetIdx(0);
        scrollToPage(found[0].pageId);
        onNotify(`Found ${found.length} signature/initials line(s) across the document.`);
      } catch (err) {
        onNotify(`Signature line scan failed: ${String(err)}`);
      } finally {
        setFindingSignLines(false);
      }
    };

    const jumpSignTarget = (delta: number) => {
      if (signTargets.length === 0) return;
      const next = (signTargetIdx + delta + signTargets.length) % signTargets.length;
      setSignTargetIdx(next);
      scrollToPage(signTargets[next].pageId);
    };

    const handleThumbClick = (e: React.MouseEvent, spec: PageSpec, idx: number) => {
      if (e.ctrlKey || e.metaKey) {
        setSelectedPageIds((prev) => {
          const next = new Set(prev);
          if (next.has(spec.id)) next.delete(spec.id);
          else next.add(spec.id);
          return next;
        });
        lastClickedIdxRef.current = idx;
      } else if (e.shiftKey && lastClickedIdxRef.current !== null) {
        const start = Math.min(lastClickedIdxRef.current, idx);
        const end = Math.max(lastClickedIdxRef.current, idx);
        const next = new Set(selectedPageIds);
        for (let i = start; i <= end; i++) {
          if (pages[i]) next.add(pages[i].id);
        }
        setSelectedPageIds(next);
      } else {
        setSelectedPageIds(new Set());
        lastClickedIdxRef.current = idx;
        scrollToPage(spec.id);
      }
    };

    const activeIdx = Math.max(
      0,
      pages.findIndex((p) => p.id === activePageId)
    );

    const reviewSummary = useMemo(
      () => summarizeReviewItems(pages, annotations),
      [pages, annotations]
    );

    const filteredReviewItems = useMemo(() => {
      if (reviewFilter === "all") return reviewSummary.items;
      return reviewSummary.items.filter((it) => it.status === reviewFilter);
    }, [reviewSummary.items, reviewFilter]);

    const jumpToReviewItem = (pageId: string, annotationId: string, openEditor = false) => {
      scrollToPage(pageId);
      setTool("select");
      setSelectedId(annotationId);
      if (openEditor) {
        setForceEditId(null);
        window.setTimeout(() => setForceEditId(annotationId), 40);
      }
    };

    return (
      <div className="editor-shell">
        {/* Compact, calm subbar */}
        <div className="editor-subbar" style={{ overflowX: "auto", flexWrap: "nowrap" }}>
          <div className="subbar-group" style={{ flexShrink: 0 }}>
            <button
              className={`icon-btn ${showSidebar ? "active" : ""}`}
              onClick={() => setShowSidebar((s) => !s)}
              title="Toggle Page Organizer (Ctrl+B) • Ctrl+Click for multi-select"
            >
              <PanelLeft size={16} /> Pages ({pages.length})
            </button>
            <div className="divider-v" />
            <button className="icon-btn" onClick={handleUndo} disabled={undoStack.length === 0} title="Undo (Ctrl+Z)">
              <Undo2 size={15} />
            </button>
            <button className="icon-btn" onClick={handleRedo} disabled={redoStack.length === 0} title="Redo (Ctrl+Y)">
              <Redo2 size={15} />
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${tool === "imageStamp" && pendingStampMeta?.label === "Checkmark Box [✓]" ? "active" : ""}`}
              onClick={() => activateQuickStamp(createCheckBoxStampMeta())}
              title="Stamp Checkmark Box [✓] — click items on list (Esc to finish)"
              style={{ color: "#15803d" }}
            >
              <CheckSquare size={15} />
            </button>
            <button
              className={`icon-btn ${tool === "imageStamp" && pendingStampMeta?.label === "X Box [✗]" ? "active" : ""}`}
              onClick={() => activateQuickStamp(createXBoxStampMeta())}
              title="Stamp X Box [✗] — mark unfinished item (Esc to finish)"
              style={{ color: "#dc2626" }}
            >
              <SquareX size={15} />
            </button>
            <button
              className={`icon-btn ${tool === "imageStamp" && pendingStampMeta?.label === "IN PROGRESS" ? "active" : ""}`}
              onClick={() => activateQuickStamp(createInProgressStampMeta())}
              title="Stamp 'IN PROGRESS' on page"
              style={{ color: "#d97706", fontSize: 11.5, fontWeight: 600 }}
            >
              <Clock size={14} /> In Progress
            </button>
            <button
              className="icon-btn"
              onClick={() => setShowStampModal(true)}
              title="Quick Stamps & Saved Custom Stamp Library"
            >
              <Stamp size={14} />
            </button>
            <button
              className={`icon-btn ${tool === "stickyNote" ? "active" : ""}`}
              onClick={() =>
                setTool((cur) => (cur === "stickyNote" ? "select" : "stickyNote"))
              }
              title="Drop Collapsible Sticky Note Comment (N)"
              style={{ color: "#b45309" }}
            >
              <StickyNote size={14} />
            </button>
            <button
              className={`icon-btn ${showSidebar && sidebarTab === "review" ? "active" : ""}`}
              onClick={() => {
                if (showSidebar && sidebarTab === "review") {
                  setShowSidebar(false);
                } else {
                  setSidebarTab("review");
                  setShowSidebar(true);
                }
              }}
              title="Checklist & Review Tracker Sidebar — tally & jump to all [✓], [✗], In Progress stamps & Sticky Notes"
              style={{ fontSize: 11.5 }}
            >
              <ClipboardList size={14} />
              {reviewSummary.totalTracked > 0 ? (
                <span className="review-subbar-tally">
                  {reviewSummary.doneCount > 0 && (
                    <span style={{ color: "#15803d" }}>✓{reviewSummary.doneCount}</span>
                  )}
                  {reviewSummary.unfinishedCount > 0 && (
                    <span style={{ color: "#dc2626" }}>✗{reviewSummary.unfinishedCount}</span>
                  )}
                  {reviewSummary.inProgressCount > 0 && (
                    <span style={{ color: "#d97706" }}>⏱{reviewSummary.inProgressCount}</span>
                  )}
                  {reviewSummary.openNotesCount + reviewSummary.resolvedNotesCount > 0 && (
                    <span style={{ color: "#2563eb" }}>
                      📝{reviewSummary.openNotesCount + reviewSummary.resolvedNotesCount}
                    </span>
                  )}
                  {reviewSummary.doneCount === 0 &&
                    reviewSummary.unfinishedCount === 0 &&
                    reviewSummary.inProgressCount === 0 &&
                    reviewSummary.openNotesCount + reviewSummary.resolvedNotesCount === 0 && (
                      <span>Review ({reviewSummary.totalTracked})</span>
                    )}
                </span>
              ) : (
                "Review"
              )}
            </button>
            <button
              className={`icon-btn ${snapEnabled ? "active" : ""}`}
              onClick={toggleSnap}
              title={
                snapEnabled
                  ? "Smart Layout Snap is ON — snaps stamps & text to text lines, margins & other marks (click to turn OFF, or hold Alt)"
                  : "Smart Layout Snap is OFF — click to snap stamps & text to page layout lines"
              }
              style={{ fontSize: 11.5 }}
            >
              <Magnet size={14} /> Snap
            </button>
            <button
              className="icon-btn"
              onClick={() => setShowSnippetsModal(true)}
              title="Insert Reusable Clause or Text Snippet onto Current Page"
              style={{ fontSize: 11.5 }}
            >
              <BookMarked size={14} /> Snippets
            </button>
            <div className="divider-v" />
            <button
              className="icon-btn"
              onClick={() => {
                const targetId = activePageId || pages[0]?.id;
                if (targetId) rotatePage(targetId, -90);
              }}
              title="Rotate Current Page Left 90°"
            >
              <RotateCcw size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={() => {
                const targetId = activePageId || pages[0]?.id;
                if (targetId) rotatePage(targetId, 90);
              }}
              title="Rotate Current Page Right 90°"
            >
              <RotateCw size={15} /> Rotate
            </button>
            {pages.length > 1 && (
              <button
                className="icon-btn"
                onClick={() => rotateAllPages(90)}
                title="Rotate All Pages 90° Right"
                style={{ fontSize: 11.5 }}
              >
                All 90°
              </button>
            )}
            <div className="divider-v" />
            <button className="icon-btn" onClick={mergeAnotherPdf} title="Merge another PDF into this document">
              <Files size={15} /> Merge
            </button>
            <button className="icon-btn" onClick={extractSelectedPages} title="Extract selected or current page(s) to new tab">
              <Scissors size={15} /> Extract
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${ocrBusy ? "active" : ""}`}
              disabled={ocrBusy}
              onClick={() => runOcr(false)}
              title="Run offline Windows OCR on current page (copy text & make searchable)"
            >
              <ScanText size={15} /> {ocrBusy ? "OCR..." : "OCR"}
            </button>
            <div style={{ position: "relative" }}>
              <button
                ref={toolsBtnRef}
                className={`icon-btn ${showToolsMenu ? "active" : ""}`}
                onClick={toggleToolsMenu}
                title="Split, Watermark, Page Numbers, Compress, Password Protect & OCR All"
              >
                <MoreHorizontal size={15} /> Tools
              </button>
              {showToolsMenu &&
                toolsMenuPos &&
                createPortal(
                  <>
                    <div
                      style={{ position: "fixed", inset: 0, zIndex: 1190 }}
                      onMouseDown={() => setShowToolsMenu(false)}
                    />
                    <div
                      className="tools-dropdown"
                      style={{
                        position: "fixed",
                        top: toolsMenuPos.top,
                        left: toolsMenuPos.left,
                        zIndex: 1200,
                        maxHeight: `calc(100vh - ${toolsMenuPos.top + 12}px)`,
                        overflowY: "auto",
                      }}
                    >
                  {onOpenNewWordTab && (
                    <button
                      className="tools-dropdown-item"
                      disabled={convertingOffice}
                      onClick={() => {
                        setShowToolsMenu(false);
                        handleConvertToWord();
                      }}
                    >
                      <FileText size={14} color="#2563eb" /> Convert PDF → Word (.docx)
                    </button>
                  )}
                  {onOpenNewExcelTab && (
                    <button
                      className="tools-dropdown-item"
                      disabled={convertingOffice}
                      onClick={() => {
                        setShowToolsMenu(false);
                        handleConvertToExcel();
                      }}
                    >
                      <FileSpreadsheet size={14} color="#16a34a" /> Convert PDF → Excel (.xlsx)
                    </button>
                  )}
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setShowExportImagesModal(true);
                    }}
                  >
                    <ImageIcon size={14} color="#8b5cf6" /> Export Pages → PNG / JPG...
                  </button>
                  <div style={{ height: 1, background: "var(--border)", margin: "4px 6px" }} />
                  {onOpenCompare && (
                    <button
                      className="tools-dropdown-item"
                      onClick={() => {
                        setShowToolsMenu(false);
                        onOpenCompare();
                      }}
                    >
                      <FileDiff size={14} color="#db2777" /> Compare with Another PDF...
                    </button>
                  )}
                  {onOpenAutoFill && (
                    <button
                      className="tools-dropdown-item"
                      onClick={() => {
                        setShowToolsMenu(false);
                        onOpenAutoFill();
                      }}
                    >
                      <UserCheck size={14} color="#16a34a" /> Auto-Fill Form / Office Profile...
                    </button>
                  )}
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setShowSplitModal(true);
                    }}
                  >
                    <Scissors size={14} /> Split PDF (Ranges / Blanks / Bookmarks)...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      handleRemoveBlankPages();
                    }}
                    title="Auto-detect and remove blank scanned pages (supports Ctrl+Z undo)"
                  >
                    <Trash2 size={14} /> Remove Blank Pages...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setShowSmartRedactModal(true);
                    }}
                    title="Auto-find & permanently redact SSNs, Credit Cards, Emails, Phones, or Regex across all pages"
                  >
                    <EyeOff size={14} color="#ef4444" /> Smart Find &amp; Redact (SSN / Regex)...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setFormDesignerActive((v) => !v);
                    }}
                    title="Place real fillable Text, Checkbox, Dropdown, Date & Signature form fields on this PDF"
                  >
                    <FormInput size={14} color={formDesignerActive ? "var(--accent)" : "#2563eb"} />
                    {formDesignerActive ? "Exit Form Designer" : "Fillable Form Designer (Create Fields)"}
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setShowGeometryModal(true);
                    }}
                  >
                    <Crop size={14} color="#0d9488" /> Crop, Deskew &amp; Resize Pages...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    disabled={findingSignLines}
                    onClick={() => {
                      setShowToolsMenu(false);
                      handleFindSignatureLines();
                    }}
                  >
                    <PenTool size={14} color="#7c3aed" /> {findingSignLines ? "Scanning..." : "Find Signature Lines..."}
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setShowWatermarkModal(true);
                    }}
                  >
                    <Droplets size={14} /> Watermark, Page &amp; Bates Numbers...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setShowCompressModal(true);
                    }}
                  >
                    <Minimize size={14} /> Optimize &amp; Compress PDF (Space Audit)...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      handleExportPdfA();
                    }}
                    title="Export archival PDF/A-2b with embedded XMP metadata & sRGB OutputIntent"
                  >
                    <Archive size={14} color="#0d9488" /> Export PDF/A-2b (Archival)...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setShowProtectModal(true);
                    }}
                  >
                    <Lock size={14} /> Password Protect PDF (AES-256)...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      handleSanitizeMetadata();
                    }}
                    title="Scrub Author, Title, Subject, Keywords, XMP metadata & apply any permanent redactions"
                  >
                    <ShieldCheck size={14} /> Sanitize &amp; Scrub Metadata...
                  </button>
                  <button
                    className="tools-dropdown-item"
                    onClick={() => {
                      setShowToolsMenu(false);
                      setShowDigitalSignModal(true);
                    }}
                  >
                    <ShieldCheck size={14} /> Digital Certificate Sign (PFX)...
                  </button>
                  {onToggleDropMergeAuto && (
                    <>
                      <div style={{ height: 1, background: "var(--border)", margin: "4px 6px" }} />
                      <button
                        className="tools-dropdown-item"
                        onClick={() => {
                          setShowToolsMenu(false);
                          onToggleDropMergeAuto();
                        }}
                        title="When ON, dropping PDFs or images onto an open PDF merges them immediately without asking"
                      >
                        <Files size={14} color={dropMergeAuto ? "var(--accent)" : undefined} />
                        Auto-Merge Dropped Files: {dropMergeAuto ? "ON" : "OFF"}
                      </button>
                    </>
                  )}
                  <div
                    style={{
                      padding: "5px 8px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      fontSize: 11.5,
                      color: "var(--text-secondary)",
                    }}
                  >
                    <span>Default Zoom:</span>
                    <select
                      value={defaultPdfZoom}
                      onChange={(e) => {
                        const val = e.target.value as PdfDefaultZoom;
                        setDefaultPdfZoom(val);
                        saveDefaultPdfZoom(val);
                        if (val === "fit-width") fitWidth();
                        else if (val === "fit-page") fitPage();
                        else if (val === "100") setScale(1.0);
                        else if (val === "115") setScale(1.15);
                      }}
                      className="subbar-select"
                      style={{ maxWidth: 130 }}
                      title="Default zoom level when opening PDFs"
                    >
                      <option value="fit-width">Fit Width</option>
                      <option value="fit-page">Fit Page</option>
                      <option value="100">100%</option>
                      <option value="115">115%</option>
                    </select>
                  </div>
                  {ocrLanguages.length > 1 && (
                    <div
                      style={{
                        padding: "5px 8px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                        fontSize: 11.5,
                        color: "var(--text-secondary)",
                      }}
                    >
                      <span>OCR Lang:</span>
                      <select
                        value={selectedOcrLang}
                        onChange={(e) => setSelectedOcrLang(e.target.value)}
                        className="subbar-select"
                        style={{ maxWidth: 150 }}
                      >
                        {ocrLanguages.map((l) => (
                          <option key={l.tag} value={l.tag}>
                            {l.display_name} ({l.tag})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {pages.length > 1 && (
                    <button
                      className="tools-dropdown-item"
                      disabled={ocrBusy}
                      onClick={() => {
                        setShowToolsMenu(false);
                        runOcr(true);
                      }}
                    >
                      <ScanText size={14} /> OCR All Pages ({pages.length})
                    </button>
                  )}
                    </div>
                  </>,
                  document.body
                )}
            </div>
            {sigVerify && (
              <>
                <div className="divider-v" />
                <span
                  className={`sig-badge ${sigVerify.valid ? "valid" : "invalid"}`}
                  title={sigVerify.message}
                >
                  {sigVerify.valid ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
                  {sigVerify.valid ? "Signature intact · identity unverified" : "Signature Invalid"}
                </span>
              </>
            )}
            {totalFormFields > 0 && (
              <>
                <div className="divider-v" />
                <button
                  className="icon-btn"
                  style={{ fontSize: 11.5, color: "#15803d" }}
                  onClick={() => {
                    const prof = loadAutoFillProfile();
                    const hasAny = Object.values(prof).some((v) => v.trim().length > 0);
                    if (!hasAny && onOpenAutoFill) {
                      onOpenAutoFill();
                    } else {
                      autoFillProfile(prof);
                    }
                  }}
                  title="Auto-fill matching PDF form fields using your saved Office Profile"
                >
                  <Wand2 size={13} /> Auto-Fill
                </button>
                <button
                  className={`icon-btn ${flattenFormsOnSave ? "active" : ""}`}
                  style={{ fontSize: 11.5 }}
                  onClick={() => setFlattenFormsOnSave((f) => !f)}
                  title="Interactive PDF form detected! Click fields to fill. Toggle Flatten to bake answers permanently on Save."
                >
                  Form ({totalFormFields}) {flattenFormsOnSave ? "• Flatten" : ""}
                </button>
              </>
            )}
          </div>

          <div className="subbar-group">
            <button
              className="mini-icon-btn"
              disabled={activeIdx <= 0}
              onClick={() => {
                const prev = pages[activeIdx - 1];
                if (prev) scrollToPage(prev.id);
              }}
              title="Previous Page"
            >
              <ChevronUp size={15} />
            </button>
            <span style={{ color: "var(--text-secondary)", fontSize: 12, fontWeight: 500, minWidth: 46, textAlign: "center" }}>
              {pages.length > 0 ? `${activeIdx + 1} / ${pages.length}` : "0 / 0"}
            </span>
            <button
              className="mini-icon-btn"
              disabled={activeIdx >= pages.length - 1}
              onClick={() => {
                const next = pages[activeIdx + 1];
                if (next) scrollToPage(next.id);
              }}
              title="Next Page"
            >
              <ChevronDown size={15} />
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${twoPageView ? "active" : ""}`}
              onClick={() => setTwoPageView((v) => !v)}
              title="Two-Page Facing Book / Spread View"
            >
              <Columns2 size={15} />
            </button>
            {twoPageView && pages.length > 2 && (
              <button
                className={`icon-btn ${coverPageAlone ? "active" : ""}`}
                style={{ fontSize: 11, padding: "0 6px" }}
                onClick={() => setCoverPageAlone((c) => !c)}
                title="Show Page 1 alone as book cover"
              >
                Cover
              </button>
            )}
            <button className="icon-btn" onClick={fitWidth} title="Fit Page Width">
              <Maximize2 size={14} />
            </button>
            <button className="icon-btn" onClick={fitPage} title="Fit Whole Page">
              <Minimize2 size={14} />
            </button>
            <button className="icon-btn" onClick={() => setScale((s) => Math.max(0.4, Number((s - 0.15).toFixed(2))))} title="Zoom Out (or Ctrl+Scroll)">
              <ZoomOut size={15} />
            </button>
            <button
              className="icon-btn"
              style={{ minWidth: 48, fontSize: 12 }}
              onClick={() => setScale(1.15)}
              title="Reset Zoom"
            >
              {Math.round(scale * 100)}%
            </button>
            <button className="icon-btn" onClick={() => setScale((s) => Math.min(3.5, Number((s + 0.15).toFixed(2))))} title="Zoom In (or Ctrl+Scroll)">
              <ZoomIn size={15} />
            </button>
            <div className="divider-v" />
            <button
              className={`icon-btn ${showSearch ? "active" : ""}`}
              onClick={() => setShowSearch((s) => !s)}
              title="Find in PDF (Ctrl+F)"
            >
              <Search size={15} />
            </button>
          </div>
        </div>

        {/* Floating Signature Line Finder Bar */}
        {signTargets.length > 0 && (
          <div className="sign-line-bar">
            <PenTool size={13} color="var(--accent)" />
            <span style={{ fontWeight: 700, fontSize: 12 }}>
              Line {signTargetIdx + 1} / {signTargets.length}
            </span>
            <span style={{ fontSize: 12, color: "var(--text-secondary)", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Page {signTargets[signTargetIdx]?.pageNumber}: &ldquo;{signTargets[signTargetIdx]?.label}&rdquo;
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button className="mini-icon-btn" onClick={() => jumpSignTarget(-1)} title="Previous Signature Line">
                <ChevronUp size={14} />
              </button>
              <button className="mini-icon-btn" onClick={() => jumpSignTarget(1)} title="Next Signature Line">
                <ChevronDown size={14} />
              </button>
              <button
                className="icon-btn primary"
                style={{ height: 24, fontSize: 11.5 }}
                onClick={() => setShowSignatureModal(true)}
              >
                <PenTool size={12} /> Place Signature
              </button>
              <button
                className="mini-icon-btn"
                onClick={() => setSignTargets([])}
                title="Close Signature Finder"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {/* Clean Find Popover */}
        {showSearch && (
          <div className="search-popover">
            <input
              autoFocus
              type="text"
              placeholder="Find text in PDF..."
              value={searchQuery}
              onChange={(e) => runSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") jumpSearchMatch(e.shiftKey ? -1 : 1);
                if (e.key === "Escape") setShowSearch(false);
              }}
            />
            <span style={{ fontSize: 11.5, color: "var(--text-muted)", minWidth: 44, textAlign: "center" }}>
              {searchMatches.length ? `${searchIdx + 1}/${searchMatches.length}` : "0"}
            </span>
            <button className="mini-icon-btn" onClick={() => jumpSearchMatch(-1)} title="Previous">
              <ChevronUp size={15} />
            </button>
            <button className="mini-icon-btn" onClick={() => jumpSearchMatch(1)} title="Next">
              <ChevronDown size={15} />
            </button>
            <button className="mini-icon-btn" onClick={() => setShowSearch(false)} title="Close">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Main Split: Collapsible Page Sidebar + Document Canvas */}
        <div className="pdf-main-split">
          {showSidebar && (
            <aside className="pdf-sidebar">
              <div className="pdf-sidebar-header">
                <div style={{ display: "flex", gap: 3, width: "100%" }}>
                  <button
                    className={`icon-btn ${sidebarTab === "pages" ? "active" : ""}`}
                    style={{ height: 24, fontSize: 11, padding: "0 7px" }}
                    onClick={() => setSidebarTab("pages")}
                  >
                    Pages
                  </button>
                  <button
                    className={`icon-btn ${sidebarTab === "review" ? "active" : ""}`}
                    style={{ height: 24, fontSize: 11, padding: "0 7px" }}
                    onClick={() => setSidebarTab("review")}
                    title="Checklist & Review Tracker"
                  >
                    <ClipboardList size={12} /> Review
                    {reviewSummary.totalTracked > 0 ? ` (${reviewSummary.totalTracked})` : ""}
                  </button>
                  <button
                    className={`icon-btn ${sidebarTab === "outline" ? "active" : ""}`}
                    style={{ height: 24, fontSize: 11, padding: "0 7px" }}
                    onClick={() => setSidebarTab("outline")}
                  >
                    <BookOpen size={12} />
                  </button>
                </div>
              </div>

              {sidebarTab === "review" ? (
                <div className="review-tracker-panel">
                  <div className="review-tally-grid">
                    <button
                      className={`review-tally-chip ${reviewFilter === "done" ? "active" : ""}`}
                      onClick={() =>
                        setReviewFilter((f) => (f === "done" ? "all" : "done"))
                      }
                      title="Filter Done [✓] items"
                    >
                      <CheckSquare size={12} color="#15803d" />
                      <strong style={{ color: "#15803d" }}>{reviewSummary.doneCount}</strong>
                      <span>Done</span>
                    </button>
                    <button
                      className={`review-tally-chip ${reviewFilter === "unfinished" ? "active" : ""}`}
                      onClick={() =>
                        setReviewFilter((f) => (f === "unfinished" ? "all" : "unfinished"))
                      }
                      title="Filter Unfinished [✗] items"
                    >
                      <SquareX size={12} color="#dc2626" />
                      <strong style={{ color: "#dc2626" }}>{reviewSummary.unfinishedCount}</strong>
                      <span>Open ✗</span>
                    </button>
                    <button
                      className={`review-tally-chip ${reviewFilter === "in-progress" ? "active" : ""}`}
                      onClick={() =>
                        setReviewFilter((f) => (f === "in-progress" ? "all" : "in-progress"))
                      }
                      title="Filter In Progress items"
                    >
                      <Clock size={12} color="#d97706" />
                      <strong style={{ color: "#d97706" }}>{reviewSummary.inProgressCount}</strong>
                      <span>In Prog</span>
                    </button>
                    <button
                      className={`review-tally-chip ${reviewFilter === "note" ? "active" : ""}`}
                      onClick={() =>
                        setReviewFilter((f) => (f === "note" ? "all" : "note"))
                      }
                      title="Filter Sticky Notes"
                    >
                      <StickyNote size={12} color="#2563eb" />
                      <strong style={{ color: "#2563eb" }}>
                        {reviewSummary.openNotesCount + reviewSummary.resolvedNotesCount}
                      </strong>
                      <span>Notes</span>
                    </button>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 4,
                      padding: "6px 8px",
                      borderBottom: "1px solid var(--border)",
                    }}
                  >
                    <button
                      className="icon-btn"
                      style={{ height: 24, fontSize: 11, flex: 1 }}
                      onClick={() => {
                        setTool("stickyNote");
                        onNotify("Click anywhere on a page to drop a Sticky Note.");
                      }}
                    >
                      <StickyNote size={12} color="#d97706" /> + Sticky Note
                    </button>
                    {reviewFilter !== "all" && (
                      <button
                        className="icon-btn"
                        style={{ height: 24, fontSize: 11 }}
                        onClick={() => setReviewFilter("all")}
                      >
                        Show All
                      </button>
                    )}
                  </div>

                  <div className="pdf-thumbs-list" style={{ gap: 6, padding: 8 }}>
                    {filteredReviewItems.length === 0 ? (
                      <div
                        style={{
                          padding: "18px 10px",
                          fontSize: 11.5,
                          color: "var(--text-muted)",
                          textAlign: "center",
                          lineHeight: 1.5,
                        }}
                      >
                        {reviewSummary.totalTracked === 0
                          ? "Place [✓], [✗], In Progress stamps, or Sticky Notes (N) to track progress across all pages."
                          : "No items match this filter."}
                      </div>
                    ) : (
                      filteredReviewItems.map((item) => (
                        <div
                          key={item.annotationId}
                          className={`review-item-card ${selectedId === item.annotationId ? "selected" : ""}`}
                          onClick={() =>
                            jumpToReviewItem(
                              item.pageId,
                              item.annotationId,
                              item.status === "note"
                            )
                          }
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span
                              className="review-status-dot"
                              style={{ background: item.color }}
                            />
                            <span
                              style={{
                                fontSize: 11.5,
                                fontWeight: 700,
                                color: "var(--text-primary)",
                                flex: 1,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                textDecoration: item.resolved ? "line-through" : "none",
                                opacity: item.resolved ? 0.65 : 1,
                              }}
                            >
                              {item.label}
                            </span>
                            <span className="review-page-pill">P.{item.pageNumber}</span>
                          </div>
                          <div
                            style={{
                              fontSize: 11,
                              color: "var(--text-secondary)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {item.previewText}
                          </div>
                          <div style={{ display: "flex", justifyContent: "flex-end", gap: 2, marginTop: 2 }}>
                            {item.status === "note" && (
                              <button
                                className="mini-icon-btn"
                                title={item.resolved ? "Reopen note" : "Mark resolved"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleUpdateAnnotation(
                                    item.annotationId,
                                    { resolved: !item.resolved },
                                    false
                                  );
                                }}
                              >
                                <Check
                                  size={12}
                                  color={item.resolved ? "#15803d" : "var(--text-muted)"}
                                />
                              </button>
                            )}
                            <button
                              className="mini-icon-btn danger"
                              title="Remove from page"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteAnnotation(item.annotationId);
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : sidebarTab === "outline" ? (
                <div className="pdf-thumbs-list" style={{ gap: 4 }}>
                  <div className="pdf-sidebar-actions" style={{ padding: "4px 6px" }}>
                    <button
                      className="icon-btn"
                      style={{ height: 26, fontSize: 11.5 }}
                      onClick={addBookmarkForCurrentPage}
                      title="Add a PDF bookmark pointing to the current page"
                    >
                      <Plus size={13} /> Add Bookmark
                    </button>
                    <button
                      className="icon-btn"
                      style={{ height: 26, fontSize: 11.5 }}
                      disabled={outlineNodes.length === 0}
                      onClick={handleGenerateTocFromOutlines}
                      title="Insert a vector Table of Contents page at Page 1 from these bookmarks"
                    >
                      <BookOpen size={13} /> Insert TOC
                    </button>
                  </div>
                  {outlineNodes.length === 0 ? (
                    <div style={{ padding: 14, fontSize: 12, color: "var(--text-muted)", textAlign: "center" }}>
                      No bookmarks yet. Click <strong>Add Bookmark</strong> to build a Table of Contents.
                    </div>
                  ) : (
                    outlineNodes.map((node, i) => (
                      <div
                        key={`bm-${i}-${node.title}`}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 3,
                          padding: "2px 4px",
                        }}
                      >
                        <button
                          className="outline-item-btn"
                          style={{ flex: 1, minWidth: 0, padding: "5px 6px" }}
                          onClick={() => {
                            if (node.pageIndex !== null && pages[node.pageIndex]) {
                              scrollToPage(pages[node.pageIndex].id);
                            }
                          }}
                          onDoubleClick={() => renameBookmarkAt(i)}
                          title={`${node.title} (double-click to rename)`}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                            {node.title}
                          </span>
                          {node.pageIndex !== null && (
                            <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                              p.{node.pageIndex + 1}
                            </span>
                          )}
                        </button>
                        <button
                          className="mini-icon-btn"
                          style={{ width: 20, height: 20 }}
                          disabled={i === 0}
                          onClick={() => moveBookmarkAt(i, -1)}
                          title="Move Bookmark Up"
                        >
                          <ChevronUp size={11} />
                        </button>
                        <button
                          className="mini-icon-btn"
                          style={{ width: 20, height: 20 }}
                          disabled={i === outlineNodes.length - 1}
                          onClick={() => moveBookmarkAt(i, 1)}
                          title="Move Bookmark Down"
                        >
                          <ChevronDown size={11} />
                        </button>
                        <button
                          className="mini-icon-btn danger"
                          style={{ width: 20, height: 20 }}
                          onClick={() => deleteBookmarkAt(i)}
                          title="Delete Bookmark"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <>
                  <div className="pdf-sidebar-actions">
                    <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={insertBlankPage}>
                      <FilePlus2 size={13} /> Blank
                    </button>
                    <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={mergeAnotherPdf}>
                      <Files size={13} /> Merge
                    </button>
                    <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={() => setShowSplitModal(true)}>
                      <Scissors size={13} /> Split
                    </button>
                  </div>
                  <div
                    style={{
                      padding: "4px 10px 6px",
                      fontSize: 10.5,
                      color: "var(--text-muted)",
                      borderBottom: "1px solid var(--border)",
                      textAlign: "center",
                    }}
                  >
                    Tip: Drag &amp; drop PDFs onto window to merge
                  </div>
                  {selectedPageIds.size > 0 && (
                    <div className="batch-bar">
                      <span>{selectedPageIds.size} selected</span>
                      <div style={{ display: "flex", gap: 2 }}>
                        <button className="mini-icon-btn" title="Rotate selected 90°" onClick={() => rotateSelectedPages(90)}>
                          <RotateCw size={12} />
                        </button>
                        <button className="mini-icon-btn" title="Extract selected pages" onClick={extractSelectedPages}>
                          <Scissors size={12} />
                        </button>
                        <button className="mini-icon-btn danger" title="Delete selected pages" onClick={deleteSelectedPages}>
                          <Trash2 size={12} />
                        </button>
                        <button className="mini-icon-btn" title="Clear selection" onClick={() => setSelectedPageIds(new Set())}>
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="pdf-thumbs-list">
                    {pages.map((spec, idx) => {
                      const isMulti = selectedPageIds.has(spec.id);
                      return (
                        <div
                          key={spec.id}
                          draggable
                          onDragStart={() => {
                            dragIndexRef.current = idx;
                          }}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => {
                            const from = dragIndexRef.current;
                            if (from === null || from === idx) return;
                            pushHistory();
                            setPages((prev) => {
                              const next = [...prev];
                              const [moved] = next.splice(from, 1);
                              next.splice(idx, 0, moved);
                              return next;
                            });
                            dragIndexRef.current = null;
                          }}
                          className={`thumb-card ${isMulti ? "multi-selected" : spec.id === activePageId ? "active" : ""}`}
                          onClick={(e) => handleThumbClick(e, spec, idx)}
                        >
                          <div className="thumb-canvas-wrap">
                            <PageThumb spec={spec} pdfProxy={proxies.get(spec.sourceId) || null} />
                          </div>
                          <div className="thumb-footer">
                            <span style={{ fontWeight: 600 }}>{idx + 1}</span>
                            <div className="thumb-mini-actions" onClick={(e) => e.stopPropagation()}>
                              <button className="mini-icon-btn" title="Rotate Left" onClick={() => rotatePage(spec.id, -90)}>
                                <RotateCcw size={12} />
                              </button>
                              <button className="mini-icon-btn" title="Rotate Right" onClick={() => rotatePage(spec.id, 90)}>
                                <RotateCw size={12} />
                              </button>
                              <button className="mini-icon-btn" title="Duplicate Page" onClick={() => duplicatePage(spec.id)}>
                                <CopyPlus size={12} />
                              </button>
                              <button className="mini-icon-btn danger" title="Delete Page" onClick={() => deletePage(spec.id)}>
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </aside>
          )}

          <div ref={viewportRef} className="pdf-viewport">
            {formDesignerActive && (() => {
              const selectedField = customFormFields.find((f) => f.id === selectedFormFieldId) || null;
              const fieldTypes: CustomFormFieldType[] = [
                "text",
                "multiline",
                "checkbox",
                "dropdown",
                "date",
                "signature",
              ];
              return (
                <div
                  style={{
                    position: "sticky",
                    top: 8,
                    zIndex: 45,
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 12px",
                    marginBottom: 12,
                    borderRadius: 10,
                    border: "1px solid var(--accent)",
                    background: "var(--bg-surface)",
                    boxShadow: "var(--shadow-lg)",
                    maxWidth: "96%",
                    fontSize: 12,
                  }}
                >
                  <strong style={{ color: "var(--accent)", display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <FormInput size={14} /> Form Designer:
                  </strong>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {fieldTypes.map((ft) => (
                      <button
                        key={ft}
                        className={`icon-btn ${formPlaceType === ft ? "primary" : ""}`}
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => setFormPlaceType(ft)}
                      >
                        + {FORM_FIELD_TYPE_LABELS[ft]}
                      </button>
                    ))}
                  </div>
                  {selectedField && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <input
                        type="text"
                        value={selectedField.name}
                        onChange={(e) => {
                          setCustomFormFields((prev) =>
                            prev.map((f) =>
                              f.id === selectedField.id ? { ...f, name: e.target.value } : f
                            )
                          );
                          onMarkDirty(true);
                        }}
                        placeholder="Field name"
                        title="AcroForm field name"
                        style={{
                          height: 26,
                          width: 130,
                          borderRadius: 6,
                          border: "1px solid var(--border)",
                          background: "var(--bg-subtle)",
                          padding: "0 7px",
                          fontSize: 11.5,
                          userSelect: "text",
                        }}
                      />
                      {selectedField.fieldType === "dropdown" && (
                        <input
                          type="text"
                          value={(selectedField.options || []).join(", ")}
                          onChange={(e) => {
                            const opts = e.target.value.split(",").map((s) => s.trim());
                            setCustomFormFields((prev) =>
                              prev.map((f) =>
                                f.id === selectedField.id ? { ...f, options: opts } : f
                              )
                            );
                            onMarkDirty(true);
                          }}
                          placeholder="Options (comma-separated)"
                          title="Dropdown choices separated by commas"
                          style={{
                            height: 26,
                            width: 170,
                            borderRadius: 6,
                            border: "1px solid var(--border)",
                            background: "var(--bg-subtle)",
                            padding: "0 7px",
                            fontSize: 11.5,
                            userSelect: "text",
                          }}
                        />
                      )}
                    </div>
                  )}
                  <span style={{ color: "var(--text-muted)", fontSize: 11 }}>
                    Click any page to place ({customFormFields.length} field{customFormFields.length === 1 ? "" : "s"})
                  </span>
                  <button
                    className="icon-btn"
                    style={{ height: 26, fontSize: 11.5, marginLeft: "auto" }}
                    onClick={() => {
                      setFormDesignerActive(false);
                      setSelectedFormFieldId(null);
                    }}
                  >
                    Done
                  </button>
                </div>
              );
            })()}
            {passwordRequired ? (
              <div className="modal-card" style={{ marginTop: 60, width: 380 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Lock size={18} color="var(--accent)" />
                  <h3 style={{ fontSize: 15.5, fontWeight: 700 }}>Password-Protected PDF</h3>
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Enter the password to unlock and view <strong>{tab.title}</strong>.
                </div>
                <input
                  autoFocus
                  type="password"
                  placeholder="PDF password..."
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && passwordInput) setUnlockAttempt(passwordInput);
                  }}
                  style={{
                    height: 36,
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                    background: "var(--bg-subtle)",
                    padding: "0 10px",
                    outline: "none",
                    userSelect: "text",
                  }}
                />
                {passwordError && <div style={{ fontSize: 12, color: "#ef4444" }}>{passwordError}</div>}
                <button
                  className="icon-btn primary"
                  onClick={() => setUnlockAttempt(passwordInput)}
                  disabled={!passwordInput}
                >
                  Unlock PDF
                </button>
              </div>
            ) : twoPageView && pages.length > 1 ? (
              (() => {
                // Build book spreads: optional Page 1 alone as cover, then pairs [2,3], [4,5]...
                const spreads: Array<Array<{ spec: PageSpec; idx: number }>> = [];
                let cursor = 0;
                if (coverPageAlone) {
                  spreads.push([{ spec: pages[0], idx: 0 }]);
                  cursor = 1;
                }
                while (cursor < pages.length) {
                  const row: Array<{ spec: PageSpec; idx: number }> = [{ spec: pages[cursor], idx: cursor }];
                  if (cursor + 1 < pages.length) {
                    row.push({ spec: pages[cursor + 1], idx: cursor + 1 });
                  }
                  spreads.push(row);
                  cursor += 2;
                }
                return spreads.map((row, sIdx) => (
                  <div key={`spread-${sIdx}`} className="pdf-spread-row">
                    {row.map(({ spec, idx }) => (
                      <div key={spec.id} onPointerDown={() => handleActivatePage(spec.id)}>
                        <PdfPageCard
                          spec={spec}
                          index={idx}
                          totalPages={pages.length}
                          pdfProxy={proxies.get(spec.sourceId) || null}
                          scale={scale}
                          tool={tool}
                          style={style}
                          watermark={watermark}
                          pageNumbers={pageNumbers}
                          batesNumbers={batesNumbers}
                          formDesignerActive={formDesignerActive}
                          formPlaceType={formPlaceType}
                          customFormFields={customFormFieldsByPage.get(spec.id) || EMPTY_CUSTOM_FIELDS}
                          selectedFormFieldId={selectedFormFieldId}
                          onSelectFormField={setSelectedFormFieldId}
                          onPlaceFormField={handlePlaceFormField}
                          onUpdateFormField={handleUpdateFormField}
                          onDeleteFormField={handleDeleteFormField}
                          annotations={annotationsByPage.get(spec.id) || EMPTY_ANNOTATIONS}
                          selectedId={selectedId}
                          forceEditId={forceEditId}
                          pendingStampUrl={pendingStampUrl}
                          pendingStampMeta={pendingStampMeta}
                          snapEnabled={snapEnabled}
                          isSearchMatch={searchMatchSet.has(spec.id)}
                          ocrLines={ocrLayersByPage[spec.id]}
                          formValues={formValues}
                          onFormValueChange={handleFormValueChange}
                          onReportFormCount={handleReportFormCount}
                          onReportBaseSize={handleReportBaseSize}
                          onClickEditSpan={handleClickEditSpan}
                          onBeginTransform={pushHistory}
                          onSelect={setSelectedId}
                          onAdd={handleAddAnnotation}
                          onUpdate={handleUpdateAnnotation}
                          onDelete={handleDeleteAnnotation}
                          onSwitchTool={setTool}
                        />
                      </div>
                    ))}
                  </div>
                ));
              })()
            ) : (
              pages.map((spec, idx) => (
                <div key={spec.id} onPointerDown={() => handleActivatePage(spec.id)}>
                  <PdfPageCard
                    spec={spec}
                    index={idx}
                    totalPages={pages.length}
                    pdfProxy={proxies.get(spec.sourceId) || null}
                    scale={scale}
                    tool={tool}
                    style={style}
                    watermark={watermark}
                    pageNumbers={pageNumbers}
                    batesNumbers={batesNumbers}
                    formDesignerActive={formDesignerActive}
                    formPlaceType={formPlaceType}
                    customFormFields={customFormFieldsByPage.get(spec.id) || EMPTY_CUSTOM_FIELDS}
                    selectedFormFieldId={selectedFormFieldId}
                    onSelectFormField={setSelectedFormFieldId}
                    onPlaceFormField={handlePlaceFormField}
                    onUpdateFormField={handleUpdateFormField}
                    onDeleteFormField={handleDeleteFormField}
                    annotations={annotationsByPage.get(spec.id) || EMPTY_ANNOTATIONS}
                    selectedId={selectedId}
                    forceEditId={forceEditId}
                    pendingStampUrl={pendingStampUrl}
                    pendingStampMeta={pendingStampMeta}
                    snapEnabled={snapEnabled}
                    isSearchMatch={searchMatchSet.has(spec.id)}
                    ocrLines={ocrLayersByPage[spec.id]}
                    formValues={formValues}
                    onFormValueChange={handleFormValueChange}
                    onReportFormCount={handleReportFormCount}
                    onReportBaseSize={handleReportBaseSize}
                    onClickEditSpan={handleClickEditSpan}
                    onBeginTransform={pushHistory}
                    onSelect={setSelectedId}
                    onAdd={handleAddAnnotation}
                    onUpdate={handleUpdateAnnotation}
                    onDelete={handleDeleteAnnotation}
                    onSwitchTool={setTool}
                  />
                </div>
              ))
            )}
          </div>
        </div>

        {/* Uncluttered Floating Tool Pill */}
        <FloatingToolbar
          tool={tool}
          style={style}
          hasSelection={selectedId !== null}
          activeStampLabel={pendingStampMeta?.label || null}
          onSelectTool={(nextTool) => {
            setTool(nextTool);
            if (nextTool !== "imageStamp") setPendingStampMeta(null);
            if (nextTool === "text" && style.color === "#fde047") {
              setStyle((s) => ({ ...s, color: "#111827" }));
            }
          }}
          onChangeStyle={(patch) => setStyle((s) => ({ ...s, ...patch }))}
          onOpenSignature={() => setShowSignatureModal(true)}
          onOpenStamp={() => setShowStampModal(true)}
          onInsertImageStamp={handleInsertImageStamp}
          onDeleteSelected={() => selectedId && handleDeleteAnnotation(selectedId)}
        />

        {showStampModal && (
          <StampModal
            onClose={() => setShowStampModal(false)}
            onApply={(meta) => {
              setPendingStampMeta(meta);
              setPendingStampUrl(meta.dataUrl);
              setTool("imageStamp");
              setShowStampModal(false);
              onNotify(
                meta.keepToolActive
                  ? `Click items to stamp ${meta.label} (press Esc when done).`
                  : `Click anywhere on a page to place "${meta.label}" stamp.`
              );
            }}
          />
        )}

        <Suspense fallback={null}>
          {showSnippetsModal && (
            <SnippetsModal
              insertLabel="Place on Page"
              onInsertSnippet={(text) => {
                const targetPage = activePageId || pages[0]?.id;
                if (!targetPage) return;
                const lines = text.split(/\r?\n/);
                const id = "tx-" + Math.random().toString(36).slice(2, 9);
                handleAddAnnotation({
                  id,
                  pageId: targetPage,
                  kind: "text",
                  x: 0.1,
                  y: 0.16,
                  width: 0.72,
                  height: Math.min(0.45, Math.max(0.055, lines.length * 0.028 + 0.02)),
                  text,
                  color: "#111827",
                  backgroundColor: "transparent",
                  fontSize: Math.max(10, Math.min(13, style.fontSize || 11)),
                  fontFamily: style.fontFamily,
                  bold: false,
                  italic: false,
                  opacity: 1,
                });
                setSelectedId(id);
                setTool("select");
                onNotify("Placed snippet onto page — drag to reposition.");
              }}
              onNotify={onNotify}
              onClose={() => setShowSnippetsModal(false)}
            />
          )}
          {showSignatureModal && (
            <SignatureModal
              onClose={() => setShowSignatureModal(false)}
              onApply={(dataUrl, kind) => {
                if (kind === "initials") {
                  setPendingStampMeta({
                    dataUrl,
                    label: "Initials",
                    aspectRatio: 2.2,
                    widthFraction: 0.11,
                    keepToolActive: false,
                    category: "stamp",
                  });
                  setPendingStampUrl(dataUrl);
                  setTool("imageStamp");
                  onNotify("Click anywhere on a page to place your initials.");
                } else {
                  setPendingStampMeta(null);
                  setPendingStampUrl(dataUrl);
                  setTool("signature");
                  onNotify("Click anywhere on a page to place your signature.");
                }
                setShowSignatureModal(false);
              }}
            />
          )}

          {showGeometryModal && (
            <PdfPageGeometryModal
              docTitle={tab.title}
              pdfProxy={proxies.get(pages[activeIdx]?.sourceId || "main") || proxies.get("main") || null}
              pages={pages}
              activePageIdx={activeIdx}
              onBuildCurrentBytes={() =>
                buildEditedPdfBytes(
                  sources,
                  pages,
                  annotations,
                  formValues,
                  flattenFormsOnSave,
                  ocrLayersByPage,
                  watermark,
                  pageNumbers,
                  {
                    permanentRedaction: false,
                    batesNumbers,
                    customFormFields,
                    outlines: outlineNodes,
                    outlinesModified,
                  }
                )
              }
              onOpenResultPdf={onOpenNewPdfTab}
              onNotify={onNotify}
              onClose={() => setShowGeometryModal(false)}
            />
          )}

          {showCompressModal && (
            <CompressPdfModal
              currentBytes={tab.bytes}
              currentBytesLength={tab.bytes.length}
              busy={compressBusy}
              progressText={compressProgress}
              onClose={() => setShowCompressModal(false)}
              onCompress={handleCompressPdf}
            />
          )}

          {showSmartRedactModal && (
            <SmartRedactModal
              totalPages={pages.length}
              onScanPages={handleScanSmartRedact}
              onApplyMatches={handleApplySmartRedact}
              onClose={() => setShowSmartRedactModal(false)}
            />
          )}

          {showProtectModal && (
            <ProtectPdfModal
              busy={protectBusy}
              onClose={() => setShowProtectModal(false)}
              onProtect={handleProtectPdf}
            />
          )}

          {showWatermarkModal && (
            <WatermarkPageNumModal
              watermark={watermark}
              pageNumbers={pageNumbers}
              batesNumbers={batesNumbers}
              onClose={() => setShowWatermarkModal(false)}
              onApply={(wm, pn, bates) => {
                setWatermark(wm);
                setPageNumbers(pn);
                setBatesNumbers(bates);
                onMarkDirty(true);
                setShowWatermarkModal(false);
                onNotify("Updated watermark / page / Bates numbers (saved when you Save PDF).");
              }}
            />
          )}

          {showSplitModal && (
            <SplitPdfModal
              totalPages={pages.length}
              busy={splitBusy}
              outlines={outlineNodes}
              onClose={() => setShowSplitModal(false)}
              onSplit={handleSplitPdf}
              onSplitByBlank={handleSplitByBlankPages}
            />
          )}

          {showExportImagesModal && (
            <ExportImagesModal
              totalPages={pages.length}
              currentPageIndex={activeIdx}
              selectedCount={selectedPageIds.size}
              busy={exportImagesBusy}
              progressText={exportImagesProgress}
              onClose={() => setShowExportImagesModal(false)}
              onExport={handleExportImages}
            />
          )}

          {showDigitalSignModal && (
            <DigitalSignModal
              totalPages={pages.length}
              currentPageIndex={activeIdx}
              busy={digitalSignBusy}
              onClose={() => setShowDigitalSignModal(false)}
              onSign={handleDigitalSignPdf}
              onSignWithWindowsCert={handleDigitalSignWithWindowsCert}
              onNotify={onNotify}
            />
          )}

          {ocrModalData && (
            <OcrModal
              title={ocrModalData.title}
              text={ocrModalData.text}
              lineCount={ocrModalData.lineCount}
              pageCount={ocrModalData.pageCount}
              onClose={() => setOcrModalData(null)}
              onExportSearchablePdf={createSearchablePdfFromOcr}
            />
          )}

          {showPrintStudio && pages.length > 0 && (
            <PrintStudioModal
              docTitle={tab.title}
              sources={sources}
              proxies={proxies}
              pages={pages}
              activePageIdx={activeIdx}
              selectedPageIndices={pages
                .map((p, i) => (selectedPageIds.has(p.id) ? i : -1))
                .filter((i) => i >= 0)}
              annotations={annotations}
              formValues={formValues}
              watermark={watermark}
              pageNumbers={pageNumbers}
              onSaveAsNewPdfTab={onOpenNewPdfTab}
              onNotify={onNotify}
              onClose={() => setShowPrintStudio(false)}
            />
          )}
        </Suspense>
      </div>
    );
  }
);
