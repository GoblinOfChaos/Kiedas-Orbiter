//! Overlay and sidebar window commands, the sidebar's data loading, and the event relay between windows.
//! Moved out of main.rs (Phase 4).
use super::*;

#[derive(Clone, serde::Serialize)]
pub(crate) struct NotificationPayload {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) message: String,
    pub(crate) image: String,
    pub(crate) position: String,
    pub(crate) persistent: bool,
}

#[tauri::command]
pub(crate) async fn show_relic_overlay(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    rewards: Value,
    persistent: Option<bool>,
) -> Result<(), String> {
    // Play sound
    let sound = state.notif_sound.lock().unwrap().clone();
    let app = app_handle.clone();
    tauri::async_runtime::spawn(async move {
        let _ = play_notification_sound(app, sound).await;
    });

    let app = app_handle.clone();

    let payload = serde_json::json!({
        "rewards": rewards,
        "persistent": persistent.unwrap_or(false)
    });

    // Show and position the relic window first
    let _ = show_overlay_window(app.clone(), "overlay-relic".to_string());

    // Longer delay - window needs time to actually appear and JS to be ready
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;

    app.emit("show-relic-rewards", payload)
        .map_err(|e| e.to_string())?;

    // (Rust-side timer for relics removed on Linux, now handled by start_notif_autoclose_timer from frontend)

    Ok(())
}

#[tauri::command]
pub(crate) fn hide_overlay_window(
    app_handle: tauri::AppHandle,
    label: String,
) -> Result<(), String> {
    overlay_utils::clear_test_overlay_monitor(&label);
    overlay_utils::notification_step(&label, "hide.clear-tracking", || {
        overlay_utils::clear_shown_overlay(&label);
        Ok(())
    })?;
    // get_webview_window returns None for all windows after the Tauri 2
    // registry-corruption bug (see overlay_utils::CACHED_OVERLAY_WINDOWS) -
    // show_overlay_window's path already routes around this via the cache;
    // this command silently no-opped once that corruption had occurred,
    // leaving an overlay stuck visible with hide() reporting success anyway.
    // Reproduced live 2026-09-03.
    if let Some(w) = overlay_utils::notification_step(&label, "hide.lookup", || Ok(overlay_utils::find_overlay_window(&app_handle, &label)))? {
        let _ = overlay_utils::notification_step(&label, "hide.window", || w.hide().map_err(|e| e.to_string()));
    }
    Ok(())
}

/// Toggle the interactive in-game sidebar on/off.
/// Uses a dedicated overlay-sidebar window - main is never touched.
/// The overlay window gets OSD X11 hints on first show (via show_sidebar_internal)
/// so KWin places it above fullscreen games.
#[tauri::command]
pub(crate) fn toggle_sidebar(app_handle: tauri::AppHandle) -> Result<(), String> {
    if overlay_utils::SIDEBAR_TOGGLING.swap(true, Ordering::SeqCst) {
        eprintln!("[SIDEBAR-TOGGLE] SKIPPED (already toggling)");
        return Ok(());
    }

    let state = app_handle.state::<AppState>();
    let mut saved = state.sidebar_saved.lock().unwrap();

    if saved.active {
        overlay_utils::hide_sidebar_internal(&app_handle);
        saved.active = false;
        saved.side = None;
        drop(saved);
        overlay_utils::SIDEBAR_TOGGLING.store(false, Ordering::SeqCst);
        sidebar_stamp(&state);
        let _ = app_handle.emit("sidebar-visible", serde_json::json!({ "visible": false }));
        eprintln!("[SIDEBAR-TOGGLE] EXIT done");
        Ok(())
    } else {
        sidebar_stamp(&state);

        let settings = load_settings_sync();
        let side = settings
            .get("sidebar_side")
            .and_then(|v| v.as_str())
            .unwrap_or("left")
            .to_string();
        saved.side = Some(side.clone());
        saved.active = true;
        // sidebar_width is written from JS as a float (e.g. 800.0); as_u64()
        // returns None for a float-typed JSON number and silently falls back
        // to 400 below on every toggle - as_f64() accepts both encodings.
        let entry_width = settings
            .get("sidebar_width")
            .and_then(|v| v.as_f64())
            .map(|w| w as u32)
            .unwrap_or(400);

        // Cache monitor geometry for set_sidebar_width drag resizing.
        if let Ok(mon) = overlay_utils::get_overlay_monitor(&app_handle, "overlay-sidebar") {
            let pos = mon.position();
            let size = mon.size();
            saved.mon_x = pos.x;
            saved.mon_y = pos.y;
            saved.mon_w = size.width;
            saved.mon_h = size.height;
        }
        drop(saved);

        // Always reset the toggling guard, even if show_sidebar_internal errors.
        let show_result = overlay_utils::show_sidebar_internal(&app_handle, &side, entry_width);
        overlay_utils::SIDEBAR_TOGGLING.store(false, Ordering::SeqCst);
        if let Err(e) = &show_result {
            eprintln!("[SIDEBAR-TOGGLE] show_sidebar_internal FAILED: {e}");
            // Roll back saved state so a subsequent toggle doesn't try to
            // "hide" a window that was never shown.
            let mut saved = state.sidebar_saved.lock().unwrap();
            saved.active = false;
            saved.side = None;
        }
        show_result?;

        let _ = app_handle.emit("sidebar-visible", serde_json::json!({ "visible": true }));
        eprintln!("[SIDEBAR-TOGGLE] ENTER done side={}", side);
        Ok(())
    }
}

