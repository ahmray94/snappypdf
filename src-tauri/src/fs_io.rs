use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::ipc::{InvokeBody, Request, Response};

pub const SUPPORTED_EXTENSIONS: &[&str] = &[
    "pdf", "tif", "tiff", "png", "jpg", "jpeg", "webp", "bmp", "gif",
    "docx", "dotx", "docm", "dotm",
    "xlsx", "xls", "xlsm", "xlsb", "xltx", "xltm", "csv",
    "pptx", "ppsx", "potx", "pptm", "ppsm",
    "eml", "msg", "ics", "vcf",
    "txt", "md", "markdown", "rtf", "json", "log",
];

static ATOMIC_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Crash-safe atomic file write:
/// 1. Writes complete payload to a unique temp file in the target's parent directory.
/// 2. Calls `sync_all()` to flush data to disk before replacing the destination.
/// 3. Atomically replaces the target via Win32 `MoveFileExW(MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)`
///    on Windows (or `fs::rename` on Unix), cleaning up the temp file on any error so existing user
///    files are never truncated or half-written.
pub fn write_file_atomically(target: &Path, data: &[u8]) -> Result<(), String> {
    let parent = match target.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };

    let pid = std::process::id();
    let seq = ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!(".snappypdf_tmp_{}_{}.tmp", pid, seq);
    let tmp_path: PathBuf = parent.join(tmp_name);

    let write_result = (|| -> Result<(), String> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("Failed to create temp file '{}': {}", tmp_path.display(), e))?;
        file.write_all(data)
            .map_err(|e| format!("Failed to write temp file '{}': {}", tmp_path.display(), e))?;
        file.sync_all()
            .map_err(|e| format!("Failed to flush temp file '{}': {}", tmp_path.display(), e))?;
        Ok(())
    })();

    if let Err(err) = write_result {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = replace_file_atomically(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    Ok(())
}

#[cfg(windows)]
fn replace_file_atomically(src: &Path, dst: &Path) -> Result<(), String> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };

    let src_h = HSTRING::from(src.as_os_str());
    let dst_h = HSTRING::from(dst.as_os_str());
    unsafe {
        MoveFileExW(
            PCWSTR(src_h.as_ptr()),
            PCWSTR(dst_h.as_ptr()),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
        .map_err(|e| format!("Failed to atomically replace '{}': {}", dst.display(), e))
    }
}

#[cfg(not(windows))]
fn replace_file_atomically(src: &Path, dst: &Path) -> Result<(), String> {
    fs::rename(src, dst)
        .map_err(|e| format!("Failed to atomically replace '{}': {}", dst.display(), e))
}

#[tauri::command]
pub async fn read_file_bytes(path: String) -> Result<Response, String> {
    let data = tauri::async_runtime::spawn_blocking(move || {
        fs::read(&path).map_err(|e| format!("Failed to read '{}': {}", path, e))
    })
    .await
    .map_err(|e| format!("File read task failed: {}", e))??;
    Ok(Response::new(data))
}

#[tauri::command]
pub fn write_file_bytes(request: Request<'_>) -> Result<(), String> {
    let path_header = request
        .headers()
        .get("x-file-path")
        .ok_or_else(|| "Missing x-file-path header".to_string())?;
    let encoded_path = path_header
        .to_str()
        .map_err(|e| format!("Invalid path header: {}", e))?;
    let path = percent_decode(encoded_path);

    match request.body() {
        InvokeBody::Raw(bytes) => write_file_atomically(Path::new(&path), bytes),
        InvokeBody::Json(_) => Err("Expected raw binary payload".to_string()),
    }
}

#[tauri::command]
pub async fn list_supported_files_in_dir(dir: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut files = Vec::new();
        let entries =
            fs::read_dir(&dir).map_err(|e| format!("Failed to read folder '{}': {}", dir, e))?;
        for entry in entries.flatten() {
            let is_file = entry.file_type().map(|t| t.is_file()).unwrap_or(false);
            if !is_file {
                continue;
            }
            let path = entry.path();
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if SUPPORTED_EXTENSIONS.contains(&ext.to_lowercase().as_str()) {
                    if let Some(s) = path.to_str() {
                        files.push(s.to_string());
                    }
                }
            }
        }
        files.sort_by_cached_key(|s| s.to_lowercase());
        Ok(files)
    })
    .await
    .map_err(|e| format!("Directory scan task failed: {}", e))?
}

