use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "linux")]
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow, WebviewUrl, WebviewWindowBuilder};

static AOT_KEEPER_INSTALLED: Mutex<Vec<String>> = Mutex::new(Vec::new());
static SHOWN_OVERLAYS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static LAST_OVERLAY_SIZES: Mutex<Vec<(String, f64, f64)>> = Mutex::new(Vec::new());
use std::collections::HashMap;
use std::sync::LazyLock;

/// Cache of overlay WebviewWindow handles.
/// Workaround for Tauri 2 bug: `get_webview_window(label)` returns `None`
/// for ALL windows after any `add_child` call corrupts the internal registry.
static CACHED_OVERLAY_WINDOWS: LazyLock<Mutex<HashMap<String, WebviewWindow>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

// Settings tests keep the chosen screen through content-driven resizing.
static TEST_OVERLAY_MONITORS: LazyLock<Mutex<HashMap<String, tauri::Monitor>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) fn clear_test_overlay_monitor(label: &str) {
    TEST_OVERLAY_MONITORS.lock().unwrap().remove(label);
}

pub(crate) fn show_test_overlay_window(app: &AppHandle, label: &str) -> Result<(), String> {
    if !matches!(label, "overlay-relic" | "overlay-relic-picker" | "overlay-riven-current" | "overlay-riven-new") {
        return Err("unsupported test overlay".to_string());
    }
    let monitor = get_overlay_monitor(app, "overlay-tr")?;
    TEST_OVERLAY_MONITORS.lock().unwrap().insert(label.to_string(), monitor);
    let result = show_window_internal(app, label);
    if result.is_err() { clear_test_overlay_monitor(label); }
    result
}

/// Record each synchronous notification step without changing its thread or result.
/// A begin without a matching result identifies the operation that did not return.
pub(crate) fn notification_step<T>(
    label: &str,
    step: &str,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    if !matches!(label, "overlay-tl" | "overlay-tr" | "overlay-tc") {
        return action();
    }
    let thread = std::thread::current();
    let context = format!("[NOTIFICATION] label={label} step={step} thread={:?} name={}",
        thread.id(), thread.name().unwrap_or("unnamed"));
    let started = std::time::Instant::now();
    let phase = "begin";
    crate::logger::log_message(&format!("{context} phase={phase}"));
    let result = action();
    let phase = match &result {
        Ok(_) => "ok".to_string(),
        Err(error) => format!("error error={error}"),
    };
    crate::logger::log_message(&format!("{context} phase={phase} elapsed_ms={}", started.elapsed().as_millis()));
    result
}

fn get_or_create_overlay_window(app_handle: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    // Check cache first — bypasses Tauri's corrupted registry.
    {
        let cache = CACHED_OVERLAY_WINDOWS.lock().unwrap();
        if let Some(w) = cache.get(label) {
            return Ok(w.clone());
        }
    }
    let window = match app_handle.get_webview_window(label) {
        Some(w) => w,
        None => create_overlay_window(app_handle, label)?,
    };
    CACHED_OVERLAY_WINDOWS.lock().unwrap().insert(label.to_string(), window.clone());
    Ok(window)
}

/// Find an existing overlay window without creating one.
/// Checks cache first (bypasses Tauri registry corruption), then get_webview_window.
pub(crate) fn find_overlay_window(app_handle: &AppHandle, label: &str) -> Option<WebviewWindow> {
    // Cache bypasses Tauri's corrupted get_webview_window.
    {
        let cache = CACHED_OVERLAY_WINDOWS.lock().unwrap();
        if let Some(w) = cache.get(label) {
            return Some(w.clone());
        }
    }
    // Tauri's own lookup — will be None after add_child corruption.
    let w = app_handle.get_webview_window(label)?;
    // Found via Tauri — populate cache for next time.
    CACHED_OVERLAY_WINDOWS.lock().unwrap().insert(label.to_string(), w.clone());
    Some(w)
}

pub(crate) fn clear_shown_overlay(label: &str) {
    SHOWN_OVERLAYS.lock().unwrap().retain(|l| l != label);
}

fn get_last_overlay_size(label: &str) -> Option<(f64, f64)> {
    let sizes = LAST_OVERLAY_SIZES.lock().unwrap();
    sizes.iter().find(|(l, _, _)| l == label).map(|(_, w, h)| (*w, *h))
}

fn set_last_overlay_size(label: &str, width: f64, height: f64) {
    let mut sizes = LAST_OVERLAY_SIZES.lock().unwrap();
    if let Some(entry) = sizes.iter_mut().find(|(l, _, _)| l == label) {
        *entry = (label.to_string(), width, height);
    } else {
        sizes.push((label.to_string(), width, height));
    }
}

pub(crate) static SIDEBAR_TOGGLING: AtomicBool = AtomicBool::new(false);
pub(crate) static SIDEBAR_HIDE_ON_FOCUS_LOSS: AtomicBool = AtomicBool::new(true);

/// Background ungrab timer for the sidebar overlay.  Warframe/Wine may
/// re-assert an X pointer grab shortly after we release it; this timer
/// periodically breaks the grab so the sidebar stays interactive.
static SIDEBAR_UNGRAB_ACTIVE: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "linux")]
fn start_sidebar_ungrab_timer() {
    if SIDEBAR_UNGRAB_ACTIVE.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        while SIDEBAR_UNGRAB_ACTIVE.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(150));
            let xdisplay = unsafe { gdkx11::ffi::gdk_x11_get_default_xdisplay() };
            if !xdisplay.is_null() {
                const CT: u64 = 0;
                unsafe {
                    XUngrabPointer(xdisplay as *mut std::ffi::c_void, CT);
                    XUngrabKeyboard(xdisplay as *mut std::ffi::c_void, CT);
                    XSync(xdisplay as *mut std::ffi::c_void, 0);
                }
            }
        }
    });
}

#[cfg(not(target_os = "linux"))]
fn start_sidebar_ungrab_timer() {}

fn stop_sidebar_ungrab_timer() {
    SIDEBAR_UNGRAB_ACTIVE.store(false, Ordering::SeqCst);
}

pub fn get_overlay_monitor(app_handle: &AppHandle, label: &str) -> Result<tauri::Monitor, String> {
    if let Some(monitor) = TEST_OVERLAY_MONITORS.lock().unwrap().get(label).cloned() {
        return Ok(monitor);
    }
    let monitors = app_handle
        .available_monitors()
        .map_err(|e| e.to_string())?;

    let is_notification = matches!(label, "overlay-tl" | "overlay-tr" | "overlay-tc");

    if is_notification {
        let state = app_handle.state::<crate::AppState>();
        let target_idx = *state.target_monitor.lock().unwrap();

        if let Some(idx) = target_idx {
            if idx < monitors.len() {
                return Ok(monitors[idx].clone());
            }
        }

        if let Ok(mon) = get_focused_monitor(app_handle) {
            return Ok(mon);
        }
        app_handle
            .primary_monitor()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "no monitor found".to_string())
    } else {
        // Game overlays always follow Warframe's monitor.
        // If Warframe isn't running (e.g. testing), fall back to the
        // cached main-window monitor, or primary.
        if let Some(mon) = warframe_monitor(app_handle) {
            return Ok(mon);
        }
        // Use cached main window monitor to avoid live get_webview_window("main")
        // calls, which break after child webviews are added.
        let state = app_handle.state::<crate::AppState>();
        let cached = state.main_window_monitor.lock().clone();
        cached
            .or_else(|| app_handle.primary_monitor().ok().flatten())
            .ok_or_else(|| "no monitor found".to_string())
    }
}

