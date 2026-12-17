//! Keeps the community (WFCD) items list fresh without a new app version.
//! The packed copy (data/assets/wfcd/wfcd-combined.json, made by
//! scripts/sync-wfcd.js at build time) only changes on a rebuild; it was 55
//! releases behind on 2026-12-16. Every reader of that file looks in the data
//! folder before the packed copy, so writing a fresh copy at the same path
//! there is enough for all of them. A new copy is downloaded only when WFCD
//! publishes a new release; a failed or shrunken download keeps the old copy.
//! Fan data rule (AGENTS.md rule 4): checker and gap-filler only.
use serde_json::{json, Map, Value};
use std::path::Path;

pub(crate) const WFCD_LIVE_FILE: &str = "data/assets/wfcd/wfcd-combined.json";
pub(crate) const WFCD_LIVE_PROVENANCE: &str = "data/assets/wfcd/wfcd-combined.provenance.json";
const LATEST_RELEASE_URL: &str = "https://github.com/WFCD/warframe-items/releases/latest";
const RAW_BASE: &str = "https://raw.githubusercontent.com/WFCD/warframe-items";

/// Same list and order as scripts/sync-wfcd.js.
pub(crate) const WFCD_ITEM_FILES: &[&str] = &[
    "Warframes", "Primary", "Secondary", "Melee", "Arch-Gun", "Arch-Melee", "Archwing",
    "Railjack", "SentinelWeapons", "Sentinels", "Pets", "Mods", "Arcanes", "Resources",
    "Relics", "Gear", "Misc", "Skins", "Sigils", "Glyphs", "Fish",
];

/// "https://github.com/WFCD/warframe-items/releases/tag/v1.1276.62" -> "v1.1276.62".
pub(crate) fn tag_from_location(location: &str) -> Option<String> {
    let last = location.trim().trim_end_matches('/').rsplit('/').next()?;
    (last.starts_with('v') && last.len() > 1 && location.contains("/releases/tag/")).then(|| last.to_string())
}

/// Download again when there is no saved record, the release changed, or the
/// file on disk is not the one the record describes (for example the packed
/// copy was put back over it).
pub(crate) fn needs_download(saved: Option<&Value>, latest_tag: &str, file_len: Option<u64>) -> bool {
    let Some(saved) = saved else { return true };
    let same_release = saved.get("release").and_then(Value::as_str) == Some(latest_tag);
    let same_file = file_len.is_some() && saved.get("bytes").and_then(Value::as_u64) == file_len;
    !(same_release && same_file)
}

/// Joins the downloaded files into the same shape sync-wfcd.js makes. Every
/// file must be a list; returns the joined object and the total entry count.
pub(crate) fn combine_files(files: &[(&str, &[u8])]) -> Result<(Value, usize), String> {
    let mut combined = Map::new();
    let mut total = 0usize;
    for (key, bytes) in files {
        let value: Value = serde_json::from_slice(bytes).map_err(|e| format!("{key}: not readable ({e})"))?;
        let count = value.as_array().ok_or_else(|| format!("{key}: not a list"))?.len();
        total += count;
        combined.insert((*key).to_string(), value);
    }
    Ok((Value::Object(combined), total))
}

/// A new copy with less than half the entries of the saved one is treated as
/// a bad download.
pub(crate) fn shrank_too_much(previous_total: Option<u64>, new_total: usize) -> bool {
    previous_total.map(|prev| (new_total as u64) < prev / 2).unwrap_or(false)
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

async fn latest_release_tag() -> Result<String, String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .user_agent("KiedasOrbiter/1.3.3")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(LATEST_RELEASE_URL).send().await.map_err(|e| e.to_string())?;
    let location = resp.headers().get("location").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    tag_from_location(&location).ok_or_else(|| format!("no release number in answer (HTTP {}, location '{}')", resp.status(), location))
}

/// Returns Ok(true) when a new copy was saved, Ok(false) when the saved copy
/// is already the newest release. Every successful check records checkedAt,
/// which the in-app age alarm reads.
pub(crate) async fn refresh_wfcd_live(client: &reqwest::Client) -> Result<bool, String> {
    refresh_into(client, &crate::resolve_path(WFCD_LIVE_FILE), &crate::resolve_path(WFCD_LIVE_PROVENANCE), None).await
}

