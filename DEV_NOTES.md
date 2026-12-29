# SnappyPDF — Development Notes & Cross-PC Handoff

> **Last Updated:** 2026-12-28 (v1.0.1)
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

## 3. Immediate Next Steps on Your Other PC

1. **Pull latest `main`** in GitHub Desktop on your other PC (includes `v1.0.1` optimizations + `tiffIO.ts` TS 5.8 fix).
2. **Check GitHub Actions Run `52419582389`** (`https://github.com/ahmray94/snappypdf/actions/runs/52419582389`) to confirm the `v1.0.1` Windows build succeeded and published `SnappyPDF_1.0.1_x64-setup.exe`, `.msi`, and `snappypdf.exe` to `ahmray94/snappypdf-releases`.
   - If you want to test locally on your build PC first: `npm install`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`.
3. **Install `v1.0.1` once manually** from `ahmray94/snappypdf-releases` (so the new public auto-updater replaces `v1.0.0`'s private-repo URL).
4. **Optional Future Polish:**
   - Replace the 600ms `handoff/` read loop in `src-tauri/src/explorer.rs` with Win32 `FindFirstChangeNotificationW` (tested locally with `cargo check`) for literally 0 idle wakeups/sec.
   - Replace 21× `reg.exe` spawns in `explorer.rs` with direct `Win32_System_Registry` calls (tested locally with `cargo check`).
   - Add an **MSIX** packaging workflow when ready to submit SnappyPDF to the **Microsoft Store** (free trusted Windows code signing + monetization).
   - Switch `LICENSE` to proprietary before shipping paid/Pro features.