fn get_focused_monitor(app_handle: &AppHandle) -> Result<tauri::Monitor, String> {
    if let Ok(active) = active_win_pos_rs::get_active_window() {
        let cx = active.position.x as i32 + active.position.width as i32 / 2;
        let cy = active.position.y as i32 + active.position.height as i32 / 2;

        let monitors = app_handle
            .available_monitors()
            .map_err(|e| e.to_string())?;

        for mon in &monitors {
            let pos = mon.position();
            let size = mon.size();
            if cx >= pos.x && cx < pos.x + size.width as i32 &&
               cy >= pos.y && cy < pos.y + size.height as i32
            {
                return Ok(mon.clone());
            }
        }
    }

    Err("could not determine focused monitor".to_string())
}

fn calculate_position(
    label: &str,
    monitor: &tauri::Monitor,
    width: f64,
    height: f64,
) -> PhysicalPosition<i32> {
    let mon_pos = monitor.position();
    let mon_size = monitor.size();
    let scale = monitor.scale_factor();
    let margin = (16.0 * scale) as i32;
    let phys_w = (width * scale) as i32;

    let (lx, ly) = match label {
        "overlay-tl" => (margin, margin),
        "overlay-tc" => ((mon_size.width as i32 - phys_w) / 2, margin),
        "overlay-relic" => {
            let rx = (mon_size.width as i32 - phys_w) / 2;
            let ry = (mon_size.height as i32 - (420.0 * scale) as i32).max(0);
            (rx, ry)
        }
        "overlay-relic-picker" => {
            let rx = mon_size.width as i32 - phys_w - margin / 2;
            let ry = margin + 75;
            (rx, ry)
        }
        "overlay-riven-prompt" => ((mon_size.width as i32 - phys_w) / 2, margin + 90),
        "overlay-riven-current" => (margin, (mon_size.height as i32 - (height * scale) as i32) / 2),
        "overlay-riven-new" => (
            mon_size.width as i32 - phys_w - margin,
            (mon_size.height as i32 - (height * scale) as i32) / 2,
        ),
        _ => (mon_size.width as i32 - phys_w - margin, margin),
    };

    PhysicalPosition {
        x: mon_pos.x + lx,
        y: mon_pos.y + ly,
    }
}

