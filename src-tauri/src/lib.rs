use tauri::{Manager, PhysicalPosition, PhysicalSize};

mod explorer;
mod fs_io;
mod ocr;
mod scanner;
mod session;
mod signing;
mod updater;

/// Computes a safe inner window size and outer top-left position strictly inside the
/// monitor work area (excluding the Windows taskbar on any screen edge).
fn compute_work_area_window_rect(
    wa_x: i32,
    wa_y: i32,
    wa_w: u32,
    wa_h: u32,
    frame_w: u32,
    frame_h: u32,
    scale: f64,
) -> (u32, u32, i32, i32) {
    let safe_scale = scale.max(1.0);
    let margin = (16.0 * safe_scale).round() as u32;
    let avail_w = wa_w.saturating_sub(frame_w).saturating_sub(margin * 2);
    let avail_h = wa_h.saturating_sub(frame_h).saturating_sub(margin * 2);

    let max_desired_w = (1260.0 * safe_scale).round() as u32;
    let max_desired_h = (800.0 * safe_scale).round() as u32;
    let min_floor_w = ((640.0 * safe_scale).round() as u32).min(wa_w.saturating_sub(frame_w).max(320));
    let min_floor_h = ((420.0 * safe_scale).round() as u32).min(wa_h.saturating_sub(frame_h).max(240));

    let inner_w = avail_w.min(max_desired_w).max(min_floor_w).min(wa_w.saturating_sub(frame_w).max(320));
    let inner_h = avail_h.min(max_desired_h).max(min_floor_h).min(wa_h.saturating_sub(frame_h).max(240));

    let outer_w = inner_w.saturating_add(frame_w);
    let outer_h = inner_h.saturating_add(frame_h);

    let extra_w = wa_w.saturating_sub(outer_w) as i32;
    let extra_h = wa_h.saturating_sub(outer_h) as i32;
    let pos_x = wa_x + (extra_w / 2).max(0);
    let pos_y = wa_y + (extra_h / 2).max(0);

    (inner_w, inner_h, pos_x, pos_y)
}

fn fit_window_to_work_area(window: &tauri::WebviewWindow) {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };

    let wa = monitor.work_area();
    let scale = monitor.scale_factor().max(1.0);

    let min_frame_w = (16.0 * scale).round() as u32;
    let min_frame_h = (40.0 * scale).round() as u32;
    let (frame_w, frame_h) = match (window.outer_size(), window.inner_size()) {
        (Ok(outer), Ok(inner)) => (
            outer.width.saturating_sub(inner.width).max(min_frame_w),
            outer.height.saturating_sub(inner.height).max(min_frame_h),
        ),
        _ => (min_frame_w, min_frame_h),
    };

    let (inner_w, inner_h, pos_x, pos_y) = compute_work_area_window_rect(
        wa.position.x,
        wa.position.y,
        wa.size.width,
        wa.size.height,
        frame_w,
        frame_h,
        scale,
    );

    let _ = window.set_size(PhysicalSize::new(inner_w, inner_h));
    let _ = window.set_position(PhysicalPosition::new(pos_x, pos_y));
}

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
            if let Some(main_win) = app.get_webview_window("main") {
                fit_window_to_work_area(&main_win);
            }
            explorer::spawn_handoff_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fs_io::get_app_version,
            fs_io::read_file_bytes,
            fs_io::write_file_bytes,
            fs_io::list_supported_files_in_dir,
            fs_io::list_supported_files_recursive,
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

#[cfg(test)]
mod tests {
    use super::compute_work_area_window_rect;

    #[test]
    fn fits_window_inside_work_area_across_dpi_scales() {
        // 1920x1080 @ 100% with 40px bottom taskbar
        let (w, h, x, y) = compute_work_area_window_rect(0, 0, 1920, 1040, 16, 40, 1.0);
        assert!(x >= 0 && y >= 0);
        assert!(x as u32 + w + 16 <= 1920);
        assert!(y as u32 + h + 40 <= 1040);

        // 1920x1080 @ 150% (effective taskbar height ~60px)
        let (w, h, x, y) = compute_work_area_window_rect(0, 0, 1920, 1020, 24, 60, 1.5);
        assert!(x >= 0 && y >= 0);
        assert!(x as u32 + w + 24 <= 1920);
        assert!(y as u32 + h + 60 <= 1020);

        // 1366x768 @ 125% laptop with 50px taskbar
        let (w, h, x, y) = compute_work_area_window_rect(0, 0, 1366, 718, 20, 50, 1.25);
        assert!(x >= 0 && y >= 0);
        assert!(x as u32 + w + 20 <= 1366);
        assert!(y as u32 + h + 50 <= 718);

        // 2560x1440 @ 200% with top taskbar (wa_y = 80)
        let (w, h, x, y) = compute_work_area_window_rect(0, 80, 2560, 1360, 32, 80, 2.0);
        assert!(x >= 0 && y >= 80);
        assert!(x as u32 + w + 32 <= 2560);
        assert!(y as u32 + h + 80 <= 80 + 1360);
    }
}