pub(crate) fn sidebar_stamp(state: &AppState) {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    state.sidebar_last_op.store(now, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
pub(crate) async fn sidebar_load_data(app_handle: tauri::AppHandle) -> Result<serde_json::Value, String> {
    // Load whatever exports are already on disk — don't block on check_exports.
    // The main window's MonitoringProvider runs check_exports in parallel;
    // if it hasn't finished yet, we just use stale/cached data.
    let exports = load_all_exports_inner(&app_handle).unwrap_or_default();
    let (inventory, timestamp) = load_cached_inventory_inner()
        .ok()
        .flatten()
        .map(|(inv, ts)| (Some(inv), ts))
        .unwrap_or((None, 0));

    Ok(serde_json::json!({
        "exports": exports,
        "inventory": inventory,
        "inventoryTimestamp": timestamp,
    }))
}

/// Lightweight version - only loads inventory (no exports).
/// Used by the sidebar overlay on data-update events to avoid
/// re-reading all ~30 export JSON files every monitoring cycle.
#[tauri::command]
pub(crate) async fn sidebar_load_inventory() -> Result<serde_json::Value, String> {
    let (inventory, timestamp) = load_cached_inventory_inner()
        .ok()
        .flatten()
        .map(|(inv, ts)| (Some(inv), ts))
        .unwrap_or((None, 0));

    Ok(serde_json::json!({
        "inventory": inventory,
        "inventoryTimestamp": timestamp,
    }))
}

pub(crate) fn load_all_exports_inner(app_handle: &tauri::AppHandle) -> Option<serde_json::Value> {
    let export_dir = resolve_path("data/export");
    let mut result = serde_json::Map::new();

    for file_name in crate::EXPORT_FILES {
        let path = export_dir.join(file_name);
        let path = if path.exists() {
            path
        } else if let Some(bundled) = resolve_bundled_path(app_handle, &format!("data/export/{}", file_name)) {
            if bundled.exists() { bundled } else { continue }
        } else {
            continue;
        };

        let key = file_name.trim_end_matches(".json");
        match std::fs::File::open(&path) {
            Ok(file) => match serde_json::from_reader(std::io::BufReader::new(file)) {
                Ok(json) => { result.insert(key.to_string(), json); }
                Err(e) => eprintln!("[load_all_exports_inner] failed to parse {} ({}b): {}", key, path.metadata().map(|m| m.len()).unwrap_or(0), e),
            },
            Err(e) => eprintln!("[load_all_exports_inner] failed to open {}: {}", key, e),
        }
    }

    // Drop data files (warframe-drop-data) - same as load_all_exports
    for (file_name, _url) in crate::DROPDATA_FILES {
        let path = export_dir.join(file_name);
        if !path.exists() { continue; }
        let key = file_name.trim_end_matches(".json");
        match std::fs::File::open(&path) {
            Ok(file) => match serde_json::from_reader(std::io::BufReader::new(file)) {
                Ok(json) => { result.insert(key.to_string(), json); }
                Err(e) => eprintln!("[load_all_exports_inner] failed to parse {} ({}b): {}", key, path.metadata().map(|m| m.len()).unwrap_or(0), e),
            },
            Err(e) => eprintln!("[load_all_exports_inner] failed to open {}: {}", key, e),
        }
    }

    let de_drop_path = export_dir.join(crate::DE_DROP_TABLE_FILE);
    if de_drop_path.exists() {
        match std::fs::File::open(&de_drop_path).and_then(|file| {
            serde_json::from_reader(std::io::BufReader::new(file)).map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))
        }) {
            Ok(json) => { result.insert("DEDropTables".to_string(), json); }
            Err(e) => eprintln!("[load_all_exports_inner] failed to parse official DE drop tables: {}", e),
        }
    }

    // Load locale-specific ExportUpgrades from DE public manifest if available.
    // Read locale from settings file (same source as sidebar_load_data caller).
    let settings = std::fs::read_to_string(resolve_path("data/user/settings.json")).ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .unwrap_or_default();
    let locale = settings.get("gameLocale").and_then(|v| v.as_str()).unwrap_or("en");
    // English included: the overlay has no other source of English mod level stats
    // and set names now that the bundled ExportUpgrades_fixed.json is retired.
    {
        let locale_file = format!("ExportUpgrades_{}.json", locale);
        let locale_path = export_dir.join(&locale_file);
        if locale_path.exists() {
            match std::fs::File::open(&locale_path) {
                Ok(file) => match serde_json::from_reader(std::io::BufReader::new(file)) {
                    Ok(json) => { result.insert("ExportUpgradesLocalized".to_string(), json); }
                    Err(e) => eprintln!("[load_all_exports_inner] failed to parse {}: {}", locale_file, e),
                },
                Err(e) => eprintln!("[load_all_exports_inner] failed to open {}: {}", locale_file, e),
            }
        }
    }
    if locale != "en" {
        for category in crate::de_i18n::DE_LOCALE_CATEGORIES {
            let path = export_dir.join("de").join(format!("{}_{}.json", category, locale));
            if !path.exists() { continue; }
            let key = format!("DeLocale_{}", category);
            match std::fs::File::open(&path) {
                Ok(file) => match serde_json::from_reader(std::io::BufReader::new(file)) {
                    Ok(json) => { result.insert(key, json); }
                    Err(e) => eprintln!("[load_all_exports_inner] failed to parse {}: {}", path.display(), e),
                },
                Err(e) => eprintln!("[load_all_exports_inner] failed to open {}: {}", path.display(), e),
            }
        }
    }

    Some(serde_json::Value::Object(result))
}