#[allow(unused_variables)]
fn apply_platform_patches(window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if let Ok(ns_window) = window.ns_window() {
            let id = ns_window as cocoa::base::id;
            unsafe {
                cocoa::appkit::NSWindow::setLevel_(id, 1000);
                cocoa::appkit::NSWindow::setCollectionBehavior_(
                    id,
                    cocoa::appkit::NSWindowCollectionBehavior::NSWindowCollectionBehaviorCanJoinAllSpaces
                        | cocoa::appkit::NSWindowCollectionBehavior::NSWindowCollectionBehaviorFullScreenAuxiliary,
                );
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::mem::transmute;
        if let Ok(hwnd) = window.hwnd() {
            let hwnd_ptr: *mut std::ffi::c_void = unsafe { transmute(hwnd) };
            unsafe {
                #[link(name = "user32")]
                extern "system" {
                    fn GetWindowLongW(hWnd: *mut std::ffi::c_void, nIndex: i32) -> i32;
                    fn SetWindowLongW(hWnd: *mut std::ffi::c_void, nIndex: i32, dwNewLong: i32) -> i32;
                }
                const GWL_EXSTYLE: i32 = -20;
                const WS_EX_NOACTIVATE: i32 = 0x08000000;
                let ex_style = GetWindowLongW(hwnd_ptr, GWL_EXSTYLE);
                SetWindowLongW(hwnd_ptr, GWL_EXSTYLE, ex_style | WS_EX_NOACTIVATE);
            }
        }
    }

    Ok(())
}

// ── Linux X11 low-level helpers ───────────────────────────────────────────────

#[cfg(target_os = "linux")]
#[link(name = "X11")]
extern "C" {
    fn XInitThreads() -> i32;
    fn XMoveWindow(display: *mut std::ffi::c_void, w: u64, x: i32, y: i32) -> i32;
    fn XMoveResizeWindow(display: *mut std::ffi::c_void, w: u64, x: i32, y: i32, width: u32, height: u32) -> i32;
    pub(crate) fn XRaiseWindow(display: *mut std::ffi::c_void, w: u64) -> i32;
    pub(crate) fn XFlush(display: *mut std::ffi::c_void) -> i32;
    pub(crate) fn XSync(display: *mut std::ffi::c_void, discard: i32) -> i32;
    fn XUnmapWindow(display: *mut std::ffi::c_void, w: u64) -> i32;
    fn XMapWindow(display: *mut std::ffi::c_void, w: u64) -> i32;
    fn XInternAtom(display: *mut std::ffi::c_void, name: *const i8, only_if_exists: i32) -> u64;
    fn XChangeProperty(
        display: *mut std::ffi::c_void,
        w: u64,
        property: u64,
        typ: u64,
        format: i32,
        mode: i32,
        data: *const u8,
        nelements: i32,
    ) -> i32;
    pub(crate) fn XSetInputFocus(
        display: *mut std::ffi::c_void,
        focus: u64,
        revert_to: i32,
        time: u64,
    ) -> i32;
    #[allow(dead_code)]
    fn XSetErrorHandler(handler: Option<unsafe extern "C" fn(*mut std::ffi::c_void, *mut XErrorEvent) -> i32>) -> Option<unsafe extern "C" fn(*mut std::ffi::c_void, *mut XErrorEvent) -> i32>;
    pub(crate) fn XUngrabPointer(display: *mut std::ffi::c_void, time: u64) -> i32;
    pub(crate) fn XUngrabKeyboard(display: *mut std::ffi::c_void, time: u64) -> i32;
}

#[cfg(target_os = "linux")]
pub fn init_x11_threading() {
    unsafe { XInitThreads(); }
}

#[cfg(target_os = "linux")]
#[allow(dead_code)]
#[repr(C)]
struct XErrorEvent {
    typ: i32,
    display: *mut std::ffi::c_void,
    resourceid: u64,
    serial: u64,
    error_code: u8,
    request_code: u8,
    minor_code: u8,
}

#[cfg(target_os = "linux")]
#[allow(dead_code)]
pub fn install_x_error_handler() {
    unsafe extern "C" fn handler(
        _display: *mut std::ffi::c_void,
        event: *mut XErrorEvent,
    ) -> i32 {
        let ev = &*event;
        eprintln!(
            "[X11] non-fatal X error: code={} request={} minor={}",
            ev.error_code, ev.request_code, ev.minor_code,
        );
        0
    }
    unsafe {
        XSetErrorHandler(Some(handler));
    }
}

#[cfg(target_os = "linux")]
pub(crate) fn get_x11_ids(window: &WebviewWindow) -> Option<(*mut std::ffi::c_void, u64)> {
    use gtk::prelude::*;
    let gtk_window = window.gtk_window().ok()?;
    gtk_window.realize();
    let gdk_window = gtk_window.window()?;
    let x11_window = gdk_window.downcast::<gdkx11::X11Window>().ok()?;
    let xid = x11_window.xid();
    let xdisplay = unsafe { gdkx11::ffi::gdk_x11_get_default_xdisplay() };
    if xdisplay.is_null() { return None; }
    Some((xdisplay as *mut std::ffi::c_void, xid))
}

/// Apply X11 properties for above-fullscreen overlay rendering on KWin.
///
/// Sets:
///   - `_NET_WM_STATE` = ABOVE | STICKY (above fullscreen, survives Show Desktop)
///   - `_NET_WM_DESKTOP` = 0xFFFFFFFF (visible on all virtual desktops)
///   - `_MOTIF_WM_HINTS` = undecorated (skip "Center New Windows" placement)
///
/// `_NET_WM_WINDOW_TYPE` is intentionally **not** set - despite override_redirect
/// KWin may still re-apply placement policies for NOTIFICATION/DOCK types at
/// remap time, fighting our explicit position.
///
/// If `already_mapped`, does unmap → set props → remap so KWin re-evaluates
/// the layer.  On first show the caller calls this before `win.show()`, so
/// Tauri's `show()` serves as the remap.
#[cfg(target_os = "linux")]
fn apply_x11_overlay_hints(xdisplay: *mut std::ffi::c_void, xid: u64, already_mapped: bool,
    pos: Option<(i32, i32, u32, u32)>) {
    unsafe {
        let xa_atom: u64 = 4;
        let xa_cardinal: u64 = 6;
        let prop_replace: i32 = 0;

        // If already mapped, unmap so KWin re-evaluates the layer on remap
        if already_mapped {
            XUnmapWindow(xdisplay, xid);
        }

        // _NET_WM_WINDOW_TYPE intentionally omitted - despite override_redirect
        // KWin may still apply placement policies for NOTIFICATION/DOCK types
        // at remap time, fighting our position.  override_redirect alone is
        // sufficient for the WM to leave us alone.

        // _NET_WM_STATE: ABOVE + STICKY
        let wm_state = XInternAtom(xdisplay, c"_NET_WM_STATE".as_ptr(), 0);
        let state_above = XInternAtom(xdisplay, c"_NET_WM_STATE_ABOVE".as_ptr(), 0);
        let state_sticky = XInternAtom(xdisplay, c"_NET_WM_STATE_STICKY".as_ptr(), 0);
        let states: [u64; 2] = [state_above, state_sticky];
        XChangeProperty(xdisplay, xid, wm_state, xa_atom, 32, prop_replace,
            states.as_ptr() as *const u8, 2);

        // _NET_WM_DESKTOP = 0xFFFFFFFF: sticky, visible on all virtual desktops.
        // Survives Super+D (Show Desktop) in KWin.
        let wm_desktop = XInternAtom(xdisplay, c"_NET_WM_DESKTOP".as_ptr(), 0);
        let all_desktops: u64 = 0xFFFFFFFF;
        XChangeProperty(xdisplay, xid, wm_desktop, xa_cardinal, 32, prop_replace,
            &all_desktops as *const u64 as *const u8, 1);

        // _MOTIF_WM_HINTS: tell KWin to skip its "Center New Windows" placement
        // policy by removing decorations (flags=2, decorations=0).
        let motif_hints = XInternAtom(xdisplay, c"_MOTIF_WM_HINTS".as_ptr(), 0);
        let mwm_hints: [u64; 5] = [2, 0, 0, 0, 0];
        XChangeProperty(xdisplay, xid, motif_hints, motif_hints, 32, prop_replace,
            mwm_hints.as_ptr() as *const u8, 5);

        // Set geometry while still unmapped so the X server maps at our
        // position and the WM never applies its own default placement.
        if let Some((px, py, pw, ph)) = pos {
            XMoveResizeWindow(xdisplay, xid, px, py, pw, ph);
        }

        // Single sync after all property writes + geometry - avoids redundant
        // round-trips that contend with GTK's own X11 access during WM drag.
        XSync(xdisplay, 0);

        if already_mapped {
            XMapWindow(xdisplay, xid);
            XSync(xdisplay, 0);
            // No post-map X11 force-position here - the caller (enter_sidebar_mode)
            // issues Tauri set_min_size + set_size + set_position immediately after,
            // which updates GDK's internal state so GTK doesn't get confused by
            // raw X11 moves performed behind its back.
        }
    }
}

#[cfg(target_os = "linux")]
fn raise_x11(window: &WebviewWindow) {
    let (xdisplay, xid) = match get_x11_ids(window) {
        Some(ids) => ids,
        None => return,
    };
    unsafe {
        XRaiseWindow(xdisplay, xid);
        XFlush(xdisplay);
    }
}

#[cfg(target_os = "linux")]
fn force_position_x11(window: &WebviewWindow, x: i32, y: i32) {
    let (xdisplay, xid) = match get_x11_ids(window) {
        Some(ids) => ids,
        None => return,
    };
    unsafe {
        XMoveWindow(xdisplay, xid, x, y);
        XFlush(xdisplay);
    }
}

#[cfg(target_os = "linux")]
fn install_deiconify_handler(window: &WebviewWindow, label: &str) {
    let guard_key = format!("deiconify-{label}");
    let mut installed = AOT_KEEPER_INSTALLED.lock().unwrap();
    if installed.contains(&guard_key) { return; }
    installed.push(guard_key);

    use gtk::prelude::*;
    let gtk_window = match window.gtk_window() {
        Ok(w) => w,
        Err(_) => return,
    };
    gtk_window.realize();
    gtk_window.connect_window_state_event(|win, event| {
        if event.new_window_state().contains(gtk::gdk::WindowState::ICONIFIED) {
            win.deiconify();
            win.show();
        }
        gtk::glib::Propagation::Proceed
    });
}

#[cfg(target_os = "linux")]
fn set_transient_for(window: &WebviewWindow, parent: &WebviewWindow) {
    use gtk::prelude::*;
    if let (Ok(gtk_window), Ok(gtk_parent)) = (window.gtk_window(), parent.gtk_window()) {
        gtk_window.set_transient_for(Some(&gtk_parent));
    }
}

#[cfg(not(target_os = "linux"))]
fn force_position_tauri(window: &WebviewWindow, x: i32, y: i32) -> Result<(), String> {
    window
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition { x, y }))
        .map_err(|e| format!("set_position({x},{y}) failed: {e}"))
}

// ── Lazy window creation ──────────────────────────────────────────────────────
// Overlays are created on-demand (not eagerly in tauri.conf.json) so WebView2
// processes only spin up when an overlay is actually needed - avoiding 8+
// hidden msedgewebview2.exe instances competing for CPU/GPU at startup.

fn create_overlay_window(app_handle: &AppHandle, label: &str) -> Result<tauri::WebviewWindow, String> {
    let (w, h) = overlay_size(label);

    let builder = WebviewWindowBuilder::new(app_handle, label, WebviewUrl::App("/?overlay=true".into()))
        .inner_size(w, h)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .visible(false);
    let window = notification_step(label, "create.build", || builder.build()
        .map_err(|e| format!("failed to create overlay '{}': {}", label, e)))?;

    notification_step(label, "create.initial-show", || window.show().map_err(|e| e.to_string()))?;
    #[cfg(target_os = "linux")]
    { let _ = notification_step(label, "create.gtk-wrapper", || crate::ensure_gtk_overlay_wrapper(&window)); }
    notification_step(label, "create.initial-hide", || window.hide().map_err(|e| e.to_string()))?;

    Ok(window)
}

