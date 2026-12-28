use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Emitter, Manager};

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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WiaScannerInfo {
    pub id: String,
    pub name: String,
    pub manufacturer: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExplorerActionPayload {
    pub action: String,
    pub files: Vec<String>,
}

static STARTUP_EXPLORER_ACTION: OnceLock<Mutex<Option<ExplorerActionPayload>>> = OnceLock::new();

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
    if parse_cli_explorer_action().is_some() {
        return Vec::new();
    }
    std::env::args()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter(|arg| PathBuf::from(arg).is_file())
        .collect()
}

#[tauri::command]
fn get_startup_action() -> Option<ExplorerActionPayload> {
    STARTUP_EXPLORER_ACTION
        .get()
        .and_then(|m| m.lock().ok())
        .and_then(|mut guard| guard.take())
}

fn explorer_queue_root() -> PathBuf {
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        PathBuf::from(local)
            .join("com.snappypdf.app")
            .join("explorer_queue")
    } else {
        std::env::temp_dir().join("snappypdf_explorer_queue")
    }
}

fn parse_cli_explorer_action() -> Option<ExplorerActionPayload> {
    let mut action: Option<&'static str> = None;
    let mut files: Vec<String> = Vec::new();
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            "--combine" => action = Some("combine"),
            "--combine-print" => action = Some("combine-print"),
            "--convert-pdf" => action = Some("convert-pdf"),
            "--compress-pdf" => action = Some("compress-pdf"),
            _ if !arg.starts_with('-') => {
                if PathBuf::from(&arg).is_file() {
                    files.push(arg);
                }
            }
            _ => {}
        }
    }
    match action {
        Some(act) if !files.is_empty() => Some(ExplorerActionPayload {
            action: act.to_string(),
            files,
        }),
        _ => None,
    }
}

fn now_epoch_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn try_acquire_leader_lock(lock_path: &PathBuf) -> bool {
    if fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(lock_path)
        .is_ok()
    {
        return true;
    }
    // Recover cleanly if a previous leader crashed and left a stale lock (> 5s old)
    if let Ok(meta) = fs::metadata(lock_path) {
        if let Ok(modified) = meta.modified() {
            if SystemTime::now()
                .duration_since(modified)
                .unwrap_or(Duration::from_secs(0))
                > Duration::from_secs(5)
            {
                let _ = fs::remove_file(lock_path);
                return fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(lock_path)
                    .is_ok();
            }
        }
    }
    false
}

fn is_gui_instance_alive(queue_root: &PathBuf) -> bool {
    let hb = queue_root.join("gui_heartbeat.txt");
    if let Ok(meta) = fs::metadata(&hb) {
        if let Ok(modified) = meta.modified() {
            return SystemTime::now()
                .duration_since(modified)
                .unwrap_or(Duration::from_secs(999))
                < Duration::from_secs(3);
        }
    }
    false
}

/// Coordinates multi-file Windows Explorer right-click invocations (where Explorer spawns
/// one process per selected file) into a single batched ExplorerActionPayload.
/// Returns Some(payload) if this process should launch the GUI with that action,
/// or None if it handed off to another leader or an already-running SnappyPDF window.
fn aggregate_explorer_invocation(initial: ExplorerActionPayload) -> Option<ExplorerActionPayload> {
    let root = explorer_queue_root();
    let items_dir = root.join("items");
    let handoff_dir = root.join("handoff");
    let _ = fs::create_dir_all(&items_dir);
    let _ = fs::create_dir_all(&handoff_dir);

    let pid = std::process::id();
    let stamp = now_epoch_millis();
    let item_file = items_dir.join(format!("item_{}_{}.json", pid, stamp));
    if let Ok(json) = serde_json::to_string(&initial) {
        let _ = fs::write(&item_file, json);
    }

    let lock_path = root.join("leader.lock");
    if !try_acquire_leader_lock(&lock_path) {
        // Another Explorer-spawned process is already collecting all selected files
        return None;
    }

    // Give sibling Explorer-spawned processes time to write their file paths
    std::thread::sleep(Duration::from_millis(380));

    let mut seen: HashSet<String> = HashSet::new();
    let mut all_files: Vec<String> = Vec::new();
    let mut chosen_action = initial.action.clone();

    if let Ok(entries) = fs::read_dir(&items_dir) {
        let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        paths.sort();
        for p in paths {
            if let Ok(text) = fs::read_to_string(&p) {
                if let Ok(payload) = serde_json::from_str::<ExplorerActionPayload>(&text) {
                    if payload.action == "combine-print" {
                        chosen_action = payload.action;
                    }
                    for f in payload.files {
                        let key = f.to_lowercase();
                        if seen.insert(key) {
                            all_files.push(f);
                        }
                    }
                }
            }
            let _ = fs::remove_file(&p);
        }
    }
    let _ = fs::remove_file(&lock_path);

    if all_files.is_empty() {
        all_files = initial.files;
    }

    let combined = ExplorerActionPayload {
        action: chosen_action,
        files: all_files,
    };

    if is_gui_instance_alive(&root) {
        let tmp = handoff_dir.join(format!("handoff_{}_{}.tmp", pid, now_epoch_millis()));
        let final_path = handoff_dir.join(format!("handoff_{}_{}.json", pid, now_epoch_millis()));
        if let Ok(json) = serde_json::to_string(&combined) {
            if fs::write(&tmp, json).is_ok() {
                let _ = fs::rename(&tmp, &final_path);
                return None;
            }
        }
    }

    Some(combined)
}

