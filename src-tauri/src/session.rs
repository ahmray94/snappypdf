use crate::fs_io::write_file_atomically;
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::Manager;

static SESSION_ROOT_CACHE: OnceLock<PathBuf> = OnceLock::new();

fn session_root_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(cached) = SESSION_ROOT_CACHE.get() {
        return Ok(cached.clone());
    }
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Could not resolve AppData directory: {}", e))?;
    let dir = base.join("session_v1");
    fs::create_dir_all(dir.join("blobs"))
        .map_err(|e| format!("Could not create session directory: {}", e))?;
    let _ = SESSION_ROOT_CACHE.set(dir.clone());
    Ok(dir)
}

pub fn sanitize_blob_id(raw: &str) -> Result<String, String> {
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
pub async fn save_session_manifest(app: tauri::AppHandle, json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = session_root_dir(&app)?;
        let target = dir.join("manifest.json");
        write_file_atomically(&target, json.as_bytes())
    })
    .await
    .map_err(|e| format!("Session manifest save task failed: {}", e))?
}

#[tauri::command]
pub async fn load_session_manifest(app: tauri::AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = session_root_dir(&app)?;
        let target = dir.join("manifest.json");
        if !target.exists() {
            return Ok(None);
        }
        let data = fs::read_to_string(&target)
            .map_err(|e| format!("Failed to read session manifest: {}", e))?;
        Ok(Some(data))
    })
    .await
    .map_err(|e| format!("Session manifest load task failed: {}", e))?
}

#[tauri::command]
pub fn save_session_blob(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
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
        InvokeBody::Raw(bytes) => write_file_atomically(&target, bytes),
        InvokeBody::Json(_) => Err("Expected raw binary payload".to_string()),
    }
}

#[tauri::command]
pub async fn read_session_blob(app: tauri::AppHandle, blob_id: String) -> Result<Response, String> {
    let data = tauri::async_runtime::spawn_blocking(move || {
        let safe_id = sanitize_blob_id(&blob_id)?;
        let dir = session_root_dir(&app)?;
        let target = dir.join("blobs").join(format!("{}.bin", safe_id));
        fs::read(&target).map_err(|e| format!("Failed to read session blob '{}': {}", safe_id, e))
    })
    .await
    .map_err(|e| format!("Session blob read task failed: {}", e))??;
    Ok(Response::new(data))
}

#[tauri::command]
pub async fn prune_session_blobs(app: tauri::AppHandle, keep_ids: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = session_root_dir(&app)?;
        let blobs_dir = dir.join("blobs");
        let keep: HashSet<String> = keep_ids
            .into_iter()
            .filter_map(|id| sanitize_blob_id(&id).ok())
            .collect();
        if let Ok(entries) = fs::read_dir(&blobs_dir) {
            for entry in entries.flatten() {
                if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                    continue;
                }
                let path = entry.path();
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    if !keep.contains(stem) {
                        let _ = fs::remove_file(&path);
                    }
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Session prune task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sanitize_blob_id() {
        assert_eq!(sanitize_blob_id("tab_123-abc").unwrap(), "tab_123-abc");
        assert!(sanitize_blob_id("").is_err());
        assert!(sanitize_blob_id("../evil").is_err());
        assert!(sanitize_blob_id("a/b").is_err());
        assert!(sanitize_blob_id(&"x".repeat(81)).is_err());
    }
}