// ── Public API ────────────────────────────────────────────────────────────────

pub fn show_window_internal(app_handle: &AppHandle, label: &str) -> Result<(), String> {
    // Sidebar has its own X11-heavy show path (override-redirect, ungrab, focus).
    if label == "overlay-sidebar" {
        let settings = crate::load_settings_sync();
        let side = settings
            .get("sidebar_side")
            .and_then(|v| v.as_str())
            .unwrap_or("left")
            .to_string();
        // sidebar_width is written from JS via serde_json::json!(f64), which
        // serializes whole numbers with a decimal point (e.g. 800.0) - as_u64()
        // returns None for a float-typed JSON number, silently falling back to
        // the default below every time. as_f64() accepts both encodings.
        let width = settings
            .get("sidebar_width")
            .and_then(|v| v.as_f64())
            .map(|w| w as u32)
            .unwrap_or(400);
        return show_sidebar_internal(app_handle, &side, width);
    }

    let window = notification_step(label, "show.window", || get_or_create_overlay_window(app_handle, label))?;

    #[cfg_attr(target_os = "linux", allow(unused_variables))]
    let already_visible = notification_step(label, "show.visibility", || window.is_visible().map_err(|e| e.to_string())).unwrap_or(false);

    // Install AOT keeper once per window
    notification_step(label, "show.aot-keeper", || {
        let mut installed = AOT_KEEPER_INSTALLED.lock().unwrap();
        if !installed.contains(&label.to_string()) {
            let w = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::Focused(focused) = event {
                    if !focused {
                        #[cfg(target_os = "linux")]
                        { let _ = w.set_always_on_top(true); raise_x11(&w); }
                        #[cfg(not(target_os = "linux"))]
                        { let _ = &w; }
                    }
                }
            });
            installed.push(label.to_string());
        }
        Ok(())
    })?;

    // Track that this overlay has been shown (for resurrection on main deiconify).
    notification_step(label, "show.track", || {
        let mut shown = SHOWN_OVERLAYS.lock().unwrap();
        if !shown.contains(&label.to_string()) {
            shown.push(label.to_string());
        }
        Ok(())
    })?;

    // Shield: on main-window state change, re-show tracked overlays on the next
    // idle tick - never synchronously inside main's own state transition, which
    // can corrupt KWin's client-list bookkeeping (WithdrawnState vs IconicState).
    #[cfg(target_os = "linux")]
    notification_step(label, "show.main-shield", || {
        use gtk::prelude::*;
        let mut installed = AOT_KEEPER_INSTALLED.lock().unwrap();
        if !installed.contains(&"main-win-shield".to_string()) {
            if let Some(main_win) = app_handle.get_webview_window("main") {
                if let Ok(main_gtk) = main_win.gtk_window() {
                    main_gtk.realize();
                    let ah = app_handle.clone();
                    main_gtk.connect_window_state_event(move |_, _| {
                        let ah2 = ah.clone();
                        glib::idle_add_local_once(move || {
                            if !is_warframe_focused_diag(&ah2, false) {
                                return;
                            }
                            for lbl in SHOWN_OVERLAYS.lock().unwrap().iter() {
                                if let Some(w) = ah2.get_webview_window(lbl) {
                                    if !w.is_visible().unwrap_or(false) {
                                        let _ = w.show();
                                    }
                                }
                            }
                        });
                        gtk::glib::Propagation::Proceed
                    });
                }
            }
            installed.push("main-win-shield".to_string());
        }
        Ok(())
    })?;

    let monitor = notification_step(label, "show.monitor", || get_overlay_monitor(app_handle, label))?;
    let (w, h) = get_last_overlay_size(label).unwrap_or_else(|| overlay_size(label));
    let pos = calculate_position(label, &monitor, w, h);

    #[cfg(target_os = "linux")]
    #[allow(unused_assignments)]
    let mut main_had_focus = false;

    #[cfg(not(target_os = "linux"))]
    let main_had_focus = false;

    #[cfg(target_os = "linux")]
    {
        let was_visible = notification_step(label, "show.linux-visibility", || window.is_visible().map_err(|e| e.to_string())).unwrap_or(false);

        // Keep track of which window had focus before we show the overlay
        main_had_focus = notification_step(label, "show.main-focus", || Ok(app_handle.get_webview_window("main")
            .and_then(|w| w.is_focused().ok())
            .unwrap_or(false)))?;

        // Transient for main window so KWin iconifies the overlay together
        // with the main window - deiconify handler catches the ICONIFIED
        // state and immediately restores it. Without this, KWin may still
        // hide the overlay (app-grouped by PID) but without sending a state
        // event, so the handler never fires.
        let is_notification = matches!(label, "overlay-tl" | "overlay-tr" | "overlay-tc");
        if is_notification {
            notification_step(label, "show.transient", || {
                if let Some(main_win) = app_handle.get_webview_window("main") {
                    set_transient_for(&window, &main_win);
                }
                Ok(())
            })?;
        }

        // --- Override Redirect ---
        // Detach from KWin's placement policy so it cannot center the window.
        use gtk::prelude::*;
        notification_step(label, "show.override-redirect", || {
            if let Ok(gtk_win) = window.gtk_window() {
                gtk_win.realize();
                if let Some(gdk_win) = gtk_win.window() {
                    gdk_win.set_override_redirect(true);
                }
            }
            Ok(())
        })?;

        notification_step(label, "show.x11-hints", || {
            if let Some((xdisplay, xid)) = get_x11_ids(&window) {
                apply_x11_overlay_hints(xdisplay, xid, was_visible, None);
            }
            Ok(())
        })?;

        // Position is set via single authoritative X11 XMoveWindow call after
        // show/map - no Tauri set_position call here to avoid racing with X11.
        // One positioning path per platform, cfg-gated.

        if !was_visible {
            // First show: Tauri's show() acts as the XMapWindow
            notification_step(label, "show.window-show", || window.show().map_err(|e| format!("show() failed: {e}")))?;
            // Let KWin finish any MapNotify processing before we force the
            // position - the XSync + sleep window ensures our move wins.
            notification_step(label, "show.x11-sync", || {
                unsafe {
                    if let Some((xdisplay, _)) = get_x11_ids(&window) {
                        XSync(xdisplay, 0);
                    }
                }
                Ok(())
            })?;
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        // If was_visible, apply_x11_overlay_hints already did unmap+remap

        // Override position via XMoveWindow (more reliable than GTK for ARGB windows)
        notification_step(label, "show.position", || { force_position_x11(&window, pos.x, pos.y); Ok(()) })?;
        notification_step(label, "show.deiconify", || { install_deiconify_handler(&window, label); Ok(()) })?;
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = notification_step(label, "show.position", || force_position_tauri(&window, pos.x, pos.y));
        if !already_visible {
            notification_step(label, "show.window-show", || window.show().map_err(|e| format!("show() failed: {e}")))?;
        }
    }

    // Force backing-store invalidation: resize to 1x1 then restore to the
    // last known size (or the static default if never resized). WebKit
    // discards its rendering surface on geometry change, which clears any
    // stale content ghosts from prior hide/show cycles.
    // Notification overlays are skipped — their height is dynamically managed
    // by the frontend ResizeObserver and clobbering it would collapse the window.
    if !matches!(label, "overlay-tl" | "overlay-tr" | "overlay-tc") {
        let (restore_w, restore_h) = get_last_overlay_size(label).unwrap_or((w, h));
        let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: 1, height: 1 }));
        let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: restore_w as u32, height: restore_h as u32 }));
    }

    // Raise and set always-on-top AFTER backing-store invalidation so KWin's
    // stacking policy doesn't undo XRaiseWindow on the ConfigureNotify from
    // set_size.  Must stay above the game window at all times.
    #[cfg(target_os = "linux")]
    {
        notification_step(label, "show.raise", || { raise_x11(&window); Ok(()) })?;
        notification_step(label, "show.always-on-top", || window.set_always_on_top(true)
            .map_err(|e| format!("set_always_on_top failed: {e}")))?;
    }
    // Sidebar overlay must stay interactive (click-through breaks nav/screens).
    if label != "overlay-sidebar" {
        notification_step(label, "show.click-through", || window.set_ignore_cursor_events(true)
            .map_err(|e| format!("set_ignore_cursor_events failed: {e}")))?;
    }
    #[cfg(target_os = "linux")]
    notification_step(label, "show.skip-taskbar", || window.set_skip_taskbar(true)
        .map_err(|e| format!("set_skip_taskbar failed: {e}")))?;

    notification_step(label, "show.platform-patches", || apply_platform_patches(&window))?;

    // Restore main window focus if it was focused before showing overlay
    if main_had_focus {
        notification_step(label, "show.restore-focus", || {
            if let Some(main_win) = app_handle.get_webview_window("main") {
                let _ = main_win.set_focus();
            }
            Ok(())
        })?;
    }

    Ok(())
}

