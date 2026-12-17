//! File read and write commands, the file and web-address safety limits (Phase 1), and the fetch_url command, with their tests.
//! Moved out of main.rs (Phase 4).
use super::*;

pub(crate) fn check_file_path(path: &Path, home: &Path, data: &Path) -> Result<(), String> {
    use std::path::Component;
    if !path.is_absolute() {
        return Err("File path must be absolute".into());
    }
    if path.components().any(|part| matches!(part, Component::ParentDir)) {
        return Err("File path must not contain ..".into());
    }
    for system in ["/etc", "/usr", "/boot", "/sys", "/proc", "/dev", "/bin", "/sbin", "/lib"] {
        if path.starts_with(system) {
            return Err("File path is inside a protected system folder".into());
        }
    }
    if !path.starts_with(data) {
        if let Ok(relative) = path.strip_prefix(home) {
            if relative.parent().unwrap_or(Path::new("")).components().any(|part| {
                matches!(part, Component::Normal(name) if name.to_string_lossy().starts_with('.'))
            }) {
                return Err("File path is inside a hidden home folder".into());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod file_path_tests {
    use super::check_file_path;
    use std::path::Path;

    #[test]
    fn allows_chosen_and_app_data_paths_and_rejects_protected_paths() {
        let home = Path::new("/home/player");
        let data = Path::new("/home/player/.local/share/kiedas-orbiter-preview/data");
        for path in ["/home/player/Desktop/bundle.json", "/home/player/Documents/bundle.json",
            "/run/media/drive/bundle.json", "/mnt/drive/bundle.json",
            "/home/player/.local/share/kiedas-orbiter-preview/data/user/farming-targets.json",
            "/home/player/.local/share/kiedas-orbiter-preview/data/user/acquisition_coverage_report.txt"] {
            assert!(check_file_path(Path::new(path), home, data).is_ok(), "{path}");
        }
        for path in ["relative/file", "/home/player/Documents/../secret", "/home/player/.ssh/key",
            "/home/player/.config/app/file", "/home/player/.local/share/other/file",
            "/etc/file", "/usr/file", "/boot/file", "/sys/file", "/proc/file",
            "/dev/file", "/bin/file", "/sbin/file", "/lib/file"] {
            assert!(check_file_path(Path::new(path), home, data).is_err(), "{path}");
        }
    }

    // The real callers build these paths from the real data root, so test the real ones.
    #[test]
    fn real_app_paths_pass_the_file_rule() {
        let home = dirs::home_dir().unwrap();
        let data = super::resolve_path("data");
        let root = super::get_data_root();
        for rel in ["data/user/farming-targets.json", "data/user/acquisition_coverage_report.txt"] {
            let p = std::path::PathBuf::from(format!("{}/{}", root.to_string_lossy(), rel));
            assert!(check_file_path(&p, &home, &data).is_ok(), "{}", p.display());
        }
    }

    // A real failed web request: the old error text carried the address (and any
    // login details in it); the one the app now uses must not.
    #[test]
    fn failed_fetch_error_hides_login_values() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let url = "http://127.0.0.1:1/api?accountId=FAKEACCOUNT123&nonce=FAKENONCE456";
        let err = rt.block_on(async { reqwest::Client::new().get(url).send().await.unwrap_err() });
        assert!(err.to_string().contains("FAKEACCOUNT123"), "old style should leak: {err}");
        let cleaned = err.without_url().to_string();
        assert!(!cleaned.contains("FAKEACCOUNT123") && !cleaned.contains("FAKENONCE456"), "{cleaned}");
    }
}

/// Read bytes from an absolute path. Used for importing share bundles from a
/// user-picked file (not the data root). Mirrors `write_file`.
#[tauri::command]
pub(crate) fn read_file(path: String) -> Result<Vec<u8>, String> {
    use std::path::Path;
    let home = dirs::home_dir().ok_or("Home directory unavailable")?;
    check_file_path(Path::new(&path), &home, &resolve_path("data"))?;
    fs::read(Path::new(&path)).map_err(|e| e.to_string())
}

/// Read a file from the data root as raw bytes. Used by the frontend to
/// bypass CORS restrictions on the asset protocol when processing images via canvas.
#[tauri::command]
pub(crate) fn read_file_bytes(app_handle: tauri::AppHandle, relative: String) -> Result<Vec<u8>, String> {
    let path = safe_relative_join(&get_data_root(), &relative)?;
    if path.exists() {
        return fs::read(&path).map_err(|e| e.to_string());
    }
    // Fall back to bundled resources (needed for AppImage where extract_bundled_assets
    // may not have run yet when an overlay window starts before the main window).
    if let Some(bundled) = resolve_bundled_path(&app_handle, &relative) {
        if bundled.exists() {
            return fs::read(&bundled).map_err(|e| e.to_string());
        }
    }
    Err(format!("File not found: {}", relative))
}

/// Resolve the absolute path of an asset file, with fallback to bundled resources.
/// Used by the frontend with `convertFileSrc` + `fetch` to load large JSON files
/// without the 200-300% bloat of Vec<u8> JSON serialization.
#[tauri::command]
pub(crate) fn resolve_asset_path(app_handle: tauri::AppHandle, relative: String) -> Result<String, String> {
    let path = safe_relative_join(&get_data_root(), &relative)?;
    if path.exists() {
        return Ok(path.to_string_lossy().to_string());
    }
    if let Some(bundled) = resolve_bundled_path(&app_handle, &relative) {
        if bundled.exists() {
            return Ok(bundled.to_string_lossy().to_string());
        }
    }
    Err(format!("File not found: {}", relative))
}
/// Write bytes to an absolute path. Used for importing/exporting share bundles
/// via the user's file-picker path (not the data root).
#[tauri::command]
pub(crate) fn write_file(path: String, data: Vec<u8>) -> Result<(), String> {
    use std::path::Path;
    let p = Path::new(&path);
    let home = dirs::home_dir().ok_or("Home directory unavailable")?;
    check_file_path(p, &home, &resolve_path("data"))?;
    if build_profile::IS_PREVIEW {
        if !p.is_absolute() || p.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
            return Err("Preview export requires an absolute path without parent traversal".into());
        }
        if fs::symlink_metadata(p).map(|m| m.file_type().is_symlink()).unwrap_or(false) {
            return Err("Preview export destination must not be a symlink".into());
        }
        let stable = dirs::data_dir().ok_or("OS data directory unavailable")?.join("kiedas-orbiter");
        if p.starts_with(&stable) { return Err("Preview cannot write into the stable profile".into()); }
        let stable = stable.canonicalize().unwrap_or(stable);
        let mut ancestor = p;
        while !ancestor.exists() { ancestor = ancestor.parent().ok_or("Invalid destination")?; }
        let resolved = ancestor.canonicalize().map_err(|e| e.to_string())?;
        if resolved.starts_with(&stable) { return Err("Preview cannot write into the stable profile".into()); }
    }
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, &data).map_err(|e| e.to_string())
}

/// Write the WFM items ID->name/icon catalog to the data root instead of
/// localStorage. See GitHub issue #109: the full catalog exceeds localStorage's
/// quota (QuotaExceededError, silently fails to persist). Same pattern as
/// load_all_exports's disk-cache fix for #108 - caller reads it back via
/// resolve_asset_path + convertFileSrc + fetch (see wfcdLoader.js).
#[tauri::command]
pub(crate) fn cache_market_catalog(data: String) -> Result<String, String> {
    let dir = resolve_path("data/user");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join("wfm_id_catalog_cache.json"), data.as_bytes()).map_err(|e| e.to_string())?;
    Ok("data/user/wfm_id_catalog_cache.json".to_string())
}

