# SnappyPDF — Development Notes & Cross-PC Handoff

> **Last Updated:** 2026-12-29 (v1.3.0 — Phase 3 Power Features Complete)
> **Public Source Repo:** `ahmray94/snappypdf` (Public — MIT License, 100% Free & Open Source)
> **Public Showcase & Releases Repo:** `ahmray94/snappypdf-releases` (Public Windows binary releases)

Use this file to catch up instantly when switching PCs. Just tell Antigravity: *"Read `DEV_NOTES.md` and pick up where we left off."*

---

## 1. Repository & Distribution Setup

- **100% Free & Open Source (MIT):**
  - All features (True Permanent Redaction, AES-256 PDF 2.0 Encryption, Metadata Sanitization, Digital PFX Signing, Offline OCR, Scanner, Print Studio, PDF Compare, Multi-Page TIFF/Fax, Office Editors) are completely free with **zero Pro tiers, paywalls, or license gates**.
  - **`ahmray94/snappypdf` (Public):** Full MIT-licensed source code + GitHub Actions CI.
  - **`ahmray94/snappypdf-releases` (Public):** Showcase `README.md` and Windows binary releases (`*-setup.exe`, `*.msi`, `snappypdf.exe`).
- **CI Publishing:**
  - `.github/workflows/release.yml` runs typecheck, Vitest suite, Rust tests, and `npm run tauri build`, then publishes NSIS setup, MSI, portable `snappypdf.exe`, and `SHA256SUMS.txt` directly to **`ahmray94/snappypdf`** (and mirrors to `ahmray94/snappypdf-releases` if `RELEASES_TOKEN` is set so older `v1.0.1–v1.2.0` installs also auto-update seamlessly).
- **Auto-Updater:**
  - `src-tauri/src/updater.rs` points directly to `GITHUB_REPO = "ahmray94/snappypdf"`. Both `v1.0.0` installs and `v1.0.1–v1.2.0` installs auto-update cleanly to `v1.2.1+`.
- **Optional Free Windows Code Signing (Zero SmartScreen Warnings):**
  - Publish a free `.msix` package on the **Microsoft Store** (Individual Developer Accounts are **$0 / free** at `storedeveloper.microsoft.com`, and Microsoft signs the `.msix` for free upon certification).

---

## 2. Major Performance & Architecture Overhaul Completed (`v1.0.1`)

### Rust / Tauri Backend (`src-tauri/`)
- **Modularized the 1,259-line `lib.rs` monolith** into 6 focused modules:
  - `src-tauri/src/fs_io.rs` — async file reads, faster `list_supported_files_in_dir` (`entry.file_type()` + `sort_by_cached_key`).
  - `src-tauri/src/session.rs` — `OnceLock` cached session path, collision-free atomic temp writes (`AtomicU64` + PID), async manifest/blob reads & pruning.
  - `src-tauri/src/explorer.rs` — replaced `gui_heartbeat.txt` (was ~2,571 SSD writes/hr!) with a zero-write exclusive OS file lock (`share_mode(0)`), stale queue filtering, checked `reg.exe` exit status, and async registry commands.
  - `src-tauri/src/updater.rs` — fixed WinHTTP silent truncation bug, added RAII `WinHttpHandle`, timeouts, reusable 64 KB buffer, streaming download to `BufWriter<File>`, and updated User-Agent.
  - `src-tauri/src/scanner.rs` — async WIA listing/scanning off UI thread + RAII `TempDirGuard`.
  - `src-tauri/src/ocr.rs` — pre-allocated line vector and earlier stream/decoder/bitmap drops.
- **Converted blocking Tauri commands to `async fn` + `spawn_blocking`** to prevent main-thread UI freezes.
- **Trimmed unused deps/targets:** Removed unused `tauri-plugin-fs` (`Cargo.toml`, `capabilities/default.json`, `package.json`) and unused mobile `crate-type`s (`staticlib`, `cdylib`).

### Frontend Bundle, Memory & Rendering (`src/`)
- **Code-Splitting & Shared Architecture:**
  - Created `src/types/editor.ts`, `src/utils/pdfjsInit.ts`, `src/utils/binaryUtils.ts`, `src/utils/dropPrefs.ts`, `src/utils/sheetCore.ts`, `src/hooks/useInViewport.ts`, and memoized `src/components/TabPane.tsx`.
  - `React.lazy` + `<Suspense>` for all 7 editors and 9 heavy modals; dynamic `import()` for `pdf-lib`, `xlsx`, `mammoth`, `docx`, `jszip`, `utif`, and `node-forge` (only loaded when signing or when raw PDF bytes contain `/ByteRange`).
  - Added `manualChunks` in `vite.config.ts`.
  - Deduplicated `BatchModal.tsx` to use `fileToPdf.ts`.
