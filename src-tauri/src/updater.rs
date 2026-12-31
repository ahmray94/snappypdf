use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::io::{BufWriter, Write};

const GITHUB_REPO: &str = "ahmray94/snappypdf";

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

#[tauri::command]
pub async fn check_github_update() -> Result<UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let url = format!(
            "https://api.github.com/repos/{}/releases/latest",
            GITHUB_REPO
        );
        let mut body_bytes = Vec::new();
        winhttp_get_to_writer(&url, &mut body_bytes)?;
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
    })
    .await
    .map_err(|e| format!("Update check task failed: {}", e))?
}

#[tauri::command]
pub async fn download_and_install_update(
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

    let (release_path, filename) = installer_url
        .rsplit_once('/')
        .ok_or_else(|| "Missing installer filename".to_string())?;
    let tag = release_path
        .strip_prefix(&expected_prefix)
        .ok_or_else(|| "Missing release tag".to_string())?;
    for part in [tag, filename] {
        if part.is_empty()
            || part == "."
            || part == ".."
            || !part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-+".contains(&b))
        {
            return Err("Invalid release tag or installer filename".to_string());
        }
    }
    let manifest_url = format!("{release_path}/SHA256SUMS.txt");
    let filename = filename.to_owned();
    let is_msi = lower_url.ends_with(".msi");
    let pid = std::process::id();
    let file_name = if is_msi {
        format!("SnappyPDF_Update_{}.msi", pid)
    } else {
        format!("SnappyPDF_Update_Setup_{}.exe", pid)
    };
    let temp_path = std::env::temp_dir().join(file_name);

    let dl_path = temp_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut manifest = Vec::new();
        winhttp_get_to_writer(&manifest_url, &mut manifest)?;
        let manifest = std::str::from_utf8(&manifest)
            .map_err(|_| "Release checksum manifest is not UTF-8".to_string())?;
        let expected = release_checksum(manifest, &filename)?;
        let file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&dl_path)
            .map_err(|e| format!("Failed to create installer temp file: {}", e))?;
        let mut writer = BufWriter::with_capacity(64 * 1024, file);
        let res = winhttp_get_to_writer(&installer_url, &mut writer).and_then(|_| {
            writer
                .flush()
                .map_err(|e| format!("Failed to flush installer: {}", e))
        });
        drop(writer);
        let res = res.and_then(|_| verify_installer_checksum(&dl_path, expected));
        if res.is_err() {
            let _ = fs::remove_file(&dl_path);
        }
        res
    })
    .await
    .map_err(|e| format!("Update download task failed: {}", e))??;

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

#[cfg(windows)]
struct WinHttpHandle(*mut std::ffi::c_void);

#[cfg(windows)]
impl Drop for WinHttpHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = windows::Win32::Networking::WinHttp::WinHttpCloseHandle(self.0);
            }
        }
    }
}

