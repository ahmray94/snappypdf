import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronDown,
  ChevronUp,
  CopyPlus,
  FilePlus2,
  Files,
  Maximize2,
  Minimize2,
  PanelLeft,
  Redo2,
  RotateCcw,
  RotateCw,
  ScanText,
  Scissors,
  Search,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Annotation,
  DocumentTab,
  OcrLineResult,
  PageSpec,
  PdfFormField,
  PdfTextSpan,
  ToolStyle,
  ToolType,
} from "../types/document";
import { AnnotationLayer } from "./AnnotationLayer";
import { FloatingToolbar } from "./FloatingToolbar";
import { SignatureModal } from "./SignatureModal";
import { OcrModal } from "./OcrModal";
import { PdfFormOverlay, PdfTextOverlay } from "./PdfInteractiveOverlays";
import { buildEditedPdfBytes } from "../utils/pdfExport";
import {
  canvasToPngBytes,
  pickOpenFiles,
  pickSaveFile,
  runOcrOnPngBytes,
  writeFileBytes,
} from "../utils/tauriBridge";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface EditorHandle {
  save: (saveAs?: boolean) => Promise<void>;
  exportPdf: () => Promise<void>;
  print: () => void;
  toggleSearch?: () => void;
  toggleSidebar?: () => void;
}

interface PdfEditorProps {
  tab: DocumentTab;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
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

interface PdfPageCardProps {
  spec: PageSpec;
  index: number;
  pdfProxy: pdfjsLib.PDFDocumentProxy | null;
  scale: number;
  tool: ToolType;
  style: ToolStyle;
  annotations: Annotation[];
  selectedId: string | null;
  forceEditId: string | null;
  pendingStampUrl: string | null;
  isSearchMatch: boolean;
  ocrLines?: OcrLineResult[];
  formValues: Record<string, string | boolean>;
  onFormValueChange: (fieldName: string, value: string | boolean) => void;
  onReportFormCount: (pageId: string, count: number) => void;
  onReportBaseSize: (pageId: string, w: number, h: number) => void;
  onClickEditSpan: (pageId: string, span: PdfTextSpan) => void;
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
    pdfProxy,
    scale,
    tool,
    style,
    annotations,
    selectedId,
    forceEditId,
    pendingStampUrl,
    isSearchMatch,
    ocrLines,
    formValues,
    onFormValueChange,
    onReportFormCount,
    onReportBaseSize,
    onClickEditSpan,
    onSelect,
    onAdd,
    onUpdate,
    onDelete,
    onSwitchTool,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [dims, setDims] = useState<{ w: number; h: number }>({
      w: Math.round((spec.width || 612) * scale),
      h: Math.round((spec.height || 792) * scale),
    });
    const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);
    const [formFields, setFormFields] = useState<PdfFormField[]>([]);

