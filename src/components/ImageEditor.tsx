import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  Check,
  CheckSquare,
  Clock,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  Magnet,
  Redo2,
  RotateCw,
  ScanText,
  SlidersHorizontal,
  SquareX,
  Stamp,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Annotation, DocumentTab, OcrLineResult, StampPlacementMeta, ToolStyle, ToolType } from "../types/document";
import { AnnotationLayer } from "./AnnotationLayer";
import { FloatingToolbar } from "./FloatingToolbar";
import { SignatureModal } from "./SignatureModal";
import {
  StampModal,
  createCheckBoxStampMeta,
  createInProgressStampMeta,
  createXBoxStampMeta,
} from "./StampModal";
import { OcrModal } from "./OcrModal";
import { EditorHandle } from "../types/editor";
import { canvasesWithOcrToSearchablePdfBytes, imageCanvasToPdfBytes } from "../utils/pdfExport";
import {
  canvasToPngBytes,
  getExtension,
  pickOpenFiles,
  pickSaveFile,
  runOcrOnPngBytes,
  writeFileBytes,
} from "../utils/tauriBridge";
import {
  cloneAnnotationWithOffset,
  loadSnapEnabled,
  nudgeAnnotation,
  saveSnapEnabled,
} from "../utils/snapGuides";

interface ImageEditorProps {
  tab: DocumentTab;
  isFocused?: boolean;
  onMarkDirty: (dirty: boolean) => void;
  onUpdateTabMeta: (patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_STYLE: ToolStyle = {
  color: "#e11d48",
  fillColor: "transparent",
  strokeWidth: 3,
  opacity: 1,
  fontSize: 20,
  fontFamily: "Helvetica",
  bold: true,
  italic: false,
  textBg: "transparent",
};

export const ImageEditor = forwardRef<EditorHandle, ImageEditorProps>(
  ({ tab, isFocused = true, onMarkDirty, onUpdateTabMeta, onOpenNewPdfTab, onNotify }, ref) => {
    const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
    const [rotation, setRotation] = useState(0);
    const [flipH, setFlipH] = useState(false);
    const [flipV, setFlipV] = useState(false);
    const [brightness, setBrightness] = useState(100);
    const [contrast, setContrast] = useState(100);
    const [grayscale, setGrayscale] = useState(false);
    const [showAdjust, setShowAdjust] = useState(false);
    const [scale, setScale] = useState(1);

    const [cropMode, setCropMode] = useState(false);
    const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
    const cropDragRef = useRef<{ sx: number; sy: number } | null>(null);

    const [tool, setTool] = useState<ToolType>("select");
    const [style, setStyle] = useState<ToolStyle>(DEFAULT_STYLE);
    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    const [undoStack, setUndoStack] = useState<Annotation[][]>([]);
    const [redoStack, setRedoStack] = useState<Annotation[][]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [showSignatureModal, setShowSignatureModal] = useState(false);
    const [showStampModal, setShowStampModal] = useState(false);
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
          : `Click on the image to place "${meta.label}" stamp.`
      );
    };
    const [ocrBusy, setOcrBusy] = useState(false);
    const [ocrLines, setOcrLines] = useState<OcrLineResult[]>([]);
    const [ocrModalText, setOcrModalText] = useState<string | null>(null);

    const baseCanvasRef = useRef<HTMLCanvasElement>(null);
    const viewportRef = useRef<HTMLDivElement>(null);

    const handleUndo = useCallback(() => {
      if (undoStack.length === 0) return;
      const last = undoStack[undoStack.length - 1];
      setUndoStack((prev) => prev.slice(0, -1));
      setRedoStack((r) => [...r, annotations]);
      setAnnotations(last);
      setSelectedId(null);
      onMarkDirty(true);
    }, [undoStack, annotations, onMarkDirty]);

    const handleRedo = useCallback(() => {
      if (redoStack.length === 0) return;
      const next = redoStack[redoStack.length - 1];
      setRedoStack((prev) => prev.slice(0, -1));
      setUndoStack((u) => [...u, annotations]);
      setAnnotations(next);
      setSelectedId(null);
      onMarkDirty(true);
    }, [redoStack, annotations, onMarkDirty]);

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
          setScale((s) => Math.min(4, Number((s + 0.15).toFixed(2))));
          return;
        }
        if (ctrl && e.key === "-") {
          e.preventDefault();
          setScale((s) => Math.max(0.15, Number((s - 0.15).toFixed(2))));
          return;
        }
        if (ctrl && e.key === "0") {
          e.preventDefault();
          setScale(1);
          return;
        }
        if (ctrl && k === "d" && selectedId) {
          e.preventDefault();
          const orig = annotations.find((a) => a.id === selectedId);
          if (orig) {
            const cloneId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
            setUndoStack((u) => [...u.slice(-30), annotations]);
            setRedoStack([]);
            onMarkDirty(true);
            setAnnotations((prev) => [...prev, cloneAnnotationWithOffset(orig, cloneId, 0.025, 0.025)]);
            setSelectedId(cloneId);
          }
          return;
        }
        if (ctrl && k === "c" && selectedId) {
          const orig = annotations.find((a) => a.id === selectedId);
          if (orig) {
            e.preventDefault();
            clipboardAnnRef.current = orig;
            onNotify("Copied annotation (Ctrl+V to paste)");
          }
          return;
        }
        if (ctrl && k === "v" && clipboardAnnRef.current) {
          const orig = clipboardAnnRef.current;
          e.preventDefault();
          const cloneId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
          setUndoStack((u) => [...u.slice(-30), annotations]);
          setRedoStack([]);
          onMarkDirty(true);
          setAnnotations((prev) => [...prev, cloneAnnotationWithOffset(orig, cloneId, 0.02, 0.02)]);
          setSelectedId(cloneId);
          return;
        }
        if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
          e.preventDefault();
          setUndoStack((u) => [...u.slice(-30), annotations]);
          setRedoStack([]);
          onMarkDirty(true);
          setAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
          setSelectedId(null);
          return;
        }
        if (selectedId && !ctrl && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
          const targetAnn = annotations.find((a) => a.id === selectedId);
          if (targetAnn) {
            e.preventDefault();
            const step = e.shiftKey ? 0.015 : 0.0025;
            const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
            const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
            setUndoStack((u) => [...u.slice(-30), annotations]);
            setRedoStack([]);
            onMarkDirty(true);
            setAnnotations((prev) =>
              prev.map((a) => (a.id === selectedId ? nudgeAnnotation(a, dx, dy) : a))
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
        else if (k === "x") setTool("eraser");
        else if (k === "escape") {
          setTool("select");
          setPendingStampMeta(null);
          setSelectedId(null);
          setCropMode(false);
          setCropRect(null);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [isFocused, selectedId, annotations, handleUndo, handleRedo, onMarkDirty, onNotify]);

    useEffect(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.12 : -0.12;
        setScale((s) => Math.max(0.15, Math.min(4, Number((s + delta).toFixed(2)))));
      };
      vp.addEventListener("wheel", onWheel, { passive: false });
      return () => vp.removeEventListener("wheel", onWheel);
    }, []);

    // Load image bytes (always revokes Blob URL on load, error, or unmount)
    useEffect(() => {
      let alive = true;
      let revoked = false;
      const ext = getExtension(tab.title);
      const mime =
        ext === "png"
          ? "image/png"
          : ext === "webp"
          ? "image/webp"
          : ext === "gif"
          ? "image/gif"
          : ext === "bmp"
          ? "image/bmp"
          : "image/jpeg";
      const blob = new Blob([tab.bytes as unknown as BlobPart], { type: mime });
      const url = URL.createObjectURL(blob);
      const safeRevoke = () => {
        if (!revoked) {
          revoked = true;
          URL.revokeObjectURL(url);
        }
      };
      const img = new Image();
      img.onload = () => {
        safeRevoke();
        if (!alive) return;
        setImgEl(img);
        // Auto-fit nicely on screen
        const fitScale = Math.min(1, 860 / Math.max(img.naturalWidth, 1), 620 / Math.max(img.naturalHeight, 1));
        setScale(Number(Math.max(0.2, fitScale).toFixed(2)));
      };
      img.onerror = () => {
        safeRevoke();
      };
      img.src = url;
      return () => {
        alive = false;
        safeRevoke();
      };
    }, [tab.bytes]);

    const isSwapped = rotation % 180 !== 0;
    const natW = imgEl ? (isSwapped ? imgEl.naturalHeight : imgEl.naturalWidth) : 800;
    const natH = imgEl ? (isSwapped ? imgEl.naturalWidth : imgEl.naturalHeight) : 600;
    const dispW = Math.max(1, Math.round(natW * scale));
    const dispH = Math.max(1, Math.round(natH * scale));

    // Render base image canvas whenever transforms or filters change
    const renderBaseToCanvas = useCallback(
      (canvas: HTMLCanvasElement, targetW: number, targetH: number) => {
        if (!imgEl) return;
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d")!;
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.save();
        ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) ${grayscale ? "grayscale(100%)" : ""}`;
        ctx.translate(targetW / 2, targetH / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
        const drawW = isSwapped ? targetH : targetW;
        const drawH = isSwapped ? targetW : targetH;
        ctx.drawImage(imgEl, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      },
      [imgEl, rotation, flipH, flipV, brightness, contrast, grayscale, isSwapped]
    );

    useEffect(() => {
      if (baseCanvasRef.current && imgEl) {
        renderBaseToCanvas(baseCanvasRef.current, dispW, dispH);
      }
    }, [renderBaseToCanvas, dispW, dispH, imgEl]);

    // Bake image + all annotations into a full-resolution canvas for saving or PDF export
    const renderFlattenedCanvas = useCallback(async (): Promise<HTMLCanvasElement> => {
      const out = document.createElement("canvas");
      renderBaseToCanvas(out, natW, natH);
      const ctx = out.getContext("2d")!;

      for (const ann of annotations) {
        ctx.save();
        ctx.globalAlpha = ann.kind === "highlighter" ? 0.35 : ann.opacity;
        if (ann.kind === "pen" || ann.kind === "highlighter") {
          if (ann.points.length < 2) {
            ctx.restore();
            continue;
          }
          ctx.strokeStyle = ann.color;
          ctx.lineWidth = ann.strokeWidth * (natW / Math.max(dispW, 1));
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.beginPath();
          ctx.moveTo(ann.points[0].x * natW, ann.points[0].y * natH);
          for (let i = 1; i < ann.points.length; i++) {
            ctx.lineTo(ann.points[i].x * natW, ann.points[i].y * natH);
          }
          ctx.stroke();
        } else if (ann.kind === "rect" || ann.kind === "whiteout" || ann.kind === "redact") {
          const rx = ann.x * natW;
          const ry = ann.y * natH;
          const rw = ann.width * natW;
          const rh = ann.height * natH;
          if (ann.kind === "whiteout" || ann.kind === "redact") {
            ctx.fillStyle = ann.kind === "whiteout" ? "#ffffff" : "#000000";
            ctx.fillRect(rx, ry, rw, rh);
          } else {
            if (ann.fillColor !== "transparent") {
              ctx.save();
              ctx.globalAlpha = 0.25;
              ctx.fillStyle = ann.fillColor;
              ctx.fillRect(rx, ry, rw, rh);
              ctx.restore();
            }
            ctx.strokeStyle = ann.color;
            ctx.lineWidth = ann.strokeWidth * (natW / Math.max(dispW, 1));
            ctx.strokeRect(rx, ry, rw, rh);
          }
        } else if (ann.kind === "ellipse") {
          ctx.beginPath();
          ctx.ellipse(
            (ann.x + ann.width / 2) * natW,
            (ann.y + ann.height / 2) * natH,
            Math.abs(ann.width * natW) / 2,
            Math.abs(ann.height * natH) / 2,
            0,
            0,
            Math.PI * 2
          );
          if (ann.fillColor !== "transparent") {
            ctx.save();
            ctx.globalAlpha = 0.25;
            ctx.fillStyle = ann.fillColor;
            ctx.fill();
            ctx.restore();
          }
          ctx.strokeStyle = ann.color;
          ctx.lineWidth = ann.strokeWidth * (natW / Math.max(dispW, 1));
          ctx.stroke();
        } else if (ann.kind === "line" || ann.kind === "arrow") {
          const sx = ann.x * natW;
          const sy = ann.y * natH;
          const ex = (ann.x + ann.width) * natW;
          const ey = (ann.y + ann.height) * natH;
          const sw = ann.strokeWidth * (natW / Math.max(dispW, 1));
          ctx.strokeStyle = ann.color;
          ctx.lineWidth = sw;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          if (ann.kind === "arrow") {
            const angle = Math.atan2(ey - sy, ex - sx);
            const headLen = Math.max(12, sw * 4);
            ctx.beginPath();
            ctx.moveTo(ex + Math.cos(angle + Math.PI * 0.82) * headLen, ey + Math.sin(angle + Math.PI * 0.82) * headLen);
            ctx.lineTo(ex, ey);
            ctx.lineTo(ex + Math.cos(angle - Math.PI * 0.82) * headLen, ey + Math.sin(angle - Math.PI * 0.82) * headLen);
            ctx.stroke();
          }
        } else if (ann.kind === "text") {
          const ratio = natW / Math.max(dispW, 1);
          const fontPx = ann.fontSize * scale * ratio;
          const x = ann.x * natW;
          const y = ann.y * natH;
          if (ann.backgroundColor !== "transparent") {
            ctx.fillStyle = ann.backgroundColor;
            ctx.fillRect(x, y, ann.width * natW, ann.height * natH);
          }
          ctx.fillStyle = ann.color;
          ctx.font = `${ann.italic ? "italic " : ""}${ann.bold ? "700 " : ""}${fontPx}px ${
            ann.fontFamily === "Times" ? "Georgia, serif" : ann.fontFamily === "Courier" ? "monospace" : "sans-serif"
          }`;
          ctx.textBaseline = "top";
          ann.text.split("\n").forEach((line, idx) => {
            ctx.fillText(line, x + 4, y + 4 + idx * fontPx * 1.25);
          });
        } else if (ann.kind === "signature" || ann.kind === "imageStamp") {
          await new Promise<void>((resolve) => {
            const stamp = new Image();
            stamp.onload = () => {
              ctx.drawImage(stamp, ann.x * natW, ann.y * natH, ann.width * natW, ann.height * natH);
              resolve();
            };
            stamp.onerror = () => resolve();
            stamp.src = ann.dataUrl;
          });
        }
        ctx.restore();
      }

      return out;
    }, [renderBaseToCanvas, natW, natH, dispW, scale, annotations]);

    const applyCrop = async () => {
      if (!cropRect || cropRect.w < 0.03 || cropRect.h < 0.03) {
        setCropMode(false);
        setCropRect(null);
        return;
      }
      const full = await renderFlattenedCanvas();
      let cropped: HTMLCanvasElement | null = null;
      try {
        const sx = Math.round(cropRect.x * full.width);
        const sy = Math.round(cropRect.y * full.height);
        const sw = Math.max(10, Math.round(cropRect.w * full.width));
        const sh = Math.max(10, Math.round(cropRect.h * full.height));
        cropped = document.createElement("canvas");
        cropped.width = sw;
        cropped.height = sh;
        cropped.getContext("2d")!.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);

        const blob = await new Promise<Blob | null>((res) => cropped!.toBlob(res, "image/png"));
        if (blob) {
          const buf = new Uint8Array(await blob.arrayBuffer());
          setRotation(0);
          setFlipH(false);
          setFlipV(false);
          setBrightness(100);
          setContrast(100);
          setGrayscale(false);
          setAnnotations([]);
          onUpdateTabMeta({ bytes: buf, dirty: true });
        }
      } finally {
        full.width = 0;
        full.height = 0;
        if (cropped) {
          cropped.width = 0;
          cropped.height = 0;
        }
      }
      setCropMode(false);
      setCropRect(null);
      onNotify("Image cropped.");
    };

    const pushHistory = () => {
      setUndoStack((prev) => [...prev.slice(-30), annotations]);
      setRedoStack([]);
      onMarkDirty(true);
    };

    const handleSave = useCallback(
      async (saveAs = false) => {
        let canvas: HTMLCanvasElement | null = null;
        try {
          canvas = await renderFlattenedCanvas();
          let targetPath = saveAs ? null : tab.path;
          if (!targetPath) {
            targetPath = await pickSaveFile(tab.title, ["png", "jpg", "jpeg", "webp"], "Image File");
            if (!targetPath) return;
          }
          const ext = getExtension(targetPath);
          const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
          const blob = await new Promise<Blob | null>((res) => canvas!.toBlob(res, mime, 0.94));
          if (!blob) return;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          await writeFileBytes(targetPath, bytes);
          const newTitle = targetPath.split(/[/\\]/).pop() || tab.title;
          onUpdateTabMeta({ path: targetPath, title: newTitle, dirty: false });
          onNotify(`Saved ${newTitle}`);
        } catch (err) {
          onNotify(`Save failed: ${String(err)}`);
        } finally {
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      },
      [renderFlattenedCanvas, tab.path, tab.title, onUpdateTabMeta, onNotify]
    );

    const handleExportPdf = useCallback(async () => {
      let canvas: HTMLCanvasElement | null = null;
      try {
        canvas = await renderFlattenedCanvas();
        const pdfBytes =
          ocrLines.length > 0
            ? await canvasesWithOcrToSearchablePdfBytes([{ canvas, ocrLines }])
            : await imageCanvasToPdfBytes(canvas);
        const base = tab.title.replace(/\.[^.]+$/, "");
        onOpenNewPdfTab(`${base}.pdf`, pdfBytes);
        onNotify(ocrLines.length > 0 ? "Converted image to searchable PDF!" : "Converted image to PDF in a new tab!");
      } catch (err) {
        onNotify(`PDF export failed: ${String(err)}`);
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    }, [renderFlattenedCanvas, ocrLines, tab.title, onOpenNewPdfTab, onNotify]);

    const runOcr = async () => {
      if (ocrBusy) return;
      setOcrBusy(true);
      let canvas: HTMLCanvasElement | null = null;
      try {
        canvas = await renderFlattenedCanvas();
        const pngBytes = await canvasToPngBytes(canvas);
        const res = await runOcrOnPngBytes(pngBytes);
        setOcrLines(res.lines);
        setOcrModalText(res.text);
      } catch (err) {
        onNotify(`OCR failed: ${String(err)}`);
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        setOcrBusy(false);
      }
    };

    const getSessionDraft = useCallback(async () => {
      let canvas: HTMLCanvasElement | null = null;
      try {
        if (!imgEl) return { bytes: tab.bytes };
        canvas = await renderFlattenedCanvas();
        const bytes = await canvasToPngBytes(canvas);
        return { bytes };
      } catch {
        return { bytes: tab.bytes };
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    }, [imgEl, renderFlattenedCanvas, tab.bytes]);

    useImperativeHandle(
      ref,
      () => ({
        save: handleSave,
        exportPdf: handleExportPdf,
        print: () => window.print(),
        getSessionDraft,
      }),
      [handleSave, handleExportPdf, getSessionDraft]
    );

    const handleInsertImageStamp = async () => {
      const picked = await pickOpenFiles(false, "image");
      if (!picked[0]) return;
      const blob = new Blob([picked[0].bytes as unknown as BlobPart]);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setPendingStampUrl(reader.result);
          setTool("imageStamp");
          onNotify("Click on the image to place stamp.");
        }
      };
      reader.readAsDataURL(blob);
    };

    return (
      <div className="editor-shell">
        <div className="editor-subbar">
          <div className="subbar-group">
            <button
              className="icon-btn"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Undo (Ctrl+Z)"
            >
              <Undo2 size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
            >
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
              title="Stamp 'IN PROGRESS' on image"
              style={{ color: "#d97706", fontSize: 11.5, fontWeight: 600 }}
            >
              <Clock size={14} /> In Progress
            </button>
            <button
              className="icon-btn"
              onClick={() => setShowStampModal(true)}
              title="All Quick Stamps"
            >
              <Stamp size={14} />
            </button>
            <button
              className={`icon-btn ${snapEnabled ? "active" : ""}`}
              onClick={toggleSnap}
              title={
                snapEnabled
                  ? "Smart Layout Snap is ON — snaps stamps & text to layout & other marks (hold Alt to bypass)"
                  : "Smart Layout Snap is OFF — click to enable snapping"
              }
              style={{ fontSize: 11.5 }}
            >
              <Magnet size={14} /> Snap
            </button>
            <div className="divider-v" />
            <button
              className="icon-btn"
              onClick={() => {
                setRotation((r) => (r + 90) % 360);
                onMarkDirty(true);
              }}
              title="Rotate 90°"
            >
              <RotateCw size={15} /> Rotate
            </button>
            <button
              className="icon-btn"
              onClick={() => {
                setFlipH((f) => !f);
                onMarkDirty(true);
              }}
              title="Flip Horizontal"
            >
              <FlipHorizontal2 size={15} />
            </button>
            <button
              className="icon-btn"
              onClick={() => {
                setFlipV((f) => !f);
                onMarkDirty(true);
              }}
              title="Flip Vertical"
            >
              <FlipVertical2 size={15} />
            </button>
            <button
              className={`icon-btn ${cropMode ? "active" : ""}`}
              onClick={() => {
                setCropMode((c) => !c);
                setCropRect(null);
              }}
              title="Crop Image"
            >
              <Crop size={15} /> Crop
            </button>
            {cropMode && cropRect && (
              <>
                <button className="icon-btn primary" style={{ height: 26 }} onClick={applyCrop}>
                  <Check size={14} /> Apply Crop
                </button>
                <button
                  className="icon-btn"
                  style={{ height: 26 }}
                  onClick={() => {
                    setCropMode(false);
                    setCropRect(null);
                  }}
                >
                  <X size={14} />
                </button>
              </>
            )}
            <button
              className={`icon-btn ${showAdjust ? "active" : ""}`}
              onClick={() => setShowAdjust((s) => !s)}
              title="Quick Adjustments"
            >
              <SlidersHorizontal size={15} /> Adjust
            </button>
            <button
              className={`icon-btn ${ocrBusy ? "active" : ""}`}
              disabled={ocrBusy}
              onClick={runOcr}
              title="Extract text from image using offline Windows OCR"
            >
              <ScanText size={15} /> {ocrBusy ? "OCR..." : "OCR"}
            </button>
          </div>

          <div className="subbar-group">
            <span style={{ color: "var(--text-muted)", fontSize: 12 }}>
              {natW} × {natH}px
            </span>
            <div className="divider-v" />
            <button className="icon-btn" onClick={() => setScale((s) => Math.max(0.15, Number((s - 0.15).toFixed(2))))}>
              <ZoomOut size={15} />
            </button>
            <span style={{ minWidth: 44, textAlign: "center", fontSize: 12 }}>{Math.round(scale * 100)}%</span>
            <button className="icon-btn" onClick={() => setScale((s) => Math.min(4, Number((s + 0.15).toFixed(2))))}>
              <ZoomIn size={15} />
            </button>
          </div>
        </div>

        {showAdjust && (
          <div
            style={{
              background: "var(--bg-surface)",
              borderBottom: "1px solid var(--border)",
              padding: "8px 14px",
              display: "flex",
              alignItems: "center",
              gap: 18,
              fontSize: 12,
            }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              Brightness
              <input
                type="range"
                min={50}
                max={150}
                value={brightness}
                onChange={(e) => {
                  setBrightness(Number(e.target.value));
                  onMarkDirty(true);
                }}
              />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              Contrast
              <input
                type="range"
                min={50}
                max={150}
                value={contrast}
                onChange={(e) => {
                  setContrast(Number(e.target.value));
                  onMarkDirty(true);
                }}
              />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={grayscale}
                onChange={(e) => {
                  setGrayscale(e.target.checked);
                  onMarkDirty(true);
                }}
              />
              Grayscale
            </label>
            <button
              className="icon-btn"
              style={{ height: 24, fontSize: 11.5 }}
              onClick={() => {
                setBrightness(100);
                setContrast(100);
                setGrayscale(false);
              }}
            >
              Reset
            </button>
          </div>
        )}

        <div ref={viewportRef} className="pdf-viewport" style={{ justifyContent: "center" }}>
          <div
            className="pdf-page-frame"
            style={{ width: dispW, height: dispH, position: "relative" }}
          >
            <canvas ref={baseCanvasRef} style={{ display: "block", width: dispW, height: dispH }} />
            {cropMode ? (
              <div
                style={{ position: "absolute", inset: 0, cursor: "crosshair", background: "rgba(0,0,0,0.22)" }}
                onPointerDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const sx = (e.clientX - rect.left) / rect.width;
                  const sy = (e.clientY - rect.top) / rect.height;
                  cropDragRef.current = { sx, sy };
                  setCropRect({ x: sx, y: sy, w: 0, h: 0 });
                }}
                onPointerMove={(e) => {
                  if (!cropDragRef.current) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const cx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  const cy = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                  const { sx, sy } = cropDragRef.current;
                  setCropRect({
                    x: Math.min(sx, cx),
                    y: Math.min(sy, cy),
                    w: Math.abs(cx - sx),
                    h: Math.abs(cy - sy),
                  });
                }}
                onPointerUp={() => {
                  cropDragRef.current = null;
                }}
              >
                {cropRect && (
                  <div
                    style={{
                      position: "absolute",
                      left: `${cropRect.x * 100}%`,
                      top: `${cropRect.y * 100}%`,
                      width: `${cropRect.w * 100}%`,
                      height: `${cropRect.h * 100}%`,
                      border: "2px dashed #fff",
                      boxShadow: "0 0 0 9999px rgba(0,0,0,0.4)",
                      pointerEvents: "none",
                    }}
                  />
                )}
              </div>
            ) : (
              <AnnotationLayer
                pageId="image"
                width={dispW}
                height={dispH}
                scale={scale}
                tool={tool}
                style={style}
                annotations={annotations}
                selectedId={selectedId}
                pendingStampUrl={pendingStampUrl}
                pendingStampMeta={pendingStampMeta}
                snapEnabled={snapEnabled}
                layoutLines={ocrLines}
                onBeginTransform={pushHistory}
                onSelect={setSelectedId}
                onAdd={(ann) => {
                  pushHistory();
                  setAnnotations((prev) => [...prev, ann]);
                }}
                onUpdate={(id, patch, record = true) => {
                  if (record) pushHistory();
                  else onMarkDirty(true);
                  setAnnotations((prev) =>
                    prev.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a))
                  );
                }}
                onDelete={(id) => {
                  pushHistory();
                  setAnnotations((prev) => prev.filter((a) => a.id !== id));
                  setSelectedId((c) => (c === id ? null : c));
                }}
                onSwitchTool={setTool}
              />
            )}
          </div>
        </div>

        <FloatingToolbar
          tool={tool}
          style={style}
          hasSelection={selectedId !== null}
          activeStampLabel={pendingStampMeta?.label || null}
          onSelectTool={(nextTool) => {
            setTool(nextTool);
            if (nextTool !== "imageStamp") setPendingStampMeta(null);
          }}
          onChangeStyle={(patch) => setStyle((s) => ({ ...s, ...patch }))}
          onOpenSignature={() => setShowSignatureModal(true)}
          onOpenStamp={() => setShowStampModal(true)}
          onInsertImageStamp={() => {
            setPendingStampMeta(null);
            handleInsertImageStamp();
          }}
          onDeleteSelected={() => {
            if (!selectedId) return;
            pushHistory();
            setAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
            setSelectedId(null);
          }}
        />

        {showSignatureModal && (
          <SignatureModal
            onClose={() => setShowSignatureModal(false)}
            onApply={(dataUrl) => {
              setPendingStampMeta(null);
              setPendingStampUrl(dataUrl);
              setTool("signature");
              setShowSignatureModal(false);
              onNotify("Click on the image to place your signature.");
            }}
          />
        )}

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
                  : `Click on the image to place "${meta.label}" stamp.`
              );
            }}
          />
        )}

        {ocrModalText !== null && (
          <OcrModal
            title="Image OCR Results"
            text={ocrModalText}
            lineCount={ocrLines.length}
            pageCount={1}
            onClose={() => setOcrModalText(null)}
            onExportSearchablePdf={() => {
              setOcrModalText(null);
              handleExportPdf();
            }}
          />
        )}
      </div>
    );
  }
);
