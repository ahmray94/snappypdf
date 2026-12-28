use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::ipc::{InvokeBody, Request, Response};

const GITHUB_REPO: &str = "ahmray94/snappypdf";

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
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub installer_url: Option<String>,
    pub installer_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    assets: Vec<GitHubAsset>,
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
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
        "csv", "txt", "md", "markdown", "rtf", "json", "log",
    ];
    let mut files = Vec::new();
    let entries =
        fs::read_dir(&dir).map_err(|e| format!("Failed to read folder '{}': {}", dir, e))?;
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

#[tauri::command]
fn check_github_update() -> Result<UpdateCheckResult, String> {
    let url = format!("https://api.github.com/repos/{}/releases/latest", GITHUB_REPO);
    let body_bytes = winhttp_get(&url)?;
    let release: GitHubRelease = serde_json::from_slice(&body_bytes)
        .map_err(|e| format!("Could not parse GitHub release response: {}", e))?;

    let current = env!("CARGO_PKG_VERSION").to_string();
    let latest = release.tag_name.clone();
    let has_update = is_newer_version(&current, &latest);

    // Prefer NSIS setup.exe, fall back to .msi or snappypdf.exe
    let picked_asset = release
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".msi"))
        })
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".exe"))
        });

    Ok(UpdateCheckResult {
        current_version: current,
        latest_version: latest,
        has_update,
        release_name: release.name.unwrap_or_else(|| release.tag_name.clone()),
        release_notes: release.body.unwrap_or_default(),
        release_url: release.html_url,
        installer_url: picked_asset.map(|a| a.browser_download_url.clone()),
        installer_name: picked_asset.map(|a| a.name.clone()),
    })
}

#[tauri::command]
fn download_and_install_update(
    installer_url: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let expected_prefix = format!("https://github.com/{}/releases/download/", GITHUB_REPO);
    let lower_url = installer_url.to_lowercase();
    if !installer_url.starts_with(&expected_prefix)
        || !(lower_url.ends_with(".exe") || lower_url.ends_with(".msi"))
    {
        return Err("Blocked untrusted update URL.".to_string());
    }

    let bytes = winhttp_get(&installer_url)?;
    let is_msi = lower_url.ends_with(".msi");
    let file_name = if is_msi {
        "SnappyPDF_Update.msi"
    } else {
        "SnappyPDF_Update_Setup.exe"
    };
    let temp_path = std::env::temp_dir().join(file_name);
    fs::write(&temp_path, &bytes)
        .map_err(|e| format!("Failed to save update installer: {}", e))?;

    if is_msi {
        std::process::Command::new("msiexec")
            .arg("/i")
            .arg(&temp_path)
            .spawn()
            .map_err(|e| format!("Failed to launch MSI updater: {}", e))?;
    } else {
        std::process::Command::new(&temp_path)
            .spawn()
            .map_err(|e| format!("Failed to launch setup updater: {}", e))?;
    }

    // Close running SnappyPDF so the installer can replace files cleanly
    app.exit(0);
    Ok(())
}

pub fn parse_semver(ver: &str) -> (u32, u32, u32) {
    let digits: Vec<u32> = ver
        .trim()
        .trim_start_matches(|c: char| !c.is_ascii_digit())
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<u32>().ok())
        .collect();
    (
        *digits.first().unwrap_or(&0),
        *digits.get(1).unwrap_or(&0),
        *digits.get(2).unwrap_or(&0),
    )
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

