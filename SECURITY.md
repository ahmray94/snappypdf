# Security Policy

## Privacy & Offline Architecture

SnappyPDF processes all documents **100% locally on your Windows PC**. It collects zero telemetry and makes zero network requests except optional GitHub Releases update checks (which can be disabled in **About & Diagnostics** or **Appearance Studio → Privacy & Updates**).

## Built-In Security Protections

- **True Permanent Redaction:** Pages containing redaction boxes are rasterized to lossless PNG and stripped of underlying text streams, overlapping OCR text, and document/XMP metadata on save.
- **AES-256 (PDF 2.0 / ISO 32000-2, V=5, R=6) Encryption:** Password-protected PDFs use Web Crypto AES-256-CBC (`AESV3`) and Algorithm 2.B hardened key derivation.
- **Strict Content Security Policy & HTML Sanitization:** Untrusted HTML from `.docx`, Markdown, and clipboard paste is sanitized before rendering, and Tauri enforces a strict CSP blocking remote scripts/frames.
- **Crash-Safe Atomic File Saves:** Saves flush to a temp file (`sync_all()`) and atomically replace via Win32 `MoveFileExW`.

## Reporting a Vulnerability

If you discover a security issue (for example, a redaction leak, XSS bypass in document parsing, or encryption flaw):

1. Please **do not** post exploit details publicly before a fix is ready.
2. Open a [GitHub Security Advisory](https://github.com/ahmray94/snappypdf/security/advisories/new) on `ahmray94/snappypdf` with reproduction steps and affected version.
3. We aim to acknowledge reports promptly and publish patched Windows binaries with updated `SHA256SUMS.txt`.
