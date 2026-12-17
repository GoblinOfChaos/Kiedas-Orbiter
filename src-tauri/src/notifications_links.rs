//! Notification sounds, desktop notifications, platform info and the open-a-web-link command with its safety limits and tests.
//! Moved out of main.rs (Phase 4).
use super::*;

#[tauri::command]
pub(crate) async fn play_notification_sound(app_handle: tauri::AppHandle, sound: String) -> Result<(), String> {
    if sound == "none" {
        return Ok(());
    }

    // Resolve from bundled resources (works in both dev and production)
    let sound_path = app_handle.path().resolve(format!("data/assets/audio/{}", sound), tauri::path::BaseDirectory::Resource).ok();
    
    let path = if let Some(p) = sound_path.filter(|p| p.exists()) {
        p
    } else {
        return Err(format!("Sound file not found: {}", sound));
    };
    
    let path_str = path.to_string_lossy().to_string();
    
    // Play using platform-native audio commands
    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::ffi::OsStrExt;
            
            // Remove \\?\ prefix if present (PlaySound doesn't like it)
            let clean_path = path_str.replace("\\\\?\\", "");
            let wide_path: Vec<u16> = std::ffi::OsStr::new(&clean_path)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();

            unsafe {
                #[link(name = "winmm")]
                extern "system" {
                    fn PlaySoundW(pszSound: *const u16, hmod: *mut std::ffi::c_void, fdwSound: u32) -> i32;
                }
                const SND_FILENAME: u32 = 0x00020000;
                const SND_ASYNC: u32 = 0x00000001;
                const SND_NODEFAULT: u32 = 0x00000002;
                
                eprintln!("[Audio] Playing via PlaySoundW: {}", clean_path);
                PlaySoundW(wide_path.as_ptr(), std::ptr::null_mut(), SND_FILENAME | SND_ASYNC | SND_NODEFAULT);
            }
        }
        
        #[cfg(target_os = "macos")]
        {
            eprintln!("[Audio] Playing via afplay: {}", path_str);
            let _ = std::process::Command::new("afplay")
                .arg(&path_str)
                .spawn();
        }
        
        #[cfg(target_os = "linux")]
        {
            eprintln!("[Audio] Playing via native player: {}", path_str);
            let played = std::process::Command::new("pw-play")
                .arg(&path_str)
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if !played {
                let played2 = std::process::Command::new("paplay")
                    .arg(&path_str)
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if !played2 {
                    let _ = std::process::Command::new("aplay")
                        .arg(&path_str)
                        .stdout(std::process::Stdio::null())
                        .stderr(std::process::Stdio::null())
                        .spawn();
                }
            }
        }
    }).await.ok();
    
    Ok(())
}


