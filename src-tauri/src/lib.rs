use std::fs;
use std::path::PathBuf;
use tauri::ipc::{InvokeBody, Request, Response};

#[tauri::command]
fn read_file_bytes(path: String) -> Result<Response, String> {
    let data = fs::read(&path).map_err(|e| format!("Failed to read '{}': {}", path, e))?;
    Ok(Response::new(data))
}

#[tauri::command]
fn write_file_bytes(request: Request<'_>) -> Result<(), String> {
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
fn get_startup_files() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter(|arg| PathBuf::from(arg).is_file())
        .collect()
}

fn percent_decode(input: &str) -> String {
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            read_file_bytes,
            write_file_bytes,
            get_startup_files
        ])
        .run(tauri::generate_context!())
        .expect("error while running SnappyPDF");
}
