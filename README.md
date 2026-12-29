# SnappyPDF

[![License: MIT](https://img.shields.io/badge/License-MIT-16a34a.svg)](LICENSE)
[![Windows Download](https://img.shields.io/badge/Download-Windows%2010%2F11%20x64-2563eb.svg)](https://github.com/ahmray94/snappypdf/releases/latest)
[![100% Free & Offline](https://img.shields.io/badge/100%25%20Free%20%26%20Offline-Zero%20Telemetry-0f172a.svg)](#privacy--security)

A fast, lightweight, **100% free & open-source** Windows desktop all-in-one viewer & editor for **PDF**, **Multi-Page TIFF / Fax**, **Word (`.docx`)**, **Excel (`.xlsx` / `.csv`)**, **PowerPoint (`.pptx`)**, **Notes / Markdown / RTF / JSON**, and **Images** — built with **Tauri v2 (Rust + React/TypeScript)**.

> Tiny standalone Windows installer (~2.5 MB), MSI installer (~3.1 MB), and portable `.exe` (~4.8 MB) with zero Python or runtime dependencies required on Windows 10/11 — **no subscriptions, no paywalls, no cloud uploads**.

**[Download Latest Windows Release (`*-setup.exe`, `*.msi`, Portable `.exe`, `SHA256SUMS.txt`)](https://github.com/ahmray94/snappypdf/releases/latest)**

---

## Privacy & Security

- **100% Offline Processing:** Every edit, OCR scan, permanent redaction, AES-256 encryption, and digital signature runs locally on your PC.
- **Zero Telemetry & Optional Air-Gapped Mode:** Disable GitHub update checks anytime in **About & Diagnostics (`i`)** or **Appearance Studio → Privacy & Updates**.
- **True Permanent Redaction:** Redacted pages are burned into 250 DPI lossless PNG and stripped of underlying text streams, overlapping OCR text, and document/XMP metadata on save.
- **AES-256 (PDF 2.0) Encryption & Crash-Safe Atomic Saves:** Password-protected PDFs use ISO 32000-2 V=5/R=6 AES-256-CBC, and saves use flushed temp files + Win32 `MoveFileExW` atomic replacement.
- **Verified Releases:** Every GitHub release publishes `SHA256SUMS.txt`, supports silent MSI deployment (`msiexec /i SnappyPDF.msi /qn`), and includes Microsoft Store `.msix` & WinGet packaging support under `packaging/`.

---

## Features

### Clutter-Free All-in-One Workspace
- Minimal multi-tab interface with drag-and-drop file opening, Recent Files, and **Unsaved Changes Protection** on tab close and app exit
- **Side-by-Side Split View** with draggable divider — view a PDF invoice on the left while editing Excel, Word, or Notes on the right
- Compact **floating contextual pill toolbar** — only reveals color, stroke, and font controls for the active tool
- **Appearance & Palette Studio:** 4 distinct workspace styles (**Atelier Paper**, **Obsidian Precision**, **Nordic Studio**, **Swiss Minimal**), **8 curated Light/Dark palettes** + custom brand accent color picker, 3 document desk backdrops (Dot Grid / Solid / Warm Paper), Comfortable/Compact density, and **Zen Focus Mode (`Ctrl+\`)**
- **Quick Command Bar (`Ctrl+K`):** Instant Raycast/Linear-style launcher to switch tabs, open recent files, scan, convert, or swap themes in two keystrokes
- Native Windows file dialogs, file associations, and printing (`Ctrl+P`)

### PDF Viewer & Editor
- Crisp high-DPI rendering, `Ctrl+Scroll` smooth zoom, Fit Width / Fit Page, native **text selection & copy (`Ctrl+C`)**, and full-text search (`Ctrl+F`)
- **Draw & Annotate:** Freehand Pen (`P`) with bezier curve smoothing, Highlighter (`M`), Rectangle, Ellipse, Arrow, Line, and swipe-to-erase (`X`) with high-contrast dark-outlined cursors
- **Add & Edit Text:** Click anywhere to place styled text boxes (`T`) that **auto-expand horizontally on a single line** as you type (with inline formatting bar), **Click-to-Edit Existing PDF Text (`E`)** (click any existing text line to edit in place or drag to whiteout), and **Redact (`R`)** for permanent blackout boxes
- **Fillable PDF Forms & Interactive Form Designer:** Fill existing AcroForm fields (text, checkboxes, radio buttons, dropdowns) OR open **Tools → Fillable Form Designer** to place, drag, resize, and save real fillable Text, Multiline, Checkbox, Dropdown, Date, and Signature fields on any static or scanned PDF
- **Built-In Multi-Language Offline Windows OCR & Batch OCR:** Native `Windows.Media.Ocr` integration exposing all installed Windows OCR language packs — extract copyable text, create searchable PDFs, or run **Batch OCR → Searchable PDFs** across an entire folder
- **Two-Page Facing View:** Book / spread reading mode with optional standalone cover page
- **Cryptographic Digital Signing (PFX, Windows Cert Store & RFC 3161 TSA):** Sign PDFs with `.pfx`/`.p12` files (or built-in RSA-2048 generator), **Windows Personal Certificate Store & USB Smart Cards** (via native Win32 CryptoAPI `CryptSignMessage`), and optional **RFC 3161 Trusted Timestamping (TSA)** — plus automatic signature verification on open
- **Seamless In-Place Upgrades & Session Recovery:** Windows installer automatically detects and replaces older NSIS/MSI versions while keeping your preferences (theme, Snap toggle, Recent Files), open saved tabs, Split View layout, and unsaved drafts safely stored in `%LOCALAPPDATA%\com.snappypdf.app`
- **Built-In GitHub Auto-Updater:** Automatically checks GitHub Releases for newer versions, checkpoints all open/unsaved documents, and downloads/launches the Windows installer in one click
- **Sign & Stamp + Saved Stamp Library:** Draw or type reusable signatures, **one-click top-toolbar Checklist Stamps** (`[✓]` Check Box, `[✗]` X Box for rapid checklist marking, and `IN PROGRESS`), **Quick Stamps** (`APPROVED`, `PAID`, `CONFIDENTIAL`, `DRAFT`, `RECEIVED + Date`), and a **Permanent Custom Stamp Library** to save custom text stamps (with live auto-date) and company logos/seals
- **Checklist & Review Tracker + Collapsible Sticky Notes (`N`):** Drop movable color-coded Sticky Note pins without covering document text, mark notes Resolved, and track every `[✓]`, `[✗]`, `IN PROGRESS`, and Note across all pages in the live **Review** sidebar (filter by status and click any item to jump straight to that page)
- **Visual PDF Compare ("Spot the Changes"):** Compare any two PDFs side-by-side, via a **Red (Removed) / Blue (Added) pixel diff overlay** (works on scanned documents too!), or line-by-line text diff — filter to changed pages only and export a Visual Diff PDF report
- **Office Templates & One-Click Form Auto-Fill Profile:** 5 built-in office templates (Fax Cover Sheet, Auto-Calculating Invoice, Printable Office Checklist, Company Memo, Expense & Mileage Log), save any open document as a reusable custom template, and store your local Office Profile for 1-click PDF form auto-fill and quick info stamping
- **Built-In Visual Help Guide (`F1`):** Accessible right next to the Print button in the top bar with searchable step-by-step flow diagrams and a keyboard shortcuts cheat sheet
- **Watermarks, Page Numbers & Sequential Bates Numbering:** Add diagonal/horizontal watermarks, `Page X of Y` footers, and legal/exhibit **Bates Numbering** (`EXH-00001`) across all pages (with cover-page skip)
- **Smart Pattern Redaction, Space Audit, Lossless Optimize & PDF/A-2b Export:** Auto-find & permanently redact SSNs, Luhn-verified credit cards, emails, phone numbers, dates, or regex; inspect live **Space Usage Audit** breakdown; run vector-preserving **Lossless Optimize** or DPI compression; export archival **PDF/A-2b**; encrypt with **AES-256 (PDF 2.0)**; and scrub document metadata
- **Page Organizer, Bookmark Editor & Auto-TOC (`Ctrl+B`):** Thumbnail sidebar + editable **PDF Bookmarks / Outline** (add, rename, reorder, delete, and insert a vector **Table of Contents** page — also auto-generated when Batch Combining files!), drag-to-reorder thumbnails, multi-page selection, rotate, split, merge, and extract pages
- **Drag-and-Drop Merge into Open PDF:** Select 10+ PDFs (or images, TIFFs, Word, Excel, PowerPoint files) in Windows Explorer and drop them right onto your open PDF — naturally sorted `1–10`, reorderable, with one-click **Merge & Print**, optional **Always Auto-Merge** mode (toggleable in Tools), and single-step `Ctrl+Z` undo
- **Smart Print Studio (`Ctrl+P`):** Dedicated print preview & packet layout studio with **Custom Page Ranges** (`1-4, 7, 10-15`), **Odd/Even & Reverse Order**, **Letter / Legal / A4**, **Auto-Rotate & Fit**, **2-up / 4-up Handout Sheets**, **Toner-Saver Grayscale & Crisp B&W** modes, **Include/Hide Stamps & Annotations** toggle, and one-click **Save Layout as PDF**
- **Windows File Explorer Right-Click Quick Actions:** Automatically registered by the installer (and toggleable for portable `.exe` builds via native Win32 Registry APIs in Settings, with zero-wakeup `FindFirstChangeNotificationW` handoff) — select 1 or 100 files in any folder → Right-Click → **SnappyPDF** → **Combine into One PDF**, **Combine & Print**, **Convert to PDF**, or **Compress PDF**
- **About, Third-Party Licenses & Privacy-Safe Diagnostics (`i`):** Inspect bundled open-source licenses, toggle offline mode, or copy a path-redacted diagnostic report (zero document data) for GitHub bug reports
- **Two-Way PDF Conversions:** Convert any PDF (including scanned PDFs via automatic offline OCR!) back into **editable Word (`.docx`)**, **editable Excel (`.xlsx`)** with detected tables & currency/percent cells, or **PNG / JPG images** (150 / 200 / 300 DPI)
- **Direct Windows Scanner Support (WIA → Searchable PDF):** Click **Scan** on the Home screen or top bar to scan single flatbed pages or multi-page ADF feeder stacks straight from any office scanner — with auto-clean paper, auto-straighten/deskew, and automatic offline Windows OCR into a searchable PDF
- **Batch Convert & Combine (IrfanView-Style):** Queue files or an entire folder of TIFF faxes, images, Word docs, Excel sheets, PowerPoint decks, Text/MD/RTF, and PDFs → combine into one ordered PDF or batch-convert each file to PDF in one click
- Full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`) and genuine `.pdf` saving via `pdf-lib`

### Multi-Page TIFF & Fax Viewer / Editor (IrfanView-Style)
- Opens single- and multi-page `.tif` / `.tiff` files including **CCITT Group 3 & Group 4 fax compression**, LZW, PackBits, Deflate, and JPEG-in-TIFF
- **Fax Cleanup Tools:** Auto-fix non-square fax DPI aspect ratio (e.g. 204×98 DPI), **Invert / Negative**, **Despeckle** (dot noise removal), **B&W Clean Threshold**, **Straighten / Deskew (-10° to +10°)**, Contrast, and **Apply to All Pages**
- **Page Organizer (`Ctrl+B`):** Drag-to-reorder pages, rotate single or all pages 90°, flip, crop, duplicate, delete, append more TIFF/image pages, and export any page as PNG/JPG
- Full drawing, highlighting, inline text editing, whiteout/redact, and signature stamping on every page
- Save back to **Multi-Page Color TIFF**, compact **1-bit B&W Fax TIFF**, or **Convert to Multi-Page PDF** in one click

### Image Viewer & Editor
- Supports `PNG`, `JPG`, `JPEG`, `WebP`, `BMP`, `GIF`
- Rotate, flip horizontal/vertical, interactive crop, brightness/contrast/grayscale adjustments
- Annotate with the same drawing, text, shapes, and signature tools
- Save edited images or **Convert to PDF** in one click

### Word (`.docx`) Rich Editor & PDF Converter
- Opens `.docx` files (including embedded images) into a clean paper editor
- Font family & size, text & highlight colors, bold/italic/underline/strikethrough, headings, quotes, alignment (left/center/right/justify), bullet & numbered lists, hyperlinks, page breaks, and direct image insert / clipboard paste (`Ctrl+V`)
- Full table editing (add/delete rows & columns, remove table) and **Find & Replace (`Ctrl+F`)**
- Preserves styling, alignment, colors, links, tables, and images when saving back to `.docx` or **Converting to PDF** in one click

### Excel (`.xlsx`, `.xls`, `.csv`) Full Spreadsheet Editor & PDF Converter
- Preserves existing formulas on open & save with an expanded formula engine (`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `MEDIAN`, `IF`, `AND`, `OR`, `SUMIF`, `COUNTIF`, `ROUND`, `ABS`, `SQRT`, `POWER`, `CONCAT`, `UPPER`, `LOWER`, `LEFT`, `RIGHT`, `TRIM`, `LEN`, `TODAY`, `NOW`, plus nested arithmetic)
- Multi-cell range selection with live **Count / Sum / Avg** status stats, arrow-key navigation, **Undo / Redo (`Ctrl+Z` / `Ctrl+Y`)**, and **Copy / Cut / Paste (`Ctrl+C` / `Ctrl+X` / `Ctrl+V`)** TSV ranges directly with Microsoft Excel
- Cell formatting (bold, italic, text & fill colors, alignment, Currency `$` / Percent `%` / Number formats), **resizable & auto-fit columns**, **Freeze Header Row**, Find & Replace (`Ctrl+F`), sort, filter, and sheet rename/duplicate/delete
- Save back to `.xlsx` / `.csv` or **Convert to PDF** (preserving styles and column widths) in one click

### PowerPoint (`.pptx`) Viewer, Presenter & PDF Converter
- Opens `.pptx` slide decks natively with **slide thumbnail sidebar (`Ctrl+B`)**, theme colors, layout placeholders, shapes, tables, embedded images, and selectable text
- **Full-Screen Presenter Mode (`F5`)** with keyboard/click slide navigation, live elapsed timer, **Blackout Screen (`B`)**, and floating **Speaker Notes (`N`)**
- Collapsible **Speaker Notes drawer**, slide & notes **Search (`Ctrl+F`)**, clean slide-per-page **Printing (`Ctrl+P`)**, and one-click **Convert to Vector PDF** (also supported in Batch Convert & Combine)

### Notes, Markdown, RTF & Code Editor (`.txt`, `.md`, `.rtf`, `.json`, `.log`)
- Replaces Notepad/WordPad in the same tabbed workspace — opens and saves `.txt`, `.md`, `.rtf`, `.json`, `.log`, and common text/config files
- Live **Markdown Split Preview**, one-click **JSON Format / Minify & Validator**, Find & Replace (`Ctrl+F`), line numbers, word wrap, monospace toggle, and **Convert to PDF** in one click

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Open Quick Command Bar (tabs, tools, palettes) |
| `Ctrl+\` | Toggle Zen Focus Mode (hide top chrome while reading/writing) |
| `Ctrl+O` | Open file(s) |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / Save As |
| `Ctrl+P` | Print |
| `Ctrl+W` | Close active tab |
| `Ctrl+F` | Find / Find & Replace in PDF, Word, Excel, PowerPoint, or Text |
| `Ctrl+B` | Toggle PDF, TIFF, or PowerPoint sidebar |
| `F5` | Start Full-Screen PowerPoint Presentation (`B` blackout, `N` notes, `Esc` exit) |
| `Ctrl+Z` / `Ctrl+Y` (`Ctrl+Shift+Z`) | Undo / Redo (works across PDF, TIFF, Image, Word, Excel, Text — including moves, resizes, and new text boxes) |
| `Ctrl+D` | Duplicate selected text box, stamp, or shape |
| `Ctrl+C` / `Ctrl+V` | Copy / Paste selected annotation (or text / Excel cells) |
| `Arrow` / `Shift+Arrow` | Fine-nudge selected text box, stamp, or checkmark |
| `Ctrl++` / `Ctrl+-` / `Ctrl+0` | Zoom In / Zoom Out / Reset Zoom |
| `Alt` (hold while dragging) | Temporarily bypass Smart Layout Snap |
| `V` / `H` | Select tool / Hand (Pan) tool |
| `P` / `M` | Freehand Pen / Highlighter |
| `T` / `E` / `R` | Add Text / Edit Text (Whiteout) / Redact |
| `X` / `Del` | Eraser / Delete selected annotation |

---

## Tech Stack

- **Desktop Shell & Backend:** [Tauri v2](https://v2.tauri.app/) (Rust) — fast raw binary file I/O, native Windows dialogs, installer bundling
- **Frontend UI:** React 19, TypeScript, Vite, Lucide Icons
- **Document Engines:**
  - `pdfjs-dist` — high-DPI PDF rendering & text search
  - `pdf-lib` — PDF saving, annotation embedding, merging, splitting, and PDF conversion
  - `mammoth` & `docx` — `.docx` reading and writing
  - `xlsx` (SheetJS) — `.xlsx` / `.xls` / `.csv` reading and writing

---

## Local Development

### Prerequisites (Windows)
1. [Node.js LTS](https://nodejs.org/)
2. [Rust (`rustup`)](https://rustup.rs/)
3. [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the **Desktop development with C++** workload

### Run in Dev Mode
```bash
npm install
npm run tauri dev
```

### Build Windows Installers & Portable `.exe`
```bash
npm run tauri build
```

Built outputs will be generated at:
- **NSIS Setup Installer:** `src-tauri/target/release/bundle/nsis/SnappyPDF_<version>_x64-setup.exe`
- **MSI Installer:** `src-tauri/target/release/bundle/msi/SnappyPDF_<version>_x64_en-US.msi`
- **Portable Executable:** `src-tauri/target/release/snappypdf.exe`

---

## Project Structure

```text
snappypdf/
├── src/
│   ├── App.tsx                     # Multi-tab shell, shortcuts, drag-and-drop
│   ├── index.css                   # Light/Dark design tokens & print styles
│   ├── types/document.ts           # Document, tab, and annotation types
│   ├── components/
│   │   ├── HomeScreen.tsx          # Quick start, dropzone, recent files
│   │   ├── PdfEditor.tsx           # PDF viewer, page organizer, search, undo/redo
│   │   ├── ImageEditor.tsx         # Image viewer, crop/adjust/annotate, PDF export
│   │   ├── WordEditor.tsx          # .docx viewer, quick editor, PDF export
│   │   ├── ExcelEditor.tsx         # .xlsx/.csv grid, formulas, PDF export
│   │   ├── AnnotationLayer.tsx     # Shared SVG + HTML drawing/text/stamp layer
│   │   ├── FloatingToolbar.tsx     # Clutter-free contextual floating pill toolbar
│   │   └── SignatureModal.tsx      # Draw/type reusable signature pad
│   └── utils/
│       ├── pdfExport.ts            # pdf-lib serializer & Word/Excel/Image → PDF
│       ├── docxIO.ts               # .docx reader/writer
│       ├── xlsxIO.ts               # .xlsx/.csv reader/writer & formula evaluator
│       └── tauriBridge.ts          # Tauri v2 IPC + native dialogs
├── src-tauri/
│   ├── Cargo.toml                  # Rust dependencies & release profile
│   ├── tauri.conf.json             # App window, file associations, bundle config
│   ├── capabilities/default.json   # Tauri v2 permissions
│   ├── icons/                      # App icons (.png & .ico)
│   └── src/lib.rs                  # Rust commands for raw binary file I/O & CLI args
└── .github/workflows/release.yml   # Automated Windows installer builds on GitHub
```

---

## Automated GitHub Releases

Push a version tag (e.g. `v0.1.0`) to automatically build and publish Windows `.exe` and `.msi` installers on your GitHub Releases page:

```bash
git tag v0.1.0
git push origin v0.1.0
```

## License

MIT — see [LICENSE](LICENSE).