    useEffect(() => {
      let cancelled = false;
      let renderTask: pdfjsLib.RenderTask | null = null;

      const render = async () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (spec.sourceId === "blank" || spec.sourcePageIndex < 0 || !pdfProxy) {
          const isSwapped = Math.abs(spec.rotation) % 180 === 90;
          const baseW = isSwapped ? spec.height || 792 : spec.width || 612;
          const baseH = isSwapped ? spec.width || 612 : spec.height || 792;
          onReportBaseSize(spec.id, baseW, baseH);
          const cssW = Math.round(baseW * scale);
          const cssH = Math.round(baseH * scale);
          setDims({ w: cssW, h: cssH });
          setTextSpans([]);
          setFormFields([]);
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
          onReportBaseSize(spec.id, baseVp.width, baseVp.height);

          const viewport = page.getViewport({ scale, rotation: rot });
          const cssW = Math.round(viewport.width);
          const cssH = Math.round(viewport.height);
          setDims({ w: cssW, h: cssH });

          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;

          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          renderTask = page.render({ canvasContext: ctx, viewport });
          await renderTask.promise;
          if (cancelled) return;

          // Extract selectable/editable text spans normalized to 0..1 using unit viewport
          const textContent = await page.getTextContent();
          if (cancelled) return;
          const rawSpans: PdfTextSpan[] = [];
          for (const item of textContent.items) {
            if (!("str" in item) || !item.str.trim()) continue;
            const tx = pdfjsLib.Util.transform(baseVp.transform, item.transform);
            const fontH = Math.max(6, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || item.height || 11);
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

          // Extract interactive AcroForm Widget annotations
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
                defaultValue: ann.fieldValue === "Yes" || ann.fieldValue === "On" || ann.fieldValue === true,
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
                ? (ann.options as Array<{ exportValue?: string; displayValue?: string }>).map((o) => ({
                    exportValue: String(o.exportValue ?? o.displayValue ?? ""),
                    displayValue: String(o.displayValue ?? o.exportValue ?? ""),
                  }))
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
          setFormFields(extractedFields);
          onReportFormCount(spec.id, extractedFields.length);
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
      pdfProxy,
      spec.id,
      spec.sourceId,
      spec.sourcePageIndex,
      spec.rotation,
      spec.width,
      spec.height,
      scale,
      onReportBaseSize,
      onReportFormCount,
    ]);

    // Merge PDF native text spans with any OCR-recognized lines so scanned pages become selectable & editable!
    const effectiveSpans: PdfTextSpan[] =
      textSpans.length > 0
        ? textSpans
        : (ocrLines || []).map((l) => ({
            text: l.text,
            x: l.x,
            y: l.y,
            width: l.width,
            height: l.height,
            fontSize: Math.max(9, Math.round((l.height * dims.h) / Math.max(scale, 0.2) * 0.78)),
          }));

    return (
      <div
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

        <PdfTextOverlay
          width={dims.w}
          height={dims.h}
          scale={scale}
          tool={tool}
          spans={effectiveSpans}
          onClickEditSpan={(sp) => onClickEditSpan(spec.id, sp)}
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
          onSelect={onSelect}
          onAdd={onAdd}
          onUpdate={onUpdate}
          onDelete={onDelete}
          onSwitchTool={onSwitchTool}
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

  useEffect(() => {
    let cancelled = false;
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
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
      } catch {
        // ignore
      }
    };
    draw();
    return () => {
      cancelled = true;
    };
  }, [pdfProxy, spec.sourceId, spec.sourcePageIndex, spec.rotation]);

  return <canvas ref={ref} style={{ display: "block" }} />;
});