#[cfg(windows)]
fn winhttp_get_to_writer(url: &str, writer: &mut impl Write) -> Result<(), String> {
    use windows::{
        core::{HSTRING, PCWSTR},
        Win32::Networking::WinHttp::{
            WinHttpConnect, WinHttpCrackUrl, WinHttpOpen, WinHttpOpenRequest,
            WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData,
            WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetTimeouts, URL_COMPONENTS,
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
        let is_https = comps.nScheme == WINHTTP_INTERNET_SCHEME(2);
        let port = comps.nPort;

        let ua = HSTRING::from(concat!("SnappyPDF-Updater/", env!("CARGO_PKG_VERSION")));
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
        let session = WinHttpHandle(h_session);
        let _ = WinHttpSetTimeouts(session.0, 10_000, 10_000, 30_000, 30_000);

        let host_h = HSTRING::from(host.as_str());
        let h_connect = WinHttpConnect(session.0, PCWSTR(host_h.as_ptr()), port, 0);
        if h_connect.is_null() {
            return Err("WinHttpConnect failed".to_string());
        }
        let connect = WinHttpHandle(h_connect);

        let verb_h = HSTRING::from("GET");
        let path_h = HSTRING::from(path.as_str());
        let flags = if is_https {
            WINHTTP_FLAG_SECURE
        } else {
            WINHTTP_OPEN_REQUEST_FLAGS(0)
        };
        let h_request = WinHttpOpenRequest(
            connect.0,
            PCWSTR(verb_h.as_ptr()),
            PCWSTR(path_h.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            std::ptr::null(),
            flags,
        );
        if h_request.is_null() {
            return Err("WinHttpOpenRequest failed".to_string());
        }
        let request = WinHttpHandle(h_request);

        let headers_wide: Vec<u16> = "Accept: application/vnd.github+json\r\n"
            .encode_utf16()
            .collect();
        WinHttpSendRequest(request.0, Some(&headers_wide), None, 0, 0, 0)
            .map_err(|e| format!("Network request failed: {}", e))?;

        WinHttpReceiveResponse(request.0, std::ptr::null_mut())
            .map_err(|e| format!("Network response failed: {}", e))?;

        let mut status_code: u32 = 0;
        let mut status_len: u32 = std::mem::size_of::<u32>() as u32;
        let _ = WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some((&mut status_code as *mut u32) as *mut _),
            &mut status_len,
            std::ptr::null_mut(),
        );

        if status_code >= 400 {
            return Err(format!("GitHub returned HTTP {}", status_code));
        }

        // Reuse a single 64 KB buffer instead of allocating per chunk
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let mut avail: u32 = 0;
            WinHttpQueryDataAvailable(request.0, &mut avail)
                .map_err(|e| format!("Network download interrupted: {}", e))?;
            if avail == 0 {
                break;
            }
            let to_read = avail.min(buf.len() as u32);
            let mut read: u32 = 0;
            WinHttpReadData(request.0, buf.as_mut_ptr() as *mut _, to_read, &mut read)
                .map_err(|e| format!("Network read error during download: {}", e))?;
            if read == 0 {
                break;
            }
            writer
                .write_all(&buf[..read as usize])
                .map_err(|e| format!("Failed writing downloaded bytes: {}", e))?;
        }

        Ok(())
    }
}

#[cfg(not(windows))]
fn winhttp_get_to_writer(_url: &str, _writer: &mut impl Write) -> Result<(), String> {
    Err("Built-in GitHub updater requires Windows.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_semver_comparison() {
        assert!(is_newer_version("0.4.0", "v0.5.0"));
        assert!(is_newer_version("0.5.0", "v0.5.1"));
        assert!(is_newer_version("1.0.1", "v1.1.0"));
        assert!(!is_newer_version("0.5.0", "v0.5.0"));
        assert!(!is_newer_version("0.5.0", "v0.4.9"));
        assert!(!is_newer_version("1.0.1", "dev-mod"));
    }
}

fn release_checksum<'a>(manifest: &'a str, filename: &str) -> Result<&'a str, String> {
    let mut checksums = manifest
        .trim_start_matches('\u{feff}')
        .lines()
        .filter_map(|line| {
            let (hash, name) = line.split_once("  ")?;
            (name == filename).then_some(hash)
        });
    let hash = checksums
        .next()
        .ok_or_else(|| format!("No release checksum for {filename}"))?;
    if checksums.next().is_some()
        || hash.len() != 64
        || !hash.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(format!("Invalid release checksum for {filename}"));
    }
    Ok(hash)
}

fn verify_installer_checksum(path: &std::path::Path, expected: &str) -> Result<(), String> {
    let mut file = fs::File::open(path).map_err(|e| format!("Could not open installer: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let count = file
            .read(&mut buffer)
            .map_err(|e| format!("Could not read installer: {e}"))?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    let digest: String = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if !digest.eq_ignore_ascii_case(expected) {
        return Err("Installer does not match the published SHA-256 checksum".to_string());
    }
    Ok(())
}