- **Zero Idle SSD Churn in Session Persistence (`App.tsx`):**
  - Added per-tab `editVersion` tracking + serialized persist promise (`persistPromiseRef`).
  - 30s checkpoint timer skips completely if no dirty tab has new unpersisted edits → **0 idle SSD writes/hour**.
  - Separated lightweight layout saves from heavy draft blob encoding; rAF-throttled split-pane dragging.
- **PDF, TIFF, Image & Export Efficiency:**
  - Added `IntersectionObserver` viewport virtualization in `PdfEditor.tsx` and `TiffFaxEditor.tsx` (reclaims off-screen & hidden-tab canvas GPU memory), split `PdfPageCard` effects so zoom never re-runs text/form extraction, pre-indexed AcroForm fields document-wide via `proxy.getFieldObjects()`, cancelled `PageThumb` render tasks, and rAF-coalesced `Ctrl+Wheel` zoom.
  - Fixed all `PDFDocumentProxy` leaks (unmount, unlock retry, compress, image export) and `ImageEditor` Blob URL leaks.
  - Fixed **production minification bug** in `pdfExport.ts` (`field.constructor.name` → `instanceof PDFTextField` etc.) and added streaming single-page compression (`streamCompressPdfToBytes`) using `canvas.toBlob()`.
  - Optimized `tiffIO.ts` (`Uint8ClampedArray` view with TS 5.8 `ArrayBuffer` cast + pre-allocated `packBitsEncode`), `pdfCompare.ts`, and `printEngine.ts`.
- **Office Editors, Modals & CSS:**
  - `ExcelEditor.tsx`: Single memoized `evaluateSheetGrid` pass (`O(1)` cell lookup, stats, and debounced search).
  - `PowerPointViewer.tsx`: On-demand `.pptx-print-deck` (50% less DOM during viewing), lazy sidebar thumbs, unique SVG marker IDs.
  - `TextEditor.tsx` / `WordEditor.tsx`: Single `<pre>` line gutter, debounced JSON/Markdown/word-count using reflow-free `textContent`.
  - `index.css`: Fixed broken `var(--bg-canvas)` → `var(--bg-app)`, reduced heavy `backdrop-filter: blur(18px)` on floating pills, replaced `transition: all`.

---

## 3. Security, Reliability & QA Overhaul Completed (`v1.1.0`)

- **True Permanent Redaction & Metadata Sanitization (`src/utils/pdfExport.ts`, `src/components/PdfEditor.tsx`):**
  - Pages containing `redact` annotations are permanently rasterized at 250 DPI lossless PNG on save/export/protect/sign/split/extract so underlying text, images, annotations, and form widgets are 100% destroyed (unredacted pages remain crisp selectable vectors).
  - Overlapping invisible OCR text lines inside redaction regions are stripped; non-overlapping OCR lines are preserved.
  - Document Info metadata (`Title`, `Author`, `Subject`, `Keywords`, `Creator`, `Producer`) and XMP `/Metadata` / `/PieceInfo` streams are automatically scrubbed on redacted saves, plus a dedicated **Sanitize & Scrub Metadata...** action in Tools.
  - Background session checkpoints (`getSessionDraft`) pass `permanentRedaction: false` so unsaved drafts remain non-destructive while editing.
- **AES-256 (PDF 2.0 / ISO 32000-2, V=5, R=6) Encryption (`src/utils/pdfSecurity.ts`):**
  - Replaced legacy MD5 + RC4-128 with Web Crypto native **AES-256-CBC (AESV3)**, ISO 32000-2 Algorithm 2.B hardened key derivation (SHA-256/384/512 + AES-128-CBC), `/Perms` verification block, binary-safe `PDFHexString` string encryption, and UTF-8/Unicode password support.
  - Fixed latent bug where editing/saving an already-unlocked encrypted PDF could corrupt encrypted streams (`unlockedProxies` support in `buildEditedPdfBytes`).
- **CSP Hardening, HTML Sanitization, Atomic Saves & Crash Resilience:**
  - Enabled strict Content Security Policy in `src-tauri/tauri.conf.json` (replacing `csp: null`).
  - Added hardened `src/utils/htmlSanitize.ts` (blocks `<script>`, `<svg>`, `<iframe>`, `<object>`, `on*`, obfuscated `javascript:` URLs, `data:image/svg+xml`, dangerous CSS `url()`/`expression()`/`@import`, untrusted `<input>`) wired into `.docx`, Markdown preview, `WordEditor` paste, and HTML-to-PDF export.
  - Upgraded `src-tauri/src/fs_io.rs` and `src-tauri/src/session.rs` to crash-safe atomic file writes (`create_new` temp file + `sync_all()` + Win32 `MoveFileExW(MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)`).
  - Added per-tab and root `src/components/ErrorBoundary.tsx` with error recovery + diagnostics copy.