export const PdfEditor = forwardRef<EditorHandle, PdfEditorProps>(
  ({ tab, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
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

    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    const [undoStack, setUndoStack] = useState<Array<{ pages: PageSpec[]; annotations: Annotation[] }>>([]);
    const [redoStack, setRedoStack] = useState<Array<{ pages: PageSpec[]; annotations: Annotation[] }>>([]);

    // Fillable Forms state
    const [formValues, setFormValues] = useState<Record<string, string | boolean>>({});
    const [formCountsByPage, setFormCountsByPage] = useState<Record<string, number>>({});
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
    const [tool, setTool] = useState<ToolType>("select");
    const [style, setStyle] = useState<ToolStyle>(DEFAULT_STYLE);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [forceEditId, setForceEditId] = useState<string | null>(null);
    const [showSidebar, setShowSidebar] = useState(false);
    const [showSignatureModal, setShowSignatureModal] = useState(false);
    const [pendingStampUrl, setPendingStampUrl] = useState<string | null>(null);

    // Search state
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchMatches, setSearchMatches] = useState<string[]>([]);
    const [searchIdx, setSearchIdx] = useState(0);

    const dragIndexRef = useRef<number | null>(null);
    const viewportRef = useRef<HTMLDivElement>(null);
    const pageBaseSizesRef = useRef<Map<string, { w: number; h: number }>>(new Map());

    const totalFormFields = Object.values(formCountsByPage).reduce((a, b) => a + b, 0);

    // Initial PDF load
    useEffect(() => {
      let alive = true;
      const load = async () => {
        try {
          const loadingTask = pdfjsLib.getDocument({ data: tab.bytes.slice() });
          const proxy = await loadingTask.promise;
          if (!alive) return;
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
          setPages(specs);
          setActivePageId(specs[0]?.id || null);
        } catch (err) {
          onNotify(`Could not render PDF: ${String(err)}`);
        }
      };
      load();
      return () => {
        alive = false;
      };
    }, [tab.id]);

    // Ctrl + Mouse Wheel smooth zoom
    useEffect(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.12 : -0.12;
        setScale((s) => Math.max(0.4, Math.min(3.5, Number((s + delta).toFixed(2)))));
      };
      vp.addEventListener("wheel", onWheel, { passive: false });
      return () => vp.removeEventListener("wheel", onWheel);
    }, []);

    const fitWidth = useCallback(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const targetId = activePageId || pages[0]?.id;
      const base = (targetId && pageBaseSizesRef.current.get(targetId)) || { w: 612, h: 792 };
      const availW = Math.max(320, vp.clientWidth - 72);
      setScale(Math.max(0.4, Math.min(3, Number((availW / base.w).toFixed(2)))));
    }, [activePageId, pages]);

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

    const handleReportFormCount = useCallback((pageId: string, count: number) => {
      setFormCountsByPage((prev) => (prev[pageId] === count ? prev : { ...prev, [pageId]: count }));
    }, []);

    const handleFormValueChange = useCallback(
      (fieldName: string, value: string | boolean) => {
        setFormValues((prev) => ({ ...prev, [fieldName]: value }));
        onMarkDirty(true);
      },
      [onMarkDirty]
    );

    const pushHistory = useCallback(() => {
      setUndoStack((prev) => [...prev.slice(-39), { pages, annotations }]);
      setRedoStack([]);
      onMarkDirty(true);
    }, [pages, annotations, onMarkDirty]);

    const handleUndo = useCallback(() => {
      setUndoStack((prev) => {
        if (prev.length === 0) return prev;
        const last = prev[prev.length - 1];
        setRedoStack((r) => [...r, { pages, annotations }]);
        setPages(last.pages);
        setAnnotations(last.annotations);
        setSelectedId(null);
        return prev.slice(0, -1);
      });
    }, [pages, annotations]);

    const handleRedo = useCallback(() => {
      setRedoStack((prev) => {
        if (prev.length === 0) return prev;
        const next = prev[prev.length - 1];
        setUndoStack((u) => [...u, { pages, annotations }]);
        setPages(next.pages);
        setAnnotations(next.annotations);
        setSelectedId(null);
        return prev.slice(0, -1);
      });
    }, [pages, annotations]);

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
          const pngBytes = await canvasToPngBytes(canvas);
          const res = await runOcrOnPngBytes(pngBytes);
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
          ocrLayersByPage
        );
        const base = tab.title.replace(/\.pdf$/i, "");
        onOpenNewPdfTab(`${base}_searchable.pdf`, bytes);
        setOcrModalData(null);
        onNotify("Created searchable PDF with embedded OCR text layer!");
      } catch (err) {
        onNotify(`Could not create searchable PDF: ${String(err)}`);
      }
    };

    // Keyboard shortcuts within PDF Editor
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (e.key === "Delete" || e.key === "Backspace") {
          if (selectedId) {
            e.preventDefault();
            handleDeleteAnnotation(selectedId);
          }
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === "v") setTool("select");
        else if (k === "h") setTool("hand");
        else if (k === "p") setTool("pen");
        else if (k === "m") setTool("highlighter");
        else if (k === "t") setTool("text");
        else if (k === "e") setTool("whiteout");
        else if (k === "r") setTool("redact");
        else if (k === "x") setTool("eraser");
        else if (k === "escape") {
          setTool("select");
          setSelectedId(null);
          setShowSearch(false);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [selectedId, handleUndo, handleRedo, handleDeleteAnnotation]);

    // Search text across all PDF pages (including OCR layers & added text boxes!)
    const runSearch = useCallback(
      async (q: string) => {
        setSearchQuery(q);
        const trimmed = q.trim().toLowerCase();
        if (!trimmed) {
          setSearchMatches([]);
          setSearchIdx(0);
          return;
        }
        const matchedIds: string[] = [];
        for (const spec of pages) {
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
            const page = await proxy.getPage(spec.sourcePageIndex + 1);
            const txtContent = await page.getTextContent();
            const fullText = txtContent.items
              .map((it) => ("str" in it ? it.str : ""))
              .join(" ")
              .toLowerCase();
            if (fullText.includes(trimmed)) {
              matchedIds.push(spec.id);
            }
          } catch {
            // skip
          }
        }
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
        ocrLayersByPage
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

    const mergeAnotherPdf = async () => {
      const picked = await pickOpenFiles(true, "pdf");
      if (picked.length === 0) return;
      pushHistory();
      const nextSources = new Map(sources);
      const nextProxies = new Map(proxies);
      const addedPages: PageSpec[] = [];

      for (const file of picked) {
        const srcId = `merge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        nextSources.set(srcId, file.bytes);
        const proxy = await pdfjsLib.getDocument({ data: file.bytes.slice() }).promise;
        nextProxies.set(srcId, proxy);
        for (let i = 0; i < proxy.numPages; i++) {
          addedPages.push({
            id: `p-${srcId}-${i}`,
            sourceId: srcId,
            sourcePageIndex: i,
            rotation: 0,
          });
        }
      }
      setSources(nextSources);
      setProxies(nextProxies);
      setPages((prev) => [...prev, ...addedPages]);
      onNotify(`Merged ${addedPages.length} page(s) into document.`);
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
          const bytes = await buildEditedPdfBytes(
            sources,
            pages,
            annotations,
            formValues,
            flattenFormsOnSave,
            ocrLayersByPage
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
          onNotify(`Saved ${newTitle}`);
        } catch (err) {
          onNotify(`Save failed: ${String(err)}`);
        }
      },
      [sources, pages, annotations, formValues, flattenFormsOnSave, ocrLayersByPage, tab.path, tab.title, onUpdateTabMeta, onNotify]
    );

    useImperativeHandle(
      ref,
      () => ({
        save: saveDocument,
        exportPdf: () => saveDocument(true),
        print: () => window.print(),
        toggleSearch: () => setShowSearch((s) => !s),
        toggleSidebar: () => setShowSidebar((s) => !s),
      }),
      [saveDocument]
    );

    const scrollToPage = (pageId: string) => {
      setActivePageId(pageId);
      document.getElementById(`pdf-page-${pageId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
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

    return (
      <div className="editor-shell">
        {/* Compact, calm subbar */}
        <div className="editor-subbar">
          <div className="subbar-group">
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
            {pages.length > 1 && (
              <button
                className="icon-btn"
                disabled={ocrBusy}
                style={{ fontSize: 11.5 }}
                onClick={() => runOcr(true)}
                title="Run offline Windows OCR on all pages"
              >
                OCR All
              </button>
            )}
            {totalFormFields > 0 && (
              <>
                <div className="divider-v" />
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
              {activeIdx + 1} / {pages.length}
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
                <span>Pages</span>
                <span style={{ fontWeight: 400, color: "var(--text-muted)", fontSize: 11 }}>Ctrl+Click multi</span>
              </div>
              <div className="pdf-sidebar-actions">
                <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={insertBlankPage}>
                  <FilePlus2 size={13} /> Blank
                </button>
                <button className="icon-btn" style={{ height: 26, fontSize: 11.5 }} onClick={mergeAnotherPdf}>
                  <Files size={13} /> Merge
                </button>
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
            </aside>
          )}

          <div ref={viewportRef} className="pdf-viewport">
            {pages.map((spec, idx) => (
              <div key={spec.id} onMouseEnter={() => setActivePageId(spec.id)}>
                <PdfPageCard
                  spec={spec}
                  index={idx}
                  pdfProxy={proxies.get(spec.sourceId) || null}
                  scale={scale}
                  tool={tool}
                  style={style}
                  annotations={annotations.filter((a) => a.pageId === spec.id)}
                  selectedId={selectedId}
                  forceEditId={forceEditId}
                  pendingStampUrl={pendingStampUrl}
                  isSearchMatch={searchMatches.includes(spec.id)}
                  ocrLines={ocrLayersByPage[spec.id]}
                  formValues={formValues}
                  onFormValueChange={handleFormValueChange}
                  onReportFormCount={handleReportFormCount}
                  onReportBaseSize={handleReportBaseSize}
                  onClickEditSpan={handleClickEditSpan}
                  onSelect={setSelectedId}
                  onAdd={handleAddAnnotation}
                  onUpdate={handleUpdateAnnotation}
                  onDelete={handleDeleteAnnotation}
                  onSwitchTool={setTool}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Uncluttered Floating Tool Pill */}
        <FloatingToolbar
          tool={tool}
          style={style}
          hasSelection={selectedId !== null}
          onSelectTool={(nextTool) => {
            setTool(nextTool);
            if (nextTool === "text" && style.color === "#fde047") {
              setStyle((s) => ({ ...s, color: "#111827" }));
            }
          }}
          onChangeStyle={(patch) => setStyle((s) => ({ ...s, ...patch }))}
          onOpenSignature={() => setShowSignatureModal(true)}
          onInsertImageStamp={handleInsertImageStamp}
          onDeleteSelected={() => selectedId && handleDeleteAnnotation(selectedId)}
        />

        {showSignatureModal && (
          <SignatureModal
            onClose={() => setShowSignatureModal(false)}
            onApply={(dataUrl) => {
              setPendingStampUrl(dataUrl);
              setTool("signature");
              setShowSignatureModal(false);
              onNotify("Click anywhere on a page to place your signature.");
            }}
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
      </div>
    );
  }
);
