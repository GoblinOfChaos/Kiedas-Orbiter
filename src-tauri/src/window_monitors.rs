//! Monitoring flags, sidebar width and grab, and the Warframe window and monitor detection commands.
//! Moved out of main.rs (Phase 4).
use super::*;

#[tauri::command]
pub(crate) fn log_timing(label: String) {
    eprintln!("[TIMING FRONTEND] {}", label);
}

/// Set the shared monitoring active flag and notify all windows.
#[tauri::command]
pub(crate) fn set_monitoring_active(app_handle: tauri::AppHandle, active: bool, result: Option<String>, status_text: Option<String>) -> Result<(), String> {
    let state = app_handle.state::<AppState>();
    state.monitoring_active.store(active, Ordering::SeqCst);
    app_handle.emit("monitoring-active-changed", serde_json::json!({
        "active": active,
        "result": result,
        "statusText": status_text,
    })).map_err(|e| e.to_string())
}

/// Get the current shared monitoring active state.
#[tauri::command]
pub(crate) fn get_monitoring_active(app_handle: tauri::AppHandle) -> bool {
    let state = app_handle.state::<AppState>();
    state.monitoring_active.load(Ordering::SeqCst)
}

#[tauri::command]
pub(crate) fn set_sidebar_width(app_handle: tauri::AppHandle, width: f64, side: String, persist: bool) -> Result<(), String> {
    crate::logger::log_to_disk(&app_handle, &format!(
        "[SIDEBAR] action=resize-request width={width} side={side} persist={persist}"
    ));
    if !width.is_finite() || width <= 0.0 {
        return Err("sidebar width must be a positive finite number".to_string());
    }
    let state = app_handle.state::<AppState>();
    if persist {
        let _guard = state.settings_lock.lock().map_err(|e| e.to_string())?;
        let path = resolve_path("data/user/settings.json");
        let mut settings: serde_json::Value = if path.exists() {
            std::fs::read_to_string(&path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        } else {
            serde_json::json!({})
        };
        if let Some(obj) = settings.as_object_mut() {
            obj.insert("sidebar_width".to_string(), serde_json::json!(width));
            obj.insert("sidebar_side".to_string(), serde_json::json!(side.clone()));
        }
        write_json_atomic(&path, &settings)?;
        drop(_guard);
    }
    let saved_active = {
        let mut saved = state.sidebar_saved.lock().unwrap();
        if saved.active {
            saved.side = Some(side.clone());
        }
        saved.active
    };
    if saved_active {
        overlay_utils::resize_sidebar_internal(&app_handle, &side, width as u32)?;
        let _ = app_handle.emit("sidebar-side-changed", serde_json::json!({"side": side, "width": width}));
    }
    
    Ok(())
}

#[tauri::command]
pub(crate) fn sidebar_ungrab(app_handle: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        if let Some(window) = overlay_utils::find_overlay_window(&app_handle, "overlay-sidebar") {
            if let Some((xdisplay, xid)) = overlay_utils::get_x11_ids(&window) {
                unsafe {
                    overlay_utils::XRaiseWindow(xdisplay, xid);
                    overlay_utils::XUngrabPointer(xdisplay, 0);
                    overlay_utils::XSync(xdisplay, 0);
                }
            }
        }
    }
    Ok(())
}

#[derive(serde::Serialize)]
pub(crate) struct MonitorInfo {
    index: usize,
    name: String,
    width: u32,
    height: u32,
    is_primary: bool,
}

#[derive(serde::Serialize)]
pub(crate) struct WarframeWindowRect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Find the Warframe window rect using native APIs (no helper binary).
#[tauri::command]
pub(crate) async fn get_warframe_window_rect() -> Result<Option<WarframeWindowRect>, String> {
    let result = tokio::task::spawn_blocking(|| {
        crate::overlay_utils::fetch_warframe_rect_sync()
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(result.map(|(x, y, w, h)| WarframeWindowRect { x, y, width: w, height: h }))
}

/// Auto-detect which monitor Warframe is on and set target_monitor to it.
#[tauri::command]
pub(crate) async fn auto_detect_warframe_monitor(state: tauri::State<'_, AppState>) -> Result<Option<usize>, String> {
    let rect = match get_warframe_window_rect().await? {
        Some(r) => r,
        None => return Ok(None),
    };

    let cx = rect.x + rect.width as i32 / 2;
    let cy = rect.y + rect.height as i32 / 2;

    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    for (idx, m) in monitors.iter().enumerate() {
        let mx = m.x().unwrap_or(0);
        let my = m.y().unwrap_or(0);
        let mw = m.width().unwrap_or(1920) as i32;
        let mh = m.height().unwrap_or(1080) as i32;
        if cx >= mx && cx < mx + mw && cy >= my && cy < my + mh {
            // Persist to state and settings
            *state.target_monitor.lock().unwrap() = Some(idx);
            let guard = state.settings_lock.lock().map_err(|e| e.to_string())?;
            let settings_path = crate::resolve_path("data/user/settings.json");
            let mut settings: serde_json::Value = if settings_path.exists() {
                std::fs::read_to_string(&settings_path)
                    .ok()
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_default()
            } else {
                serde_json::json!({})
            };
            settings["fissure_target_monitor"] = serde_json::json!(idx);
            let _ = write_json_atomic(&settings_path, &settings);
            drop(guard);
            return Ok(Some(idx));
        }
    }

    Ok(None)
}

#[tauri::command]
pub(crate) async fn get_available_monitors() -> Result<Vec<MonitorInfo>, String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let list = monitors.into_iter().enumerate().map(|(idx, m)| {
        let name = m.name().map(|n| n.to_string()).unwrap_or_else(|_| format!("Monitor {}", idx + 1));
        let width = m.width().unwrap_or(1920);
        let height = m.height().unwrap_or(1080);
        let is_primary = m.is_primary().unwrap_or(false);
        MonitorInfo {
            index: idx,
            name,
            width,
            height,
            is_primary,
        }
    }).collect();
    Ok(list)
}

#[tauri::command]
pub(crate) fn set_target_monitor(state: tauri::State<'_, AppState>, monitor: Value) -> Result<(), String> {
    let mut current = state.target_monitor.lock().unwrap();
    let new_val = match &monitor {
        Value::Number(n) => n.as_u64().map(|v| v as usize),
        Value::String(s) => {
            if s == "auto" { None } else { s.parse::<usize>().ok() }
        }
        _ => None,
    };
    *current = new_val;
    
    // Also persist to settings file
    let _guard = state.settings_lock.lock().map_err(|e| e.to_string())?;
    let settings_path = resolve_path("data/user/settings.json");
    let mut settings: Value = if settings_path.exists() {
        let content = std::fs::read_to_string(&settings_path).map_err(|e| e.to_string())?;
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        serde_json::json!({})
    };
    settings["fissure_target_monitor"] = monitor;
    write_json_atomic(&settings_path, &settings)?;

    Ok(())
}

#[tauri::command]
pub(crate) fn set_sidebar_hide_on_focus_loss(hide: bool) -> Result<(), String> {
    crate::overlay_utils::SIDEBAR_HIDE_ON_FOCUS_LOSS.store(hide, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub(crate) fn is_warframe_focused() -> bool {
    if let Ok(window) = active_win_pos_rs::get_active_window() {
        let name = window.app_name.to_lowercase();
        let title = window.title.to_lowercase();
        return name.contains("warframe") || title.contains("warframe");
    }
    false
}