/// Show a notification toast. Routes to the correct overlay window by position.
/// Emits 'new-notification' globally; the matching window picks it up.
/// Plays the configured notification sound.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn show_notification(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: Option<String>,
    title: String,
    message: String,
    image: Option<String>,
    position: Option<String>,
    persistent: Option<bool>,
    silent: Option<bool>,
    no_focus: Option<bool>,
) -> Result<(), String> {
    let pos       = position.unwrap_or_else(|| "top-right".to_string());
    let img       = image.unwrap_or_default();
    let persist   = persistent.unwrap_or(false);
    let silent    = silent.unwrap_or(false);
    let no_focus  = no_focus.unwrap_or(false);
    let notif_id  = id.unwrap_or_else(|| format!("notif-{}",
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()
    ));

    // Determine which window label handles this position
    let label = match pos.as_str() {
        "top-left"   => "overlay-tl",
        "top-center" => "overlay-tc",
        _            => "overlay-tr",
    };
    let _ = overlay_utils::notification_step(label, "request.begin", || Ok(()));

    // Show/reposition the overlay window (unless no_focus is set).
    // Note: get_webview_window is NOT used as a guard here - windows are created
    // dynamically by show_window_internal so they may not exist yet on first call.
    if !no_focus {
        if let Some(w) = overlay_utils::notification_step(label, "request.lookup", || Ok(app_handle.get_webview_window(label)))? {
            let was_hidden = !overlay_utils::notification_step(label, "request.visibility", || w.is_visible().map_err(|e| e.to_string())).unwrap_or(true);
            if was_hidden {
                let _ = overlay_utils::notification_step(label, "request.wipe", || w.emit("wipe-state", pos.clone()).map_err(|e| e.to_string()));
            }
        }
        // Always call - creates the window if it doesn't exist yet
        let _ = overlay_utils::notification_step(label, "request.show", || show_overlay_window(app_handle.clone(), label.to_string()));
    } else {
        let _ = overlay_utils::notification_step(label, "request.no-focus", || Ok(()));
    }

    // Play sound (unless silent)
    overlay_utils::notification_step(label, "request.sound", || {
        if !silent {
            let sound = state.notif_sound.lock().unwrap().clone();
            let app = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let _ = play_notification_sound(app, sound).await;
            });
        }
        Ok(())
    })?;

    // Emit the notification -- the matching overlay window renders it
    // Small delay lets the webview finish mounting before receiving the event
    let _ = overlay_utils::notification_step(label, "request.ready-delay.begin", || Ok(()));
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    let _ = overlay_utils::notification_step(label, "request.ready-delay.end", || Ok(()));

    overlay_utils::notification_step(label, "request.emit", || app_handle.emit("new-notification", NotificationPayload {
        id: notif_id,
        title,
        message,
        image: img,
        position: pos,
        persistent: persist,
    }).map_err(|e| e.to_string()))?;

    Ok(())
}

#[tauri::command]
pub(crate) fn get_platform_info() -> serde_json::Value {
    serde_json::json!({
        "is_appimage": std::env::var("APPIMAGE").is_ok(),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
    })
}

// AppImage updates used to be installed by this command downloading the
// release asset URL directly and overwriting the running binary with zero
// signature verification (GitHub issue #109, SEC-UPD-001). The Windows/macOS
// path already went through tauri-plugin-updater's own downloadAndInstall(),
// which verifies the manifest's minisign signature against the pubkey in
// tauri.conf.json before installing - the frontend now uses that same call
// for every platform, AppImage included, instead of this bypass.

pub(crate) const OPEN_URL_ALLOWED_DOMAINS: &[&str] = &[
    "warframe.com",
    "github.com",
    "discord.com",
    "youtube.com",
    "naver.com",
    "kakao.com",
    "wrfr.me",
    "bit.ly",
    "ko-fi.com",
    "etsy.com",
    "x.com",
    "relics.run",
    "warframetools.com",
];

