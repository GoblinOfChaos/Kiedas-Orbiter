//! Map and rank pictures, bundled asset extraction, the media checks, the picture path lookups and the card image preparation.
//! Moved out of main.rs (Phase 4).
use super::*;

// --- Media Assets ---
//
// Map images and mastery rank icons are downloaded on demand from the GitHub
// repo and cached permanently (no re-download once present).

pub(crate) const MAP_FILES: &[&str] = &[
    "PlainsofEidolon_4k_Map.png",
    "OrbVallis4kMap-min.png",
    "CambianDrift4kMap.png",
    "Duviri_map_with_caves.png",
];

// Rank names up to 30 are suffixed in filenames (e.g. Rank01Initiate.png).
// Ranks 31+ use a plain numeric filename (e.g. Rank31.png).
pub(crate) const RANK_NAMES: &[&str] = &[
    "Unranked", "Initiate", "SilverInitiate", "GoldInitiate",
    "Novice", "SilverNovice", "GoldNovice",
    "Disciple", "SilverDisciple", "GoldDisciple",
    "Seeker", "SilverSeeker", "GoldSeeker",
    "Hunter", "SilverHunter", "GoldHunter",
    "Eagle", "SilverEagle", "GoldEagle",
    "Tiger", "SilverTiger", "GoldTiger",
    "Dragon", "SilverDragon", "GoldDragon",
    "Sage", "SilverSage", "GoldSage",
    "Master", "MiddleMaster", "GrandMaster"
];

include!(concat!(env!("OUT_DIR"), "/bundled_assets.rs"));

pub(crate) fn extract_bundled_assets(app_handle: &tauri::AppHandle) {
    // Copy bundled asset files from inside the AppImage to the writable
    // data root.  Runs at every startup so resolve_path finds everything -
    // re-copies whenever the bundled copy differs from what's already on
    // disk (by size or bundled-is-newer mtime), not just on first install.
    // A plain "skip if dest exists" check here previously meant any asset
    // extracted once (e.g. the app icon) was permanently stuck at whatever
    // version first shipped, silently never picking up later updates to
    // that same file even across app upgrades - confirmed live 2026-08-19
    // when a new app icon never reached an existing install until the
    // stale local copy was deleted by hand.
    for rel in BUNDLED_ASSET_FILES {
        let dest = resolve_path(rel);
        let Some(bundled) = resolve_bundled_path(app_handle, rel) else { continue };
        if !bundled.exists() {
            continue;
        }
        if dest.exists() {
            let up_to_date = match (fs::metadata(&dest), fs::metadata(&bundled)) {
                (Ok(dm), Ok(bm)) => {
                    let same_size = dm.len() == bm.len();
                    let bundled_not_newer = match (dm.modified(), bm.modified()) {
                        (Ok(dt), Ok(bt)) => bt <= dt,
                        _ => true,
                    };
                    same_size && bundled_not_newer
                }
                _ => false,
            };
            if up_to_date {
                continue;
            }
        } else if let Some(parent) = dest.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::copy(&bundled, &dest);
    }
}

/// Download any map or mastery icon assets that aren't already cached.
/// Called by MonitoringContext on startup.  Failures are non-fatal per asset.
#[tauri::command]
pub(crate) async fn check_media_assets() -> Result<String, String> {
    let client = reqwest::Client::new();
    let mut downloaded = 0u32;
    let base_url = "https://raw.githubusercontent.com/glowseeker/cephalon-kronos/master/src-tauri/data/export";

    // Download open-world maps to assets (used by Maps screen)
    let maps_dir = resolve_path("data/assets/maps");
    if !maps_dir.exists() {
        fs::create_dir_all(&maps_dir).map_err(|e| e.to_string())?;
    }
    
    for map in MAP_FILES {
        let path = maps_dir.join(map);
        if !path.exists() {
            let url = format!("{}/maps/{}", base_url, map);
            match download_file(&client, &url, &path).await {
                Ok(_) => downloaded += 1,
                Err(error) => crate::logger::log_message(&format!("Warning: could not download map {}: {}", url, error)),
            }
        }
    }

    // Download mastery rank icons to assets (used by Mastery screen)
    let icons_dir = resolve_path("data/assets/mastery-icons");
    if !icons_dir.exists() {
        fs::create_dir_all(&icons_dir).map_err(|e| e.to_string())?;
    }
    
    for (rank, name) in RANK_NAMES.iter().enumerate() {
        let filename = format!("Rank{:02}{}.png", rank, name);
        let path = icons_dir.join(&filename);
        if !path.exists() {
            let url = format!("{}/masteryicons/{}", base_url, filename);
            match download_file(&client, &url, &path).await {
                Ok(_) => downloaded += 1,
                Err(error) => crate::logger::log_message(&format!("Warning: could not download mastery icon {}: {}", url, error)),
            }
        }
    }
    for rank in (RANK_NAMES.len())..=40 {
        let filename = format!("Rank{}.png", rank);
        let path = icons_dir.join(&filename);
        if !path.exists() {
            let url = format!("{}/masteryicons/{}", base_url, filename);
            match download_file(&client, &url, &path).await {
                Ok(_) => downloaded += 1,
                Err(error) => crate::logger::log_message(&format!("Warning: could not download mastery icon {}: {}", url, error)),
            }
        }
    }

    Ok(format!("Downloaded {} media assets", downloaded))
}

