mod explorer;
mod fs_io;
mod ocr;
mod scanner;
mod session;
mod signing;
mod updater;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Handle multi-file Windows Explorer right-click invocations cleanly in a single window
    if let Some(initial_action) = explorer::parse_cli_explorer_action() {
        match explorer::aggregate_explorer_invocation(initial_action) {
            Some(batched) => explorer::set_startup_action(batched),
            None => {
                // Handed off to leader or already-running SnappyPDF window; exit silently
                return;
            }
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            explorer::spawn_handoff_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fs_io::get_app_version,
            fs_io::read_file_bytes,
            fs_io::write_file_bytes,
            fs_io::list_supported_files_in_dir,
            explorer::get_startup_files,
            explorer::get_startup_action,
            explorer::get_explorer_menu_installed,
            explorer::set_explorer_menu_installed,
            ocr::list_ocr_languages,
            ocr::run_ocr_on_png,
            signing::list_windows_certificates,
            signing::sign_bytes_with_windows_cert,
            signing::fetch_rfc3161_timestamp,
            updater::check_github_update,
            updater::download_and_install_update,
            session::save_session_manifest,
            session::load_session_manifest,
            session::save_session_blob,
            session::read_session_blob,
            session::prune_session_blobs,
            scanner::list_wia_scanners,
            scanner::scan_wia_pages
        ])
        .run(tauri::generate_context!())
        .expect("error while running SnappyPDF");
}