// ── Sidebar overlay window (dedicated window, never mutates main) ────────────
// Reuses one cached overlay-sidebar window. Main is never touched.

fn log_sidebar_window(app: &AppHandle, window: &WebviewWindow, action: &str) {
    #[cfg(target_os = "linux")]
    let xid = get_x11_ids(window).map(|(_, xid)| xid);
    #[cfg(not(target_os = "linux"))]
    let xid: Option<u64> = None;
    crate::logger::log_to_disk(app, &format!(
        "[SIDEBAR] action={action} pid={} xid={xid:?} size={:?} position={:?} visible={:?}",
        std::process::id(), window.inner_size(), window.outer_position(), window.is_visible()
    ));
}

fn sidebar_geometry(monitor: &tauri::Monitor, entry_width: u32, side: &str) -> (i32, i32, u32, u32) {
    let mon_x = monitor.position().x;
    let mon_y = monitor.position().y;
    let mon_w = monitor.size().width;
    let mon_h = monitor.size().height;
    let phys_w = entry_width.max(200).min((mon_w as f64 * 0.9) as u32).max(1);
    let target_x = match side {
        "right" => mon_x + mon_w as i32 - phys_w as i32,
        _ => mon_x,
    };
    (target_x, mon_y, phys_w, mon_h)
}

pub fn show_sidebar_internal(
    app_handle: &AppHandle,
    side: &str,
    entry_width: u32,
) -> Result<(), String> {
    let window = get_or_create_overlay_window(app_handle, "overlay-sidebar")?;
    show_existing_sidebar(app_handle, window, side, entry_width)
}

fn show_existing_sidebar(
    app_handle: &AppHandle,
    window: WebviewWindow,
    side: &str,
    entry_width: u32,
) -> Result<(), String> {
    let monitor = get_overlay_monitor(app_handle, "overlay-sidebar")?;
    let (target_x, mon_y, phys_w, mon_h) = sidebar_geometry(&monitor, entry_width, side);
    crate::logger::log_to_disk(app_handle, &format!(
        "[SIDEBAR] action=show-request side={side} size={phys_w}x{mon_h} position={target_x},{mon_y}"
    ));

    // Register in SHOWN_OVERLAYS so the focus watcher can track this window (deduplicated).
    {
        let mut shown = SHOWN_OVERLAYS.lock().unwrap();
        if !shown.contains(&"overlay-sidebar".to_string()) {
            shown.push("overlay-sidebar".to_string());
        }
    }

    let win = window.clone();
    let app = app_handle.clone();
    window.run_on_main_thread(move || {
        // Re-check after queued hotkey/focus operations, not on the caller thread.
        if !sidebar_expected(&app) { return; }
        let was_visible = win.is_visible().unwrap_or(false);
        #[cfg(target_os = "linux")]
        let x11_ids;

        #[cfg(target_os = "linux")]
        {
            use gtk::prelude::*;
            if let Ok(gtk_win) = win.gtk_window() {
                gtk_win.realize();
                if let Some(gdk_win) = gtk_win.window() {
                    gdk_win.set_override_redirect(true);
                }
            }
            x11_ids = get_x11_ids(&win);
            if let Some((xdisplay, xid)) = x11_ids {
                // Sidebar hides explicitly below. Re-showing an already visible
                // window must not unmap/remap it and leave a stale painted copy.
                apply_x11_overlay_hints(xdisplay, xid, false,
                    Some((target_x, mon_y, phys_w, mon_h)));
            }
        }

        let size_result = win.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: phys_w, height: mon_h }));
        let position_result = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition { x: target_x, y: mon_y }));
        let _ = win.set_always_on_top(true);
        let _ = win.set_skip_taskbar(true);
        if !was_visible {
            if let Err(e) = win.show() {
                crate::logger::log_to_disk(&app, &format!("[SIDEBAR] action=show error={e}"));
            }
        }

        #[cfg(target_os = "linux")]
        if let Some((xdisplay, xid)) = x11_ids {
            // Explicit XMapWindow only on first show: GDK's gtk_widget_show()
            // skips the X11 map when override_redirect + raw X11 property
            // mutations were applied before the first map.
            if !was_visible {
                unsafe {
                    XMapWindow(xdisplay, xid);
                    XSync(xdisplay, 0);
                }
            }

            // Warframe/Wine holds an active X grab via DirectInput.  Release
            // it before setting focus so X delivers events to our window.
            // Must run every toggle (Wine may re-grab between shows).
            const CURRENT_TIME: u64 = 0;
            const REVERT_TO_POINTER_ROOT: i32 = 1;
            unsafe {
                XRaiseWindow(xdisplay, xid);
                XUngrabPointer(xdisplay, CURRENT_TIME);
                XUngrabKeyboard(xdisplay, CURRENT_TIME);
                XSync(xdisplay, 0);
                XSetInputFocus(xdisplay, xid, REVERT_TO_POINTER_ROOT, CURRENT_TIME);
                XSync(xdisplay, 0);
            }
        }
        crate::logger::log_to_disk(&app, &format!(
            "[SIDEBAR] action=show-result size={size_result:?} position={position_result:?}"
        ));
        log_sidebar_window(&app, &win, "show");
        start_sidebar_ungrab_timer();
    }).map_err(|e| format!("run_on_main_thread failed: {e}"))?;

    Ok(())
}

