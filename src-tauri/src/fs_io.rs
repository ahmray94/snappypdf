use std::fs;
use tauri::ipc::{InvokeBody, Request, Response};

pub const SUPPORTED_EXTENSIONS: &[&str] = &[
    "pdf", "tif", "tiff", "png", "jpg", "jpeg", "webp", "bmp", "gif", "docx", "xlsx", "xls",
    "csv", "pptx", "txt", "md", "markdown", "rtf", "json", "log",
];

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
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
        InvokeBody::Raw(bytes) => {
            fs::write(&path, bytes).map_err(|e| format!("Failed to write '{}': {}", path, e))?;
            Ok(())
        }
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