/// Return the absolute path to the mastery icons directory.
/// Used by the Mastery screen to construct file:// image URLs.
#[tauri::command]
pub(crate) fn get_mastery_icons_path() -> String {
    resolve_path("data/assets/mastery-icons").to_string_lossy().to_string()
}

/// Return the absolute path to the maps directory.
/// Used by the Maps screen to construct file:// image URLs.
#[tauri::command]
pub(crate) fn get_maps_path() -> String {
    resolve_path("data/assets/maps").to_string_lossy().to_string()
}

/// Return the absolute path to the assets directory.
/// Used to display decorative images in the UI.
#[tauri::command]
pub(crate) fn get_assets_path() -> String {
    resolve_path("data/assets").to_string_lossy().to_string()
}

/// Return the absolute path to the mod frame images directory.
#[tauri::command]
pub(crate) fn get_mod_frames_path() -> String {
    resolve_path("data/assets/mod-frames").to_string_lossy().to_string()
}

/// Return the absolute path to the icons directory.
#[tauri::command]
pub(crate) fn get_icons_path() -> String {
    resolve_path("data/assets/ui").to_string_lossy().to_string()
}

/// Return the absolute path to the UI assets directory (faction icons, nav icons, etc.).
#[tauri::command]
pub(crate) fn get_ui_path() -> String {
    resolve_path("data/assets/ui").to_string_lossy().to_string()
}

/// Return the Warframe image CDN base URL for loading syndicate/focus icons.
#[tauri::command]
pub(crate) fn get_cdn_base_url() -> String {
    "https://browse.wf".to_string()
}

/// Return the absolute path to the writable data root, so the frontend can
/// build an absolute path (e.g. for `write_file`) to a report or export file
/// that lives under it without needing a save-dialog round trip.
#[tauri::command]
pub(crate) fn get_data_root_path() -> String {
    get_data_root().to_string_lossy().to_string()
}

// --- Mod Images Extraction ---
//
// Mod card images come from the images bundled with the app (data/assets/
// card-images). Extraction from the game cache is no longer done.

/// Return the absolute path to the mod images directory.
#[tauri::command]
pub(crate) fn get_card_images_path() -> String {
    resolve_path("data/assets/card-images").to_string_lossy().to_string()
}

// ─── Mod image pre-processing ───────────────────────────────────────────────

#[derive(Clone, serde::Serialize)]
pub(crate) struct CardProgress { phase: String, current: usize, total: usize, current_file: String }

