// Hide the console window on Windows release builds.
#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use std::fs;
use tauri::{AppHandle, Emitter, Listener, Manager};
use std::io::Cursor;
use tauri::webview::{WebviewBuilder};
use tauri::WebviewUrl;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::collections::HashSet;
use serde_json::Value;
use serde::Serialize;
pub(crate) use inventory_store::{diff_and_save_inventory, merge_nemesis_history};
pub(crate) use asset_cache::{handle_asset_cache_request, start_background_asset_sync};
pub(crate) use media_assets::{detect_cache_inner, extract_bundled_assets, extract_card_images_inner};
pub(crate) use export_refresh::{DE_DROP_TABLE_FILE, DROPDATA_FILES, EXPORT_FILES, WFCD_GAPFILL_FILES};
pub(crate) use export_refresh::*;
pub(crate) use overlay_commands::*;
pub(crate) use notifications_links::*;
pub(crate) use riven_linux::*;
pub(crate) use settings::{get_setting_bool, get_setting_string, load_settings_sync};

mod log_scanner;
mod market;
mod ocr;
mod ocr_engine;
mod overlay_utils;
mod logger;
mod pricer;
mod mem_reader;

mod memory_scan;
mod weapon_i18n;
mod riven_math;
mod wiki_store;
mod ee_log;
mod de_warframes;
mod de_weapons;
mod de_recipes;
mod de_relics;
mod de_upgrades;
mod de_customs;
mod de_keys_regions;
mod de_sentgear;
mod de_droptables;
mod de_i18n;
mod wfcd_live;
mod data_feed;
mod reading_facts;

#[cfg(target_os = "linux")]
mod stale_copies;

#[derive(Clone, Serialize)]
pub struct WikiTabInfo {
    pub id: String,
    pub url: String,
    pub title: String,
}

pub struct AppState {
    pub notif_sound: Arc<Mutex<String>>,
    pub log_scanner: Arc<Mutex<Option<log_scanner::LogScannerHandle>>>,
    pub active_relic_data: Arc<Mutex<Option<serde_json::Value>>>,
    pub relic_session_id: Arc<AtomicU64>,
    pub target_monitor: Arc<Mutex<Option<usize>>>,
    pub sidebar_saved: Arc<Mutex<SidebarSavedState>>,
    pub sidebar_last_op: Arc<AtomicU64>,
    pub monitoring_active: Arc<AtomicBool>,
    pub active_wiki_tab: Arc<parking_lot::Mutex<std::collections::HashMap<String, String>>>,
    pub wiki_tabs: parking_lot::Mutex<Vec<WikiTabInfo>>,
    pub main_window_monitor: parking_lot::Mutex<Option<tauri::Monitor>>,
    // Serializes every settings.json read-modify-write across all windows.
    // Without this, two windows racing their own independent read-then-write
    // (main, sidebar overlay, relic overlay all persist settings on startup)
    // can silently drop each other's keys - confirmed live data loss.
    pub settings_lock: Arc<Mutex<()>>,
}

#[derive(Default, Clone)]
pub struct SidebarSavedState {
    pub active: bool,
    pub side: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub mon_x: i32,
    pub mon_y: i32,
    pub mon_w: u32,
    pub mon_h: u32,
}

// --- Path Resolution ---
//
// In dev builds, paths are resolved relative to the Cargo manifest directory so
// that assets sit alongside the source tree.
//
// In release builds, writable data (settings, cached inventory, etc.) lives in
// a stable OS-standard per-user data directory (e.g. ~/.local/share on Linux,
// %APPDATA% on Windows, ~/Library/Application Support on macOS), independent
// of where the app binary/AppImage itself is located. This used to live next
// to the app binary/AppImage file for "portable install" convenience, but that
// meant every AppImage rebuild (dev) or app update to a new file (production)
// silently wiped the user's settings, since the data directory was tied to
// the app file's own location rather than a persistent OS location. See
// GitHub issue #85.
//
// get_legacy_data_root() is kept only to support one-time migration of
// existing installs from the old app-adjacent location.

mod settings;
mod user_files;
mod inventory_store;
mod wiki_tabs;
mod riven_linux;
mod window_monitors;
mod scanner_hotkeys;
mod notifications_links;
mod overlay_commands;
mod export_refresh;
mod media_assets;
mod file_access;
mod asset_cache;
mod build_profile;
mod preview_import;

#[tauri::command]
fn get_build_profile() -> bool { build_profile::IS_PREVIEW }

#[tauri::command]
fn import_preview_profile(app: tauri::AppHandle, source: String, categories: Vec<String>, replace: bool) -> Result<String, String> {
    build_profile::require_preview()?;
    let state = app.state::<AppState>();
    let _guard = state.settings_lock.lock().map_err(|e| e.to_string())?;
    preview_import::import(Path::new(&source), &resolve_path("data/user"), &categories, replace)
}

#[tauri::command]
fn load_preview_checklist() -> Result<Option<Value>, String> {
    build_profile::require_preview()?;
    let path = resolve_path("data/user/preview-checklist-import.json");
    if !path.exists() { return Ok(None); }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map(Some).map_err(|e| e.to_string())
}


fn get_legacy_data_root() -> PathBuf {
    if let Ok(appimage_path) = std::env::var("APPIMAGE") {
        return PathBuf::from(appimage_path)
            .parent()
            .unwrap_or(Path::new("."))
            .to_path_buf();
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(exe) = std::env::current_exe() {
            let path_str = exe.to_string_lossy();
            if let Some(app_pos) = path_str.find(".app/") {
                let app_path = PathBuf::from(&path_str[..app_pos + 4]);
                if let Some(parent) = app_path.parent() {
                    return parent.to_path_buf();
                }
            }
        }
    }

    std::env::current_exe()
        .map(|p| p.parent().unwrap_or(Path::new(".")).to_path_buf())
        .unwrap_or_else(|_| PathBuf::from("."))
}