#[cfg(windows)]
fn run_reg_hidden(args: &[&str]) -> Result<bool, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let output = std::process::Command::new("reg.exe")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Failed to invoke Windows Registry utility: {}", e))?;
    Ok(output.status.success())
}

#[tauri::command]
fn get_explorer_menu_installed() -> bool {
    #[cfg(not(windows))]
    {
        false
    }
    #[cfg(windows)]
    {
        run_reg_hidden(&["query", r"HKCU\Software\Classes\*\shell\SnappyPDF"]).unwrap_or(false)
    }
}

#[tauri::command]
fn set_explorer_menu_installed(enabled: bool) -> Result<bool, String> {
    #[cfg(not(windows))]
    {
        let _ = enabled;
        return Err("Windows Explorer right-click menu requires Windows 10/11.".to_string());
    }
    #[cfg(windows)]
    {
        let base_key = r"HKCU\Software\Classes\*\shell\SnappyPDF";
        if !enabled {
            let _ = run_reg_hidden(&["delete", base_key, "/f"]);
            return Ok(false);
        }

        let exe = std::env::current_exe()
            .map_err(|e| format!("Could not resolve SnappyPDF executable path: {}", e))?;
        let exe_str = exe.to_string_lossy().to_string();
        let icon_val = format!("{},0", exe_str);
        let applies_to = ".pdf OR .tif OR .tiff OR .png OR .jpg OR .jpeg OR .webp OR .bmp OR .gif OR .docx OR .xlsx OR .xls OR .csv OR .pptx OR .txt OR .md OR .rtf";

        let _ = run_reg_hidden(&["add", base_key, "/v", "MUIVerb", "/t", "REG_SZ", "/d", "SnappyPDF", "/f"])?;
        let _ = run_reg_hidden(&["add", base_key, "/v", "Icon", "/t", "REG_SZ", "/d", &icon_val, "/f"])?;
        let _ = run_reg_hidden(&["add", base_key, "/v", "SubCommands", "/t", "REG_SZ", "/d", "", "/f"])?;
        let _ = run_reg_hidden(&["add", base_key, "/v", "MultiSelectModel", "/t", "REG_SZ", "/d", "Player", "/f"])?;
        let _ = run_reg_hidden(&["add", base_key, "/v", "AppliesTo", "/t", "REG_SZ", "/d", applies_to, "/f"])?;

        let sub_cmds: [(&str, &str, &str); 4] = [
            ("01_combine", "Combine into One PDF", "--combine"),
            ("02_combine_print", "Combine && Print...", "--combine-print"),
            ("03_convert_pdf", "Convert to PDF", "--convert-pdf"),
            ("04_compress", "Compress PDF...", "--compress-pdf"),
        ];

        for (sub, label, flag) in sub_cmds {
            let key = format!(r"{}\shell\{}", base_key, sub);
            let cmd_key = format!(r"{}\command", key);
            let cmd_val = format!("\"{}\" {} \"%1\"", exe_str, flag);
            let _ = run_reg_hidden(&["add", &key, "/v", "MUIVerb", "/t", "REG_SZ", "/d", label, "/f"])?;
            let _ = run_reg_hidden(&["add", &key, "/v", "Icon", "/t", "REG_SZ", "/d", &icon_val, "/f"])?;
            let _ = run_reg_hidden(&["add", &key, "/v", "MultiSelectModel", "/t", "REG_SZ", "/d", "Player", "/f"])?;
            let _ = run_reg_hidden(&["add", &cmd_key, "/ve", "/t", "REG_SZ", "/d", &cmd_val, "/f"])?;
        }

        Ok(true)
    }
}

