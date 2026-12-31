import React, { Suspense, lazy, useCallback } from "react";
import { DocumentTab, SheetData } from "../types/document";
import { EditorHandle } from "../types/editor";
import { WordHeaderFooterConfig } from "../utils/docxIO";
import { ErrorBoundary } from "./ErrorBoundary";

const PdfEditor = lazy(() =>
  import("./PdfEditor").then((m) => ({ default: m.PdfEditor }))
);
const TiffFaxEditor = lazy(() =>
  import("./TiffFaxEditor").then((m) => ({ default: m.TiffFaxEditor }))
);
const ImageEditor = lazy(() =>
  import("./ImageEditor").then((m) => ({ default: m.ImageEditor }))
);
const WordEditor = lazy(() =>
  import("./WordEditor").then((m) => ({ default: m.WordEditor }))
);
const ExcelEditor = lazy(() =>
  import("./ExcelEditor").then((m) => ({ default: m.ExcelEditor }))
);
const TextEditor = lazy(() =>
  import("./TextEditor").then((m) => ({ default: m.TextEditor }))
);
const PowerPointViewer = lazy(() =>
  import("./PowerPointViewer").then((m) => ({ default: m.PowerPointViewer }))
);
const OutlookItemViewer = lazy(() =>
  import("./OutlookItemViewer").then((m) => ({ default: m.OutlookItemViewer }))
);

const EditorLoadingFallback = (
  <div
    style={{
      flex: 1,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      color: "var(--text-muted)",
      fontSize: 13,
      gap: 8,
    }}
  >
    Loading editor...
  </div>
);

interface TabPaneProps {
  tab: DocumentTab;
  visible: boolean;
  isRight: boolean;
  isFocused: boolean;
  splitActive: boolean;
  splitRatio: number;
  hasActiveTab: boolean;
  dropMergeAuto: boolean;
  headerNode: React.ReactNode;
  onRegisterRef: (tabId: string, el: EditorHandle | null) => void;
  onFocusPane: (pane: "left" | "right") => void;
  onMarkDirty: (tabId: string, dirty: boolean) => void;
  onUpdateTabMeta: (tabId: string, patch: Partial<DocumentTab>) => void;
  onOpenNewPdfTab: (title: string, bytes: Uint8Array) => void;
  onOpenNewWordTab: (title: string, html: string) => void;
  onOpenNewExcelTab: (title: string, sheets: SheetData[]) => void;
  onOpenAttachmentFile?: (name: string, bytes: Uint8Array) => void;
  onToggleDropMergeAuto: () => void;
  onOpenCompare: () => void;
  onOpenAutoFill: () => void;
  onOpenMailMerge?: (ctx: { html: string; title: string; headerFooter?: WordHeaderFooterConfig }) => void;
  onNotify: (msg: string) => void;
}

export const TabPane: React.FC<TabPaneProps> = React.memo(
  ({
    tab,
    visible,
    isRight,
    isFocused,
    splitActive,
    splitRatio,
    hasActiveTab,
    dropMergeAuto,
    headerNode,
    onRegisterRef,
    onFocusPane,
    onMarkDirty,
    onUpdateTabMeta,
    onOpenNewPdfTab,
    onOpenNewWordTab,
    onOpenNewExcelTab,
    onOpenAttachmentFile,
    onToggleDropMergeAuto,
    onOpenCompare,
    onOpenAutoFill,
    onOpenMailMerge,
    onNotify,
  }) => {
    const handleRef = useCallback(
      (el: EditorHandle | null) => {
        onRegisterRef(tab.id, el);
      },
      [onRegisterRef, tab.id]
    );

    const handleMarkDirty = useCallback(
      (dirty: boolean) => {
        onMarkDirty(tab.id, dirty);
      },
      [onMarkDirty, tab.id]
    );

    const handleUpdateTabMeta = useCallback(
      (patch: Partial<DocumentTab>) => {
        onUpdateTabMeta(tab.id, patch);
      },
      [onUpdateTabMeta, tab.id]
    );

    const handleMouseDown = useCallback(() => {
      if (splitActive) {
        onFocusPane(isRight ? "right" : "left");
      }
    }, [splitActive, isRight, onFocusPane]);

    const paneStyle: React.CSSProperties = !visible
      ? { display: "none" }
      : splitActive && hasActiveTab
      ? isRight
        ? {
            display: "flex",
            flexDirection: "column",
            flex: "1 1 0",
            order: 3,
            minWidth: 0,
            minHeight: 0,
          }
        : {
            display: "flex",
            flexDirection: "column",
            flex: `0 0 ${splitRatio}%`,
            order: 1,
            minWidth: 0,
            minHeight: 0,
          }
      : {
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minWidth: 0,
          minHeight: 0,
        };

    const commonProps = {
      tab,
      isFocused,
      onMarkDirty: handleMarkDirty,
      onUpdateTabMeta: handleUpdateTabMeta,
      onOpenNewPdfTab,
      onNotify,
    };

    return (
      <div style={paneStyle} onMouseDown={handleMouseDown}>
        {headerNode}
        <div style={{ display: "flex", flex: 1, minWidth: 0, minHeight: 0 }}>
          <ErrorBoundary scopeLabel={tab.title} resetKey={`${tab.id}:${tab.kind}`}>
            <Suspense fallback={EditorLoadingFallback}>
              {tab.kind === "pdf" && (
                <PdfEditor
                  ref={handleRef}
                  dropMergeAuto={dropMergeAuto}
                  onToggleDropMergeAuto={onToggleDropMergeAuto}
                  onOpenCompare={onOpenCompare}
                  onOpenAutoFill={onOpenAutoFill}
                  onOpenNewWordTab={onOpenNewWordTab}
                  onOpenNewExcelTab={onOpenNewExcelTab}
                  {...commonProps}
                />
              )}
              {tab.kind === "tiff" && <TiffFaxEditor ref={handleRef} {...commonProps} />}
              {tab.kind === "image" && <ImageEditor ref={handleRef} {...commonProps} />}
              {tab.kind === "docx" && (
                <WordEditor
                  ref={handleRef}
                  onOpenNewWordTab={onOpenNewWordTab}
                  onOpenAutoFill={onOpenAutoFill}
                  onOpenMailMerge={onOpenMailMerge}
                  {...commonProps}
                />
              )}
              {tab.kind === "xlsx" && <ExcelEditor ref={handleRef} {...commonProps} />}
              {tab.kind === "text" && <TextEditor ref={handleRef} {...commonProps} />}
              {tab.kind === "pptx" && <PowerPointViewer ref={handleRef} {...commonProps} />}
              {tab.kind === "outlook" && (
                <OutlookItemViewer
                  ref={handleRef}
                  onOpenAttachmentFile={onOpenAttachmentFile}
                  {...commonProps}
                />
              )}
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>
    );
  }
);
