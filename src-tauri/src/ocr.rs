use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};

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

#[derive(Debug, Clone, Serialize)]
pub struct OcrLanguageInfo {
    pub tag: String,
    pub display_name: String,
}

#[tauri::command]
pub fn list_ocr_languages() -> Vec<OcrLanguageInfo> {
    #[cfg(not(windows))]
    {
        Vec::new()
    }
    #[cfg(windows)]
    {
        use windows::Media::Ocr::OcrEngine;
        let mut out = Vec::new();
        if let Ok(langs) = OcrEngine::AvailableRecognizerLanguages() {
            for lang in langs {
                let tag = lang.LanguageTag().map(|s| s.to_string()).unwrap_or_default();
                if tag.is_empty() {
                    continue;
                }
                let display_name = lang
                    .DisplayName()
                    .map(|s| s.to_string())
                    .unwrap_or_else(|_| tag.clone());
                out.push(OcrLanguageInfo { tag, display_name });
            }
        }
        out
    }
}

#[tauri::command]
pub fn run_ocr_on_png(request: Request<'_>) -> Result<OcrPageResult, String> {
    let lang_tag = request
        .headers()
        .get("x-ocr-lang")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    match request.body() {
        InvokeBody::Raw(bytes) => run_windows_ocr_with_lang(bytes, lang_tag.as_deref()),
        InvokeBody::Json(_) => Err("Expected raw PNG bytes payload".to_string()),
    }
}

#[cfg(test)]
pub fn run_windows_ocr(png_bytes: &[u8]) -> Result<OcrPageResult, String> {
    run_windows_ocr_with_lang(png_bytes, None)
}

#[cfg(windows)]
pub fn run_windows_ocr_with_lang(
    png_bytes: &[u8],
    lang_tag: Option<&str>,
) -> Result<OcrPageResult, String> {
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
    drop(writer);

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

    // Release encoded PNG stream & WIC decoder before running OCR recognition
    drop(decoder);
    drop(stream);

    let img_w = bitmap
        .PixelWidth()
        .map_err(|e| format!("OCR pixel width failed: {}", e))?
        .max(1) as u32;
    let img_h = bitmap
        .PixelHeight()
        .map_err(|e| format!("OCR pixel height failed: {}", e))?
        .max(1) as u32;

    let engine = if let Some(tag) = lang_tag {
        let lang = Language::CreateLanguage(&HSTRING::from(tag))
            .map_err(|e| format!("Invalid OCR language '{}': {}", tag, e))?;
        OcrEngine::TryCreateFromLanguage(&lang).map_err(|e| {
            format!(
                "Windows OCR language '{}' is not installed on this PC: {}",
                tag, e
            )
        })?
    } else {
        OcrEngine::TryCreateFromUserProfileLanguages()
            .or_else(|_| {
                let lang = Language::CreateLanguage(&HSTRING::from("en-US"))?;
                OcrEngine::TryCreateFromLanguage(&lang)
            })
            .map_err(|e| {
                format!(
                    "Windows OCR engine unavailable (check Windows language pack): {}",
                    e
                )
            })?
    };

    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("OCR recognize async failed: {}", e))?
        .join()
        .map_err(|e| format!("OCR recognize failed: {}", e))?;

    drop(bitmap);

    let full_text = result
        .Text()
        .map_err(|e| format!("OCR text read failed: {}", e))?
        .to_string();

    let lines = result
        .Lines()
        .map_err(|e| format!("OCR lines read failed: {}", e))?;
    let mut lines_out = Vec::with_capacity(lines.Size().unwrap_or(0) as usize);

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
pub fn run_windows_ocr_with_lang(
    _png_bytes: &[u8],
    _lang_tag: Option<&str>,
) -> Result<OcrPageResult, String> {
    Err("Built-in offline OCR requires Windows 10/11.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(windows)]
    fn test_windows_ocr_runs_on_icon_png() {
        use windows::Media::Ocr::OcrEngine;
        let has_langs = OcrEngine::AvailableRecognizerLanguages()
            .map(|langs| langs.Size().unwrap_or(0) > 0)
            .unwrap_or(false);
        if !has_langs {
            eprintln!("Skipping Windows OCR test: no OCR language packs installed (e.g. Windows Server CI).");
            return;
        }
        let icon_bytes = include_bytes!("../icons/128x128@2x.png");
        let res = run_windows_ocr(icon_bytes);
        assert!(res.is_ok(), "Windows OCR engine failed: {:?}", res.err());
        let page = res.unwrap();
        assert_eq!(page.image_width, 256);
        assert_eq!(page.image_height, 256);
    }
}