/// Consolidated card-image pipeline: extract → fix → composite, with
/// unified progress events so the frontend only calls a single command.
#[tauri::command]
pub(crate) async fn ensure_card_images(
    app_handle: tauri::AppHandle,
    window: tauri::WebviewWindow,
    cache_path: String,
) -> Result<String, String> {
    let card_root = resolve_path("data/assets/card-images");
    std::fs::create_dir_all(&card_root).map_err(|e| e.to_string())?;

    // 1. Extract
    let _ = window.emit("card-progress", CardProgress {
        phase: "extracting".into(),
        current: 0, total: 1, current_file: String::new(),
    });
    extract_card_images_inner(&app_handle, &cache_path)
        .map_err(|e| format!("Extraction failed: {e}"))?;
    let _ = window.emit("card-progress", CardProgress {
        phase: "extracting".into(),
        current: 1, total: 1, current_file: String::new(),
    });

    // 2. Fix (spawn_blocking so it doesn't block the async runtime)
    let fix_root = card_root.clone();
    let fix_win = window.clone();
    tokio::task::spawn_blocking(move || {
        let manifest_path = fix_root.join(".fix-manifest.json");

        let mut processed: std::collections::HashSet<String> =
            std::fs::read_to_string(&manifest_path).ok()
                .and_then(|b| serde_json::from_str::<Vec<String>>(&b).ok())
                .map(|v| v.into_iter().collect())
                .unwrap_or_default();

        let mut pending: Vec<std::path::PathBuf> = Vec::new();
        let mut stack = vec![fix_root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() { stack.push(p); }
                else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("png")) {
                    if let Ok(rel) = p.strip_prefix(&fix_root) {
                        let key = rel.to_string_lossy().replace('\\', "/");
                        if key.starts_with("Lotus/Interface/Icons/") { continue; }
                        if !processed.contains(&key) { pending.push(p); }
                    }
                }
            }
        }

        let total = pending.len();
        let _ = fix_win.emit("card-progress", CardProgress {
            phase: "fixing".into(), current: 0, total,
            current_file: String::new(),
        });

        for (i, file) in pending.iter().enumerate() {
            if i % 10 == 0 {
                let _ = fix_win.emit("card-progress", CardProgress {
                    phase: "fixing".into(), current: i, total,
                    current_file: file.file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default(),
                });
            }
            if let Err(e) = make_fully_opaque(file) {
                eprintln!("ensure_card_images: skip corrupt {:?}: {e}", file);
            }
            if let Ok(rel) = file.strip_prefix(&fix_root) {
                processed.insert(rel.to_string_lossy().replace('\\', "/"));
            }
        }

        if !pending.is_empty() {
            let mut list: Vec<&String> = processed.iter().collect();
            list.sort();
            let _ = std::fs::write(&manifest_path, serde_json::to_string(&list).unwrap());
        }

        let _ = fix_win.emit("card-progress", CardProgress {
            phase: "fixing".into(), current: total, total,
            current_file: String::new(),
        });
    }).await.map_err(|e| format!("Fix task failed: {e}"))?;

    // 3. Composite
    composite_card_overlays_inner(&card_root);

    let _ = window.emit("card-progress", CardProgress {
        phase: "done".into(), current: 1, total: 1, current_file: String::new(),
    });

    Ok(card_root.to_string_lossy().to_string())
}

/// Fast check: returns the number of PNGs NOT yet in the manifest.
/// If 0, the frontend can skip the fix overlay entirely.
#[tauri::command]
pub(crate) fn count_unfixed_card_images(path: String) -> usize {
    let root = std::path::Path::new(&path);
    if !root.exists() { return 0; }

    let manifest_path = root.join(".fix-manifest.json");
    let processed: std::collections::HashSet<String> =
        std::fs::read_to_string(&manifest_path).ok()
            .and_then(|body| serde_json::from_str::<Vec<String>>(&body).ok())
            .map(|v| v.into_iter().collect())
            .unwrap_or_default();

    let mut count = 0;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() { stack.push(p); }
            else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("png")) {
                if let Ok(rel) = p.strip_prefix(root) {
                    let key = rel.to_string_lossy().replace('\\', "/");
                    // Skip files under Lotus/Interface/Icons/ - these are
                    // UI icons (Antivirus, ImmortalRunes, etc.) that must
                    // keep their original transparency.
                    if key.starts_with("Lotus/Interface/Icons/") { continue; }
                    if !processed.contains(&key) { count += 1; }
                }
            }
        }
    }
    count
}



/// Set alpha=255 on every pixel of a PNG in-place.
pub(crate) fn make_fully_opaque(path: &std::path::Path)
    -> Result<(), Box<dyn std::error::Error + Send + Sync>>
{
    let bytes = std::fs::read(path)?;
    let img = image::load_from_memory(&bytes)?;
    let mut rgba = img.to_rgba8();

    for pixel in rgba.pixels_mut() {
        pixel[3] = 255;
    }

    let mut out = Vec::with_capacity(bytes.len());
    rgba.write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png)?;
    std::fs::write(path, out)?;
    Ok(())
}

