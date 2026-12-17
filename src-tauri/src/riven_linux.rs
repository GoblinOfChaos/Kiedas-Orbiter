//! Riven price and weapon name commands, and the Linux overlay window helpers.
//! Moved out of main.rs (Phase 4).
use super::*;

/// Estimate the platinum price of a riven using the pricing model.
/// Returns None if the model isn't loaded (e.g. no pricer-models present).
#[tauri::command]
pub(crate) fn estimate_riven_price(input: pricer::RivenInput) -> Option<f32> {
    pricer::estimate_price(&input)
}

/// Full estimate: price + grade + reroll expected value.
#[tauri::command]
pub(crate) fn estimate_riven_full(input: pricer::RivenInput) -> Option<pricer::RivenFullEstimate> {
    pricer::estimate_full(&input)
}

/// Batch estimate: price every riven in one call.
#[tauri::command]
pub(crate) fn estimate_riven_full_batch(inputs: Vec<pricer::RivenInput>) -> Vec<Option<pricer::RivenFullEstimate>> {
    eprintln!("[PRICER CMD] called with {} inputs", inputs.len());
    let result = pricer::estimate_full_batch(&inputs);
    eprintln!("[PRICER CMD] done, {} results", result.len());
    result
}

#[tauri::command]
pub(crate) async fn get_known_weapon_names() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(crate::pricer::get_weapon_names)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn get_localized_weapon_names(app: tauri::AppHandle, locale: String) -> Vec<weapon_i18n::WeaponNamePair> {
    tauri::async_runtime::spawn_blocking(move || weapon_i18n::localized_weapon_names(&app, &locale))
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn get_riven_base_data(app: tauri::AppHandle, weapon_name: String) -> Option<riven_math::RivenBaseData> {
    tauri::async_runtime::spawn_blocking(move || riven_math::get_riven_base_data(&app, &weapon_name))
        .await
        .ok()
        .flatten()
}

#[cfg(target_os = "linux")]
pub(crate) fn ensure_gtk_overlay_wrapper(window: &tauri::WebviewWindow) -> Result<(), String> {
    use gtk::prelude::*;
    let label = window.label().to_string();
    window.with_webview(move |pwv| {
        let widget: gtk::Widget = pwv.inner().upcast();
        let box_widget = match widget.parent() {
            Some(p) => p,
            None => { eprintln!("[GTK-WRAP] {label}: webview has no parent yet"); return; }
        };
        let window_container = match box_widget.parent() {
            Some(p) => p,
            None => { eprintln!("[GTK-WRAP] {label}: GtkBox has no parent yet"); return; }
        };
        if window_container.type_().name() == "GtkOverlay" {
            eprintln!("[GTK-WRAP] {label}: already wrapped"); return;
        }
        let vbox = match box_widget.dynamic_cast::<gtk::Box>() {
            Ok(b) => b,
            Err(_) => { eprintln!("[GTK-WRAP] {label}: parent is not GtkBox"); return; }
        };
        let win_container = match window_container.dynamic_cast::<gtk::Container>() {
            Ok(c) => c,
            Err(_) => { eprintln!("[GTK-WRAP] {label}: grandparent is not Container"); return; }
        };
        let overlay = gtk::Overlay::new();
        overlay.set_hexpand(true);
        overlay.set_vexpand(true);
        win_container.remove(&vbox);
        win_container.add(&overlay);
        overlay.add(&vbox);
        overlay.show();
        eprintln!("[GTK-WRAP] {label}: wrapped successfully");
    }).map_err(|e| e.to_string())
}

// ── Wiki (embedded child webview via GTK overlay on Linux) ──────────────
// Tauri's set_position/set_size is broken on the GTK backend (child
// webviews off-origin get mis-positioned by webkit2gtk).  The fix: use
// the raw GTK widget tree directly — reparent both the main and child
// webview into a GtkOverlay, then position the child via
// set_margin_start/set_margin_top/set_size_request, bypassing Tauri's
// buggy coordinate-conversion path entirely.

#[cfg(target_os = "linux")]
pub(crate) fn linux_reparent_and_position(
    main_webview: &tauri::Webview,
    child_webview: &tauri::Webview,
    x: f64, y: f64, width: f64, height: f64,
) -> Result<(), String> {
    use gtk::prelude::*;
    use send_wrapper::SendWrapper;

    // with_webview needs Send + 'static, but GTK widgets aren't Send.
    // SendWrapper<gtk::Widget> IS Send (it panics if dropped off-thread).
    let child_cell: Arc<Mutex<Option<SendWrapper<gtk::Widget>>>> = Arc::default();
    let cc = child_cell.clone();
    child_webview.with_webview(move |pwv| {
        *cc.lock().unwrap() = Some(SendWrapper::new(pwv.inner().upcast::<gtk::Widget>()));
    }).map_err(|e| e.to_string())?;

    let child_wv = child_cell.lock().unwrap().take()
        .ok_or("failed to get child webview widget")?;

    let error: Arc<Mutex<Option<String>>> = Arc::default();
    let err = error.clone();

    main_webview.with_webview(move |pwv| {
        let main_widget: gtk::Widget = pwv.inner().upcast::<gtk::Widget>();

        // Walk up: webview → GtkBox → window container (must be GtkOverlay).
        let parent = match main_widget.parent() {
            Some(p) => p,
            None => { *err.lock().unwrap() = Some("main webview has no parent".into()); return; }
        };
        let window_widget = match parent.parent() {
            Some(p) => p,
            None => { *err.lock().unwrap() = Some("GtkBox has no parent".into()); return; }
        };
        let overlay = match window_widget.dynamic_cast::<gtk::Overlay>() {
            Ok(o) => o,
            Err(_) => { *err.lock().unwrap() = Some("window not pre-wrapped in GtkOverlay (ensure_gtk_overlay_wrapper was not called)".into()); return; }
        };

        // Idempotent: only add_overlay on first call.
        let already_in_overlay = child_wv.parent()
            .map(|p| p.type_().name() == "GtkOverlay")
            .unwrap_or(false);

        if !already_in_overlay {
            if let Some(child_parent) = child_wv.parent() {
                if let Ok(container) = child_parent.dynamic_cast::<gtk::Container>() {
                    container.remove(&*child_wv);
                }
            }
            overlay.add_overlay(&*child_wv);
            child_wv.show();
        }

        child_wv.set_halign(gtk::Align::Start);
        child_wv.set_valign(gtk::Align::Start);
        child_wv.set_margin_start(x as i32);
        child_wv.set_margin_top(y as i32);
        child_wv.set_size_request(width as i32, height as i32);

        // Force GTK to re-layout so margin/size changes take effect.
        child_wv.queue_resize();
        if let Some(overlay_widget) = child_wv.parent() {
            overlay_widget.queue_resize();
        }
    }).map_err(|e| e.to_string())?;

    Arc::try_unwrap(error).unwrap().into_inner().unwrap().map_or(Ok(()), Err)
}

/// Ensure a child webview is in the GtkOverlay without changing its position/size.
/// Unlike `linux_reparent_and_position`, this does NOT reset margins or size_request —
/// GTK widget attributes persist across hide/show, so the old correct position is preserved.
#[cfg(target_os = "linux")]
pub(crate) fn linux_ensure_overlay(main_webview: &tauri::Webview, child_webview: &tauri::Webview) -> Result<(), String> {
    use gtk::prelude::*;
    use send_wrapper::SendWrapper;

    let child_cell: Arc<Mutex<Option<SendWrapper<gtk::Widget>>>> = Arc::default();
    let cc = child_cell.clone();
    child_webview.with_webview(move |pwv| {
        *cc.lock().unwrap() = Some(SendWrapper::new(pwv.inner().upcast::<gtk::Widget>()));
    }).map_err(|e| e.to_string())?;

    let child_wv = child_cell.lock().unwrap().take()
        .ok_or("failed to get child webview widget")?;

    let error: Arc<Mutex<Option<String>>> = Arc::default();
    let err = error.clone();

    main_webview.with_webview(move |pwv| {
        let main_widget: gtk::Widget = pwv.inner().upcast::<gtk::Widget>();
        let parent = match main_widget.parent() {
            Some(p) => p,
            None => { *err.lock().unwrap() = Some("main webview has no parent".into()); return; }
        };
        let window_widget = match parent.parent() {
            Some(p) => p,
            None => { *err.lock().unwrap() = Some("GtkBox has no parent".into()); return; }
        };
        let overlay = match window_widget.dynamic_cast::<gtk::Overlay>() {
            Ok(o) => o,
            Err(_) => { *err.lock().unwrap() = Some("not wrapped in GtkOverlay".into()); return; }
        };

        let already_in_overlay = child_wv.parent()
            .map(|p| p.type_().name() == "GtkOverlay")
            .unwrap_or(false);

        if !already_in_overlay {
            if let Some(child_parent) = child_wv.parent() {
                if let Ok(container) = child_parent.dynamic_cast::<gtk::Container>() {
                    container.remove(&*child_wv);
                }
            }
            overlay.add_overlay(&*child_wv);
            child_wv.set_halign(gtk::Align::Start);
            child_wv.set_valign(gtk::Align::Start);
            child_wv.show();
        }

        child_wv.queue_resize();
        if let Some(overlay_widget) = child_wv.parent() {
            overlay_widget.queue_resize();
        }
    }).map_err(|e| e.to_string())?;

    Arc::try_unwrap(error).unwrap().into_inner().unwrap().map_or(Ok(()), Err)
}
