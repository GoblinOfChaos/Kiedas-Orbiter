//! Saved inventory: loading the cached copy, saving a new one with its change history, and
//! the history screen's queries. The live fetch (call_api_helper) stays in main.rs.
//! Moved out of main.rs (Phase 4, slice 3).
use serde_json::Value;
use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::{resolve_path, write_bytes_atomic};

/// Preserve adversary records because the live inventory response can expose
/// only a rolling portion of NemesisHistory. The fingerprint is the stable
/// identity when present; the full JSON is the fallback for older records.
pub(crate) fn merge_nemesis_history(value: &mut Value) {
    let Some(object) = value.as_object_mut() else { return };
    let incoming = object
        .get("NemesisHistory")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let archive_path = resolve_path("data/user/nemesis-history.json");
    let mut merged = fs::read_to_string(&archive_path)
        .ok()
        .and_then(|content| serde_json::from_str::<Value>(&content).ok())
        .and_then(|archive| archive.as_array().cloned())
        .unwrap_or_default();
    let mut seen = std::collections::HashSet::new();
    for record in &merged {
        seen.insert(nemesis_record_key(record));
    }
    for record in incoming {
        if seen.insert(nemesis_record_key(&record)) {
            merged.push(record);
        }
    }
    object.insert("NemesisHistory".to_string(), Value::Array(merged.clone()));
    if let Some(parent) = archive_path.parent() {
        if let Err(error) = fs::create_dir_all(parent) {
            eprintln!("[nemesis history] failed to create archive directory: {error}");
            return;
        }
    }
    if let Err(error) = write_bytes_atomic(&archive_path, serde_json::to_vec_pretty(&Value::Array(merged)).unwrap_or_default()) {
        eprintln!("[nemesis history] failed to write archive: {error}");
    }
}

pub(crate) fn nemesis_record_key(record: &Value) -> String {
    record.get("fp")
        .or_else(|| record.get("Fingerprint"))
        .map(|value| value.to_string())
        .unwrap_or_else(|| serde_json::to_string(record).unwrap_or_default())
}

/// Load the previously saved inventory JSON and its file modification timestamp.
/// Returns `None` if no inventory has been fetched yet (fresh install).
/// Called by MonitoringContext on startup to restore the last known state.
#[tauri::command]
pub(crate) async fn load_cached_inventory() -> Result<Option<(Value, u64)>, String> {
    let path = resolve_path("data/user/inventory.json");
    if !path.exists() {
        return Ok(None);
    }
    let timestamp = fs::metadata(&path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or_else(|| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64
        });
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read inventory.json: {e}"))?;
    let mut json: Value = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse inventory.json: {e}"))?;
    merge_nemesis_history(&mut json);
    Ok(Some((json, timestamp)))
}

