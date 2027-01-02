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

fn parse_explorer_args<I>(args: I) -> Option<ExplorerActionPayload>
where
    I: IntoIterator<Item = String>,
{
    let mut action: Option<&'static str> = None;
    let mut files: Vec<String> = Vec::new();
    for arg in args {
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

pub fn parse_cli_explorer_action() -> Option<ExplorerActionPayload> {
    parse_explorer_args(std::env::args().skip(1))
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
        let final_path = handoff_dir.join(format!("handoff_{}_{}.json", pid, handoff_stamp));
        if let Ok(json) = serde_json::to_string(&combined) {
            if crate::fs_io::write_file_atomically(&final_path, json.as_bytes()).is_ok() {
                return None;
            }
        }
    }

    Some(combined)
}

fn drain_handoff_dir(handoff_dir: &Path, handle: &tauri::AppHandle) {
    if let Ok(entries) = fs::read_dir(handoff_dir) {
        let mut files: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
            .collect();
        if !files.is_empty() {
            files.sort();
            for p in files {
                if let Ok(text) = fs::read_to_string(&p) {
                    if let Ok(payload) = serde_json::from_str::<ExplorerActionPayload>(&text) {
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
}

#[cfg(windows)]
struct FindChangeHandle(windows::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl Drop for FindChangeHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = windows::Win32::Storage::FileSystem::FindCloseChangeNotification(self.0);
            }
        }
    }
}

/// Spawns an event-driven background watcher that holds the zero-write GUI liveness lock
/// and forwards any Explorer right-click handoffs into the existing window with 0 idle wakeups/sec.
pub fn spawn_handoff_watcher(handle: tauri::AppHandle) {
    std::thread::spawn(move || {
        let root = explorer_queue_root();
        let handoff_dir = root.join("handoff");
        let _ = fs::create_dir_all(&handoff_dir);
        let _gui_lock = acquire_gui_liveness_lock(&root);

        // Remove legacy heartbeat file from older versions if present
        let _ = fs::remove_file(root.join("gui_heartbeat.txt"));

        // Drain any pending handoff queued right before the watcher started
        drain_handoff_dir(&handoff_dir, &handle);

        #[cfg(windows)]
        {
            use windows::core::{HSTRING, PCWSTR};
            use windows::Win32::Foundation::WAIT_OBJECT_0;
            use windows::Win32::Storage::FileSystem::{
                FindFirstChangeNotificationW, FindNextChangeNotification,
                FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE,
            };
            use windows::Win32::System::Threading::{WaitForSingleObject, INFINITE};

            let dir_h = HSTRING::from(handoff_dir.as_os_str());
            let notify_res = unsafe {
                FindFirstChangeNotificationW(
                    PCWSTR(dir_h.as_ptr()),
                    false,
                    FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_LAST_WRITE,
                )
            };

            if let Ok(raw_handle) = notify_res {
                let guard = FindChangeHandle(raw_handle);
                // Re-drain once after registering the watcher so no event slipped between startup and registration
                drain_handoff_dir(&handoff_dir, &handle);

                loop {
                    let wait = unsafe { WaitForSingleObject(guard.0, INFINITE) };
                    if wait == WAIT_OBJECT_0 {
                        // Brief coalesce window so atomic rename completes before reading
                        std::thread::sleep(Duration::from_millis(25));
                        drain_handoff_dir(&handoff_dir, &handle);
                        if unsafe { FindNextChangeNotification(guard.0) }.is_err() {
                            break;
                        }
                    } else {
                        break;
                    }
                }
            }
        }

        // Graceful fallback if OS directory watch is unavailable (non-Windows or exotic FS)
        loop {
            drain_handoff_dir(&handoff_dir, &handle);
            std::thread::sleep(Duration::from_millis(1000));
        }
    });
}

#[cfg(windows)]
struct RegKeyGuard(windows::Win32::System::Registry::HKEY);

#[cfg(windows)]
impl Drop for RegKeyGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = windows::Win32::System::Registry::RegCloseKey(self.0);
            }
        }
    }
}

pub fn utf16_null_terminated_bytes(s: &str) -> Vec<u8> {
    let mut bytes = Vec::with_capacity((s.len() + 1) * 2);
    for unit in s.encode_utf16().chain(std::iter::once(0u16)) {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    bytes
}

#[cfg(windows)]
fn reg_key_exists_hkcu(subkey: &str) -> bool {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::System::Registry::{
        RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
    };

    let subkey_h = HSTRING::from(subkey);
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey_h.as_ptr()),
            Some(0),
            KEY_READ,
            &mut hkey,
        )
    };
    if status.is_ok() {
        let _guard = RegKeyGuard(hkey);
        true
    } else {
        false
    }
}