// Returns the cleaned-up address that was checked; open_url opens exactly that text.
pub(crate) fn validate_open_url(raw: &str) -> Result<String, String> {
    if raw.is_empty() {
        return Err("Blocked link: URL is empty".to_string());
    }
    let parsed = url::Url::parse(raw)
        .map_err(|e| format!("Blocked link: invalid URL ({})", e))?;
    if parsed.scheme() != "https" {
        return Err(format!("Blocked link: only https links are allowed (got {})", parsed.scheme()));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Blocked link: username and password are not allowed".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "Blocked link: missing host".to_string())?
        .to_ascii_lowercase();
    let allowed = OPEN_URL_ALLOWED_DOMAINS
        .iter()
        .any(|domain| host == *domain || host.ends_with(&format!(".{}", domain)));
    if !allowed {
        return Err(format!("Blocked link: host '{}' is not on the allowed list", host));
    }
    Ok(parsed.to_string())
}

#[tauri::command]
pub(crate) async fn open_url(_app_handle: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = validate_open_url(&url)?;

    #[cfg(target_os = "linux")]
    {
        use std::process::Command;

        // 1. Sanitize PATH to remove AppImage internal folders.
        let path = std::env::var("PATH").unwrap_or_default();
        let clean_path = path.split(':')
            .filter(|p| !p.contains(".mount_"))
            .collect::<Vec<_>>()
            .join(":");

        let toxic_vars = [
            "APPDIR", "APPIMAGE", "LD_LIBRARY_PATH", "LD_PRELOAD",
            "PYTHONPATH", "QT_PLUGIN_PATH", "GDK_BACKEND",
        ];

        let try_cmd = |cmd: &str, args: &[&str]| -> bool {
            let mut command = Command::new(cmd);
            command.args(args);
            command.env("PATH", &clean_path);
            for var in toxic_vars { command.env_remove(var); }
            matches!(command.status(), Ok(s) if s.success())
        };

        // Method A: Python webbrowser
        if try_cmd("python3", &["-c", "import webbrowser, sys; webbrowser.open(sys.argv[1])", &url]) { return Ok(()); }
        
        // Method B: gio open
        if try_cmd("gio", &["open", &url]) { return Ok(()); }

        // Method C: xdg-open
        if try_cmd("xdg-open", &[&url]) { return Ok(()); }

        // Method D: Portal
        if try_cmd("busctl", &[
            "--user", "call",
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.OpenURI",
            "OpenURI", "ss", "", &url, "0"
        ]) { return Ok(()); }
    }

    // Fallback
    tauri_plugin_opener::open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod open_url_tests {
    use super::validate_open_url;

    #[test]
    fn rejects_disallowed_schemes_and_invalid_inputs() {
        for bad in [
            "",
            "   ",
            "not a url",
            "file:///etc/passwd",
            "http://warframe.com",
            "http://bit.ly/example",
            "javascript:alert(1)",
            "ftp://warframe.com/file",
        ] {
            let err = validate_open_url(bad).expect_err(&format!("should reject {}", bad));
            assert!(err.starts_with("Blocked link:"), "unexpected error for {}: {}", bad, err);
        }
    }

    #[test]
    fn rejects_unknown_lookalike_and_userinfo_hosts() {
        for bad in [
            "https://example.com/path",
            "https://evilwarframe.com/",
            "https://warframe.com.evil.io/",
            "https://warframe.com@evil.io/",
            "https://user:pass@warframe.com/",
            "https://:pass@warframe.com/",
            "https://user@warframe.com/",
        ] {
            let err = validate_open_url(bad).expect_err(&format!("should reject {}", bad));
            assert!(err.starts_with("Blocked link:"), "unexpected error for {}: {}", bad, err);
        }
    }

    #[test]
    fn opens_the_cleaned_up_address_not_the_raw_text() {
        assert_eq!(validate_open_url("  https://warframe.com/a b\n").unwrap(), "https://warframe.com/a%20b");
    }

    #[test]
    fn accepts_all_allowed_hosts_and_subdomains() {
        for good in [
            "https://warframe.com",
            "https://www.warframe.com/news",
            "https://forums.warframe.com/",
            "https://store.warframe.com/",
            "https://wiki.warframe.com/w/Kuria",
            "https://fr.wiki.warframe.com/",
            "https://de.wiki.warframe.com/",
            "https://ru.wiki.warframe.com/",
            "https://github.com/GoblinOfChaos/Kiedas-Orbiter",
            "https://discord.com/invite/example",
            "https://youtube.com/watch?v=1",
            "https://www.youtube.com/watch?v=1",
            "https://naver.com/",
            "https://game.naver.com/",
            "https://kakao.com/",
            "https://pf.kakao.com/",
            "https://wrfr.me/",
            "https://bit.ly/example",
            "https://ko-fi.com/rhpestilence",
            "https://etsy.com/",
            "https://rottingtrove.etsy.com/",
            "https://x.com/RHPestilence",
            "https://relics.run/",
            "https://warframetools.com/Task-Checklist/",
        ] {
            assert!(validate_open_url(good).is_ok(), "should accept {}", good);
        }
    }
}
