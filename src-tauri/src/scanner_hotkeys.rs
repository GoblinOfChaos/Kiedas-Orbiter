//! Market order commands, the game log scanner commands, test fissure events and the hotkey registration.
//! Moved out of main.rs (Phase 4).
use super::*;

// --- Log Scanner Commands ---

#[tauri::command]
pub(crate) async fn post_market_order(
    token: String,
    item_id: String,
    plat_price: i32,
    quantity: i32,
    rank: Option<i32>,
) -> Result<(), String> {
    crate::market::post_market_order(token, item_id, plat_price, quantity, rank).await
}

#[tauri::command]
pub(crate) async fn get_my_market_orders(token: String) -> Result<String, String> {
    crate::market::get_my_market_orders(token).await
}

#[tauri::command]
pub(crate) async fn delete_market_order(token: String, order_id: String) -> Result<(), String> {
    crate::market::delete_market_order(token, order_id).await
}

#[tauri::command]
pub(crate) async fn update_market_order(
    token: String,
    order_id: String,
    platinum: Option<i32>,
    quantity: Option<i32>,
    visible: Option<bool>,
) -> Result<(), String> {
    crate::market::update_market_order(token, order_id, platinum, quantity, visible).await
}

#[tauri::command]
pub(crate) async fn close_market_order(token: String, order_id: String, quantity: i32) -> Result<(), String> {
    crate::market::close_market_order(token, order_id, quantity).await
}

#[tauri::command]
pub(crate) async fn start_log_scanner(app: tauri::AppHandle, state: tauri::State<'_, AppState>) -> Result<(), String> {
    if state.log_scanner.lock().unwrap().is_some() {
        return Ok(());
    }
    
    let use_ee_log = get_setting_bool("use_ee_log", false);
    
    let handle = if use_ee_log {
        let path = get_setting_string("ee_log_path")
            .or_else(|| ee_log::effective_path("").map(|path| path.to_string_lossy().into_owned()))
            .unwrap_or_else(|| "EE.log".to_string());
        
        match log_scanner::spawn_file_watcher(app.clone(), path) {
            Ok(h) => h,
            Err(e) => {
                crate::log_scanner::stop_scanner(&app);
                return Err(e);
            }
        }
    } else {
        match log_scanner::spawn_memory_watcher(app.clone()) {
            Ok(h) => h,
            Err(e) => {
                crate::log_scanner::stop_scanner(&app);
                return Err(e);
            }
        }
    };
    
    *state.log_scanner.lock().unwrap() = Some(handle);
    crate::memory_scan::start_auth_watcher();
    
    Ok(())
}

#[tauri::command]
pub(crate) async fn stop_log_scanner(app: tauri::AppHandle, state: tauri::State<'_, AppState>) -> Result<(), String> {
    let mut scanner_lock = state.log_scanner.lock().unwrap();
    *scanner_lock = None;
    crate::log_scanner::stop_scanner(&app);
    Ok(())
}

#[tauri::command]
pub(crate) fn is_scanning() -> bool {
    crate::log_scanner::is_scanning()
}

#[tauri::command]
pub(crate) async fn simulate_fissure_event(app: tauri::AppHandle) -> Result<(), String> {
    use crate::log_scanner::{FissureEvent, RelicInfo};
    use tokio::time::{sleep, Duration};

    // 1. Relic Phase
    app.emit("fissure-relic-phase", FissureEvent {
        event_type: "relic_phase_start".to_string(),
        squad_relics: vec![
            RelicInfo { unique_name: "/Lotus/Types/Game/Projections/T1VoidProjectionGaussPrimeBBronze".to_string(), tier: "Lith".to_string(), refinement: "Intact".to_string(), era: "Lith".to_string() },
            RelicInfo { unique_name: "/Lotus/Types/Game/Projections/T2VoidProjectionSevagothPrimeCBronze".to_string(), tier: "Meso".to_string(), refinement: "Intact".to_string(), era: "Meso".to_string() },
            RelicInfo { unique_name: "/Lotus/Types/Game/Projections/T3VoidProjectionHarrowPrimePBronze".to_string(), tier: "Neo".to_string(), refinement: "Intact".to_string(), era: "Neo".to_string() },
            RelicInfo { unique_name: "/Lotus/Types/Game/Projections/T4VoidProjectionKhoraPrimeBBronze".to_string(), tier: "Axi".to_string(), refinement: "Intact".to_string(), era: "Axi".to_string() },
        ],
        local_reward: None,
        squad_size: 4,
        void_tier: Some("VoidT3".to_string()),
    }).unwrap_or_default();

    sleep(Duration::from_millis(500)).await;

    // 2. Reward Phase
    app.emit("fissure-reward-phase", FissureEvent {
        event_type: "reward_phase".to_string(),
        squad_relics: vec![],
        local_reward: Some("/Lotus/StoreItems/Types/Recipes/Weapons/BroncoPrimeBlueprint".to_string()),
        squad_size: 4,
        void_tier: Some("VoidT3".to_string()),
    }).unwrap_or_default();

    Ok(())
}