/// Recursively copy a directory tree. Used only for one-time migration from
/// the legacy app-adjacent data location to the stable OS data directory.
pub(crate) fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let dest_path = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_recursive(&path, &dest_path)?;
        } else {
            fs::copy(&path, &dest_path)?;
        }
    }
    Ok(())
}

/// Returns the writable data root.
pub fn get_data_root() -> PathBuf {
    if build_profile::IS_PREVIEW {
        // Must precede BOTH debug resolution and the stable auto-migration branch.
        return build_profile::preview_root(dirs::data_dir())
            .expect("Preview initialization failed: OS data directory unavailable");
    }
    if cfg!(debug_assertions) {
        return PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    }

    let stable_root = dirs::data_dir()
        .map(|d| d.join("kiedas-orbiter"))
        .unwrap_or_else(get_legacy_data_root);

    // One-time migration: if the stable location has no settings yet, but the
    // legacy app-adjacent location has existing data, copy it over.
    let stable_settings = stable_root.join("data/user/settings.json");
    if !stable_settings.exists() {
        let legacy_data_dir = get_legacy_data_root().join("data");
        if legacy_data_dir.exists() {
            if let Err(e) = copy_dir_recursive(&legacy_data_dir, &stable_root.join("data")) {
                eprintln!("[data migration] Failed to migrate legacy data: {e}");
            } else {
                eprintln!("[data migration] Migrated existing data from {:?} to {:?}", legacy_data_dir, stable_root.join("data"));
            }
        }
    }

    stable_root
}

/// Build an absolute path from a path relative to the writable data root.
fn resolve_path(relative: &str) -> PathBuf {
    get_data_root().join(relative)
}

/// Join a caller-supplied relative path onto `root`, rejecting absolute
/// paths and `..` parent-directory components so a compromised webview (or
/// a future frontend defect) can't read/write/delete files outside the
/// intended folder. Every Tauri command that joins frontend-supplied path
/// text onto a data-root directory must go through this rather than a bare
/// `.join()`.
fn safe_relative_join(root: &std::path::Path, relative: &str) -> Result<PathBuf, String> {
    use std::path::Component;
    let candidate = std::path::Path::new(relative);
    if candidate.components().any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_))) {
        return Err(format!("invalid path: {}", relative));
    }
    Ok(root.join(candidate))
}

/// Write JSON to `path` via a temp-file-then-rename so a process killed
/// mid-write (e.g. the window closed while a background task is writing)
/// can never leave a truncated/corrupt file behind - rename is atomic on
/// the same filesystem, so readers only ever see the old complete content
/// or the new complete content, never a partial write. Plain fs::write()
/// truncates in place first, so a kill between truncate and write-complete
/// permanently corrupts the file for every future launch, which no amount
/// of in-process locking can undo since the damage is already on disk
/// before the next process starts.
pub(crate) fn write_json_atomic(path: &std::path::Path, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_file_name(format!(
        "{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("settings.json")
    ));
    let content = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, content).map_err(|e| e.to_string())?;
    // Every current caller of this helper writes settings.json, which can
    // hold a Warframe.Market auth JWT (wfm_token) - restrict to owner-only
    // before the rename so it's never briefly (or persistently, if the
    // umask/rename doesn't otherwise narrow it) world-readable. Confirmed:
    // the file was previously mode 0644, letting any other local user
    // account read a credential capable of authenticated market operations.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(())
}

/// Same write-to-temp-then-rename pattern as write_json_atomic, for callers
/// that have already serialized their own bytes (a specific pretty-print
/// style, non-Value data, etc.) rather than holding a `Value` to hand off.
/// A process killed mid-write with a plain fs::write truncates the file in
/// place, corrupting it permanently; rename is atomic so readers only ever
/// see the old complete file or the new complete file, never a partial one.
pub(crate) fn write_bytes_atomic(path: &std::path::Path, content: impl AsRef<[u8]>) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_file_name(format!(
        "{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("data.json")
    ));
    std::fs::write(&tmp, content)?;
    std::fs::rename(&tmp, path)
}

/// Atomic compact JSON writer for public-export caches. Unlike settings.json,
/// these files contain no credentials and intentionally use normal file mode.
pub(crate) fn write_export_json_atomic(path: &std::path::Path, value: &Value) -> Result<(), String> {
    let content = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    write_bytes_atomic(path, content).map_err(|e| e.to_string())
}

/// Build an absolute path from a path relative to the bundled app root.
/// Used as fallback when writable data root doesn't have the file yet (e.g. AppImage first run).
pub(crate) fn resolve_bundled_path(app_handle: &tauri::AppHandle, relative: &str) -> Option<PathBuf> {
    app_handle.path().resolve(relative, tauri::path::BaseDirectory::Resource).ok()
}

/// Simple command to proxy frontend logs to the terminal/stdout.
#[tauri::command]
fn log_terminal(app: tauri::AppHandle, message: String) {
    crate::logger::log_to_disk(&app, &format!("[JS] {}", message));
    crate::logger::write_legacy_structured(&message);
}

#[tauri::command]
fn structured_log_batch(events: Vec<crate::logger::StructuredEvent>) -> Result<(), String> {
    crate::logger::write_structured_batch(&events)
}