/// Diff the new inventory against the previous snapshot, save both the diff
/// to a history log and the new snapshot to disk for the next comparison.
/// Returns the diff so the frontend can show recent gains in real-time.
#[tauri::command]
pub(crate) async fn diff_and_save_inventory(new_raw: Value) -> Result<Option<Value>, String> {
    let inv_dir = crate::resolve_path("data/user");
    if !inv_dir.exists() {
        fs::create_dir_all(&inv_dir).map_err(|e| e.to_string())?;
    }

    let snapshot_path = inv_dir.join("inventory_snapshot.json");
    let history_path = inv_dir.join("inventory_history.json");

    // Load previous snapshot (if any)
    let prev_raw: Option<Value> = if snapshot_path.exists() {
        let content = fs::read_to_string(&snapshot_path).map_err(|e| e.to_string())?;
        serde_json::from_str(&content).ok()
    } else {
        None
    };

    // Save new snapshot to disk
    let snapshot_str = serde_json::to_string(&new_raw).map_err(|e| e.to_string())?;
    write_bytes_atomic(&snapshot_path, &snapshot_str).map_err(|e| e.to_string())?;

    // Build the diff
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    // If no previous snapshot, write a baseline entry so history always has at least one row.
    let diff = match prev_raw {
        Some(prev) => {
            let d = diff_inventory(&prev, &new_raw, now_ms);
            if d.is_null() {
                return Ok(None);
            }
            d
        }
        None => serde_json::json!({
            "timestamp": now_ms,
            "increases": {},
            "decreases": {},
            "scalars": {},
        }),
    };

    // Attach absolute group totals from the current inventory snapshot.
    // Old history entries won't have this; the frontend handles the gap gracefully.
    let mut diff_with_totals = diff.as_object().cloned().unwrap_or_default();
    diff_with_totals.insert("totals".to_string(), compute_group_totals(&new_raw));
    let diff = Value::Object(diff_with_totals);

    // Append diff to history log
    let history_entry = serde_json::json!({
        "timestamp": now_ms,
        "diff": diff,
    });

    let mut history: Vec<Value> = if history_path.exists() {
        let content = fs::read_to_string(&history_path).map_err(|e| e.to_string())?;
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        vec![]
    };
    history.push(history_entry);

    // Cap at 10,000 entries (~7 months at 3min intervals, ~3.5MB). split_off(at)
    // returns the tail (at..len) and leaves the original holding the head
    // (0..at) - the most recent entries are the tail, so history must be
    // reassigned to the split_off result, not have it discarded.
    if history.len() > 10_000 {
        history = history.split_off(history.len() - 10_000);
    }

    let history_str = serde_json::to_string(&history).map_err(|e| e.to_string())?;
    let history_json: Value = serde_json::from_str(&history_str).unwrap_or(Value::Null);
    let history_pretty = serde_json::to_string_pretty(&history_json).map_err(|e| e.to_string())?;
    write_bytes_atomic(&history_path, &history_pretty).map_err(|e| e.to_string())?;

    Ok(Some(diff))
}

/// Load the saved inventory history log, filtered by range, filter type, and search.
/// range: "1d", "1m", "1y", "all"
/// filter: "all", "credits", "plat", "endo", "mods", "resources", "items"
/// search: case-insensitive substring match against item type names
#[tauri::command]
pub(crate) async fn load_inventory_history(range: Option<String>, filter: Option<String>, search: Option<String>) -> Result<Vec<Value>, String> {
    let history_path = crate::resolve_path("data/user/inventory_history.json");
    if !history_path.exists() {
        return Ok(vec![]);
    }
    let content = fs::read_to_string(&history_path).map_err(|e| e.to_string())?;
    let history: Vec<Value> = serde_json::from_str(&content).unwrap_or_default();

    let filter = filter.as_deref().unwrap_or("all");
    let search_lower = search.unwrap_or_default().to_lowercase();

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    let cutoff_ms = match range.as_deref().unwrap_or("1d") {
        "1d" => now_ms.saturating_sub(86_400_000),
        "1m" => now_ms.saturating_sub(30 * 86_400_000),
        "1y" => now_ms.saturating_sub(365 * 86_400_000),
        "all" => 0,
        _ => now_ms.saturating_sub(86_400_000),
    };

    let mut result: Vec<Value> = history
        .into_iter()
        .filter(|entry| {
            // Filter by time range
            if let Some(ts) = entry.get("timestamp").and_then(|v| v.as_u64()) {
                if ts < cutoff_ms {
                    return false;
                }
            }

            // If no filter or search, include everything in range
            if filter == "all" && search_lower.is_empty() {
                return true;
            }

            let diff = match entry.get("diff") {
                Some(d) => d,
                None => return true, // include entries without diff
            };

            // Apply filter
            let mut matches_filter = true;
            if filter != "all" {
                matches_filter = match filter {
                    "credits" | "plat" | "endo" | "scalars" => {
                        diff.get("scalars").is_some()
                    }
                    "mods" => {
                        diff.get("increases").and_then(|d| d.get("Upgrades")).is_some()
                            || diff.get("decreases").and_then(|d| d.get("Upgrades")).is_some()
                    }
                    "items" => {
                        let has_misc = diff.get("increases").and_then(|d| d.get("MiscItems")).is_some()
                            || diff.get("decreases").and_then(|d| d.get("MiscItems")).is_some();
                        let has_resources = diff.get("increases").and_then(|d| d.get("Resources")).is_some()
                            || diff.get("decreases").and_then(|d| d.get("Resources")).is_some();
                        let has_consumables = diff.get("increases").and_then(|d| d.get("Consumables")).is_some()
                            || diff.get("decreases").and_then(|d| d.get("Consumables")).is_some();
                        has_misc || has_resources || has_consumables
                    }
                    _ => true,
                };
            }

            if !matches_filter {
                return false;
            }

            // Apply search (only if there's a diff to search in)
            if search_lower.is_empty() {
                return true;
            }

            let search_in = serde_json::to_string(diff).unwrap_or_default().to_lowercase();
            search_in.contains(&search_lower)
        })
        .collect();

    result.reverse(); // most recent first
    Ok(result)
}