async fn refresh_into(client: &reqwest::Client, file: &Path, provenance_path: &Path, tag_override: Option<String>) -> Result<bool, String> {
    let tag = match tag_override { Some(t) => t, None => latest_release_tag().await? };
    let saved = read_json(provenance_path);
    let file_len = std::fs::metadata(file).ok().map(|m| m.len());
    let now = chrono::Utc::now().to_rfc3339();
    if !needs_download(saved.as_ref(), &tag, file_len) {
        let mut record = saved.unwrap_or_else(|| json!({}));
        record["checkedAt"] = json!(now);
        crate::write_json_atomic(provenance_path, &record)?;
        return Ok(false);
    }
    let mut downloaded: Vec<(&str, Vec<u8>)> = Vec::new();
    for key in WFCD_ITEM_FILES {
        let url = format!("{RAW_BASE}/{tag}/data/json/{key}.json");
        let resp = client.get(&url).send().await.map_err(|e| format!("{key}: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("{key}: HTTP {}", resp.status()));
        }
        downloaded.push((key, resp.bytes().await.map_err(|e| format!("{key}: {e}"))?.to_vec()));
    }
    let parts: Vec<(&str, &[u8])> = downloaded.iter().map(|(k, b)| (*k, b.as_slice())).collect();
    let (combined, total) = combine_files(&parts)?;
    let previous_total = saved.as_ref().and_then(|s| s.get("entries")).and_then(Value::as_u64);
    if shrank_too_much(previous_total, total) {
        return Err(format!("new copy has {total} entries, saved copy has {}; kept the saved copy", previous_total.unwrap_or(0)));
    }
    let bytes = serde_json::to_vec(&combined).map_err(|e| e.to_string())?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    crate::write_bytes_atomic(file, &bytes).map_err(|e| e.to_string())?;
    let record = json!({
        "source": format!("{RAW_BASE}/{tag}"),
        "release": tag,
        "fetchedAt": now,
        "checkedAt": now,
        "entries": total,
        "bytes": bytes.len(),
        "authority": "community (WFCD) items list; checker and gap-filler only",
    });
    crate::write_json_atomic(provenance_path, &record)?;
    crate::logger::log_message(&format!("WFCD items list saved: release {} ({} entries)", record["release"], total));
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_number_is_read_from_the_redirect() {
        assert_eq!(tag_from_location("https://github.com/WFCD/warframe-items/releases/tag/v1.1276.62").as_deref(), Some("v1.1276.62"));
        assert_eq!(tag_from_location("https://github.com/WFCD/warframe-items/releases"), None);
        assert_eq!(tag_from_location(""), None);
    }

    #[test]
    fn downloads_only_when_release_or_file_changed() {
        let saved = json!({"release": "v1.1276.62", "bytes": 100});
        assert!(!needs_download(Some(&saved), "v1.1276.62", Some(100)));
        assert!(needs_download(Some(&saved), "v1.1276.63", Some(100)));
        assert!(needs_download(Some(&saved), "v1.1276.62", Some(66_567_881)), "packed copy put back over the fresh one");
        assert!(needs_download(Some(&saved), "v1.1276.62", None));
        assert!(needs_download(None, "v1.1276.62", Some(100)));
    }

    #[test]
    fn files_are_joined_and_bad_ones_refused() {
        let (combined, total) = combine_files(&[("Mods", br#"[{"name":"a"},{"name":"b"}]"#), ("Fish", b"[]")]).unwrap();
        assert_eq!(total, 2);
        assert_eq!(combined["Mods"].as_array().unwrap().len(), 2);
        assert!(combined["Fish"].as_array().unwrap().is_empty());
        assert!(combine_files(&[("Mods", b"<html>")]).is_err());
        assert!(combine_files(&[("Mods", br#"{"a":1}"#)]).is_err());
    }

    #[test]
    fn a_much_smaller_copy_is_refused() {
        assert!(shrank_too_much(Some(20_000), 9_000));
        assert!(!shrank_too_much(Some(20_000), 19_000));
        assert!(!shrank_too_much(None, 10));
    }

    /// Real download into a throwaway folder. Run by hand:
    /// cargo test --features preview wfcd_live::tests::real_download -- --ignored
    #[tokio::test]
    #[ignore]
    async fn real_download() {
        let dir = std::env::temp_dir().join("wfcd-live-test");
        let _ = std::fs::create_dir_all(&dir);
        let (file, prov) = (dir.join("wfcd-combined.json"), dir.join("prov.json"));
        let _ = std::fs::remove_file(&prov);
        let client = reqwest::Client::new();
        let tag = latest_release_tag().await.unwrap();
        assert!(refresh_into(&client, &file, &prov, Some(tag.clone())).await.unwrap(), "first run downloads");
        assert!(!refresh_into(&client, &file, &prov, Some(tag.clone())).await.unwrap(), "second run only checks");
        let record = read_json(&prov).unwrap();
        println!("REAL release={} entries={} bytes={}", record["release"], record["entries"], record["bytes"]);
        let combined = read_json(&file).unwrap();
        assert_eq!(combined.as_object().unwrap().len(), WFCD_ITEM_FILES.len());
    }
}