#[tauri::command]
fn prepare_bug_report(app: tauri::AppHandle, description: String) -> Result<String, String> {
    crate::logger::log_to_disk(&app, &format!("[BUG REPORT] User Description: {}", description));
    
    // Save to Desktop
    let desktop = dirs::desktop_dir().unwrap_or_else(|| std::env::current_dir().unwrap());
    let zip_path = crate::logger::zip_logs(&desktop)?;
    
    // Open GitHub issue page
    let body = format!("**Describe the bug**\n{}\n\n**Logs**\nI have attached `Kiedas-Orbiter-Logs.zip` from my desktop to this issue.\n", description);
    let url = format!("https://github.com/GoblinOfChaos/Kiedas-Orbiter/issues/new?title=Bug+Report&body={}", urlencoding::encode(&body));
    
    let _ = tauri_plugin_opener::open_url(url, None::<&str>);
    
    Ok(zip_path.to_string_lossy().into_owned())
}

// --- Inventory Management ---
//
// Inventory is fetched by scanning Warframe process memory for the auth token
// (memory_scan::scan_auth), then calling mobile.warframe.com via reqwest.
// The result is cached at data/user/inventory.json.

/// Scan Warframe process memory for the auth token, then fetch inventory from
/// mobile.warframe.com.
#[tauri::command]
async fn call_api_helper(_app_handle: tauri::AppHandle) -> Result<Value, String> {
    // Find Warframe PID on a blocking thread (reads /proc or uses Win32 API).
    let pid = tokio::task::spawn_blocking(move || {
        crate::log_scanner::get_warframe_pid()
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
    .ok_or_else(|| "Warframe not running".to_string())?;

    // Try the stored auth token first, falling back to a live scan.
    let mut used_cache = false;
    let mut authz = if let Some(cached) = crate::memory_scan::get_cached_auth() {
        used_cache = true;
        cached
    } else {
        tokio::task::spawn_blocking(move || {
            crate::memory_scan::scan_auth(pid)
        })
        .await
        .map_err(|e| format!("Scan task error: {e}"))?
        .ok_or_else(|| "Could not find auth token in Warframe memory - try logging in first".to_string())?
    };

    // Fetch inventory from Warframe's mobile API; if a cached token fails
    // with an empty inventory or login/HTTP error, drop it and rescan once.
    let client = reqwest::Client::new();
    let mut value: Option<Value> = None;
    for attempt in 0..2 {
        eprintln!("[inventory] auth token found, fetching inventory...");

        let url = format!("https://mobile.warframe.com/api/inventory.php{authz}");
        let resp = client.get(&url).send().await.map_err(|e| e.without_url().to_string())?;
        let status = resp.status();
        let body = resp.bytes().await.map_err(|e| e.without_url().to_string())?;

        let parsed: Result<Value, String> = if !status.is_success() {
            Err(format!("Mobile API returned HTTP {status}"))
        } else {
            match serde_json::from_slice::<Value>(&body) {
                Ok(v) => {
                    // Bare {} means the API returned nothing useful.
                    if let Value::Object(ref obj) = v {
                        if obj.len() < 5 {
                            Err("Empty inventory from API - not logged into Warframe?".to_string())
                        } else {
                            Ok(v)
                        }
                    } else {
                        Ok(v)
                    }
                }
                Err(e) => Err(format!("Invalid JSON from mobile API: {e}")),
            }
        };

        match parsed {
            Ok(v) => {
                value = Some(v);
                break;
            }
            Err(err_msg) => {
                crate::memory_scan::clear_cached_auth();
                if attempt == 0 && used_cache {
                    if let Some(fresh) = tokio::task::spawn_blocking(move || {
                        crate::memory_scan::scan_auth(pid)
                    })
                    .await
                    .map_err(|e| format!("Scan task error: {e}"))? {
                        authz = fresh;
                        used_cache = false;
                        continue;
                    }
                }
                return Err(err_msg);
            }
        }
    }

    let mut value = value.ok_or_else(|| "Failed to fetch inventory".to_string())?;

    merge_nemesis_history(&mut value);

    // Save to disk for cache.
    let inv_dir = crate::resolve_path("data/user");
    if !inv_dir.exists() {
        fs::create_dir_all(&inv_dir).map_err(|e| e.to_string())?;
    }
    let inv_path = inv_dir.join("inventory.json");
    let cached_body = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    write_bytes_atomic(&inv_path, cached_body).map_err(|e| e.to_string())?;

    // Diff against the previous snapshot and append to history log.
    // Spawn on a blocking task so we don't hold the async runtime.
    let value_for_diff = value.clone();
    tokio::task::spawn(async move {
        let _ = diff_and_save_inventory(value_for_diff).await;
    });

    Ok(value)
}

/// Assembles every export file into a single JSON object keyed by file stem
/// (e.g. `{ "ExportWeapons": [...], "ExportWarframes": [...], ... }`), writes
/// it to a cache file, and returns the cache file's path (relative to the
/// data root) instead of the assembled object itself.
///
/// This used to return the ~79MB assembled object directly through Tauri's
/// IPC bridge in one call - confirmed via GitHub issue #108 to force a large
/// synchronous JSON round-trip on the JS main thread (especially bad in the
/// postMessage IPC fallback mode, see IPC-RUNTIME-001). Writing to disk and
/// having the caller fetch it via the asset protocol (see
/// `src/lib/wfcdLoader.js`'s existing resolve_asset_path+convertFileSrc+fetch
/// pattern, already used for wfcd-combined.json) moves the actual byte
/// transfer and JSON parse off the invoke() round-trip entirely, onto the
/// browser's native streaming fetch/parse pipeline instead.
///
/// Called by MonitoringContext once on startup; passed to inventoryParser.js.
#[tauri::command]
async fn load_all_exports(app_handle: tauri::AppHandle, locale: String) -> Result<String, String> {
    let export_dir = resolve_path("data/export");

    // Pre-resolve all paths (fast metadata ops, non-blocking)
    let entries: Vec<(String, PathBuf)> = EXPORT_FILES.iter()
        .filter_map(|file_name| {
            let path = export_dir.join(file_name);
            let resolved = if path.exists() {
                path
            } else if let Some(bundled) = resolve_bundled_path(&app_handle, &format!("data/export/{}", file_name)) {
                if bundled.exists() { bundled } else { return None }
            } else {
                return None
            };
            Some((file_name.trim_end_matches(".json").to_string(), resolved))
        })
        .collect();

    // Concurrent I/O via tokio blocking thread pool
    let handles: Vec<_> = entries.into_iter().map(|(key, path)| {
        tokio::task::spawn_blocking(move || -> Result<(String, Value), String> {
            let file = fs::File::open(&path).map_err(|e| e.to_string())?;
            let json: Value = serde_json::from_reader(std::io::BufReader::new(file))
                .map_err(|e| e.to_string())?;
            Ok((key, json))
        })
    }).collect();

    let mut result = serde_json::Map::new();
    for handle in handles {
        let (key, json) = handle.await.map_err(|e| e.to_string())??;
        result.insert(key, json);
    }

    // Drop data files (warframe-drop-data) - loaded under their stem key
    let drop_entries: Vec<(String, PathBuf)> = DROPDATA_FILES.iter()
        .filter_map(|(file_name, _url)| {
            let path = export_dir.join(file_name);
            if !path.exists() { return None; }
            Some((file_name.trim_end_matches(".json").to_string(), path))
        })
        .collect();

    let drop_handles: Vec<_> = drop_entries.into_iter().map(|(key, path)| {
        tokio::task::spawn_blocking(move || -> Result<(String, Value), String> {
            let file = fs::File::open(&path).map_err(|e| e.to_string())?;
            let json: Value = serde_json::from_reader(std::io::BufReader::new(file))
                .map_err(|e| e.to_string())?;
            Ok((key, json))
        })
    }).collect();

    for handle in drop_handles {
        let (key, json) = handle.await.map_err(|e| e.to_string())??;
        result.insert(key, json);
    }

    let de_drop_path = export_dir.join(DE_DROP_TABLE_FILE);
    if de_drop_path.exists() {
        let file = fs::File::open(&de_drop_path).map_err(|e| e.to_string())?;
        let json: Value = serde_json::from_reader(std::io::BufReader::new(file)).map_err(|e| e.to_string())?;
        result.insert("DEDropTables".to_string(), json);
    }

    // WFCD gap-fill files - purely supplemental (see WFCD_GAPFILL_FILES
    // doc comment), so unlike every other block in this function, a failure
    // here must never propagate and take down the main export load. Each
    // file is read and parsed independently; a missing or corrupt one is
    // silently skipped rather than failing the whole command with `?`.
    for (file_name, _url) in WFCD_GAPFILL_FILES {
        let path = export_dir.join(file_name);
        if !path.exists() { continue; }
        let key = file_name.trim_end_matches(".json").to_string();
        let path_clone = path.clone();
        let parsed = tokio::task::spawn_blocking(move || -> Option<Value> {
            let file = fs::File::open(&path_clone).ok()?;
            serde_json::from_reader(std::io::BufReader::new(file)).ok()
        }).await;
        match parsed {
            Ok(Some(json)) => { result.insert(key, json); }
            Ok(None) => eprintln!("Warning: WFCD weapon gap-fill file {} exists but failed to parse, skipping", file_name),
            Err(e) => eprintln!("Warning: WFCD weapon gap-fill file {} read task failed: {}, skipping", file_name, e),
        }
    }

    // Locale-specific ExportUpgrades from DE public manifest (localized levelStats).
    // Keyed as "ExportUpgradesLocalized" so the frontend merges it over English.
    let locale_file = format!("ExportUpgrades_{}.json", locale);
    let locale_path = export_dir.join(&locale_file);
    if locale_path.exists() {
        let locale_handle = tokio::task::spawn_blocking(move || -> Result<(String, Value), String> {
            let file = fs::File::open(&locale_path).map_err(|e| e.to_string())?;
            let json: Value = serde_json::from_reader(std::io::BufReader::new(file))
                .map_err(|e| e.to_string())?;
            Ok(("ExportUpgradesLocalized".to_string(), json))
        });
        let (lk, lv) = locale_handle.await.map_err(|e| e.to_string())??;
        result.insert(lk, lv);
    }

    // These English tables contain catalog items absent from the mirror.
    // Load them for every display language before applying localized text.
    for category in de_i18n::DE_ENGLISH_EXTRA_CATEGORIES {
        let path = export_dir.join("de").join(format!("{}_en.json", category));
        if !path.exists() { continue; }
        match fs::File::open(&path) {
            Ok(file) => match serde_json::from_reader(std::io::BufReader::new(file)) {
                Ok(json) => { result.insert(category.to_string(), json); }
                Err(e) => eprintln!("Warning: failed to parse DE catalog {}: {}", path.display(), e),
            },
            Err(e) => eprintln!("Warning: failed to open DE catalog {}: {}", path.display(), e),
        }
    }

    if locale != "en" {
        for category in de_i18n::DE_LOCALE_CATEGORIES {
            let path = export_dir.join("de").join(format!("{}_{}.json", category, locale));
            if !path.exists() { continue; }
            let key = format!("DeLocale_{}", category);
            match fs::File::open(&path) {
                Ok(file) => match serde_json::from_reader(std::io::BufReader::new(file)) {
                    Ok(json) => { result.insert(key, json); }
                    Err(e) => eprintln!("Warning: failed to parse DE locale {}: {}", path.display(), e),
                },
                Err(e) => eprintln!("Warning: failed to open DE locale {}: {}", path.display(), e),
            }
        }
    }

    let cache_relative = "data/export/combined_export_cache.json".to_string();
    let cache_path = export_dir.join("combined_export_cache.json");
    let value = Value::Object(result);
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let file = fs::File::create(&cache_path).map_err(|e| e.to_string())?;
        serde_json::to_writer(std::io::BufWriter::new(file), &value).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())??;

    Ok(cache_relative)
}

// --- Entry Point ---

 
fn main() {
    // XInitThreads must be the very first Xlib call in the process: the focus
    // watcher thread and the overlay helpers use X11 concurrently with GTK's
    // own connection, and without this the process can abort with
    // "xcb_io.c poll_for_event: Assertion !xcb_xlib_threads_sequence_lost
    // failed / XInitThreads has not been called" (seen right after the memory
    // scanner hooked, TASK-107).
    #[cfg(target_os = "linux")]
    crate::overlay_utils::init_x11_threading();
    market::initialize();
    // Validate identity before log cleanup, profile reads or migration can run.
    let context = tauri::generate_context!();
    if (context.config().identifier == "com.jacob.kiedasorbiter.preview") != build_profile::IS_PREVIEW {
        eprintln!("Preview identity and Cargo feature must be selected together");
        std::process::exit(1);
    }
    if build_profile::IS_PREVIEW {
        if let Err(message) = build_profile::preview_root(dirs::data_dir()) {
            eprintln!("{message}");
            std::process::exit(1);
        }
    }
    crate::logger::install_panic_hook();
    #[cfg(target_os = "linux")]
    {
        // TASK-125B: earlier starts in extract-and-run mode left ~514 MB
        // unpacked copies in the temp folder; drop the stale ones ourselves so
        // no special launcher is needed. Runs on a background thread so it can
        // never delay or stop the start; gated so a normal development run (no
        // APPIMAGE env var and not running from an unpacked copy) does nothing.
        let own_exe = std::env::current_exe().unwrap_or_default();
        let appimage_env_set = std::env::var_os("APPIMAGE").is_some();
        let own_folder_is_extracted_copy = own_exe
            .parent()
            .and_then(|bin_dir| bin_dir.parent())
            .and_then(|usr_dir| usr_dir.parent())
            .and_then(|copy_dir| copy_dir.file_name().map(|name| name.to_string_lossy().starts_with("appimage_extracted_")))
            .unwrap_or(false);
        if appimage_env_set || own_folder_is_extracted_copy {
            std::thread::spawn(move || match std::env::current_exe() {
                Ok(current_exe) => {
                    let removed = stale_copies::remove_stale_copies(
                        &std::env::temp_dir(),
                        &current_exe,
                        std::path::Path::new("/proc"),
                        std::time::Duration::from_secs(60),
                    );
                    crate::logger::log_message(&format!(
                        "[stale-copies] Removed {} stale unpacked app cop{} from {}",
                        removed.len(),
                        if removed.len() == 1 { "y" } else { "ies" },
                        std::env::temp_dir().to_string_lossy(),
                    ));
                }
                Err(error) => {
                    crate::logger::log_message(&format!(
                        "[stale-copies] Skipped stale-copy tidy-up: could not read current exe: {}",
                        error
                    ));
                }
            });
        }
    }
    #[cfg(target_os = "linux")]
    {
        // The default 1024 isn't enough; give ourselves plenty of headroom.
        unsafe {
            let mut lim: libc::rlimit = std::mem::zeroed();
            if libc::getrlimit(libc::RLIMIT_NOFILE, &mut lim) == 0 {
                lim.rlim_cur = 65536u64.min(lim.rlim_max);
                libc::setrlimit(libc::RLIMIT_NOFILE, &lim);
            }
        }

        webkit2gtk_nvidia_quirk::apply_workaround_with_options(Default::default());
        // The quirk crate may not detect the Nvidia driver inside AppImage
        // environments. Set DMABUF disable as a hard fallback.
        if std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").is_err() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
        // Only disable WebKit EGL compositing on Nvidia hardware. The
        // proprietary Nvidia driver on XWayland produces broken EGL contexts
        // causing white/grey overlay windows. AMD/Intel GPUs handle EGL
        // correctly through Mesa and keep hardware acceleration for better perf.
        let has_nvidia = std::path::Path::new("/proc/driver/nvidia/version").exists()
            || std::process::Command::new("nvidia-smi")
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
        if has_nvidia && std::env::var("WEBKIT_DISABLE_COMPOSITING_MODE").is_err() {
            std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        }
        // Force X11 backend unconditionally - X11 is required for:
        //   1. Raw XMoveWindow to position transparent (ARGB visual) windows
        //   2. _NET_WM_STATE_ABOVE for reliable always-on-top
        // Both break under the Wayland backend (compositor controls placement).
        // KDE always provides XWayland, so this is safe.
        std::env::set_var("GDK_BACKEND", "x11");

        // Suppress WebKitGTK's GStreamer "appsink not found" warning.
        // WebKit uses GStreamer internally for HTML5 media, but the app has no
        // media playback dependency - this warning is cosmetic.  GST_DEBUG=*:0
        // silences all GStreamer diagnostic output.  Users can override via
        // their own GST_DEBUG if they want troubleshooting.
        if std::env::var("GST_DEBUG").is_err() {
            std::env::set_var("GST_DEBUG", "*:0");
        }

        // Every scrollable area showed two scrollbars at once. This is a known
        // WebKitGTK/GTK overlay-scrollbar defect (WebKit Bugzilla #234874): the
        // auto-hide overlay bar draws on top of the classic one. Turning overlay
        // scrolling off gives one consistent scrollbar. The stylesheets
        // (index.css, preview-shell.css) already assume this is set.
        if std::env::var("GTK_OVERLAY_SCROLLING").is_err() {
            std::env::set_var("GTK_OVERLAY_SCROLLING", "0");
        }
    }
    // Recover before any profile-dependent state is read or normal services start.
    let _preview_profile_guard = if build_profile::IS_PREVIEW {
        match preview_import::initialize(&get_data_root().join("data/user")) {
            Ok(guard) => Some(guard),
            Err(message) => {
                eprintln!("{message}");
                // An error-only native dialog: no app windows, commands, or profile reads.
                use tauri_plugin_dialog::DialogExt;
                let mut error_context = context;
                error_context.config_mut().app.windows.clear();
                let _ = tauri::Builder::default().plugin(tauri_plugin_dialog::init())
                    .setup(move |app| {
                        app.dialog().message(&message).title("Kieda's Orbiter Preview recovery blocked")
                            .kind(tauri_plugin_dialog::MessageDialogKind::Error)
                            .show(|_| std::process::exit(1));
                        Ok(())
                    }).run(error_context);
                std::process::exit(1);
            }
        }
    } else { None };
    // Clean up logs older than seven days
    crate::logger::cleanup_old_logs();
    #[cfg(target_os = "linux")]
    crate::logger::start_memory_monitor();

    // Load settings at startup to get saved notif_sound and notif_position
    let saved_settings = std::fs::read_to_string(resolve_path("data/user/settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_default();
    
    let saved_sound = saved_settings.get("notif_sound")
        .and_then(|v| v.as_str())
        .unwrap_or("notification1.wav");

    let target_monitor_val = saved_settings.get("fissure_target_monitor");
    let target_monitor_idx = match target_monitor_val {
        Some(Value::Number(n)) => n.as_u64().map(|v| v as usize),
        Some(Value::String(s)) => {
            if s == "auto" { None } else { s.parse::<usize>().ok() }
        }
        _ => None,
    };

    // Sync sidebar hide-on-focus-loss to static so focus watcher uses it immediately
    let sidebar_hide = saved_settings
        .get("sidebar_hide_on_focus_loss")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    overlay_utils::SIDEBAR_HIDE_ON_FOCUS_LOSS.store(sidebar_hide, std::sync::atomic::Ordering::SeqCst);

    // Fix xcap screen capture on Linux inside AppImage:
    // When run from an AppImage, the usual env-var workarounds for WebKit / Mesa
    // are not set automatically.  Set them here so xcap always gets a working
    // software-renderer path and GDK_BACKEND is forced to X11.
    // Linux env vars set above at process start

    let builder = tauri::Builder::default();
    let builder = if build_profile::IS_PREVIEW { builder } else {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    };
    let app = builder
        .register_asynchronous_uri_scheme_protocol("asset-cache", |ctx, req, responder| {
            handle_asset_cache_request(ctx, req, responder)
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            notif_sound: Arc::new(Mutex::new(saved_sound.to_string())),
            log_scanner: Arc::new(Mutex::new(None)),
            active_relic_data: Arc::new(Mutex::new(None)),
            relic_session_id: Arc::new(AtomicU64::new(0)),
            target_monitor: Arc::new(Mutex::new(target_monitor_idx)),
            sidebar_saved: Arc::new(Mutex::new(SidebarSavedState::default())),
            sidebar_last_op: Arc::new(AtomicU64::new(0)),
            monitoring_active: Arc::new(AtomicBool::new(false)),
            main_window_monitor: parking_lot::Mutex::new(None),
            active_wiki_tab: Arc::new(parking_lot::Mutex::new(std::collections::HashMap::new())),
            wiki_tabs: parking_lot::Mutex::new(Vec::new()),
            settings_lock: Arc::new(Mutex::new(())),
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    // Give the frontend a brief window to flush unsaved state
                    // (e.g. a dirty note not yet hit by its 15s autosave) via
                    // the "app-closing" event before the process actually
                    // exits - a bare process::exit(0) here gives React zero
                    // chance to run any save logic. The delay is a fixed
                    // grace period rather than an ack-based handshake so a
                    // stuck/crashed frontend can never block the app from
                    // closing.
                    api.prevent_close();
                    let _ = window.emit("app-closing", ());
                    let app_handle = window.app_handle().clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                        crate::log_scanner::stop_scanner(&app_handle);
                        crate::log_scanner::log_app_stop(&app_handle);
                        std::process::exit(0);
                    });
                } else {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        })
        .setup(|app| {
            let preview_identity = app.config().identifier == "com.jacob.kiedasorbiter.preview";
            if preview_identity != build_profile::IS_PREVIEW {
                return Err("Preview identity and Cargo feature must be selected together".into());
            }
            start_background_asset_sync();
            // Explicitly grant the asset:// protocol scope access to the writable
            // data root, using the canonicalized path. This works around a bug
            // where Tauri's scope check canonicalizes the requested path (resolving
            // OS-level symlinks like /home -> /var/home on this system) before
            // matching it against the configured glob patterns in tauri.conf.json,
            // which caused persistent 403s regardless of how permissive those
            // patterns were.
            let data_root = get_data_root();
            let canonical_root = std::fs::canonicalize(&data_root).unwrap_or(data_root);
            if let Err(e) = app.asset_protocol_scope().allow_directory(&canonical_root, true) {
                eprintln!("[asset scope] Failed to allow directory {:?}: {e}", canonical_root);
            }
            match app.path().resource_dir() {
                Ok(resource_root) => {
                    let canonical_resource = std::fs::canonicalize(&resource_root).unwrap_or(resource_root);
                    if let Err(e) = app.asset_protocol_scope().allow_directory(&canonical_resource, true) {
                        eprintln!("[asset scope] Failed to allow directory {:?}: {e}", canonical_resource);
                    }
                }
                Err(e) => eprintln!("[asset scope] Failed to find resource directory: {e}"),
            }

            crate::log_scanner::log_app_start(app.handle());
            let ah = app.handle().clone();
            // Register the frontend-ready listener BEFORE the blocking
            // extract_bundled_assets call, so we never miss the event if
            // the webview loads fast and JS emits while Rust is busy.
            if let Some(main_win) = app.get_webview_window("main") {
                let win = main_win.clone();
                main_win.once("frontend-ready", move |_| {
                    let _ = win.show();
                    let _ = win.set_focus();
                    #[cfg(target_os = "linux")]
                    { let _ = ensure_gtk_overlay_wrapper(&win); }
                    // Cache main window's monitor once, before any wiki interaction
                    // can corrupt Tauri's window registry.
                    if let Ok(Some(monitor)) = win.current_monitor() {
                        let ah = win.app_handle();
                        if let Some(state) = ah.try_state::<crate::AppState>() {
                            *state.main_window_monitor.lock() = Some(monitor.clone());
                            let pos = monitor.position();
                            let size = monitor.size();
                            eprintln!("[MONITOR-CACHE] main window monitor cached: {}x{}+{}+{}",
                                size.width, size.height, pos.x, pos.y);
                        }
                    }
                });
            }
            // Extract bundled assets before the window is shown, so the
            // blocking I/O (first-launch copy) doesn't freeze a visible window.
            extract_bundled_assets(&ah);
            // Fallback: if the frontend never fires frontend-ready (e.g.
            // WebView2 navigation failure or a very slow disk), force-show
            // the window after 5s so the user can see what happened.
            let ah3 = ah.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(5));
                if let Some(main_win) = ah3.get_webview_window("main") {
                    if !main_win.is_visible().unwrap_or(false) {
                        let _ = main_win.show();
                        let _ = main_win.set_focus();
                        #[cfg(target_os = "linux")]
                        { let _ = crate::ensure_gtk_overlay_wrapper(&main_win); }
                        // Also cache in the fallback path (frontend-ready never fired)
                        if let Ok(Some(monitor)) = main_win.current_monitor() {
                            if let Some(state) = ah3.try_state::<crate::AppState>() {
                                *state.main_window_monitor.lock() = Some(monitor);
                            }
                        }
                        #[cfg(any(debug_assertions, feature = "devtools"))]
                        {
                            main_win.open_devtools();
                        }
                        eprintln!("[DEBUG] Force-showed main window after 5s (frontend-ready not received)");
                    }
                }
            });
            // Download PP-OCRv5 models in background (needed by ocr_engine)
            tauri::async_runtime::spawn(async move {
                match check_ocr_models().await {
                    Ok(msg) => eprintln!("[OCR MODELS] {}", msg),
                    Err(e) => eprintln!("[OCR MODELS] Download failed: {}", e),
                }
            });
            // Download riven pricing model in background (needed by pricer)
            tauri::async_runtime::spawn(async move {
                match check_pricer_models().await {
                    Ok(msg) => eprintln!("[PRICER MODELS] {}", msg),
                    Err(e) => eprintln!("[PRICER MODELS] Download failed: {}", e),
                }
                // Eager-init the pricer so it's ready when the user first
                // navigates to the Rivens tab or opens a riven overlay.
                std::thread::sleep(std::time::Duration::from_millis(200));
                crate::pricer::ensure_loaded();
            });
            // Extract card images in the background (was synchronous before
            // app.run(), which froze the window during startup).
            if !build_profile::IS_PREVIEW {
            let ah4 = ah.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(500));
                if let Some(cache_path) = detect_cache_inner() {
                    match extract_card_images_inner(&ah4, &cache_path) {
                        Ok(count) => eprintln!("[MOD IMAGES] {} card images available", count),
                        Err(e) => eprintln!("[MOD IMAGES] Extraction failed: {}", e),
                    }
                }
            });

            }

            // Pricer is NOT eagerly loaded here - it lazy-inits on first use
            // (estimate_riven_*, get_weapon_names from the Rivens tab).
            // Eager ONNX model load at boot caused allocator contention that
            // stalled the winit event loop → native title-bar drag freezing.
            // Overlay windows are created on-demand by show_window_internal
            // (not eagerly in tauri.conf.json) so WebView2 processes only
            // spin up when an overlay is actually needed.  show() makes them
            // visible after the webview has loaded, avoiding the first-frame
            // black flash on Linux.

            #[cfg(target_os = "linux")]
            {
                // Pre-probe screenshot permission every launch until the user
                // grants it.  Once granted the portal remembers and subsequent
                // probes succeed silently, so we persist the flag in settings.
                let settings = load_settings_sync();
                if !build_profile::IS_PREVIEW && settings.get("screenshot_probe_granted") != Some(&serde_json::json!(true)) {
                    let ah = app.handle().clone();
                    tauri::async_runtime::spawn(async move {
                        let status = (|| -> Result<(), String> {
                            let mon = crate::ocr::get_target_monitor(&ah).ok_or("no monitor")?;
                             crate::ocr::capture_monitor_image(&ah, &mon).map(|_| ())
                        })();
                        if status.is_ok() {
                            // This runs as a background task on every launch,
                            // racing against every window's own settings writes
                            // during startup - it was reading+writing the file
                            // directly with no lock at all, unlike every other
                            // write path, and could clobber keys written by a
                            // window in the gap between this task's read and
                            // write. Must hold the same lock those paths do.
                            let state = ah.state::<AppState>();
                            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
                            let path = resolve_path("data/user/settings.json");
                            let mut s = load_settings_sync();
                            if let Some(obj) = s.as_object_mut() {
                                obj.insert("screenshot_probe_granted".into(), serde_json::json!(true));
                                let _ = write_json_atomic(&path, &s);
                            }
                            drop(_guard);
                        }
                        eprintln!("[OCR] Screenshot probe: {}", if status.is_ok() { "granted" } else { "denied" });
                    });
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_build_profile, import_preview_profile, load_preview_checklist,
            // --- data ---
            inventory_store::load_cached_inventory,
            inventory_store::diff_and_save_inventory,
            inventory_store::load_inventory_history,
            call_api_helper,
            export_refresh::check_exports,
            export_refresh::check_ocr_models,
            export_refresh::check_pricer_models,
            media_assets::check_media_assets,
            load_all_exports,
            export_refresh::load_txt_file,
            export_refresh::data_source_ages,
            // --- notes ---
            user_files::list_notes,
            user_files::read_note,
            user_files::save_note,
            user_files::delete_note,
            // --- misc ---
            user_files::open_notes_folder,
            user_files::open_map_configs_folder,
            user_files::read_map_config,
            user_files::write_map_config,
            user_files::list_map_configs,
            user_files::open_data_folder,
            media_assets::get_mastery_icons_path,
            media_assets::get_maps_path,
            media_assets::get_assets_path,
            media_assets::get_cdn_base_url,
            media_assets::get_data_root_path,
            media_assets::get_mod_frames_path,
            media_assets::get_icons_path,
            media_assets::get_ui_path,
            // --- mod images ---
            media_assets::get_card_images_path,
            file_access::read_file,
            file_access::write_file,
            file_access::cache_market_catalog,
            file_access::read_file_bytes,
            wiki_store::wiki_store_index,
            wiki_store::wiki_store_get_bytes,
            file_access::resolve_asset_path,
            media_assets::count_unfixed_card_images,
            media_assets::ensure_card_images,
            media_assets::detect_warframe_cache,
            // --- log scanner ---
            crate::log_scanner::get_scanner_status,
            ee_log::detect_ee_log_paths,
            ee_log::ee_log_status,
            scanner_hotkeys::start_log_scanner,
            scanner_hotkeys::stop_log_scanner,
            scanner_hotkeys::is_scanning,
            scanner_hotkeys::simulate_fissure_event,
            crate::ocr::save_debug_screenshot,
            crate::ocr::start_debug_ocr_session,
            crate::ocr::trigger_manual_ocr,
            // --- overlay ---
            notifications_links::show_notification,
            overlay_commands::show_relic_overlay,
            overlay_commands::show_overlay_window,
            overlay_commands::show_test_overlay_window,
            overlay_commands::hide_overlay_window,
            overlay_commands::resize_overlay_window,
            overlay_commands::raise_overlay,
            overlay_commands::set_ignore_cursor_events,
            overlay_commands::toggle_sidebar,
            overlay_commands::sidebar_load_data,
            overlay_commands::sidebar_load_inventory,
            window_monitors::set_sidebar_width,
            window_monitors::sidebar_ungrab,
            window_monitors::set_monitoring_active,
            window_monitors::get_monitoring_active,
            window_monitors::log_timing,
            notifications_links::play_notification_sound,
            overlay_commands::set_notification_sound,
            scanner_hotkeys::start_notif_autoclose_timer,
            overlay_commands::relay_event,
            overlay_commands::get_active_relic_session,
            notifications_links::open_url,
            notifications_links::get_platform_info,
            settings::save_settings,
            settings::set_setting,
            scanner_hotkeys::post_market_order,
            scanner_hotkeys::get_my_market_orders,
            scanner_hotkeys::delete_market_order,
            scanner_hotkeys::update_market_order,
            scanner_hotkeys::close_market_order,
            settings::load_settings,
            log_terminal,
            structured_log_batch,
            prepare_bug_report,
            scanner_hotkeys::set_hotkeys,
            crate::ocr::set_fissure_ui_scale,
            crate::ocr::ocr_riven_card,
            crate::ocr::ocr_riven_card_from_file,
            riven_linux::estimate_riven_price,
            riven_linux::estimate_riven_full,
            riven_linux::estimate_riven_full_batch,
            riven_linux::get_known_weapon_names,
            riven_linux::get_localized_weapon_names,
            riven_linux::get_riven_base_data,
            export_refresh::refresh_vault_trader,
            data_feed::read_data_feed,
            data_feed::data_feed_status,
            data_feed::data_feed_go_back,
            data_feed::data_feed_refresh,
            reading_facts::reading_facts,
            window_monitors::get_available_monitors,
            window_monitors::set_target_monitor,
            window_monitors::get_warframe_window_rect,
            window_monitors::auto_detect_warframe_monitor,
            window_monitors::is_warframe_focused,
            window_monitors::set_sidebar_hide_on_focus_loss,
            // --- wiki ---
            wiki_tabs::list_wiki_tabs,
            wiki_tabs::show_wiki_tab,
            wiki_tabs::hide_wiki_tab,
            wiki_tabs::close_wiki_tab,
            wiki_tabs::reflow_wiki_tab,
            wiki_tabs::refresh_wiki_tab,
            wiki_tabs::sync_wiki_tab,
            file_access::fetch_url,
        ])
        .build(context)
        .expect("error while building tauri application");

    app.run(|_app_handle, _event| {});
}