pub(crate) fn validate_fetch_url(raw: &str) -> Result<url::Url, String> {
    let blocked = || "Blocked address: only HTTPS addresses on api.warframe.com or oracle.browse.wf are allowed".to_string();
    let parsed = url::Url::parse(raw).map_err(|_| blocked())?;
    let authority = raw.split_once("://").map(|(_, rest)| rest.split(&['/', '?', '#', '\\'][..]).next().unwrap_or(""));
    if parsed.scheme() != "https"
        || !matches!(parsed.host_str(), Some("api.warframe.com" | "oracle.browse.wf"))
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || authority.map_or(true, |part| part.contains('@'))
    {
        return Err(blocked());
    }
    Ok(parsed)
}

/// Fetch a URL and return the response body as text.
/// Bypasses CORS and Tauri HTTP plugin permission system.
/// Rejects on non-2xx status or network error so the caller's `.catch()` fallback triggers.
#[tauri::command]
pub(crate) async fn fetch_url(url: String) -> Result<String, String> {
    let url = validate_fetch_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                attempt.error("Too many redirects")
            } else if let Err(error) = validate_fetch_url(attempt.url().as_str()) {
                attempt.error(error)
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| format!("Client build error: {e}"))?;
    let resp = client.get(url.as_str()).send().await.map_err(|e| format!("HTTP request failed: {e}"))?;
    resp.error_for_status_ref().map_err(|e| format!("HTTP {e}"))?;
    resp.text().await.map_err(|e| format!("Failed to read response: {e}"))
}

#[cfg(test)]
mod fetch_url_tests {
    use super::validate_fetch_url;

    #[test]
    fn accepts_only_allowed_https_addresses() {
        for good in [
            "https://api.warframe.com/cdn/worldState.php",
            "https://oracle.browse.wf/bounty-cycle",
        ] {
            assert!(validate_fetch_url(good).is_ok(), "should accept {}", good);
        }
        for bad in [
            "http://api.warframe.com/",
            "https://localhost/",
            "https://127.0.0.1/",
            "https://api.warframe.com.evil.test/",
            "https://sub.api.warframe.com/",
            "https://api.warframe.com@evil.test/",
            "https://user@api.warframe.com/",
            "https://@api.warframe.com/",
            "not a url",
        ] {
            let err = validate_fetch_url(bad).expect_err("address should be blocked");
            assert!(err.starts_with("Blocked address:"), "unexpected error: {}", err);
        }
    }
}