/// Composite an overlay icon onto a Mod image (in-place).
/// The overlay is scaled down and centered on the card with alpha blending.
pub(crate) fn composite_overlay(card_path: &std::path::Path, overlay_path: &std::path::Path)
    -> Result<(), Box<dyn std::error::Error + Send + Sync>>
{
    let card_bytes = std::fs::read(card_path)?;
    let mut card_img = image::load_from_memory(&card_bytes)?.to_rgba8();

    let ov_bytes = std::fs::read(overlay_path)?;
    let ov_img = image::load_from_memory(&ov_bytes)?.to_rgba8();

    // Scale the overlay to 80% of the card's shorter dimension
    let card_min = card_img.width().min(card_img.height());
    let ov_max = ov_img.width().max(ov_img.height());
    let scale = (card_min as f64 * 0.8 / ov_max as f64).min(1.0);
    let ov_w = (ov_img.width() as f64 * scale).round() as u32;
    let ov_h = (ov_img.height() as f64 * scale).round() as u32;
    let mut ov_scaled = image::imageops::resize(&ov_img, ov_w.max(1), ov_h.max(1),
        image::imageops::Lanczos3);

    // Reduce overlay opacity to 50% before compositing
    for pixel in ov_scaled.pixels_mut() {
        pixel[3] /= 2;
    }

    // Center the scaled overlay on the card
    let x = (card_img.width().saturating_sub(ov_scaled.width())) / 2;
    let y = (card_img.height().saturating_sub(ov_scaled.height())) / 2;

    image::imageops::overlay(&mut card_img, &ov_scaled, x as i64, y as i64);

    let mut out = Vec::with_capacity(card_bytes.len());
    card_img.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)?;
    std::fs::write(card_path, out)?;
    Ok(())
}

/// Read the overlay map and composite each overlay onto its mod image.
/// Tracks already-composited cards in .overlay-manifest.json so it is
/// idempotent - subsequent calls skip cards already processed.
pub(crate) fn composite_card_overlays_inner(card_root: &std::path::Path) {
    let overlay_map_path = card_root.join("../data/card-overlay-map.json");
    let Ok(body) = std::fs::read_to_string(&overlay_map_path) else { return };
    let Ok(map) = serde_json::from_str::<std::collections::HashMap<String, String>>(&body) else { return };

    let manifest_path = card_root.join(".overlay-manifest.json");
    let mut done: std::collections::HashSet<String> = std::fs::read_to_string(&manifest_path).ok()
        .and_then(|b| serde_json::from_str::<Vec<String>>(&b).ok())
        .map(|v| v.into_iter().collect())
        .unwrap_or_default();

    for (card_rel, overlay_rel) in &map {
        let key = card_rel.clone();
        if done.contains(&key) { continue; }
        let card_path = card_root.join(card_rel);
        let overlay_path = card_root.join(overlay_rel);
        if card_path.exists() && overlay_path.exists() {
            if let Err(e) = composite_overlay(&card_path, &overlay_path) {
                eprintln!("composite_overlay {}: {e}", card_rel);
            }
        }
        done.insert(key);
    }

    if !map.is_empty() {
        let mut list: Vec<&String> = done.iter().collect();
        list.sort();
        let _ = std::fs::write(&manifest_path, serde_json::to_string(&list).unwrap());
    }
}

/// Auto-detect the Warframe cache directory by checking Steam registry.
/// Returns the cache path on success or an error if not found.
#[tauri::command]
pub(crate) fn detect_warframe_cache() -> Result<String, String> {
    detect_cache_inner().ok_or_else(|| {
        "Could not find Warframe cache. Please set the path manually in Settings.".to_string()
    })
}

