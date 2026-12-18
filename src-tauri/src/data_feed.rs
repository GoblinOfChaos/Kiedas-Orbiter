//! Delivers the prepared game-data file (the "Unsorted new items" list) without a new app version.
//! The home computer publishes the file plus a small note describing it (scripts/updater/feed.mjs,
//! scripts/updater/home-check.sh). The app reads the note on each launch, downloads the file only when
//! the version changed, checks it against the note, keeps the last 7 copies and can go back one copy.
//! A damaged or mismatched download is refused and the saved copy stays. Not hashed in the app (no hash
//! library is linked); size, readability and the entry count are checked instead.
//! shortcut: checks size, shape and count but not the sha256 in the note; add sha2 if the feed ever carries more than this one list.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const FEED_BASE: &str = "https://github.com/GoblinOfChaos/Kiedas-Orbiter/releases/download/data-feed";
const FEED_DIR: &str = "data/updater-feed";
const KEEP: usize = 7;

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Note {
    pub version: String,
    pub bytes: u64,
    pub total: u64,
    pub built_at: String,
}

pub(crate) fn parse_note(bytes: &[u8]) -> Result<Note, String> {
    let v: Value = serde_json::from_slice(bytes).map_err(|e| format!("note not readable ({e})"))?;
    let version = v.get("version").and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric())).ok_or("note has no usable version")?;
    Ok(Note {
        version: version.to_string(),
        bytes: v.get("bytes").and_then(Value::as_u64).ok_or("note has no size")?,
        total: v.get("total").and_then(Value::as_u64).ok_or("note has no count")?,
        built_at: v.get("builtAt").and_then(Value::as_str).unwrap_or_default().to_string(),
    })
}

/// The downloaded file must be exactly what the note describes.
pub(crate) fn validate_file(note: &Note, bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() as u64 != note.bytes {
        return Err(format!("file is {} bytes, note says {}", bytes.len(), note.bytes));
    }
    let v: Value = serde_json::from_slice(bytes).map_err(|e| format!("file not readable ({e})"))?;
    if !v.get("groups").map_or(false, Value::is_array) {
        return Err("file has no groups list".to_string());
    }
    if v.get("total").and_then(Value::as_u64) != Some(note.total) {
        return Err("file count does not match the note".to_string());
    }
    Ok(v)
}