pub(crate) fn load_cached_inventory_inner() -> Result<Option<(serde_json::Value, u64)>, String> {
    let path = resolve_path("data/user/inventory.json");
    if !path.exists() {
        return Ok(None);
    }
    let timestamp = std::fs::metadata(&path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or_else(|| {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64
        });
    let content = std::fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read inventory.json: {e}"))?;
    let mut json: serde_json::Value = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse inventory.json: {e}"))?;
    merge_nemesis_history(&mut json);
    Ok(Some((json, timestamp)))
}

#[tauri::command]
pub(crate) fn relay_event(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    event: String,
    payload: Value,
) -> Result<(), String> {
    // 1. Log the action
    logger::log_to_disk(&app_handle, &format!("[RELAY EVENT] Event: {}, Payload: {}", event, payload));

    // 2. Cache if it's a relic/reward update
    if event == "overlay-update-relics" || event == "overlay-update-reward" {
        let mut cached = state.active_relic_data.lock().unwrap();
        *cached = Some(payload.clone());
    }

    // 3. Reset cache if session closed
    if event == "fissure-reward-closed" {
         let mut cached = state.active_relic_data.lock().unwrap();
         *cached = None;
    }

    app_handle.emit(&event, payload).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn get_active_relic_session(state: tauri::State<'_, AppState>) -> Option<Value> {
    let cached = state.active_relic_data.lock().unwrap();
    cached.clone()
}

#[tauri::command]
pub(crate) fn set_notification_sound(state: tauri::State<'_, AppState>, sound: String) -> Result<(), String> {
    // Update in-memory state
    let mut current = state.notif_sound.lock().unwrap();
    *current = sound.clone();
    
    // Also persist to settings file
    let _guard = state.settings_lock.lock().map_err(|e| e.to_string())?;
    let settings_path = resolve_path("data/user/settings.json");
    let mut settings: Value = if settings_path.exists() {
        let content = std::fs::read_to_string(&settings_path).map_err(|e| e.to_string())?;
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        serde_json::json!({})
    };
    settings["notif_sound"] = serde_json::json!(sound);
    write_json_atomic(&settings_path, &settings)?;

    Ok(())
}

#[tauri::command]
pub(crate) fn show_overlay_window(
    app_handle: tauri::AppHandle,
    label: String,
) -> Result<(), String> {
    overlay_utils::clear_test_overlay_monitor(&label);
    overlay_utils::show_window_internal(&app_handle, &label)
}

#[tauri::command]
pub(crate) fn show_test_overlay_window(app_handle: tauri::AppHandle, label: String) -> Result<(), String> {
    overlay_utils::show_test_overlay_window(&app_handle, &label)
}

#[tauri::command]
pub(crate) fn resize_overlay_window(
    app_handle: tauri::AppHandle,
    label: String,
    width: u32,
    height: u32,
) -> Result<(), String> {
    overlay_utils::resize_overlay_window(&app_handle, &label, width as f64, height as f64)
}

#[tauri::command]
pub(crate) fn raise_overlay(window: tauri::WebviewWindow) -> Result<(), String> {
    let _ = window.set_always_on_top(true);
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
pub(crate) fn set_ignore_cursor_events(
    app_handle: tauri::AppHandle,
    label: String,
    ignore: bool,
) -> Result<(), String> {
    let window = app_handle
        .get_webview_window(&label)
        .ok_or_else(|| format!("window '{}' not found", label))?;
    window.set_ignore_cursor_events(ignore).map_err(|e| e.to_string())
}