#[tauri::command]
fn list_supported_files_in_dir(dir: String) -> Result<Vec<String>, String> {
    let supported = [
        "pdf", "tif", "tiff", "png", "jpg", "jpeg", "webp", "bmp", "gif", "docx", "xlsx", "xls",
        "csv", "pptx", "txt", "md", "markdown", "rtf", "json", "log",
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

fn session_root_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Could not resolve AppData directory: {}", e))?;
    let dir = base.join("session_v1");
    fs::create_dir_all(dir.join("blobs"))
        .map_err(|e| format!("Could not create session directory: {}", e))?;
    Ok(dir)
}

fn sanitize_blob_id(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 80
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Invalid session blob identifier".to_string());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
fn save_session_manifest(app: tauri::AppHandle, json: String) -> Result<(), String> {
    let dir = session_root_dir(&app)?;
    let tmp = dir.join("manifest.json.tmp");
    let target = dir.join("manifest.json");
    fs::write(&tmp, json.as_bytes())
        .map_err(|e| format!("Failed to write session manifest: {}", e))?;
    if target.exists() {
        let _ = fs::remove_file(&target);
    }
    fs::rename(&tmp, &target)
        .or_else(|_| fs::write(&target, json.as_bytes()))
        .map_err(|e| format!("Failed to commit session manifest: {}", e))?;
    Ok(())
}

#[tauri::command]
fn load_session_manifest(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let dir = session_root_dir(&app)?;
    let target = dir.join("manifest.json");
    if !target.exists() {
        return Ok(None);
    }
    let data = fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read session manifest: {}", e))?;
    Ok(Some(data))
}

#[tauri::command]
fn save_session_blob(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
    let id_header = request
        .headers()
        .get("x-blob-id")
        .ok_or_else(|| "Missing x-blob-id header".to_string())?;
    let raw_id = id_header
        .to_str()
        .map_err(|e| format!("Invalid blob id header: {}", e))?;
    let safe_id = sanitize_blob_id(raw_id)?;
    let dir = session_root_dir(&app)?;
    let target = dir.join("blobs").join(format!("{}.bin", safe_id));

    match request.body() {
        InvokeBody::Raw(bytes) => {
            fs::write(&target, bytes)
                .map_err(|e| format!("Failed to write session blob '{}': {}", safe_id, e))?;
            Ok(())
        }
        InvokeBody::Json(_) => Err("Expected raw binary payload".to_string()),
    }
}

#[tauri::command]
fn read_session_blob(app: tauri::AppHandle, blob_id: String) -> Result<Response, String> {
    let safe_id = sanitize_blob_id(&blob_id)?;
    let dir = session_root_dir(&app)?;
    let target = dir.join("blobs").join(format!("{}.bin", safe_id));
    let data = fs::read(&target)
        .map_err(|e| format!("Failed to read session blob '{}': {}", safe_id, e))?;
    Ok(Response::new(data))
}

#[tauri::command]
fn prune_session_blobs(app: tauri::AppHandle, keep_ids: Vec<String>) -> Result<(), String> {
    let dir = session_root_dir(&app)?;
    let blobs_dir = dir.join("blobs");
    let keep: HashSet<String> = keep_ids
        .into_iter()
        .filter_map(|id| sanitize_blob_id(&id).ok())
        .collect();
    if let Ok(entries) = fs::read_dir(&blobs_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    if !keep.contains(stem) {
                        let _ = fs::remove_file(&path);
                    }
                }
            }
        }
    }
    Ok(())
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i];
        let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

#[cfg(windows)]
fn run_hidden_powershell(script: &str, envs: &[(&str, &str)]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        script,
    ])
    .creation_flags(CREATE_NO_WINDOW);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("Could not launch Windows WIA host: {}", e))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        return Err(if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            "Windows scanner command failed.".to_string()
        });
    }
    Ok(stdout)
}

