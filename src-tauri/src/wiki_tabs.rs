//! The wiki tab windows: showing, hiding, listing, refreshing, syncing and closing the
//! embedded wiki pages. Moved out of main.rs (Phase 4, slice 4).
use super::*;

/// Resolve the actual webview label for a wiki tab.
/// If the label is already namespaced for this window, use as-is;
/// otherwise prefix with the window label so each window has independent tabs.
pub(crate) fn wiki_actual(window_label: &str, label: &str) -> String {
    let prefix = format!("{}-", window_label);
    if label.starts_with(&prefix) {
        label.to_string()
    } else {
        format!("{}{}", prefix, label)
    }
}

pub(crate) fn is_fandom_url(url: &url::Url) -> bool {
    url.host_str()
        .map(|host| host == "fandom.com" || host.ends_with(".fandom.com"))
        .unwrap_or(false)
}

#[tauri::command]
pub(crate) fn show_wiki_tab(webview: tauri::Webview, label: String, url: Option<String>) -> Result<String, String> {
    let app = webview.app_handle();
    let window = webview.window();
    let window_label = window.label().to_string();
    let actual = wiki_actual(&window_label, &label);
    let canonical_id = label.clone();

    // Track active wiki tab per-window — hide previous if different.
    if let Some(state) = app.try_state::<AppState>() {
        let mut active = state.active_wiki_tab.lock();
        if let Some(prev) = active.get(&window_label) {
            if prev != &actual {
                if let Some(w) = app.get_webview(prev) {
                    let _ = w.hide();
                }
            }
        }
        active.insert(window_label.clone(), actual.clone());
    }

    if let Some(existing) = app.get_webview(&actual) {
        existing.show().map_err(|e| e.to_string())?;
        // If a URL is provided, navigate the existing webview to it.
        if let Some(nav_url) = &url {
            if let Ok(parsed) = nav_url.parse::<url::Url>() {
                if is_fandom_url(&parsed) {
                    return Err("Fandom wiki URLs are not allowed".to_string());
                }
                let _ = existing.navigate(parsed);
            }
        }
        // Re-ensure overlay membership without resetting margins/size.
        #[cfg(target_os = "linux")]
        {
            if let Some(parent_wv) = app.get_webview(webview.label()) {
                let _ = linux_ensure_overlay(&parent_wv, &existing);
            }
        }
        return Ok(actual);
    }

    let target = url.unwrap_or_else(|| "https://wiki.warframe.com".to_string());
    let target_url = target.parse::<url::Url>().map_err(|e: url::ParseError| e.to_string())?;
    if is_fandom_url(&target_url) {
        return Err("Fandom wiki URLs are not allowed".to_string());
    }
    let ah = app.clone();
    let ah_for_title = ah.clone();
    let ah_for_nav = ah.clone();
    let win_label = window_label.clone();
    let win_label_for_title = win_label.clone();
    let canonical_id2 = canonical_id.clone();
    let target_for_insert = target.clone();
    let builder = WebviewBuilder::new(&actual, WebviewUrl::External(target_url))
    .on_new_window(move |new_url, _features| {
        if is_fandom_url(&new_url) {
            return tauri::webview::NewWindowResponse::Deny;
        }
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        // Emit canonical (non-window-prefixed) label so any window can open it.
        let new_label = format!("wiki-{}", ts);
        let _ = ah.emit("wiki-tab-opened", serde_json::json!({
            "label": new_label, "url": new_url.to_string(), "opener": canonical_id2,
            "source_window": win_label,
        }));
        tauri::webview::NewWindowResponse::Deny
    })
    .on_document_title_changed({
        let child_id = canonical_id.clone();
        let ah_title = ah_for_title;
        let win_label_title = win_label_for_title;
        move |_child_window, title| {
            // Emit title event app-wide so the host React listener receives it.
            let _ = ah_title.emit("wiki-tab-title", serde_json::json!({
                "title": title, "source_window": win_label_title, "label": child_id,
            }));
            // Update shared tab list and broadcast.
            if let Some(state) = ah_title.try_state::<AppState>() {
                let mut tabs = state.wiki_tabs.lock();
                if let Some(tab) = tabs.iter_mut().find(|t| t.id == *child_id) {
                    tab.title = title.to_string();
                }
                let _ = ah_title.emit("wiki-tabs-changed", &*tabs);
            }
        }})
    .on_navigation({
        let nav_id = canonical_id.clone();
        let ah_nav = ah_for_nav;
        move |url| {
            if is_fandom_url(&url) {
                return false;
            }
            if let Some(state) = ah_nav.try_state::<AppState>() {
                let mut tabs = state.wiki_tabs.lock();
                if let Some(tab) = tabs.iter_mut().find(|t| t.id == *nav_id) {
                    tab.url = url.to_string();
                }
                let snapshot = tabs.clone();
                drop(tabs);
                let _ = ah_nav.emit("wiki-tabs-changed", snapshot);
            }
            true // allow navigation
        }
    })

    .initialization_script(r#"
document.addEventListener('auxclick', (e) => {
    if (e.button === 1) {
        const link = e.target.closest('a[href]');
        if (link && !link.target) {
            e.preventDefault();
            window.open(link.href, '_blank');
        }
    }
});
"#);

    #[cfg(target_os = "linux")]
    {
        if let Some(ww) = app.get_webview_window(window.label()) {
            let _ = ensure_gtk_overlay_wrapper(&ww);
        }
    }

    window.add_child(builder,
        tauri::PhysicalPosition::new(0, 0),
        tauri::PhysicalSize::new(100, 100),
    ).map_err(|e| e.to_string())?;

    #[cfg(target_os = "linux")]
    {
        let parent_wv = app.get_webview(webview.label()).ok_or("invoking webview not found")?;
        let child_wv = app.get_webview(&actual).ok_or("child webview not found after add_child")?;
        linux_reparent_and_position(&parent_wv, &child_wv, 0.0, 0.0, 100.0, 100.0)?;
    }

    // Insert into shared tab list and broadcast.
    if let Some(state) = app.try_state::<AppState>() {
        let mut tabs = state.wiki_tabs.lock();
        if !tabs.iter().any(|t| t.id == canonical_id) {
            tabs.push(WikiTabInfo {
                id: canonical_id,
                url: target_for_insert,
                title: "New tab".to_string(),
            });
        }
        let _ = app.emit("wiki-tabs-changed", &*tabs);
    }

    Ok(actual)
}

#[tauri::command]
pub(crate) fn hide_wiki_tab(webview: tauri::Webview, label: String) -> Result<(), String> {
    let actual = wiki_actual(webview.window().label(), &label);
    if let Some(w) = webview.app_handle().get_webview(&actual) {
        w.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn list_wiki_tabs(app: tauri::AppHandle) -> Vec<WikiTabInfo> {
    if let Some(state) = app.try_state::<AppState>() {
        state.wiki_tabs.lock().clone()
    } else {
        Vec::new()
    }
}

#[tauri::command]
pub(crate) fn close_wiki_tab(webview: tauri::Webview, label: String) -> Result<(), String> {
    let app = webview.app_handle();
    let window_label = webview.window().label().to_string();
    let actual = wiki_actual(&window_label, &label);
    if let Some(w) = app.get_webview(&actual) { w.hide().map_err(|e| e.to_string())?; }

    // Remove from shared tab list and broadcast.
    if let Some(state) = app.try_state::<AppState>() {
        let mut tabs = state.wiki_tabs.lock();
        tabs.retain(|t| t.id != label);
        let _ = app.emit("wiki-tabs-changed", &*tabs);
    }

    Ok(())
}

#[tauri::command]
pub(crate) fn refresh_wiki_tab(webview: tauri::Webview, label: String) -> Result<(), String> {
    let actual = wiki_actual(webview.window().label(), &label);
    if let Some(w) = webview.app_handle().get_webview(&actual) {
        w.reload().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn sync_wiki_tab(webview: tauri::Webview, label: String, url: String) -> Result<(), String> {
    let actual = wiki_actual(webview.window().label(), &label);
    if let Some(w) = webview.app_handle().get_webview(&actual) {
        let parsed = url.parse().map_err(|e: url::ParseError| e.to_string())?;
        if is_fandom_url(&parsed) {
            return Err("Fandom wiki URLs are not allowed".to_string());
        }
        w.navigate(parsed).map_err(|e| e.to_string())?;
    }
    // No-op if webview doesn't exist (lazy creation preserved).
    Ok(())
}

#[tauri::command]
pub(crate) fn reflow_wiki_tab(webview: tauri::Webview, label: String, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    let actual = wiki_actual(webview.window().label(), &label);
    #[cfg(target_os = "linux")]
    {
        let app = webview.app_handle();
        if let Some(ww) = app.get_webview_window(webview.window().label()) {
            let _ = ensure_gtk_overlay_wrapper(&ww);
        }
        let parent_wv = app.get_webview(webview.label()).ok_or("invoking webview not found")?;
        let child_wv = app.get_webview(&actual).ok_or("child webview not found")?;
        linux_reparent_and_position(&parent_wv, &child_wv, x, y, width, height)?;
    }

    #[cfg(not(target_os = "linux"))]
    {
        let app = webview.app_handle();
        if let Some(w) = app.get_webview(&actual) {
            w.set_position(tauri::LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
            w.set_size(tauri::LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}