fn should_skip_search_dir(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".git" | "node_modules" | "target" | "$recycle.bin" | "system volume information"
    )
}

fn collect_supported_files_impl(
    root: &Path,
    include_subfolders: bool,
    max_files: usize,
) -> Result<Vec<String>, String> {
    if !root.is_dir() {
        return Err(format!("Folder does not exist: '{}'", root.display()));
    }
    let cap = max_files.clamp(1, 2000);
    let max_depth: usize = if include_subfolders { 12 } else { 0 };
    let mut files = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        if files.len() >= cap {
            break;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if files.len() >= cap {
                break;
            }
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if ft.is_dir() {
                if depth < max_depth {
                    let skip = entry
                        .file_name()
                        .to_str()
                        .map(should_skip_search_dir)
                        .unwrap_or(false);
                    if !skip {
                        stack.push((path, depth + 1));
                    }
                }
                continue;
            }
            if !ft.is_file() {
                continue;
            }
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if SUPPORTED_EXTENSIONS.contains(&ext.to_lowercase().as_str()) {
                    if let Some(s) = path.to_str() {
                        files.push(s.to_string());
                    }
                }
            }
        }
    }

    files.sort_by_cached_key(|s| s.to_lowercase());
    Ok(files)
}

#[tauri::command]
pub async fn list_supported_files_recursive(
    dir: String,
    include_subfolders: bool,
    max_files: Option<usize>,
) -> Result<Vec<String>, String> {
    let limit = max_files.unwrap_or(500);
    tauri::async_runtime::spawn_blocking(move || {
        collect_supported_files_impl(Path::new(&dir), include_subfolders, limit)
    })
    .await
    .map_err(|e| format!("Recursive directory scan task failed: {}", e))?
}

pub fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_percent_decode_paths() {
        assert_eq!(
            percent_decode("C%3A%5CUsers%5Ctest%20file%20%231.pdf"),
            "C:\\Users\\test file #1.pdf"
        );
        assert_eq!(percent_decode("caf%C3%A9.pdf"), "café.pdf");
    }

    #[test]
    fn test_write_file_atomically_create_overwrite_and_cleanup() {
        let dir = std::env::temp_dir().join(format!(
            "snappypdf_atomic_test_{}_{}",
            std::process::id(),
            ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("invoice_café_#1.pdf");

        // 1. Create new file
        write_file_atomically(&target, b"%PDF-1.7 initial payload").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"%PDF-1.7 initial payload");

        // 2. Atomically overwrite existing file
        let updated = vec![0xABu8; 65536];
        write_file_atomically(&target, &updated).unwrap();
        assert_eq!(fs::read(&target).unwrap(), updated);

        // 3. Ensure zero temp files remain
        let remaining: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(remaining, vec!["invoice_café_#1.pdf".to_string()]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_write_file_atomically_fails_on_missing_parent_without_panic() {
        let missing = std::env::temp_dir()
            .join("snappypdf_nonexistent_dir_999999")
            .join("doc.pdf");
        assert!(write_file_atomically(&missing, b"hello").is_err());
    }

    #[test]
    fn test_collect_supported_files_recursive_skips_git() {
        let root = std::env::temp_dir().join(format!(
            "snappypdf_rec_scan_test_{}_{}",
            std::process::id(),
            ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join("top.pdf"), b"%PDF").unwrap();
        fs::write(root.join("sub").join("nested.msg"), b"msg").unwrap();
        fs::write(root.join("sub").join("ignored.bin"), b"bin").unwrap();
        fs::write(root.join(".git").join("hidden.txt"), b"git").unwrap();

        let top_only = collect_supported_files_impl(&root, false, 100).unwrap();
        assert_eq!(top_only.len(), 1);
        assert!(top_only[0].ends_with("top.pdf"));

        let rec = collect_supported_files_impl(&root, true, 100).unwrap();
        assert_eq!(rec.len(), 2);
        assert!(rec.iter().any(|p| p.ends_with("top.pdf")));
        assert!(rec.iter().any(|p| p.ends_with("nested.msg")));
        assert!(!rec.iter().any(|p| p.contains(".git")));

        let _ = fs::remove_dir_all(&root);
    }
}
