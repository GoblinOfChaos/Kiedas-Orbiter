//! Notes, the "open folder" buttons and the map settings files (everything under data/user
//! that the Notes and Maps screens read and write). Moved out of main.rs (Phase 4, slice 2).
use std::fs;
use crate::{resolve_bundled_path, resolve_path, safe_relative_join, write_bytes_atomic};

// --- Notes Management ---
//
// Notes are stored as individual Markdown files under data/user/notes/.
// The Notes screen calls these commands directly via Tauri invoke.

/// Return a sorted list of all note filenames (*.md) in data/user/notes/.
#[tauri::command]
pub(crate) async fn list_notes(app_handle: tauri::AppHandle) -> Result<Vec<String>, String> {
    let notes_dir = resolve_path("data/user/notes");
    
    // Ensure writable directory exists
    if !notes_dir.exists() {
        fs::create_dir_all(&notes_dir).map_err(|e| e.to_string())?;
    }
    
    let mut notes = Vec::new();
    
    // Read from writable location first
    if let Ok(entries) = fs::read_dir(&notes_dir) {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                if name.ends_with(".md") {
                    notes.push(name.to_string());
                }
            }
        }
    }

    // If no notes exist, create the Welcome note
    if notes.is_empty() {
        let welcome_name = "Welcome.md".to_string();
        let welcome_content = r#"# Welcome to Kieda's Orbiter

This is a showcase of the **Notes** feature. You can use this space to either write your own notes or import guides from elsewhere.

Basic text formatting like **bold**, *italic*, <u>underscore</u>

* Bulletpoint lists

1. Numbered lists

* [ ] Checkmarks

`inline code`

***

| Support for tables |   |   |
| ------------------ | - | - |
|                    |   |   |
|                    |   |   |
"#;
        let welcome_path = notes_dir.join(&welcome_name);
        let _ = fs::write(welcome_path, welcome_content);
        notes.push(welcome_name);
    }
    
    // Also check bundled location for notes that haven't been copied yet
    // Skip this in debug builds to avoid issues with source/data being the same
    if !cfg!(debug_assertions) {
        if let Some(bundled_dir) = resolve_bundled_path(&app_handle, "data/user/notes") {
            if bundled_dir.exists() && bundled_dir != notes_dir {
                if let Ok(entries) = fs::read_dir(&bundled_dir) {
                    for entry in entries.flatten() {
                        if let Some(name) = entry.file_name().to_str() {
                            if name.ends_with(".md") && !notes.contains(&name.to_string()) {
                                // Copy to writable location first
                                let dest = notes_dir.join(name);
                                if !dest.exists() {
                                    let _ = fs::copy(entry.path(), &dest);
                                }
                                notes.push(name.to_string());
                            }
                        }
                    }
                }
            }
        }
    }
    
    notes.sort();
    Ok(notes)
}

/// Read the contents of a single note file.
/// Returns an empty string if the file doesn't exist.
#[tauri::command]
pub(crate) async fn read_note(filename: String) -> Result<String, String> {
    let path = safe_relative_join(&resolve_path("data/user/notes"), &filename)?;
    if path.exists() {
        fs::read_to_string(path).map_err(|e| e.to_string())
    } else {
        Ok(String::new())
    }
}

/// Write content to a note file, creating it if it doesn't exist.
#[tauri::command]
pub(crate) async fn save_note(filename: String, content: String) -> Result<(), String> {
    let notes_dir = resolve_path("data/user/notes");
    if !notes_dir.exists() {
        fs::create_dir_all(&notes_dir).map_err(|e| e.to_string())?;
    }
    let path = safe_relative_join(&notes_dir, &filename)?;
    fs::write(path, content).map_err(|e| e.to_string())
}

/// Delete a note file.  No-op if it doesn't exist.
#[tauri::command]
pub(crate) async fn delete_note(app_handle: tauri::AppHandle, filename: String) -> Result<(), String> {
    let path = safe_relative_join(&resolve_path("data/user/notes"), &filename)?;
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())
    } else {
        if let Some(bundled) = resolve_bundled_path(&app_handle, &format!("data/user/notes/{}", filename)) {
            if bundled.exists() {
                fs::remove_file(bundled).map_err(|e| e.to_string())
            } else {
                Ok(())
            }
        } else {
            Ok(())
        }
    }
}

/// Open the data/ directory in the OS file browser.
/// Called from the Settings screen.
#[tauri::command]
pub(crate) async fn open_data_folder() -> Result<(), String> {
    let path = resolve_path("data");
    #[cfg(target_os = "windows")]
    { std::process::Command::new("explorer").arg(path).spawn().map_err(|e| e.to_string())?; }
    #[cfg(target_os = "linux")]
    { std::process::Command::new("xdg-open").arg(path).spawn().map_err(|e| e.to_string())?; }
    #[cfg(target_os = "macos")]
    { std::process::Command::new("open").arg(path).spawn().map_err(|e| e.to_string())?; }
    Ok(())
}

/// Opens the notes directory in the system file manager.
#[tauri::command]
pub(crate) async fn open_notes_folder() -> Result<(), String> {
    let path = resolve_path("data/user/notes");
    #[cfg(target_os = "windows")]
    { std::process::Command::new("explorer").arg(&path).spawn().map_err(|e| e.to_string())?; }
    #[cfg(target_os = "linux")]
    { std::process::Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?; }
    #[cfg(target_os = "macos")]
    { std::process::Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?; }
    Ok(())
}

/// Opens the map configs directory in the system file manager.
#[tauri::command]
pub(crate) async fn open_map_configs_folder() -> Result<(), String> {
    let path = resolve_path("data/user/map-configs");
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    { std::process::Command::new("explorer").arg(&path).spawn().map_err(|e| e.to_string())?; }
    #[cfg(target_os = "linux")]
    { std::process::Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?; }
    #[cfg(target_os = "macos")]
    { std::process::Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?; }
    Ok(())
}

/// Read a map config JSON file from the map-configs directory.
#[tauri::command]
pub(crate) async fn read_map_config(filename: String) -> Result<String, String> {
    let path = safe_relative_join(&resolve_path("data/user/map-configs"), &filename)?;
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Write a map config JSON file to the map-configs directory.
#[tauri::command]
pub(crate) async fn write_map_config(filename: String, content: String) -> Result<(), String> {
    let dir = resolve_path("data/user/map-configs");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = safe_relative_join(&dir, &filename)?;
    write_bytes_atomic(&path, content).map_err(|e| e.to_string())
}

/// List all `.json` files in the map-configs directory.
#[tauri::command]
pub(crate) async fn list_map_configs() -> Result<Vec<String>, String> {
    let dir = resolve_path("data/user/map-configs");
    if !dir.exists() { return Ok(vec![]) }
    let mut files = vec![];
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".json") { files.push(name) }
    }
    Ok(files)
}