- **CI Release Pipeline & Automated Regression Tests:**
  - Tightened `.github/workflows/release.yml` tag trigger from `*` to `v*` (preventing non-version tags like `dev-mod` from publishing) and gated release builds on `npm run build`, `npm test`, and `cargo test`.
  - Added Vitest suite (`src/__tests__/`) + Rust unit tests (`fs_io`, `session`, `updater`, `ocr`).

---

## 4. Phase 2 Distribution, Trust & Polish Completed (`v1.2.0`)

- **Rust Backend Efficiency (`src-tauri/src/explorer.rs`):**
  - Replaced the 600 ms `handoff/` polling loop with event-driven Win32 `FindFirstChangeNotificationW` + `WaitForSingleObject(INFINITE)` (**0 idle wakeups/sec**).
  - Replaced 21× `reg.exe` subprocess spawns with native `Win32_System_Registry` API calls (`RegOpenKeyExW`, `RegCreateKeyExW`, `RegSetValueExW`, `RegDeleteTreeW`) + RAII handle guards.
- **In-App Transparency, Diagnostics & Offline Mode (`src/utils/diagnostics.ts`, `src/components/AboutDiagnosticsModal.tsx`):**
  - Added **About, Privacy & Third-Party Licenses** modal (accessible from topbar `i`, Appearance Studio, and `Ctrl+K` Command Palette).
  - Added **Copy Diagnostics** (privacy-safe report with automatic filesystem path redaction and zero document content) + global runtime error ring buffer.
  - Added **Automatic GitHub Update Checks** toggle (in both About & Appearance Studio) so air-gapped or managed office PCs can disable startup update checks.
- **Release Checksums, Microsoft Store MSIX & WinGet Packaging:**
  - `.github/workflows/release.yml` now generates and publishes `SHA256SUMS.txt` alongside NSIS, MSI, and portable `.exe` on every `v*` release.
  - Added `.github/workflows/msix.yml` + `packaging/msix/AppxManifest.template.xml` for free Microsoft Store `.msix` signing (zero SmartScreen warnings).
  - Added `packaging/winget/generate-winget-manifests.ps1` for `winget install ahmray94.SnappyPDF`.
- **Public Open-Source Repo Polish:**
  - Added `.github/ISSUE_TEMPLATE/` (`bug_report.yml`, `feature_request.yml`), `CONTRIBUTING.md`, `SECURITY.md`, and refreshed `README.md`.

---

## 5. Phase 3 Power Features Completed (`v1.3.0`)

- **Smart Pattern Redaction (`src/utils/patternRedact.ts`, `src/components/SmartRedactModal.tsx`):**
  - Auto-scans all pages (including split PDF text spans & OCR layers) for SSNs, Luhn-verified Credit Cards, Emails, Phone Numbers, Dates, or Custom Keyword/Regex and marks matches for permanent destruction on Save.
- **Interactive Fillable Form Creator (`src/utils/pdfFormBuilder.ts`, `src/components/FormDesignerOverlay.tsx`):**
  - Drag/resize placement of real standard AcroForm fields (Text, Multiline, Checkbox, Dropdown, Date, Signature) on any PDF page — saved natively via `pdf-lib`.
- **Bookmark / Outline Editor, Auto-TOC & Bates Numbering (`src/utils/pdfBookmarksAndBates.ts`, `src/components/PdfToolsModals.tsx`):**
  - Create, rename, reorder, and delete PDF bookmarks directly in the Outline sidebar, write standard ISO 32000 `/Outlines` on save, insert a generated vector Table of Contents page (and auto-generate TOC + Bookmarks on Batch Combine!), and stamp sequential Bates numbers (`EXH-00001`).
- **Multi-Language Offline OCR & Batch OCR Queue (`src-tauri/src/ocr.rs`, `src/components/BatchModal.tsx`):**
  - Exposes all installed Windows OCR language packs (`list_ocr_languages` + `x-ocr-lang`) in both PDF Editor and Batch modal, plus **Batch OCR → Searchable PDFs** for entire folders of scanned files.
- **Windows Certificate Store & RFC 3161 Timestamped Signatures (`src-tauri/src/signing.rs`, `src/utils/pdfDigitalSign.ts`, `src/components/DigitalSignModal.tsx`):**
  - Lists and signs directly with Windows Personal Certificate Store certificates & smart cards via Win32 CryptoAPI `CryptSignMessage` (private keys never leave Windows), plus optional RFC 3161 TSA timestamping.
- **Space Audit, Lossless PDF Optimizer & PDF/A-2b Export (`src/utils/pdfOptimizeAndArchive.ts`, `src/components/PdfToolsModals.tsx`):**
  - Live per-category Space Usage Audit bar (Images / Fonts / Content / Other), vector-preserving **Lossless Optimize** preset, and archival **PDF/A-2b** export with XMP `pdfaid:part=2` / `conformance=B` + sRGB OutputIntent.