pub fn resize_sidebar_internal(app_handle: &AppHandle, side: &str, entry_width: u32) -> Result<(), String> {
    let window = find_overlay_window(app_handle, "overlay-sidebar")
        .ok_or_else(|| "sidebar window not found".to_string())?;
    let monitor = get_overlay_monitor(app_handle, "overlay-sidebar")?;
    let (target_x, mon_y, phys_w, mon_h) = sidebar_geometry(&monitor, entry_width, side);
    crate::logger::log_to_disk(app_handle, &format!(
        "[SIDEBAR] action=resize side={side} size={phys_w}x{mon_h} position={target_x},{mon_y}"
    ));
    let win = window.clone();
    let app = app_handle.clone();
    window.run_on_main_thread(move || {
        if !sidebar_expected(&app) { return; }
        let size_result = win.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: phys_w, height: mon_h }));
        let position_result = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition { x: target_x, y: mon_y }));
        // Update GTK's bookkeeping above and the override-redirect X11 window
        // itself below. Resizing must never map a focus-hidden sidebar.
        #[cfg(target_os = "linux")]
        if let Some((xdisplay, xid)) = get_x11_ids(&win) {
            unsafe {
                XMoveResizeWindow(xdisplay, xid, target_x, mon_y, phys_w, mon_h);
                XSync(xdisplay, 0);
            }
        }
        crate::logger::log_to_disk(&app, &format!(
            "[SIDEBAR] action=resize-result size={size_result:?} position={position_result:?}"
        ));
        log_sidebar_window(&app, &win, "resize-applied");
    }).map_err(|e| e.to_string())
}

pub fn hide_sidebar_internal(app_handle: &AppHandle) {
    clear_shown_overlay("overlay-sidebar");
    hide_sidebar_window(app_handle, "hotkey");
}

fn hide_sidebar_window(app_handle: &AppHandle, reason: &'static str) {
    if let Some(window) = find_overlay_window(app_handle, "overlay-sidebar") {
        let win = window.clone();
        let app = app_handle.clone();
        let result = window.run_on_main_thread(move || {
            stop_sidebar_ungrab_timer();
            let result = win.hide();
            #[cfg(target_os = "linux")]
            if let Some((xdisplay, xid)) = get_x11_ids(&win) {
                unsafe {
                    XUnmapWindow(xdisplay, xid);
                    XSync(xdisplay, 0);
                }
            }
            crate::logger::log_to_disk(&app, &format!("[SIDEBAR] action=hide reason={reason} result={result:?}"));
            log_sidebar_window(&app, &win, "hide-applied");
        });
        if let Err(error) = result {
            crate::logger::log_to_disk(app_handle, &format!("[SIDEBAR] action=hide error={error}"));
        }
    }
}

fn overlay_size(label: &str) -> (f64, f64) {
    match label {
        "overlay-relic" => (640.0, 140.0),
        // Tall enough for the era-unknown compact view's up-to-5 era rows
        // plus header (the known-single-era flat-list view is shorter and
        // just has extra bottom margin - acceptable trade-off vs. two
        // different fixed sizes per payload shape).
        "overlay-relic-picker" => (620.0, 460.0),
        "overlay-riven-current" | "overlay-riven-new" => (360.0, 300.0),
        "overlay-riven-prompt" => (1040.0, 220.0),
        _ => (440.0, 1.0),
    }
}



/// Whether a `resize_overlay_window` request carries a real size that should
/// be remembered. Hide requests — the tiny size (1x1) the card page sends to
/// hide the window — must NOT overwrite the last real remembered size: the
/// next `show_window_internal` reads the remembered size to compute the
/// top-right position, and a remembered width of 1 maps the window ~420 px
/// too far right before the real card size snaps it back. The height
/// threshold is the exact same one the hide branch of
/// `resize_overlay_window` uses (height > 40.0), so the remember decision and
/// the hide decision can never disagree.
fn should_remember_overlay_size(height: f64) -> bool {
    height > 40.0
}

pub fn resize_overlay_window(
    app_handle: &AppHandle,
    label: &str,
    width: f64,
    height: f64,
) -> Result<(), String> {
    notification_step(label, "resize.remember-size", || {
        // FIX 1: a hide request (the tiny 1x1 size the card page sends to
        // hide the window) must NOT poison the remembered window size.
        // Only remember real sizes — the ones the resize branch below will
        // actually apply; a hide keeps the last real size (and a
        // never-resized window keeps its default untouched).
        if should_remember_overlay_size(height) {
            set_last_overlay_size(label, width, height);
        }
        Ok(())
    })?;

    let window = notification_step(label, "resize.window", || get_or_create_overlay_window(app_handle, label))?;

    if should_remember_overlay_size(height) {
        let monitor = notification_step(label, "resize.monitor", || get_overlay_monitor(app_handle, label))?;
        let pos = calculate_position(label, &monitor, width, height);
        let scale = monitor.scale_factor();
        let phys_w = (width * scale) as u32;
        let phys_h = (height * scale) as u32;


        
        #[cfg(target_os = "linux")]
        {
            let was_visible = notification_step(label, "resize.visibility", || window.is_visible().map_err(|e| e.to_string())).unwrap_or(false);
            // FIX 2: a notification window that is already visible and was
            // already painted was also already given its X11 hints (above,
            // sticky, undecorated) by show_window_internal moments earlier
            // in the same request. Unmapping and remapping it here — only
            // ~10-30 ms after the card painted — makes the window system
            // keep the old frame while the overlay is remapped, which shows
            // up as a duplicate "ghost" notification card. For such windows
            // we pass already_mapped = false, which rewrites the very same
            // properties (XChangeProperty in replace mode is idempotent)
            // without ever unmapping. Non-notification overlays (relic,
            // riven, sidebar) keep the unmap/remap so KWin re-evaluates
            // their window layer, and a window that was hidden still gets
            // its hints applied here, with the show() below acting as the
            // first map.
            let is_notification = matches!(label, "overlay-tl" | "overlay-tr" | "overlay-tc");
            let hints_already_mapped = was_visible && !is_notification;
            notification_step(label, "resize.x11-hints", || {
                if let Some((xdisplay, xid)) = get_x11_ids(&window) {
                    apply_x11_overlay_hints(xdisplay, xid, hints_already_mapped, None);
                }
                Ok(())
            })?;
            if !was_visible {
                notification_step(label, "resize.show", || window.show().map_err(|e| format!("show failed: {e}")))?;
            }
            notification_step(label, "resize.position", || { force_position_x11(&window, pos.x, pos.y); Ok(()) })?;
        }

        #[cfg(not(target_os = "linux"))]
        {
            let _ = notification_step(label, "resize.position", || force_position_tauri(&window, pos.x, pos.y));
            notification_step(label, "resize.show", || window.show().map_err(|e| format!("show failed: {e}")))?;
        }

        // Only force backing-store invalidation (1x1 resize) when the window
        // was hidden — incremental resizes on a visible window don't need it
        // and the 1x1 flash is visually jarring.
        if !notification_step(label, "resize.current-visibility", || window.is_visible().map_err(|e| e.to_string())).unwrap_or(false) {
            let _ = notification_step(label, "resize.invalidate", || window.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: 1, height: 1 })).map_err(|e| e.to_string()));
        }
        notification_step(label, "resize.size", || window
            .set_size(tauri::Size::Physical(tauri::PhysicalSize { width: phys_w, height: phys_h }))
            .map_err(|e| format!("set_size failed: {e}")))?;

        // Raise, AOT, and click-through AFTER size is final so KWin doesn't
        // undo XRaiseWindow on ConfigureNotify from the set_size above.
        #[cfg(target_os = "linux")]
        {
            notification_step(label, "resize.raise", || { raise_x11(&window); Ok(()) })?;
            notification_step(label, "resize.always-on-top", || window.set_always_on_top(true)
                .map_err(|e| format!("set_always_on_top failed: {e}")))?;
            notification_step(label, "resize.skip-taskbar", || window.set_skip_taskbar(true)
                .map_err(|e| format!("set_skip_taskbar failed: {e}")))?;
        }
        notification_step(label, "resize.click-through", || window.set_ignore_cursor_events(true)
            .map_err(|e| format!("set_ignore_cursor_events failed: {e}")))?;
    } else {
        notification_step(label, "resize.hide.clear-tracking", || { clear_shown_overlay(label); Ok(()) })?;
        notification_step(label, "resize.hide", || window.hide().map_err(|e| format!("hide failed: {e}")))?;
    }

    Ok(())
}

