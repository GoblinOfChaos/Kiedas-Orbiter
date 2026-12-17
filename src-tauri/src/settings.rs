//! Settings save and load: the one place that reads and writes data/user/settings.json.
//! Moved out of main.rs (Phase 4, slice 1). The shared lock (AppState.settings_lock)
//! still lives in main.rs; every writer and reader here takes it, as before.
use serde_json::Value;
use std::fs;
use tauri::{Emitter, Manager};

use crate::{resolve_path, write_json_atomic, AppState};

/// Load settings synchronously from disk.
pub(crate) fn load_settings_sync() -> serde_json::Value {
    let path = resolve_path("data/user/settings.json");
    if path.exists() {
        std::fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        serde_json::json!({})
    }
}

pub(crate) fn get_setting_bool(key: &str, default: bool) -> bool {
    let settings_dir = resolve_path("data/user");
    let path = settings_dir.join("settings.json");
    if let Ok(s) = std::fs::read_to_string(&path) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
            if let Some(b) = v.get(key).and_then(|v| v.as_bool()) {
                return b;
            }
        }
    }
    default
}

pub(crate) fn get_setting_string(key: &str) -> Option<String> {
    let settings_dir = resolve_path("data/user");
    let path = settings_dir.join("settings.json");
    if let Ok(s) = std::fs::read_to_string(&path) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
            if let Some(s) = v.get(key).and_then(|v| v.as_str()) {
                // An emptied field (user cleared a text input to reset it)
                // must be treated the same as a missing key, not as "set to
                // the empty string" - otherwise start_log_scanner's
                // unwrap_or_else fallback to auto-detection never fires for
                // a cleared ee_log_path, and the scanner loops forever
                // trying to open "".
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

/// Save a JSON settings object to data/user/settings.json.
///
/// This replaces the whole file with exactly what the caller passes in, so
/// it's only safe for callers that just read the latest state first (see
/// set_setting below for the common single-key update, which is atomic).
#[tauri::command]
pub(crate) async fn save_settings(app_handle: tauri::AppHandle, settings: Value) -> Result<(), String> {
    let state = app_handle.state::<AppState>();
    let _guard = state.settings_lock.lock().map_err(|e| e.to_string())?;
    let settings_dir = resolve_path("data/user");
    write_json_atomic(&settings_dir.join("settings.json"), &settings)?;
    drop(_guard);
    app_handle.emit("settings-changed", ()).map_err(|e| e.to_string())
}

fn update_setting_at_path(path: &std::path::Path, key: String, value: Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    let mut settings: Value = if path.exists() {
        let parsed = fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .filter(|v| v.is_object());
        match parsed {
            Some(v) => v,
            None => {
                let stamp = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                let backup_path = path.with_file_name(format!("settings.json.corrupt-{stamp}"));
                fs::copy(path, &backup_path)
                    .map_err(|e| format!("Failed to back up unreadable settings file: {e}"))?;
                serde_json::json!({})
            }
        }
    } else {
        serde_json::json!({})
    };
    settings[key] = value;
    write_json_atomic(path, &settings)
}

/// Atomically update a single settings key: read the current file, merge in
/// this one key, write it back - all while holding settings_lock, so two
/// windows updating different keys at the same moment can never drop each
/// other's write (unlike a JS-side read-then-save_settings round trip,
/// which has no way to serialize across separate window/webview contexts).
#[tauri::command]
pub(crate) async fn set_setting(app_handle: tauri::AppHandle, key: String, value: Value) -> Result<(), String> {
    let state = app_handle.state::<AppState>();
    let _guard = state.settings_lock.lock().map_err(|e| e.to_string())?;
    let path = resolve_path("data/user/settings.json");
    update_setting_at_path(&path, key, value)?;
    drop(_guard);
    app_handle.emit("settings-changed", ()).map_err(|e| e.to_string())
}

/// Load the JSON settings object from data/user/settings.json.
/// Returns an empty object if the file doesn't exist.
///
/// Takes settings_lock even though this is a read: fs::write() in
/// save_settings/set_setting truncates before writing (not an atomic
/// temp-file-rename), so an unguarded read here can land mid-write and see
/// a truncated/empty file. The frontend treats an empty read as "fresh
/// install, migrate from localStorage" and does a destructive full
/// overwrite - confirmed live as the actual cause of repeated settings
/// loss even after every write path was already serialized.
#[tauri::command]
pub(crate) async fn load_settings(app_handle: tauri::AppHandle) -> Result<Value, String> {
    let state = app_handle.state::<AppState>();
    let _guard = state.settings_lock.lock().map_err(|e| e.to_string())?;
    let path = resolve_path("data/user/settings.json");
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    // An empty or corrupt file (e.g. a crash mid-write) shouldn't hard-fail
    // settings loading for the whole app - fall back to an empty object,
    // same as the load_settings_sync() helper already does. A file whose
    // content is literally "null" parses successfully as Value::Null (not
    // a parse error), so unwrap_or_default() alone doesn't catch it - the
    // frontend then crashes on Object.keys(null). Normalize both cases.
    let parsed: Value = serde_json::from_str(&content).unwrap_or_default();
    Ok(if parsed.is_object() { parsed } else { serde_json::json!({}) })
}

#[cfg(test)]
mod tests {
    use super::update_setting_at_path;
    use std::fs;

    #[test]
    fn corrupt_settings_file_is_backed_up_before_overwriting() {
        let dir = std::env::temp_dir().join(format!("settings-corrupt-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        let corrupt_content = "{broken json \"fake_market_login\": \"demo\"";
        fs::write(&path, corrupt_content).unwrap();

        update_setting_at_path(&path, "uiLocale".into(), serde_json::json!("en")).unwrap();

        let written: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(written["uiLocale"], "en");

        let backups: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with("settings.json.corrupt-"))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(backups[0].path()).unwrap(), corrupt_content);

        let _ = fs::remove_dir_all(&dir);
    }
}
