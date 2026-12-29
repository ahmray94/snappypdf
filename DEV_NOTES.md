# SnappyPDF — Development Notes & Cross-PC Handoff

> **Last Updated:** 2026-12-29 (v1.1.0 — Phase 1 Commercial Readiness)
> **Private Source Repo:** `ahmray94/snappypdf` (Private)
> **Public Showcase & Releases Repo:** `ahmray94/snappypdf-releases` (Public — zero source code)

Use this file to catch up instantly when switching PCs. Just tell Antigravity: *"Read `DEV_NOTES.md` and pick up where we left off."*

---

## 1. Repository, Resume & Monetization Setup

- **Two-Repo Architecture:**
  - **`ahmray94/snappypdf` (Private):** Full source code + GitHub Actions CI. Never publicly visible.
  - **`ahmray94/snappypdf-releases` (Public):** Recruiter-ready showcase `README.md` (with Mermaid architecture diagram + engineering highlights + "read-only source access on request") and public Windows binary releases (`*-setup.exe`, `*.msi`, `snappypdf.exe`).
  - **Resume URL:** `https://github.com/ahmray94/snappypdf-releases`
- **CI Publishing Secret:**
  - `RELEASES_TOKEN` secret added in `ahmray94/snappypdf` → Settings → Secrets and variables → Actions (Fine-Grained PAT scoped *only* to `ahmray94/snappypdf-releases` with `Contents: Read and write`).
  - `.github/workflows/release.yml` builds via `npm run tauri build` and publishes NSIS setup, MSI, and portable `snappypdf.exe` to `ahmray94/snappypdf-releases`.
- **Auto-Updater:**
  - `src-tauri/src/updater.rs` now points to `GITHUB_REPO = "ahmray94/snappypdf-releases"`.
  - Note: Existing `v1.0.0` installs pointed to the now-private repo and need **one manual install** of `v1.0.1+`; all future versions auto-update cleanly from `snappypdf-releases`.
- **Commercialization & Windows Code Signing Plan:**
  - **All dependencies are commercially permissive** (MIT / Apache-2.0 / BSD / ISC — zero GPL-only or AGPL libraries). Just keep a "Third-Party Licenses" notice when distributing commercially.
  - **Free Windows Signing + Zero SmartScreen Warnings:** Publish an `.msix` package on the **Microsoft Store** (Individual Developer Accounts are **$0 / free** at `storedeveloper.microsoft.com`, Microsoft signs the `.msix` for free upon certification, and supports paid apps/trials/IAP).
  - **Alternative direct `.exe` signing later:** Microsoft Artifact Signing (formerly Azure Trusted Signing) at `$9.99/mo` (US/Canada individuals).
  - **Optional TODO before paid/Pro features:** Switch `LICENSE` in the private repo from MIT to proprietary ("All Rights Reserved") for new versions going forward.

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

## 3. Phase 1 Commercial Readiness Completed (`v1.1.0`)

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

## 4. Next Steps (Phase 2 & Polish)

1. **Delete accidental `dev-mod` release** on `ahmray94/snappypdf-releases` (if still present) so `v1.1.0` is cleanly the latest public release.
2. **Install `v1.1.0` once manually** on PCs still running `v1.0.0` (so the auto-updater uses `snappypdf-releases`).
3. **Phase 2 — Commercial Monetization & Store Signing:**
   - Add Microsoft Store `.msix` packaging workflow (free trusted Windows code signing, zero SmartScreen warnings).
   - Add offline Ed25519 license verification + Merchant of Record (Paddle / Lemon Squeezy / Store IAP) + Free vs. Pro tier boundaries.
   - Switch `LICENSE` to proprietary EULA + add in-app **About & Third-Party Licenses** dialog.
4. **Optional Rust Polish:**
   - Replace the 600ms `handoff/` read loop in `src-tauri/src/explorer.rs` with Win32 `FindFirstChangeNotificationW`.
   - Replace 21× `reg.exe` spawns in `explorer.rs` with direct `Win32_System_Registry` calls.
