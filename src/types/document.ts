export type DocKind = "pdf" | "tiff" | "image" | "docx" | "xlsx" | "text" | "pptx" | "outlook";

export type ToolType =
  | "select"
  | "hand"
  | "pen"
  | "highlighter"
  | "text"
  | "stickyNote"
  | "whiteout"
  | "redact"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "signature"
  | "imageStamp"
  | "eraser";

export type FontFamily = "Helvetica" | "Times" | "Courier";

export interface Point {
  x: number; // Normalized 0..1 relative to page/canvas width
  y: number; // Normalized 0..1 relative to page/canvas height
}

export interface BaseAnnotation {
  id: string;
  pageId: string; // matches PageSpec.id (or "image" for ImageEditor)
  opacity: number;
}

export interface PathAnnotation extends BaseAnnotation {
  kind: "pen" | "highlighter";
  points: Point[];
  color: string;
  strokeWidth: number; // in PDF points (at 72 DPI) or image px reference
}

export interface TextAnnotation extends BaseAnnotation {
  kind: "text";
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
  text: string;
  color: string;
  backgroundColor: string; // "transparent" or hex (e.g. "#ffffff" for edit-in-place)
  fontSize: number; // in points
  fontFamily: FontFamily;
  bold: boolean;
  italic: boolean;
}

export interface ShapeAnnotation extends BaseAnnotation {
  kind: "rect" | "ellipse" | "line" | "arrow" | "whiteout" | "redact";
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1 (can be negative for line/arrow end delta)
  height: number; // 0..1
  color: string;
  fillColor: string; // "transparent" or hex
  strokeWidth: number;
}

export type StampCategory = "done" | "unfinished" | "in-progress" | "stamp";

export interface ImageAnnotation extends BaseAnnotation {
  kind: "signature" | "imageStamp";
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
  dataUrl: string; // PNG/JPG data URL
  stampLabel?: string;
  stampCategory?: StampCategory;
}

export interface StickyNoteAnnotation extends BaseAnnotation {
  kind: "stickyNote";
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1 (pin footprint)
  height: number; // 0..1
  text: string;
  color: string;
  resolved?: boolean;
  createdAt: number;
}

export type Annotation =
  | PathAnnotation
  | TextAnnotation
  | ShapeAnnotation
  | ImageAnnotation
  | StickyNoteAnnotation;

export interface ToolStyle {
  color: string;
  fillColor: string;
  strokeWidth: number;
  opacity: number;
  fontSize: number;
  fontFamily: FontFamily;
  bold: boolean;
  italic: boolean;
  textBg: string;
}

export interface StampPlacementMeta {
  dataUrl: string;
  label: string;
  aspectRatio: number; // width / height
  widthFraction: number; // default width relative to page width
  keepToolActive?: boolean; // keep active for rapid checklist stamping
  category?: StampCategory;
}

export interface PageSpec {
  id: string;
  sourceId: string; // "main" | "blank" | merged source id
  sourcePageIndex: number; // 0-based index in source PDF (-1 for blank)
  rotation: number; // 0, 90, 180, 270 (additional delta)
  width?: number;
  height?: number;
}

export type CellNumberFormat = "general" | "currency" | "percent" | "number" | "integer";

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  color?: string;
  bg?: string;
  align?: "left" | "center" | "right";
  numFormat?: CellNumberFormat;
}

export type CondFormatOp = "lt" | "gt" | "eq" | "between" | "contains" | "neg";

export interface SheetCondFormatRule {
  id: string;
  range: string; // e.g. "B2:E50"
  op: CondFormatOp;
  value: string;
  value2?: string;
  bg: string;
  color: string;
  bold?: boolean;
}

export type SheetChartKind = "bar" | "line" | "pie";

export interface SheetChartSpec {
  id: string;
  title: string;
  kind: SheetChartKind;
  labelRange: string; // e.g. "A2:A10"
  valueRange: string; // e.g. "B2:B10"
}

export interface SheetData {
  name: string;
  rows: string[][];
  colWidths?: number[];
  styles?: Record<string, CellStyle>; // key: `${r}:${c}`
  freezeHeader?: boolean;
  condFormats?: SheetCondFormatRule[];
  charts?: SheetChartSpec[];
}

export interface RecentFile {
  path: string;
  name: string;
  kind: DocKind;
  openedAt: number;
}

export interface OcrLineResult {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrPageResult {
  text: string;
  lines: OcrLineResult[];
  image_width: number;
  image_height: number;
}

export interface PdfTextSpan {
  text: string;
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  width: number; // 0..1 normalized
  height: number; // 0..1 normalized
  fontSize: number; // in PDF points
}

export interface PdfFormField {
  id: string;
  name: string;
  fieldType: "text" | "checkbox" | "radio" | "select";
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
  multiline?: boolean;
  options?: Array<{ exportValue: string; displayValue: string }>;
  buttonValue?: string;
  defaultValue?: string | boolean;
  fontSize?: number;
}

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  color: string;
  opacity: number; // 0.08..0.6
  fontSize: number; // 28..96
  angle: number; // -45, 0, 45
}

export type PageNumberPosition =
  | "bottom-center"
  | "bottom-right"
  | "bottom-left"
  | "top-center"
  | "top-right";

export interface PageNumberConfig {
  enabled: boolean;
  format: "page-of" | "page-only" | "number-only";
  prefix: string;
  position: PageNumberPosition;
  startNumber: number;
  skipFirstPage: boolean;
  fontSize: number;
  color: string;
}

export interface BatesNumberConfig {
  enabled: boolean;
  prefix: string;
  suffix: string;
  startNumber: number;
  digits: number; // zero-padding width, e.g. 5 -> 00001
  position: PageNumberPosition;
  skipFirstPage: boolean;
  fontSize: number;
  color: string;
}

export type CustomFormFieldType =
  | "text"
  | "multiline"
  | "checkbox"
  | "dropdown"
  | "date"
  | "signature";

export interface CustomFormFieldSpec {
  id: string;
  pageId: string;
  name: string;
  fieldType: CustomFormFieldType;
  x: number; // 0..1 normalized from top-left
  y: number; // 0..1 normalized from top-left
  width: number; // 0..1
  height: number; // 0..1
  defaultValue?: string;
  options?: string[]; // dropdown choices
  fontSize?: number;
}

export interface OcrLanguageInfo {
  tag: string;
  display_name: string;
}

export interface WinCertInfo {
  thumbprint: string;
  subject_name: string;
  issuer_name: string;
  valid_from: string;
  valid_to: string;
}

export interface PdfOutlineNode {
  title: string;
  pageIndex: number | null;
  items: PdfOutlineNode[];
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_name: string;
  release_notes: string;
  release_url: string;
  installer_url: string | null;
  installer_name: string | null;
}

export interface DocumentTab {
  id: string;
  title: string;
  path: string | null; // null for unsaved / newly created docs
  kind: DocKind;
  bytes: Uint8Array;
  dirty: boolean;
  // Optional pre-populated data for new Word/Excel/Text docs or converted files
  initialHtml?: string;
  initialSheets?: SheetData[];
  initialText?: string;
}
