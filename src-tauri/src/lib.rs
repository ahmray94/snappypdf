use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use tauri::ipc::{InvokeBody, Request, Response};

#[derive(Debug, Clone, Serialize)]
pub struct OcrLineResult {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct OcrPageResult {
    pub text: String,
    pub lines: Vec<OcrLineResult>,
    pub image_width: u32,
    pub image_height: u32,
}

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

#[tauri::command]
fn list_supported_files_in_dir(dir: String) -> Result<Vec<String>, String> {
    let supported = [
        "pdf", "tif", "tiff", "png", "jpg", "jpeg", "webp", "bmp", "gif", "docx", "xlsx", "xls",
        "csv",
    ];
    let mut files = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| format!("Failed to read folder '{}': {}", dir, e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if supported.contains(&ext.to_lowercase().as_str()) {
                    if let Some(s) = path.to_str() {
                        files.push(s.to_string());
                    }
                }
            }
        }
    }
    files.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    Ok(files)
}

#[tauri::command]
fn run_ocr_on_png(request: Request<'_>) -> Result<OcrPageResult, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => run_windows_ocr(bytes),
        InvokeBody::Json(_) => Err("Expected raw PNG bytes payload".to_string()),
    }
}

#[cfg(windows)]
pub fn run_windows_ocr(png_bytes: &[u8]) -> Result<OcrPageResult, String> {
    use windows::{
        core::HSTRING,
        Globalization::Language,
        Graphics::Imaging::BitmapDecoder,
        Media::Ocr::OcrEngine,
        Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
    };

    let stream = InMemoryRandomAccessStream::new()
        .map_err(|e| format!("OCR stream init failed: {}", e))?;
    let writer = DataWriter::CreateDataWriter(&stream)
        .map_err(|e| format!("OCR writer init failed: {}", e))?;
    writer
        .WriteBytes(png_bytes)
        .map_err(|e| format!("OCR write bytes failed: {}", e))?;
    writer
        .StoreAsync()
        .map_err(|e| format!("OCR store async failed: {}", e))?
        .join()
        .map_err(|e| format!("OCR store join failed: {}", e))?;
    let _ = writer.DetachStream();

    stream
        .Seek(0)
        .map_err(|e| format!("OCR stream seek failed: {}", e))?;

    let decoder = BitmapDecoder::CreateAsync(&stream)
        .map_err(|e| format!("OCR bitmap decoder create failed: {}", e))?
        .join()
        .map_err(|e| format!("OCR bitmap decode failed: {}", e))?;

    let bitmap = decoder
        .GetSoftwareBitmapAsync()
        .map_err(|e| format!("OCR get bitmap async failed: {}", e))?
        .join()
        .map_err(|e| format!("OCR get bitmap failed: {}", e))?;

    let img_w = bitmap
        .PixelWidth()
        .map_err(|e| format!("OCR pixel width failed: {}", e))?
        .max(1) as u32;
    let img_h = bitmap
        .PixelHeight()
        .map_err(|e| format!("OCR pixel height failed: {}", e))?
        .max(1) as u32;

    let engine = OcrEngine::TryCreateFromUserProfileLanguages().or_else(|_| {
        let lang = Language::CreateLanguage(&HSTRING::from("en-US"))?;
        OcrEngine::TryCreateFromLanguage(&lang)
    })
    .map_err(|e| format!("Windows OCR engine unavailable (check Windows language pack): {}", e))?;

    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("OCR recognize async failed: {}", e))?
        .join()
        .map_err(|e| format!("OCR recognize failed: {}", e))?;

    let full_text = result
        .Text()
        .map_err(|e| format!("OCR text read failed: {}", e))?
        .to_string();

    let mut lines_out = Vec::new();
    let lines = result
        .Lines()
        .map_err(|e| format!("OCR lines read failed: {}", e))?;

    let w_f = img_w as f64;
    let h_f = img_h as f64;

    for line in lines {
        let text = line.Text().map(|s| s.to_string()).unwrap_or_default();
        if text.trim().is_empty() {
            continue;
        }
        let mut min_x = f64::INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_x = 0.0_f64;
        let mut max_y = 0.0_f64;

        if let Ok(words) = line.Words() {
            for word in words {
                if let Ok(rect) = word.BoundingRect() {
                    let x0 = rect.X as f64;
                    let y0 = rect.Y as f64;
                    let x1 = x0 + rect.Width as f64;
                    let y1 = y0 + rect.Height as f64;
                    if x0 < min_x {
                        min_x = x0;
                    }
                    if y0 < min_y {
                        min_y = y0;
                    }
                    if x1 > max_x {
                        max_x = x1;
                    }
                    if y1 > max_y {
                        max_y = y1;
                    }
                }
            }
        }

        if min_x.is_finite() && min_y.is_finite() && max_x > min_x && max_y > min_y {
            lines_out.push(OcrLineResult {
                text,
                x: (min_x / w_f).clamp(0.0, 1.0),
                y: (min_y / h_f).clamp(0.0, 1.0),
                width: ((max_x - min_x) / w_f).clamp(0.0, 1.0),
                height: ((max_y - min_y) / h_f).clamp(0.0, 1.0),
            });
        }
    }

    Ok(OcrPageResult {
        text: full_text,
        lines: lines_out,
        image_width: img_w,
        image_height: img_h,
    })
}

#[cfg(not(windows))]
pub fn run_windows_ocr(_png_bytes: &[u8]) -> Result<OcrPageResult, String> {
    Err("Built-in offline OCR requires Windows 10/11.".to_string())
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
            get_startup_files,
            list_supported_files_in_dir,
            run_ocr_on_png
        ])
        .run(tauri::generate_context!())
        .expect("error while running SnappyPDF");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(windows)]
    fn test_windows_ocr_runs_on_icon_png() {
        let icon_bytes = include_bytes!("../icons/128x128@2x.png");
        let res = run_windows_ocr(icon_bytes);
        assert!(res.is_ok(), "Windows OCR engine failed: {:?}", res.err());
        let page = res.unwrap();
        assert_eq!(page.image_width, 256);
        assert_eq!(page.image_height, 256);
    }
}