/// Download when nothing is saved, or the version changed. After "go back" the version we went back
/// from is skipped until a newer one is published.
pub(crate) fn needs_download(current: Option<&Value>, note: &Note, live_exists: bool) -> bool {
    let Some(cur) = current else { return true };
    if cur.get("pinnedFrom").and_then(Value::as_str) == Some(note.version.as_str()) {
        return false;
    }
    !(live_exists && cur.get("version").and_then(Value::as_str) == Some(note.version.as_str()))
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn history_list(dir: &Path) -> Vec<Value> {
    read_json(&dir.join("history.json")).and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

fn write_record(dir: &Path, note_version: &str, total: u64, built_at: &str, pinned_from: Option<&str>) -> Result<(), String> {
    let now = chrono::Utc::now().to_rfc3339();
    let mut rec = json!({ "version": note_version, "total": total, "builtAt": built_at, "fetchedAt": now, "checkedAt": now });
    if let Some(p) = pinned_from { rec["pinnedFrom"] = json!(p); }
    crate::write_json_atomic(&dir.join("current.json"), &rec)
}

/// Saves a checked file as the live copy and as the newest history entry; keeps the last 7.
pub(crate) fn install(dir: &Path, note: &Note, bytes: &[u8]) -> Result<(), String> {
    std::fs::create_dir_all(dir.join("history")).map_err(|e| e.to_string())?;
    crate::write_bytes_atomic(&dir.join("history").join(format!("{}.json", note.version)), bytes).map_err(|e| e.to_string())?;
    let mut list: Vec<Value> = history_list(dir).into_iter().filter(|e| e.get("version").and_then(Value::as_str) != Some(note.version.as_str())).collect();
    list.push(json!({ "version": note.version, "total": note.total, "builtAt": note.built_at, "savedAt": chrono::Utc::now().to_rfc3339() }));
    while list.len() > KEEP {
        let old = list.remove(0);
        if let Some(v) = old.get("version").and_then(Value::as_str) {
            let _ = std::fs::remove_file(dir.join("history").join(format!("{v}.json")));
        }
    }
    crate::write_json_atomic(&dir.join("history.json"), &Value::Array(list))?;
    crate::write_bytes_atomic(&dir.join("live.json"), bytes).map_err(|e| e.to_string())?;
    write_record(dir, &note.version, note.total, &note.built_at, None)
}

/// Switches the live copy to the one saved just before the current one.
pub(crate) fn go_back(dir: &Path) -> Result<Value, String> {
    let current = read_json(&dir.join("current.json")).ok_or("no delivered data is in use")?;
    let cur_version = current.get("version").and_then(Value::as_str).ok_or("no delivered data is in use")?.to_string();
    let list = history_list(dir);
    let pos = list.iter().position(|e| e.get("version").and_then(Value::as_str) == Some(cur_version.as_str())).ok_or("current copy is not in the saved list")?;
    if pos == 0 {
        return Err("there is no earlier copy to go back to".to_string());
    }
    let prev = &list[pos - 1];
    let pv = prev.get("version").and_then(Value::as_str).ok_or("saved list is damaged")?;
    let bytes = std::fs::read(dir.join("history").join(format!("{pv}.json"))).map_err(|e| format!("earlier copy missing ({e})"))?;
    crate::write_bytes_atomic(&dir.join("live.json"), &bytes).map_err(|e| e.to_string())?;
    write_record(dir, pv, prev.get("total").and_then(Value::as_u64).unwrap_or(0), prev.get("builtAt").and_then(Value::as_str).unwrap_or_default(), Some(&cur_version))?;
    status(dir)
}

pub(crate) fn status(dir: &Path) -> Result<Value, String> {
    let current = read_json(&dir.join("current.json"));
    let list = history_list(dir);
    let can_go_back = current.as_ref().and_then(|c| c.get("version").and_then(Value::as_str)).map_or(false, |cv| {
        list.iter().position(|e| e.get("version").and_then(Value::as_str) == Some(cv)).map_or(false, |p| p > 0)
    });
    Ok(json!({
        "delivered": current.is_some() && dir.join("live.json").exists(),
        "version": current.as_ref().and_then(|c| c.get("version")).cloned().unwrap_or(Value::Null),
        "builtAt": current.as_ref().and_then(|c| c.get("builtAt")).cloned().unwrap_or(Value::Null),
        "checkedAt": current.as_ref().and_then(|c| c.get("checkedAt")).cloned().unwrap_or(Value::Null),
        "pinned": current.as_ref().map_or(false, |c| c.get("pinnedFrom").is_some()),
        "canGoBack": can_go_back,
        "saved": list.len(),
    }))
}

fn feed_dir() -> PathBuf {
    crate::resolve_path(FEED_DIR)
}

/// Ok(true) when a new copy was saved, Ok(false) when the saved copy is already the newest.
pub(crate) async fn refresh_data_feed(client: &reqwest::Client) -> Result<bool, String> {
    refresh_into(client, &feed_dir(), FEED_BASE).await
}

async fn refresh_into(client: &reqwest::Client, dir: &Path, base: &str) -> Result<bool, String> {
    let resp = client.get(format!("{base}/latest.json")).send().await.map_err(|e| format!("note: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("note: HTTP {}", resp.status()));
    }
    let note = parse_note(&resp.bytes().await.map_err(|e| format!("note: {e}"))?)?;
    let current = read_json(&dir.join("current.json"));
    if !needs_download(current.as_ref(), &note, dir.join("live.json").exists()) {
        if let Some(mut rec) = current {
            rec["checkedAt"] = json!(chrono::Utc::now().to_rfc3339());
            crate::write_json_atomic(&dir.join("current.json"), &rec)?;
        }
        return Ok(false);
    }
    let file = client.get(format!("{base}/updater-unsorted.json")).send().await.map_err(|e| format!("file: {e}"))?;
    if !file.status().is_success() {
        return Err(format!("file: HTTP {}", file.status()));
    }
    let bytes = file.bytes().await.map_err(|e| format!("file: {e}"))?;
    validate_file(&note, &bytes)?;
    install(dir, &note, &bytes)?;
    crate::logger::log_message(&format!("Prepared data file saved: version {} ({} unsorted items)", note.version, note.total));
    Ok(true)
}

/// Checks the published note again while the app is open (launch already does it), so a new notice
/// or data version arrives without a restart.
#[tauri::command]
pub(crate) async fn data_feed_refresh() -> Result<bool, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(60))
        .user_agent("KiedasOrbiter/1.3.3")
        .build()
        .map_err(|e| e.to_string())?;
    refresh_data_feed(&client).await
}

/// The delivered file for the Unsorted tab, or nothing when none was delivered (the packed copy is used then).
#[tauri::command]
pub(crate) fn read_data_feed() -> Option<Value> {
    read_json(&feed_dir().join("live.json"))
}

#[tauri::command]
pub(crate) fn data_feed_status() -> Result<Value, String> {
    status(&feed_dir())
}

#[tauri::command]
pub(crate) fn data_feed_go_back() -> Result<Value, String> {
    go_back(&feed_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file_text(total: u64) -> Vec<u8> {
        serde_json::to_vec(&json!({ "total": total, "groups": [] })).unwrap()
    }
    fn note(version: &str, total: u64) -> Note {
        Note { version: version.to_string(), bytes: file_text(total).len() as u64, total, built_at: "t".to_string() }
    }
    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("data-feed-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn note_is_read_and_bad_notes_refused() {
        let n = parse_note(br#"{"version":"abc123","bytes":10,"total":2,"builtAt":"t"}"#).unwrap();
        assert_eq!((n.version.as_str(), n.bytes, n.total), ("abc123", 10, 2));
        assert!(parse_note(br#"{"version":"../x","bytes":10,"total":2}"#).is_err(), "version is used in a file name");
        assert!(parse_note(br#"{"bytes":10,"total":2}"#).is_err());
        assert!(parse_note(b"<html>").is_err());
    }

    #[test]
    fn download_must_match_the_note() {
        let n = note("v1", 3);
        assert!(validate_file(&n, &file_text(3)).is_ok());
        assert!(validate_file(&n, &file_text(4)).is_err(), "size differs");
        let mut wrong_total = n.clone();
        wrong_total.total = 9;
        assert!(validate_file(&wrong_total, &file_text(3)).is_err(), "count differs");
        let junk = vec![b'x'; n.bytes as usize];
        assert!(validate_file(&n, &junk).is_err(), "not readable");
    }

    #[test]
    fn install_keeps_seven_and_go_back_steps_one_copy_and_waits_for_newer() {
        let d = tmp("flow");
        for i in 1..=9 {
            let v = format!("v{i}");
            install(&d, &note(&v, i), &file_text(i)).unwrap();
        }
        let list = history_list(&d);
        assert_eq!(list.len(), KEEP);
        assert!(!d.join("history/v1.json").exists() && !d.join("history/v2.json").exists(), "oldest copies removed");
        assert!(d.join("history/v9.json").exists());
        assert_eq!(read_json(&d.join("live.json")).unwrap()["total"], 9);

        let s = go_back(&d).unwrap();
        assert_eq!(s["version"], "v8");
        assert_eq!(s["pinned"], true);
        assert_eq!(read_json(&d.join("live.json")).unwrap()["total"], 8);
        let cur = read_json(&d.join("current.json"));
        assert!(!needs_download(cur.as_ref(), &note("v9", 9), true), "the version we went back from is not fetched again");
        assert!(needs_download(cur.as_ref(), &note("v10", 10), true), "a newer version is fetched");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn go_back_with_nothing_earlier_is_refused_and_changes_nothing() {
        let d = tmp("first");
        assert!(go_back(&d).is_err(), "nothing delivered");
        install(&d, &note("v1", 1), &file_text(1)).unwrap();
        assert!(go_back(&d).is_err());
        assert_eq!(status(&d).unwrap()["canGoBack"], false);
        assert_eq!(read_json(&d.join("live.json")).unwrap()["total"], 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn unchanged_version_is_not_downloaded_again() {
        let d = tmp("same");
        install(&d, &note("v1", 1), &file_text(1)).unwrap();
        let cur = read_json(&d.join("current.json"));
        assert!(!needs_download(cur.as_ref(), &note("v1", 1), true));
        assert!(needs_download(cur.as_ref(), &note("v1", 1), false), "live file went missing");
        assert!(needs_download(None, &note("v1", 1), false));
        let _ = std::fs::remove_dir_all(&d);
    }
}