#[tauri::command]
fn list_wia_scanners() -> Result<Vec<WiaScannerInfo>, String> {
    #[cfg(not(windows))]
    {
        return Err("Direct Windows WIA scanning requires Windows 10/11.".to_string());
    }
    #[cfg(windows)]
    {
        let script = r#"
$ErrorActionPreference = 'Stop'
$dm = New-Object -ComObject WIA.DeviceManager
$list = @()
foreach ($info in $dm.DeviceInfos) {
  if ($info.Type -eq 1) {
    $name = 'Scanner'
    $mfg = ''
    try { $name = [string]$info.Properties.Item('Name').Value } catch {}
    try { $mfg = [string]$info.Properties.Item('Manufacturer').Value } catch {}
    $list += [PSCustomObject]@{ id = [string]$info.DeviceID; name = $name; manufacturer = $mfg }
  }
}
if ($list.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($list) -Compress }
"#;
        let out = run_hidden_powershell(script, &[])?;
        if out.is_empty() || out == "[]" {
            return Ok(Vec::new());
        }
        let parsed: Vec<WiaScannerInfo> = serde_json::from_str(&out)
            .map_err(|e| format!("Could not parse scanner list: {}", e))?;
        Ok(parsed)
    }
}

#[tauri::command]
fn scan_wia_pages(
    device_id: Option<String>,
    dpi: u32,
    color_mode: String,
    source: String,
    use_dialog: bool,
) -> Result<Vec<String>, String> {
    #[cfg(not(windows))]
    {
        let _ = (device_id, dpi, color_mode, source, use_dialog);
        return Err("Direct Windows WIA scanning requires Windows 10/11.".to_string());
    }
    #[cfg(windows)]
    {
        let clamped_dpi = dpi.clamp(75, 600);
        let intent = match color_mode.to_lowercase().as_str() {
            "bw" | "text" => "4",
            "gray" | "grayscale" => "2",
            _ => "1",
        };
        let src_mode = if source.to_lowercase() == "feeder" {
            "feeder"
        } else {
            "flatbed"
        };
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let temp_dir = std::env::temp_dir().join(format!("snappypdf_scan_{}", stamp));
        fs::create_dir_all(&temp_dir)
            .map_err(|e| format!("Could not create temp scan directory: {}", e))?;

        let script = r#"
$ErrorActionPreference = 'Stop'
$wiaPng = '{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}'
$outDir = $env:SNAPPY_WIA_OUTDIR
$devId = $env:SNAPPY_WIA_DEVICE_ID
$dpi = [int]$env:SNAPPY_WIA_DPI
$intent = [int]$env:SNAPPY_WIA_INTENT
$src = $env:SNAPPY_WIA_SOURCE
$useDlg = $env:SNAPPY_WIA_DIALOG -eq '1'

function Save-AsPng($img, $path) {
  try {
    if ($img.FormatID -ne $wiaPng) {
      $ip = New-Object -ComObject WIA.ImageProcess
      $ip.Filters.Add($ip.FilterInfos.Item('Convert').FilterID)
      $ip.Filters.Item(1).Properties.Item('FormatID').Value = $wiaPng
      $img = $ip.Apply($img)
    }
  } catch {}
  $img.SaveFile($path)
}

function Set-PropSafe($props, $id, $val) {
  try { $props.Item($id).Value = $val } catch {}
}

if ($useDlg) {
  $dlg = New-Object -ComObject WIA.CommonDialog
  $img = $dlg.ShowAcquireImage(1, $intent, 65536, $wiaPng, $false, $true, $false)
  if ($null -ne $img) {
    Save-AsPng $img (Join-Path $outDir 'page_001.png')
  }
  exit 0
}

$dm = New-Object -ComObject WIA.DeviceManager
$targetInfo = $null
foreach ($info in $dm.DeviceInfos) {
  if ($info.Type -eq 1) {
    if ([string]::IsNullOrEmpty($devId) -or $info.DeviceID -eq $devId) {
      $targetInfo = $info
      break
    }
  }
}
if ($null -eq $targetInfo) {
  throw 'No Windows WIA scanner was found. Make sure your scanner is powered on and connected.'
}

$dev = $targetInfo.Connect()
if ($src -eq 'feeder') {
  Set-PropSafe $dev.Properties 3088 1
} else {
  Set-PropSafe $dev.Properties 3088 2
}

$item = $dev.Items.Item(1)
Set-PropSafe $item.Properties 6146 $intent
Set-PropSafe $item.Properties 6147 $dpi
Set-PropSafe $item.Properties 6148 $dpi

$maxPages = if ($src -eq 'feeder') { 100 } else { 1 }
for ($i = 1; $i -le $maxPages; $i++) {
  try {
    $img = $item.Transfer($wiaPng)
    if ($null -eq $img) { break }
    $fileName = ('page_{0:D3}.png' -f $i)
    Save-AsPng $img (Join-Path $outDir $fileName)
  } catch {
    if ($i -gt 1) { break }
    throw
  }
}
"#;

        let dpi_str = clamped_dpi.to_string();
        let dev_str = device_id.unwrap_or_default();
        let dlg_str = if use_dialog { "1" } else { "0" };
        let out_str = temp_dir.to_string_lossy().to_string();

        let res = run_hidden_powershell(
            script,
            &[
                ("SNAPPY_WIA_OUTDIR", &out_str),
                ("SNAPPY_WIA_DEVICE_ID", &dev_str),
                ("SNAPPY_WIA_DPI", &dpi_str),
                ("SNAPPY_WIA_INTENT", intent),
                ("SNAPPY_WIA_SOURCE", src_mode),
                ("SNAPPY_WIA_DIALOG", dlg_str),
            ],
        );

        let mut png_paths: Vec<PathBuf> = Vec::new();
        if let Ok(entries) = fs::read_dir(&temp_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    png_paths.push(p);
                }
            }
        }
        png_paths.sort();

        let mut data_urls: Vec<String> = Vec::new();
        for p in &png_paths {
            if let Ok(bytes) = fs::read(p) {
                if !bytes.is_empty() {
                    data_urls.push(format!("data:image/png;base64,{}", encode_base64(&bytes)));
                }
            }
        }
        let _ = fs::remove_dir_all(&temp_dir);

        if let Err(err) = res {
            if data_urls.is_empty() {
                return Err(err);
            }
        }

        Ok(data_urls)
    }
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

        let ua = HSTRING::from("SnappyPDF-Updater/0.8");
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
    // Handle multi-file Windows Explorer right-click invocations cleanly in a single window
    if let Some(initial_action) = parse_cli_explorer_action() {
        match aggregate_explorer_invocation(initial_action) {
            Some(batched) => {
                let _ = STARTUP_EXPLORER_ACTION.set(Mutex::new(Some(batched)));
            }
            None => {
                // Handed off to leader or already-running SnappyPDF window; exit silently
                return;
            }
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let root = explorer_queue_root();
                let handoff_dir = root.join("handoff");
                let hb = root.join("gui_heartbeat.txt");
                let _ = fs::create_dir_all(&handoff_dir);
                let mut tick: u32 = 0;
                loop {
                    if tick % 4 == 0 {
                        let _ = fs::write(&hb, std::process::id().to_string());
                    }
                    tick = tick.wrapping_add(1);

                    if let Ok(entries) = fs::read_dir(&handoff_dir) {
                        let mut files: Vec<PathBuf> = entries
                            .flatten()
                            .map(|e| e.path())
                            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
                            .collect();
                        files.sort();
                        for p in files {
                            if let Ok(text) = fs::read_to_string(&p) {
                                if let Ok(payload) =
                                    serde_json::from_str::<ExplorerActionPayload>(&text)
                                {
                                    let _ = handle.emit("snappypdf-explorer-action", payload);
                                    if let Some(win) = handle.get_webview_window("main") {
                                        let _ = win.unminimize();
                                        let _ = win.set_focus();
                                    }
                                }
                            }
                            let _ = fs::remove_file(&p);
                        }
                    }
                    std::thread::sleep(Duration::from_millis(350));
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_version,
            read_file_bytes,
            write_file_bytes,
            get_startup_files,
            get_startup_action,
            get_explorer_menu_installed,
            set_explorer_menu_installed,
            list_supported_files_in_dir,
            run_ocr_on_png,
            check_github_update,
            download_and_install_update,
            save_session_manifest,
            load_session_manifest,
            save_session_blob,
            read_session_blob,
            prune_session_blobs,
            list_wia_scanners,
            scan_wia_pages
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
