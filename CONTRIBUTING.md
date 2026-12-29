# Contributing to SnappyPDF

SnappyPDF is **100% free and open source (MIT)**. Bug reports, documentation fixes, tests, and pull requests are all welcome!

## Local Setup (Windows 10 / 11)

1. Install [Node.js 22+ / 24 LTS](https://nodejs.org/), [Rust (`rustup`)](https://rustup.rs/), and Visual Studio Build Tools (**Desktop development with C++**).
2. Install dependencies:
   ```powershell
   npm install
   ```
3. Run in desktop dev mode:
   ```powershell
   npm run tauri dev
   ```

## Before Opening a Pull Request

Please run all checks locally so CI passes cleanly:

```powershell
npm run build
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

## Design Principles

- **100% Offline & Private:** Never add telemetry, analytics, cloud uploads, or remote script dependencies.
- **Fast & Lightweight:** Lazy-load heavy document libraries (`pdf-lib`, `xlsx`, `mammoth`, `docx`, `jszip`, `utif`, `node-forge`) and keep idle CPU / SSD writes at zero.
- **Safe File Handling:** Preserve crash-safe atomic writes (`write_file_atomically`), strict CSP, and HTML sanitization for untrusted documents.