// ── Warframe window tracking ────────────────────────────────────────────────
//
// Caches Warframe's window rect and the monitor it occupies.  Updated
// periodically by the focus watcher thread.  Used by get_overlay_monitor
// to place game overlays on the correct monitor, and by the focus watcher
// to hide overlays when the user alt+tabs away.

pub(crate) static WARFRAME_CACHE: Mutex<Option<WarframeRect>> = Mutex::new(None);
static FOCUS_WATCHER_RUNNING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy)]
pub(crate) struct WarframeRect {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) w: u32,
    pub(crate) h: u32,
}

#[cfg(target_os = "linux")]
pub fn fetch_warframe_rect_sync() -> Option<(i32, i32, u32, u32)> {
    let out = std::process::Command::new("xdotool")
        .args(["search", "--name", "Warframe", "getwindowgeometry"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let lines: Vec<&str> = stdout.lines().collect();
    let pos_line = lines.iter().find(|l| l.contains("Position:"))?;
    let geom_line = lines.iter().find(|l| l.contains("Geometry:"))?;
    let pos_str = pos_line.trim().strip_prefix("Position: ")?;
    let (px, py) = pos_str.split_once(',')?;
    let geom_str = geom_line.trim().strip_prefix("Geometry: ")?;
    let (w_str, h_str) = geom_str.split_once('x')?;
    Some((
        px.trim().parse().ok()?,
        py.trim().parse().ok()?,
        w_str.trim().parse().ok()?,
        h_str.trim().parse().ok()?,
    ))
}

#[cfg(target_os = "windows")]
pub fn fetch_warframe_rect_sync() -> Option<(i32, i32, u32, u32)> {
    type HANDLE = *mut std::ffi::c_void;
    type DWORD = u32;
    type BOOL = i32;
    type LPARAM = isize;

    #[repr(C)]
    struct RECT {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    extern "system" {
        fn EnumWindows(lpEnumFunc: Option<unsafe extern "system" fn(HANDLE, LPARAM) -> BOOL>, lParam: LPARAM) -> BOOL;
        fn GetWindowThreadProcessId(hWnd: HANDLE, lpdwProcessId: *mut DWORD) -> DWORD;
        fn GetWindowRect(hWnd: HANDLE, lpRect: *mut RECT) -> BOOL;
        fn IsWindowVisible(hWnd: HANDLE) -> BOOL;
    }

    let target_pid = crate::log_scanner::get_warframe_pid()?;
    let result = std::sync::Mutex::new((target_pid, None::<(i32, i32, u32, u32)>));

    unsafe extern "system" fn enum_proc(hwnd: HANDLE, lparam: LPARAM) -> BOOL {
        let ctx = &*(lparam as *const std::sync::Mutex<(u32, Option<(i32, i32, u32, u32)>)>);
        let mut pid: DWORD = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 { return 1; }
        if IsWindowVisible(hwnd) == 0 { return 1; }

        let mut guard = ctx.lock().unwrap();
        if pid != guard.0 { return 1; }

        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if GetWindowRect(hwnd, &mut r) != 0 {
            let w = (r.right - r.left) as u32;
            let h = (r.bottom - r.top) as u32;
            let area = w as u64 * h as u64;
            let at_origin = r.left == 0 && r.top == 0;
            let better = match guard.1 {
                None => true,
                Some((ox, oy, ow, oh)) => {
                    let existing_area = ow as u64 * oh as u64;
                    let existing_at_origin = ox == 0 && oy == 0;
                    area > existing_area || (area == existing_area && existing_at_origin && !at_origin)
                }
            };
            if better {
                guard.1 = Some((r.left, r.top, w, h));
            }
        }
        1
    }

    unsafe {
        EnumWindows(Some(enum_proc), &result as *const _ as isize);
    }
    let guard = result.lock().unwrap();
    let (x, y, w, h) = guard.1?;
    if w == 0 { return None; }
    Some((x, y, w, h))
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
pub fn fetch_warframe_rect_sync() -> Option<(i32, i32, u32, u32)> {
    None
}

/// Fallback: use the active window's geometry when its PID matches Warframe.
/// Works on Wayland (via active_win_pos_rs) when the game window is focused,
/// and also on X11 when xdotool is unavailable.
fn fetch_warframe_rect_from_active_window() -> Option<(i32, i32, u32, u32)> {
    let warframe_pid = crate::log_scanner::get_warframe_pid()?;
    let active = active_win_pos_rs::get_active_window().ok()?;
    if active.process_id == warframe_pid as u64 {
        Some((
            active.position.x as i32,
            active.position.y as i32,
            active.position.width as u32,
            active.position.height as u32,
        ))
    } else {
        None
    }
}

/// Force-refresh the Warframe window cache (called from focus watcher thread).
fn update_warframe_cache() {
    let cache = if let Some((x, y, w, h)) = fetch_warframe_rect_sync() {
        Some(WarframeRect { x, y, w, h })
    } else if let Some((x, y, w, h)) = fetch_warframe_rect_from_active_window() {
        Some(WarframeRect { x, y, w, h })
    } else {
        None
    };
    *WARFRAME_CACHE.lock().unwrap() = cache;
}

/// Resolve Warframe's monitor by containment matching against Tauri's own
/// monitor list (same approach as `get_focused_monitor`).  Avoids the
/// xcap-index-crossover bug — xcap and GDK/Tauri don't guarantee the same
/// enumeration order, so storing an index from one and using it against
/// the other can land on the wrong display.
fn warframe_monitor(app_handle: &AppHandle) -> Option<tauri::Monitor> {
    let (x, y, w, h) = {
        let cache = WARFRAME_CACHE.lock().ok()?;
        let rect = (*cache)?;
        (rect.x, rect.y, rect.w, rect.h)
    };
    let cx = x + w as i32 / 2;
    let cy = y + h as i32 / 2;

    let monitors = app_handle.available_monitors().ok()?;
    monitors.into_iter().find(|m| {
        let pos = m.position();
        let size = m.size();
        cx >= pos.x && cx < pos.x + size.width as i32 &&
        cy >= pos.y && cy < pos.y + size.height as i32
    })
}

/// Check whether the currently focused window is Warframe's (PID-based).
///
/// `diag` requests one-shot diagnostic logging (to the real on-disk log file
/// via logger::log_to_disk, not eprintln - the app launches from a desktop
/// shortcut with no attached terminal, so raw stderr is never seen or
/// retrievable) of the raw inputs: Warframe's detected PID, and what
/// active_win_pos_rs reports as the focused window. Throttled by the caller
/// rather than logged every poll. This exists to diagnose why hide-on-
/// focus-loss can silently never fire (e.g. a PID mismatch between /proc and
/// what the window manager reports, which happens when the game runs inside
/// Steam's sandboxed Linux Runtime container).
fn is_warframe_focused_diag(app: &AppHandle, diag: bool) -> bool {
    let warframe_pid = match crate::log_scanner::get_warframe_pid() {
        Some(p) => p,
        None => {
            if diag { crate::logger::log_to_disk(app, "[FOCUS_WATCHER] get_warframe_pid() found no Warframe process"); }
            return false;
        }
    };
    match active_win_pos_rs::get_active_window() {
        Ok(active) => {
            let matched = active.process_id == warframe_pid as u64;
            if diag {
                crate::logger::log_to_disk(app, &format!(
                    "[FOCUS_WATCHER] warframe_pid={} active_window(pid={}, app={:?}, title={:?}) matched={}",
                    warframe_pid, active.process_id, active.app_name, active.title, matched
                ));
            }
            matched
        }
        Err(e) => {
            if diag { crate::logger::log_to_disk(app, &format!("[FOCUS_WATCHER] get_active_window() failed: {:?} (warframe_pid={})", e, warframe_pid)); }
            false
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum FocusDecision {
    Hide,
    KeepWaiting,
    Show,
    Nothing,
}

fn focus_decision(focused_now: bool, was_focused: bool, active_window_is_ours: bool) -> FocusDecision {
    if focused_now && !was_focused {
        FocusDecision::Show
    } else if !focused_now && was_focused && active_window_is_ours {
        FocusDecision::KeepWaiting
    } else if !focused_now && was_focused {
        FocusDecision::Hide
    } else {
        FocusDecision::Nothing
    }
}

fn sidebar_expected(app_handle: &AppHandle) -> bool {
    // Drop the saved-state lock before taking the shown-list lock.
    let active = app_handle.state::<crate::AppState>().sidebar_saved.lock().unwrap().active;
    active && SHOWN_OVERLAYS.lock().unwrap().iter().any(|label| label == "overlay-sidebar")
}


/// Monitor Warframe focus, hiding and restoring the tracked game overlays.
pub fn spawn_focus_watcher(app_handle: &AppHandle) {
    if FOCUS_WATCHER_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    let ah = app_handle.clone();
    std::thread::spawn(move || {
        let mut had_visible: Vec<String> = Vec::new();
        let mut was_focused = false;
        let mut poll_count: u32 = 0;

        while FOCUS_WATCHER_RUNNING.load(Ordering::SeqCst) {
            update_warframe_cache();

            // Log the raw diagnostic every ~60 polls (30s at the 500ms cadence
            // below) rather than every poll - otherwise a case where the game
            // is simply never detected as focused at all produces zero log
            // evidence to diagnose from. Transitions (the two branches below)
            // get their own cheap marker regardless of this cadence.
            poll_count = poll_count.wrapping_add(1);
            let focused_now = is_warframe_focused_diag(&ah, poll_count.is_multiple_of(60));

            let active_window_is_ours = !focused_now && was_focused && active_win_pos_rs::get_active_window()
                .map(|w| w.process_id == std::process::id() as u64)
                .unwrap_or(false);
            match focus_decision(focused_now, was_focused, active_window_is_ours) {
                FocusDecision::Show => {
                crate::logger::log_to_disk(&ah, "[FOCUS_WATCHER] transition: unfocused -> focused, re-showing overlays");
                for label in std::mem::take(&mut had_visible) {
                    // Skip overlays that have been voluntarily closed (e.g. relic
                    // reward timer expired while hidden) — they were removed from
                    // SHOWN_OVERLAYS by clear_shown_overlay and should not re-appear.
                    let still_expected = SHOWN_OVERLAYS.lock().unwrap().contains(&label);
                    if !still_expected { continue; }
                    let _ = show_window_internal(&ah, &label);
                }
                }
                FocusDecision::KeepWaiting => {
                // Don't hide overlays if focus moved to one of our own overlay
                // windows (e.g. user clicked the sidebar) — that would trigger a
                // hide-then-re-show loop when focus falls through to Warframe.
                // Treat focus-on-our-overlay as "still focused" so we don't
                // (a) hide anything now, and (b) later suppress the re-show
                // branch by leaving was_focused stuck at true.
                was_focused = true;
                std::thread::sleep(std::time::Duration::from_millis(500));
                continue;
                }
                FocusDecision::Hide => {
                crate::logger::log_to_disk(&ah, "[FOCUS_WATCHER] transition: focused -> unfocused, hiding overlays");
                had_visible.clear();
                let shown = SHOWN_OVERLAYS.lock().unwrap().clone();
                for label in shown.iter() {
                    let is_notification = matches!(
                        label.as_str(),
                        "overlay-tl" | "overlay-tr" | "overlay-tc"
                    );
                    let is_sidebar = label.as_str() == "overlay-sidebar";
                    if is_sidebar && !SIDEBAR_HIDE_ON_FOCUS_LOSS.load(Ordering::SeqCst) {
                        continue;
                    }
                    if !is_notification {
                        if is_sidebar {
                            hide_sidebar_window(&ah, "focus-loss");
                            {
                                let state = ah.state::<crate::AppState>();
                                let mut saved = state.sidebar_saved.lock().unwrap();
                                saved.active = false;
                                saved.side = None;
                            }
                            clear_shown_overlay("overlay-sidebar");
                            let _ = ah.emit("sidebar-visible", serde_json::json!({ "visible": false }));
                            crate::logger::log_to_disk(&ah, "[SIDEBAR] action=focus-loss-close");
                        } else {
                            had_visible.push(label.clone());
                            if let Some(w) = find_overlay_window(&ah, label) {
                                let _ = w.hide();
                            }
                        }
                    }
                }
                }
                FocusDecision::Nothing => {}
            }

            was_focused = focused_now;
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{focus_decision, should_remember_overlay_size, FocusDecision};

    #[test]
    fn focus_decision_covers_all_transition_states() {
        assert_eq!(focus_decision(true, false, false), FocusDecision::Show);
        assert_eq!(focus_decision(false, true, true), FocusDecision::KeepWaiting);
        assert_eq!(focus_decision(false, true, false), FocusDecision::Hide);
        assert_eq!(focus_decision(false, false, false), FocusDecision::Nothing);
    }

    #[test]
    fn hide_requests_do_not_poison_the_remembered_size() {
        // The tiny 1x1 size the card page sends to hide the window must not
        // be remembered as a real size.
        assert!(!should_remember_overlay_size(1.0));
        // At or below the small-height threshold the hide branch uses (40).
        assert!(!should_remember_overlay_size(40.0));
        assert!(!should_remember_overlay_size(39.0));
        // Just above the threshold, and a real card height, are remembered.
        assert!(should_remember_overlay_size(41.0));
        assert!(should_remember_overlay_size(150.0));
    }
}

pub fn stop_focus_watcher() {
    FOCUS_WATCHER_RUNNING.store(false, Ordering::SeqCst);
}
