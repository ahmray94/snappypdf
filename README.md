# SnappyPDF

A fast, lightweight, clutter-free Windows desktop all-in-one viewer & editor for **PDF**, **Multi-Page TIFF / Fax**, **Word (`.docx`)**, **Excel (`.xlsx` / `.csv`)**, **Notes / Markdown / RTF / JSON**, and **Images** — built with **Tauri v2 (Rust + React/TypeScript)**.

> Tiny standalone Windows installer (~2.2 MB) and portable `.exe` (~4.4 MB) with zero Python or runtime dependencies required on Windows 10/11.

---

## Features

### Clutter-Free All-in-One Workspace
- Minimal multi-tab interface with drag-and-drop file opening, Recent Files, and **Unsaved Changes Protection** on tab close and app exit
- **Side-by-Side Split View** with draggable divider — view a PDF invoice on the left while editing Excel, Word, or Notes on the right
- Compact **floating contextual pill toolbar** — only reveals color, stroke, and font controls for the active tool
- Light & Dark themes
- Native Windows file dialogs, file associations, and printing (`Ctrl+P`)

### PDF Viewer & Editor
- Crisp high-DPI rendering, `Ctrl+Scroll` smooth zoom, Fit Width / Fit Page, native **text selection & copy (`Ctrl+C`)**, and full-text search (`Ctrl+F`)
- **Draw & Annotate:** Freehand Pen (`P`) with bezier curve smoothing, Highlighter (`M`), Rectangle, Ellipse, Arrow, Line, and swipe-to-erase (`X`) with high-contrast dark-outlined cursors
- **Add & Edit Text:** Click anywhere to place styled text boxes (`T`) that **auto-expand horizontally on a single line** as you type (with inline formatting bar), **Click-to-Edit Existing PDF Text (`E`)** (click any existing text line to edit in place or drag to whiteout), and **Redact (`R`)** for permanent blackout boxes
- **Fillable PDF Forms:** Click directly into interactive AcroForm fields (text inputs, checkboxes, radio buttons, dropdowns), fill them out, and save editable or flattened PDFs
- **Built-In Offline Windows OCR:** Native `Windows.Media.Ocr` integration (zero extra installer bloat!) to extract copyable text or create searchable PDFs from scanned PDFs, TIFF faxes, and images
- **Two-Page Facing View:** Book / spread reading mode with optional standalone cover page
- **Cryptographic Digital Certificate Signing (PFX / PKCS#7):** Sign PDFs with any `.pfx` / `.p12` certificate (or generate a self-signed 2048-bit RSA `.pfx` certificate right inside SnappyPDF), embed a real `adbe.pkcs7.detached` SHA-256 signature + optional visual seal, and verify signed PDFs automatically on open
- **Built-In GitHub Auto-Updater:** Automatically checks GitHub Releases for newer versions and downloads/launches the Windows installer in one click
- **Sign & Stamp:** Draw or type reusable signatures, **one-click top-toolbar Checklist Stamps** (`[✓]` Check Box, `[✗]` X Box for rapid checklist marking, and `IN PROGRESS`), **Quick Stamps** (`APPROVED`, `PAID`, `CONFIDENTIAL`, `DRAFT`, `RECEIVED + Date`, custom stamps), and insert PNG/JPG image stamps
- **Watermarks & Page Numbers:** Add diagonal/horizontal watermarks and automatic `Page X of Y` headers/footers across all pages (with cover-page skip)
- **Compress & Password Protect:** One-click **Compress PDF** (Email / Balanced / High Quality presets) and **128-bit Password Protect** (with print/copy/edit permissions + unlock prompt when opening encrypted PDFs)
- **Page Organizer & Bookmarks (`Ctrl+B`):** Thumbnail sidebar + **PDF Bookmarks / Outline** table of contents, drag-to-reorder thumbnails, `Ctrl+Click` / `Shift+Click` multi-page selection, rotate single or all pages 90°, **Split by Page Range** (`1-3, 4-10, 11-15` or every N pages), **Merge PDFs**, and **Extract Pages**
- **Batch Convert & Combine (IrfanView-Style):** Queue files or an entire folder of TIFF faxes, images, Word docs, Excel sheets, and PDFs → combine into one ordered PDF or batch-convert each file to PDF in one click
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

### Notes, Markdown, RTF & Code Editor (`.txt`, `.md`, `.rtf`, `.json`, `.log`)
- Replaces Notepad/WordPad in the same tabbed workspace — opens and saves `.txt`, `.md`, `.rtf`, `.json`, `.log`, and common text/config files
- Live **Markdown Split Preview**, one-click **JSON Format / Minify & Validator**, Find & Replace (`Ctrl+F`), line numbers, word wrap, monospace toggle, and **Convert to PDF** in one click

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+O` | Open file(s) |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / Save As |
| `Ctrl+P` | Print |
| `Ctrl+W` | Close active tab |
| `Ctrl+F` | Find / Find & Replace in PDF, Word, Excel, or Text |
| `Ctrl+B` | Toggle PDF page organizer sidebar |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |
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