pub(crate) fn detect_cache_inner() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        // Try Steam registry
        if let Ok(hkcu) = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(r"Software\Valve\Steam")
        {
            if let Ok(steam_path) = hkcu.get_value::<String, _>("SteamPath") {
                // SteamPath uses forward slashes
                let steam_path = steam_path.replace('/', r"\");
                let candidate = format!(r"{}\steamapps\common\Warframe\Cache.Windows", steam_path);
                let path = Path::new(&candidate);
                if path.exists() {
                    return Some(candidate);
                }
                // Also try libraryfolders.vdf for alternate install dirs
                let library_path = format!(r"{}\steamapps\libraryfolders.vdf", steam_path);
                if let Ok(content) = std::fs::read_to_string(&library_path) {
                    for line in content.lines() {
                        if let Some(path_part) = line.split('"').nth(3) {
                            let path_part = path_part.replace(r"\\", r"\");
                            let alt = format!(r"{}\steamapps\common\Warframe\Cache.Windows", path_part.trim());
                            if Path::new(&alt).exists() {
                                return Some(alt);
                            }
                        }
                    }
                }
            }
        }

        // Fallback: try common locations
        let drives = ["C:", "D:", "E:", "F:"];
        for drive in &drives {
            let candidate = format!(r"{}\Program Files (x86)\Steam\steamapps\common\Warframe\Cache.Windows", drive);
            if Path::new(&candidate).exists() {
                return Some(candidate);
            }
        }

        // Last resort: try to find the running Warframe process path via WMIC
        if let Ok(output) = std::process::Command::new("wmic")
            .args(["process", "where", "name=\"Warframe.x64.exe\"", "get", "ExecutablePath"])
            .output()
        {
            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                for line in stdout.lines() {
                    let trimmed = line.trim();
                    if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("ExecutablePath") {
                        let exe_path = Path::new(trimmed);
                        if let Some(parent) = exe_path.parent() {
                            let candidate = parent.join("Cache.Windows");
                            if candidate.exists() {
                                return Some(candidate.to_string_lossy().to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        // Steam on Linux: try common install paths
        if let Ok(home) = std::env::var("HOME") {
            let candidates = [
                format!("{}/.steam/steam/steamapps/common/Warframe/Cache.Windows", home),
                format!("{}/.local/share/Steam/steamapps/common/Warframe/Cache.Windows", home),
                format!("{}/snap/steam/common/.local/share/Steam/steamapps/common/Warframe/Cache.Windows", home),
            ];
            for c in &candidates {
                if Path::new(c).exists() {
                    return Some(c.clone());
                }
            }
        }

        // Fallback: try to find the running Warframe process via /proc
        if let Ok(pids) = std::fs::read_dir("/proc") {
            for entry in pids.flatten() {
                let pid = entry.file_name();
                let pid_str = pid.to_string_lossy();
                if !pid_str.chars().all(|c| c.is_ascii_digit()) { continue; }
                let exe_path = Path::new("/proc").join(&pid).join("exe");
                if let Ok(target) = std::fs::read_link(&exe_path) {
                    let target_str = target.to_string_lossy();
                    if target_str.contains("Warframe") || target_str.contains("warframe") {
                        if let Some(parent) = target.parent() {
                            let candidate = parent.join("Cache.Windows");
                            if candidate.exists() {
                                return Some(candidate.to_string_lossy().to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        // Steam on macOS via CrossOver/Whisky or native Steam
        if let Ok(home) = std::env::var("HOME") {
            let candidates = [
                // Native Steam (if Warframe were supported)
                format!("{}/Library/Application Support/Steam/steamapps/common/Warframe/Cache.Windows", home),
                // CrossOver default bottle
                format!("{}/Library/Application Support/CrossOver/Bottles/Steam/drive_c/Program Files (x86)/Steam/steamapps/common/Warframe/Cache.Windows", home),
                // Whisky bottles
                format!("{}/Library/Containers/com.isaacmarovitz.Whisky/Bottles/Steam/drive_c/Program Files (x86)/Steam/steamapps/common/Warframe/Cache.Windows", home),
            ];
            for c in &candidates {
                if Path::new(c).exists() {
                    return Some(c.clone());
                }
            }
        }

        // Fallback: try to find Warframe process via `mdfind` or `pgrep`
        if let Ok(output) = std::process::Command::new("pgrep")
            .args(["-fl", "Warframe"])
            .output()
        {
            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                for line in stdout.lines() {
                    if let Some(exe_path) = line.split_whitespace().nth(1) {
                        let exe_path = Path::new(exe_path);
                        if let Some(parent) = exe_path.parent() {
                            let candidate = parent.join("Cache.Windows");
                            if candidate.exists() {
                                return Some(candidate.to_string_lossy().to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    None
}

/// Mod card images come from the images bundled with the app. The game-cache
/// extractor this used to run (a third-party command-line tool) is no longer
/// shipped: it has no licence that allows redistributing it. Returns how many
/// card images are already on disk so the rest of the pipeline continues.
pub(crate) fn extract_card_images_inner(_app_handle: &tauri::AppHandle, _cache_path: &str) -> Result<u32, String> {
    let output_dir = resolve_path("data/assets/card-images");
    std::fs::create_dir_all(&output_dir).map_err(|e| e.to_string())?;
    Ok(walk_dir_count(&output_dir))
}

pub(crate) fn walk_dir_count(dir: &Path) -> u32 {
    let mut count = 0u32;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                count += walk_dir_count(&entry.path());
            } else if entry.file_name().to_string_lossy().ends_with(".png") {
                count += 1;
            }
        }
    }
    count
}