#[tauri::command]
pub(crate) fn start_notif_autoclose_timer(app_handle: tauri::AppHandle, id: serde_json::Value, seconds: u64) {
    let id_str = match id {
        serde_json::Value::String(s) => s,
        serde_json::Value::Number(n) => n.to_string(),
        _ => return,
    };
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(seconds));
        let _ = app_handle.emit("expire-notification", id_str);
    });
}

#[derive(serde::Deserialize)]
pub(crate) struct HotkeyDef {
    shortcut: String,
    action: String,
}

#[tauri::command]
pub(crate) async fn set_hotkeys(app: AppHandle, hotkeys: Vec<HotkeyDef>) -> Result<(), String> {
    // Fallback: register individually via plugin
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let _ = app.global_shortcut().unregister_all();
    for hk in &hotkeys {
        if hk.shortcut.is_empty() || hk.action.is_empty() {
            continue;
        }
        register_one_via_plugin(&app, &hk.shortcut, &hk.action).await?;
    }
    Ok(())
}

pub(crate) async fn register_one_via_plugin(app: &AppHandle, shortcut: &str, action: &str) -> Result<(), String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
    let shortcut_owned = shortcut.to_string();
    let action_owned = action.to_string();

    let _ = app.global_shortcut().unregister(shortcut);

    let shortcut_for_err = shortcut.to_string();
    app.global_shortcut()
        .on_shortcut(shortcut, move |app_c, _sc, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            eprintln!("[Hotkeys] Triggered: {} -> {}", shortcut_owned, action_owned);
            let app_c = app_c.clone();
            let action_c = action_owned.clone();
            tauri::async_runtime::spawn(async move {
                dispatch_hotkey_action(app_c, &action_c).await;
            });
        })
        .map_err(|e| format!("Failed to register hotkey {}: {:?}", shortcut_for_err, e))?;

    Ok(())
}

pub(crate) async fn dispatch_hotkey_action(app: AppHandle, action: &str) {
    let state = app.state::<AppState>();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
    let last = state.sidebar_last_op.swap(now, Ordering::Relaxed);
    if now.saturating_sub(last) < 100 {
        eprintln!("[Hotkeys] Ignoring duplicate trigger for: {}", action);
        return;
    }

    eprintln!("[Hotkeys] Triggered: {}", action);
    match action {
        "manual_ocr" => {
            let _ = crate::ocr::trigger_manual_ocr(app, None).await;
        }
        "grade_rivens" => {
            if !build_profile::IS_PREVIEW {
                return;
            }
            if crate::log_scanner::RIVEN_SCREEN_ACTIVE.load(Ordering::SeqCst) {
                let _ = app.emit("riven-grade-armed", ());
            }
        }
        pos @ ("ocr_riven_left" | "ocr_riven_middle" | "ocr_riven_right" | "ocr_riven_linked") => {
            let position = match pos {
                "ocr_riven_left"   => crate::ocr::RivenCardPosition::Left,
                "ocr_riven_middle" => crate::ocr::RivenCardPosition::Middle,
                "ocr_riven_right"  => crate::ocr::RivenCardPosition::Right,
                _                  => crate::ocr::RivenCardPosition::Linked,
            };
            let pos_name = format!("{:?}", position);
            match crate::ocr::ocr_riven_card(app.clone(), position) {
                Ok(result) => {
                    let debug_path = format!("data/user/riven_ocr_{}.png", pos_name);
                    let msg = if result.text.is_empty() {
                        format!("[{}] No text found -- check {} for what was captured", pos_name, debug_path)
                    } else {
                        format!("[{}] {}", pos_name, result.text)
                    };
                    let _ = app.emit("riven-ocr-result", &msg);
                }
                Err(e) => {
                    let _ = app.emit("riven-ocr-result", &format!("[{}] Error: {}", pos_name, e));
                }
            }
        }
        "toggle_sidebar" => {
            let _ = toggle_sidebar(app);
        }
        _ => {
            eprintln!("[Hotkeys] Unknown action: {}", action);
        }
    }
}
