use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExplorerActionPayload {
    pub action: String,
    pub files: Vec<String>,
}

static STARTUP_EXPLORER_ACTION: OnceLock<Mutex<Option<ExplorerActionPayload>>> = OnceLock::new();

pub fn explorer_queue_root() -> PathBuf {
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        PathBuf::from(local)
            .join("com.snappypdf.app")
            .join("explorer_queue")
    } else {
        std::env::temp_dir().join("snappypdf_explorer_queue")
    }
}

pub fn parse_cli_explorer_action() -> Option<ExplorerActionPayload> {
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

pub fn set_startup_action(payload: ExplorerActionPayload) {
    let _ = STARTUP_EXPLORER_ACTION.set(Mutex::new(Some(payload)));
}

#[tauri::command]
pub fn get_startup_files() -> Vec<String> {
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
pub fn get_startup_action() -> Option<ExplorerActionPayload> {
    STARTUP_EXPLORER_ACTION
        .get()
        .and_then(|m| m.lock().ok())
        .and_then(|mut guard| guard.take())
}

fn now_epoch_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn try_acquire_leader_lock(lock_path: &Path) -> bool {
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

/// Acquires an exclusive OS file lock held for the lifetime of the GUI window.
/// Replaces periodic heartbeat file writes with zero idle disk I/O and instant OS cleanup on exit.
#[cfg(windows)]
fn acquire_gui_liveness_lock(root: &Path) -> Option<fs::File> {
    use std::os::windows::fs::OpenOptionsExt;
    let _ = fs::create_dir_all(root);
    fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .open(root.join("gui.lock"))
        .ok()
}

#[cfg(not(windows))]
fn acquire_gui_liveness_lock(_root: &Path) -> Option<fs::File> {
    None
}

#[cfg(windows)]
fn is_gui_instance_alive(root: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    let lock_path = root.join("gui.lock");
    if !lock_path.exists() {
        return false;
    }
    match fs::OpenOptions::new()
        .write(true)
        .share_mode(0)
        .open(&lock_path)
    {
        Ok(_) => false,
        Err(e) => e.raw_os_error() == Some(32) || e.kind() == std::io::ErrorKind::PermissionDenied,
    }
}

#[cfg(not(windows))]
fn is_gui_instance_alive(_root: &Path) -> bool {
    false
}

/// Coordinates multi-file Windows Explorer right-click invocations (where Explorer spawns
/// one process per selected file) into a single batched ExplorerActionPayload.
/// Returns Some(payload) if this process should launch the GUI with that action,
/// or None if it handed off to another leader or an already-running SnappyPDF window.
pub fn aggregate_explorer_invocation(
    initial: ExplorerActionPayload,
) -> Option<ExplorerActionPayload> {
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
    std::thread::sleep(Duration::from_millis(320));

    let mut seen: HashSet<String> = HashSet::new();
    let mut all_files: Vec<String> = Vec::new();
    let mut chosen_action = initial.action.clone();
    let now = SystemTime::now();

    if let Ok(entries) = fs::read_dir(&items_dir) {
        let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        paths.sort();
        for p in paths {
            // Skip and remove stale leftover items older than 15 seconds
            let is_stale = fs::metadata(&p)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|m| now.duration_since(m).ok())
                .map(|age| age > Duration::from_secs(15))
                .unwrap_or(false);

            if !is_stale {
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
        let handoff_stamp = now_epoch_millis();
        let tmp = handoff_dir.join(format!("handoff_{}_{}.tmp", pid, handoff_stamp));
        let final_path = handoff_dir.join(format!("handoff_{}_{}.json", pid, handoff_stamp));
        if let Ok(json) = serde_json::to_string(&combined) {
            if fs::write(&tmp, json).is_ok() {
                if fs::rename(&tmp, &final_path).is_ok() {
                    return None;
                }
                let _ = fs::remove_file(&tmp);
            }
        }
    }

    Some(combined)
}

/// Spawns a lightweight background watcher that holds the zero-write GUI liveness lock
/// and forwards any Explorer right-click handoffs into the existing window.
pub fn spawn_handoff_watcher(handle: tauri::AppHandle) {
    std::thread::spawn(move || {
        let root = explorer_queue_root();
        let handoff_dir = root.join("handoff");
        let _ = fs::create_dir_all(&handoff_dir);
        let _gui_lock = acquire_gui_liveness_lock(&root);

        // Remove legacy heartbeat file from older versions if present
        let _ = fs::remove_file(root.join("gui_heartbeat.txt"));

        loop {
            if let Ok(entries) = fs::read_dir(&handoff_dir) {
                let mut files: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
                    .collect();
                if !files.is_empty() {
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
            }
            std::thread::sleep(Duration::from_millis(600));
        }
    });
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

#[cfg(windows)]
fn ensure_reg_add(args: &[&str]) -> Result<(), String> {
    if !run_reg_hidden(args)? {
        return Err("Windows Registry update failed for Explorer context menu.".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn get_explorer_menu_installed() -> bool {
    #[cfg(not(windows))]
    {
        false
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(|| {
            run_reg_hidden(&["query", r"HKCU\Software\Classes\*\shell\SnappyPDF"]).unwrap_or(false)
        })
        .await
        .unwrap_or(false)
    }
}

#[tauri::command]
pub async fn set_explorer_menu_installed(enabled: bool) -> Result<bool, String> {
    #[cfg(not(windows))]
    {
        let _ = enabled;
        return Err("Windows Explorer right-click menu requires Windows 10/11.".to_string());
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || {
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

            ensure_reg_add(&["add", base_key, "/v", "MUIVerb", "/t", "REG_SZ", "/d", "SnappyPDF", "/f"])?;
            ensure_reg_add(&["add", base_key, "/v", "Icon", "/t", "REG_SZ", "/d", &icon_val, "/f"])?;
            ensure_reg_add(&["add", base_key, "/v", "SubCommands", "/t", "REG_SZ", "/d", "", "/f"])?;
            ensure_reg_add(&["add", base_key, "/v", "MultiSelectModel", "/t", "REG_SZ", "/d", "Player", "/f"])?;
            ensure_reg_add(&["add", base_key, "/v", "AppliesTo", "/t", "REG_SZ", "/d", applies_to, "/f"])?;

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
                ensure_reg_add(&["add", &key, "/v", "MUIVerb", "/t", "REG_SZ", "/d", label, "/f"])?;
                ensure_reg_add(&["add", &key, "/v", "Icon", "/t", "REG_SZ", "/d", &icon_val, "/f"])?;
                ensure_reg_add(&["add", &key, "/v", "MultiSelectModel", "/t", "REG_SZ", "/d", "Player", "/f"])?;
                ensure_reg_add(&["add", &cmd_key, "/ve", "/t", "REG_SZ", "/d", &cmd_val, "/f"])?;
            }

            Ok(true)
        })
        .await
        .map_err(|e| format!("Explorer menu task failed: {}", e))?
    }
}