/// Compute the diff between two raw inventory snapshots.
/// Returns a JSON object with `increases`, `decreases`, and scalar deltas.
pub(crate) fn diff_inventory(prev: &Value, cur: &Value, timestamp: u64) -> Value {
    let mut increases: serde_json::Map<String, Value> = serde_json::Map::new();
    let mut decreases: serde_json::Map<String, Value> = serde_json::Map::new();
    let mut scalars: serde_json::Map<String, Value> = serde_json::Map::new();

    // Compare scalar fields (credits, etc.) — always emit tracked scalars so the
    // frontend can read absolute values even when nothing changed between scans.
    const TRACKED_SCALARS: &[&str] = &["RegularCredits", "PremiumCredits", "FusionPoints"];
    for field in TRACKED_SCALARS {
        let prev_val = prev.get(field).and_then(|v| v.as_i64()).unwrap_or(0);
        let cur_val = cur.get(field).and_then(|v| v.as_i64()).unwrap_or(0);
        scalars.insert(field.to_string(), serde_json::json!({
            "from": prev_val,
            "to": cur_val,
            "delta": cur_val - prev_val,
        }));
    }

    // Ducats (PrimeBucks) live inside MiscItems, not as a top-level scalar.
    fn misc_item_count(inv: &Value, item_type: &str) -> i64 {
        inv.get("MiscItems")
            .and_then(|v| v.as_array())
            .and_then(|arr| arr.iter().find(|i| i.get("ItemType").and_then(|v| v.as_str()) == Some(item_type)))
            .and_then(|i| i.get("ItemCount").and_then(|v| v.as_i64()))
            .unwrap_or(0)
    }
    let prev_ducats = misc_item_count(prev, "/Lotus/Types/Items/MiscItems/PrimeBucks");
    let cur_ducats = misc_item_count(cur, "/Lotus/Types/Items/MiscItems/PrimeBucks");
    scalars.insert("PrimeBucks".to_string(), serde_json::json!({
        "from": prev_ducats,
        "to": cur_ducats,
        "delta": cur_ducats - prev_ducats,
    }));

    // Also diff noise scalars but only record when changed (not charted)
    for field in ["PlayerLevel", "DailyFocus", "RandomModBin"] {
        let prev_val = prev.get(field).and_then(|v| v.as_i64()).unwrap_or(0);
        let cur_val = cur.get(field).and_then(|v| v.as_i64()).unwrap_or(0);
        if prev_val != cur_val {
            scalars.insert(field.to_string(), serde_json::json!({
                "from": prev_val,
                "to": cur_val,
                "delta": cur_val - prev_val,
            }));
        }
    }

    // Compare array fields (items, mods, resources, etc.)
    // Each of these is an array of objects with ItemType/uniqueName and ItemCount/quantity
    let array_fields: &[(&str, &str, &str)] = &[
        ("MiscItems", "ItemType", "ItemCount"),
        ("Resources", "ItemType", "ItemCount"),
        ("Consumables", "ItemType", "ItemCount"),
        ("Recipes", "ItemType", "ItemCount"),
        ("Upgrades", "uniqueName", "ItemCount"),
    ];

    for (field, key_field, count_field) in array_fields {
        let prev_items = prev.get(field).and_then(|v| v.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
        let cur_items = cur.get(field).and_then(|v| v.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);

        // Build maps of uniqueName -> count
        let mut prev_map: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
        for item in prev_items {
            if let (Some(key), Some(count)) = (item.get(key_field).and_then(|v| v.as_str()), item.get(count_field).and_then(|v| v.as_i64())) {
                prev_map.insert(key.to_string(), count);
            }
        }

        let mut cur_map: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
        for item in cur_items {
            if let (Some(key), Some(count)) = (item.get(key_field).and_then(|v| v.as_str()), item.get(count_field).and_then(|v| v.as_i64())) {
                cur_map.insert(key.to_string(), count);
            }
        }

        let all_keys: std::collections::HashSet<String> = prev_map.keys().chain(cur_map.keys()).cloned().collect();

        for key in all_keys {
            let prev_count = prev_map.get(&key).copied().unwrap_or(0);
            let cur_count = cur_map.get(&key).copied().unwrap_or(0);
            let delta = cur_count - prev_count;
            if delta != 0 {
                let entry = serde_json::json!({
                    "from": prev_count,
                    "to": cur_count,
                    "delta": delta,
                });
                if delta > 0 {
                    increases.insert(key, entry);
                } else {
                    decreases.insert(key, entry);
                }
            }
        }
    }

    if increases.is_empty() && decreases.is_empty() && scalars.is_empty() {
        return Value::Null;
    }

    serde_json::json!({
        "timestamp": timestamp,
        "increases": Value::Object(increases),
        "decreases": Value::Object(decreases),
        "scalars": Value::Object(scalars),
    })
}

/// Categorize an item path into a group for history charting.
/// Matches the frontend's METRICS category in History.jsx.
pub(crate) fn item_path_group(item_path: &str) -> Option<&'static str> {
    if item_path.contains("/Upgrades/Mods/") || item_path.contains("/Recipes/") {
        Some("mods")
    } else if item_path.contains("/Types/Resources/")
        || item_path.contains("/Types/Items/Gems/")
        || item_path.contains("/Types/Items/Research/")
        || item_path.contains("/Types/Items/Deimos/")
        || item_path.contains("/Types/Items/Tokens/")
        || item_path.contains("/Types/Items/MiscItems/")
        || item_path.contains("/Types/Restoratives/")
        || item_path.contains("/Types/Items/SyndicateDogTags/")
        || item_path.contains("/Types/Gameplay/Shadowgrapher/")
        || item_path.contains("/Types/Gameplay/Zariman/")
    {
        Some("items")
    } else {
        None
    }
}

pub(crate) fn compute_group_totals(inv: &Value) -> Value {
    let mut totals: std::collections::HashMap<&str, i64> = std::collections::HashMap::new();
    let array_fields: &[(&str, &str, &str)] = &[
        ("MiscItems", "ItemType", "ItemCount"),
        ("Resources", "ItemType", "ItemCount"),
        ("Consumables", "ItemType", "ItemCount"),
        ("Recipes", "ItemType", "ItemCount"),
        ("Upgrades", "uniqueName", "ItemCount"),
    ];
    for (field, key_field, count_field) in array_fields {
        if let Some(items) = inv.get(field).and_then(|v| v.as_array()) {
            for item in items {
                if let (Some(path), Some(count)) = (
                    item.get(key_field).and_then(|v| v.as_str()),
                    item.get(count_field).and_then(|v| v.as_i64()),
                ) {
                    if let Some(group) = item_path_group(path) {
                        *totals.entry(group).or_insert(0) += count;
                    }
                }
            }
        }
    }
    serde_json::json!({
        "mods": totals.get("mods").copied().unwrap_or(0),
        "items": totals.get("items").copied().unwrap_or(0),
    })
}