#[cfg(windows)]
fn reg_set_sz_hkcu(subkey: &str, value_name: Option<&str>, data: &str) -> Result<(), String> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::System::Registry::{
        RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
        REG_OPTION_NON_VOLATILE, REG_SZ,
    };

    let subkey_h = HSTRING::from(subkey);
    let mut hkey = HKEY::default();
    let create_status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey_h.as_ptr()),
            Some(0),
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
    };
    if create_status.is_err() {
        return Err(format!(
            "Failed to open/create Registry key 'HKCU\\{}': {:?}",
            subkey, create_status
        ));
    }
    let guard = RegKeyGuard(hkey);

    let name_h = value_name.map(HSTRING::from);
    let name_pcwstr = match &name_h {
        Some(h) => PCWSTR(h.as_ptr()),
        None => PCWSTR::null(),
    };
    let data_bytes = utf16_null_terminated_bytes(data);
    let set_status = unsafe {
        RegSetValueExW(guard.0, name_pcwstr, Some(0), REG_SZ, Some(&data_bytes))
    };
    if set_status.is_err() {
        return Err(format!(
            "Failed to write Registry value '{}' under 'HKCU\\{}': {:?}",
            value_name.unwrap_or("(Default)"),
            subkey,
            set_status
        ));
    }
    Ok(())
}

#[cfg(windows)]
fn reg_delete_tree_hkcu(subkey: &str) {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::System::Registry::{RegDeleteTreeW, HKEY_CURRENT_USER};

    let subkey_h = HSTRING::from(subkey);
    unsafe {
        let _ = RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(subkey_h.as_ptr()));
    }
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
            reg_key_exists_hkcu(r"Software\Classes\*\shell\SnappyPDF")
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
            let base_key = r"Software\Classes\*\shell\SnappyPDF";
            if !enabled {
                reg_delete_tree_hkcu(base_key);
                return Ok(false);
            }

            let exe = std::env::current_exe()
                .map_err(|e| format!("Could not resolve SnappyPDF executable path: {}", e))?;
            let exe_str = exe.to_string_lossy().to_string();
            let icon_val = format!("{},0", exe_str);
            let applies_to = ".pdf OR .tif OR .tiff OR .png OR .jpg OR .jpeg OR .webp OR .bmp OR .gif OR .docx OR .dotx OR .docm OR .dotm OR .xlsx OR .xls OR .xlsm OR .xlsb OR .xltx OR .xltm OR .csv OR .pptx OR .ppsx OR .potx OR .pptm OR .ppsm OR .eml OR .msg OR .ics OR .vcf OR .txt OR .md OR .rtf";

            reg_set_sz_hkcu(base_key, Some("MUIVerb"), "SnappyPDF")?;
            reg_set_sz_hkcu(base_key, Some("Icon"), &icon_val)?;
            reg_set_sz_hkcu(base_key, Some("SubCommands"), "")?;
            reg_set_sz_hkcu(base_key, Some("MultiSelectModel"), "Player")?;
            reg_set_sz_hkcu(base_key, Some("AppliesTo"), applies_to)?;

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
                reg_set_sz_hkcu(&key, Some("MUIVerb"), label)?;
                reg_set_sz_hkcu(&key, Some("Icon"), &icon_val)?;
                reg_set_sz_hkcu(&key, Some("MultiSelectModel"), "Player")?;
                reg_set_sz_hkcu(&cmd_key, None, &cmd_val)?;
            }

            Ok(true)
        })
        .await
        .map_err(|e| format!("Explorer menu task failed: {}", e))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_utf16_null_terminated_bytes() {
        let bytes = utf16_null_terminated_bytes("Hi");
        assert_eq!(bytes, vec![b'H', 0, b'i', 0, 0, 0]);
        assert_eq!(utf16_null_terminated_bytes(""), vec![0, 0]);
    }

    #[test]
    fn test_parse_explorer_args_recognizes_action_and_existing_files() {
        let tmp = std::env::temp_dir().join(format!("snappypdf_cli_test_{}.pdf", std::process::id()));
        fs::write(&tmp, b"%PDF-1.7").unwrap();
        let path_str = tmp.to_string_lossy().to_string();

        let parsed = parse_explorer_args(vec!["--combine".to_string(), path_str.clone()]);
        let payload = parsed.expect("Expected parsed action");
        assert_eq!(payload.action, "combine");
        assert_eq!(payload.files, vec![path_str]);

        // No flag -> None
        assert!(parse_explorer_args(vec![tmp.to_string_lossy().to_string()]).is_none());

        let _ = fs::remove_file(&tmp);
    }
}