#[cfg(windows)]
fn winhttp_get(url: &str) -> Result<Vec<u8>, String> {
    use windows::{
        core::{HSTRING, PCWSTR},
        Win32::Networking::WinHttp::{
            WinHttpCloseHandle, WinHttpConnect, WinHttpCrackUrl, WinHttpOpen, WinHttpOpenRequest,
            WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData,
            WinHttpReceiveResponse, WinHttpSendRequest, URL_COMPONENTS,
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE, WINHTTP_INTERNET_SCHEME,
            WINHTTP_OPEN_REQUEST_FLAGS, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
        },
    };

    unsafe {
        let url_wide: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        let mut host_buf = vec![0u16; 256];
        let mut path_buf = vec![0u16; 2048];
        let mut comps = URL_COMPONENTS {
            dwStructSize: std::mem::size_of::<URL_COMPONENTS>() as u32,
            lpszHostName: windows::core::PWSTR(host_buf.as_mut_ptr()),
            dwHostNameLength: host_buf.len() as u32,
            lpszUrlPath: windows::core::PWSTR(path_buf.as_mut_ptr()),
            dwUrlPathLength: path_buf.len() as u32,
            ..Default::default()
        };

        WinHttpCrackUrl(&url_wide[..url_wide.len() - 1], 0, &mut comps)
            .map_err(|e| format!("Invalid URL '{}': {}", url, e))?;

        let host = String::from_utf16_lossy(&host_buf[..comps.dwHostNameLength as usize]);
        let path = String::from_utf16_lossy(&path_buf[..comps.dwUrlPathLength as usize]);
        let is_https = comps.nScheme == WINHTTP_INTERNET_SCHEME(2); // INTERNET_SCHEME_HTTPS
        let port = comps.nPort;

        let ua = HSTRING::from("SnappyPDF-Updater/0.6");
        let h_session = WinHttpOpen(
            PCWSTR(ua.as_ptr()),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        );
        if h_session.is_null() {
            return Err("WinHttpOpen failed".to_string());
        }

        let host_h = HSTRING::from(host.as_str());
        let h_connect = WinHttpConnect(h_session, PCWSTR(host_h.as_ptr()), port, 0);
        if h_connect.is_null() {
            let _ = WinHttpCloseHandle(h_session);
            return Err("WinHttpConnect failed".to_string());
        }

        let verb_h = HSTRING::from("GET");
        let path_h = HSTRING::from(path.as_str());
        let flags = if is_https {
            WINHTTP_FLAG_SECURE
        } else {
            WINHTTP_OPEN_REQUEST_FLAGS(0)
        };
        let h_request = WinHttpOpenRequest(
            h_connect,
            PCWSTR(verb_h.as_ptr()),
            PCWSTR(path_h.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            std::ptr::null(),
            flags,
        );
        if h_request.is_null() {
            let _ = WinHttpCloseHandle(h_connect);
            let _ = WinHttpCloseHandle(h_session);
            return Err("WinHttpOpenRequest failed".to_string());
        }

        let headers_wide: Vec<u16> = "Accept: application/vnd.github+json\r\n"
            .encode_utf16()
            .collect();
        let send_res = WinHttpSendRequest(
            h_request,
            Some(&headers_wide),
            None,
            0,
            0,
            0,
        );
        if let Err(e) = send_res {
            let _ = WinHttpCloseHandle(h_request);
            let _ = WinHttpCloseHandle(h_connect);
            let _ = WinHttpCloseHandle(h_session);
            return Err(format!("Network request failed: {}", e));
        }

        if let Err(e) = WinHttpReceiveResponse(h_request, std::ptr::null_mut()) {
            let _ = WinHttpCloseHandle(h_request);
            let _ = WinHttpCloseHandle(h_connect);
            let _ = WinHttpCloseHandle(h_session);
            return Err(format!("Network response failed: {}", e));
        }

        let mut status_code: u32 = 0;
        let mut status_len: u32 = std::mem::size_of::<u32>() as u32;
        let _ = WinHttpQueryHeaders(
            h_request,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some((&mut status_code as *mut u32) as *mut _),
            &mut status_len,
            std::ptr::null_mut(),
        );

        let mut result_bytes = Vec::new();
        loop {
            let mut avail: u32 = 0;
            if WinHttpQueryDataAvailable(h_request, &mut avail).is_err() || avail == 0 {
                break;
            }
            let mut chunk = vec![0u8; avail as usize];
            let mut read: u32 = 0;
            if WinHttpReadData(h_request, chunk.as_mut_ptr() as *mut _, avail, &mut read).is_err()
                || read == 0
            {
                break;
            }
            result_bytes.extend_from_slice(&chunk[..read as usize]);
        }

        let _ = WinHttpCloseHandle(h_request);
        let _ = WinHttpCloseHandle(h_connect);
        let _ = WinHttpCloseHandle(h_session);

        if status_code >= 400 {
            return Err(format!("GitHub returned HTTP {}", status_code));
        }

        Ok(result_bytes)
    }
}

#[cfg(not(windows))]
fn winhttp_get(_url: &str) -> Result<Vec<u8>, String> {
    Err("Built-in GitHub updater requires Windows.".to_string())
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

    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .or_else(|_| {
            let lang = Language::CreateLanguage(&HSTRING::from("en-US"))?;
            OcrEngine::TryCreateFromLanguage(&lang)
        })
        .map_err(|e| {
            format!(
                "Windows OCR engine unavailable (check Windows language pack): {}",
                e
            )
        })?;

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
            get_app_version,
            read_file_bytes,
            write_file_bytes,
            get_startup_files,
            list_supported_files_in_dir,
            run_ocr_on_png,
            check_github_update,
            download_and_install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running SnappyPDF");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_semver_comparison() {
        assert!(is_newer_version("0.4.0", "v0.5.0"));
        assert!(is_newer_version("0.5.0", "v0.5.1"));
        assert!(!is_newer_version("0.5.0", "v0.5.0"));
        assert!(!is_newer_version("0.5.0", "v0.4.9"));
    }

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
