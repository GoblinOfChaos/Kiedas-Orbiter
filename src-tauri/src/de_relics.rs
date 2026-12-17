use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::time::Duration;

const INDEX_URL: &str = "https://origin.warframe.com/PublicExport/index_en.txt.lzma";
const MANIFEST_BASE: &str = "https://content.warframe.com/PublicExport/Manifest";

#[derive(Debug, Default)]
pub struct MergeSummary { pub relics_added: usize, pub arcanes_added: usize, pub relics_mirror_only: usize, pub arcanes_mirror_only: usize, pub changed: usize }

fn records(value: &Value) -> BTreeMap<String, Map<String, Value>> {
    let source = value.get("ExportRelicArcane").unwrap_or(value);
    if let Some(array) = source.as_array() { return array.iter().filter_map(|r| { let key = r.get("uniqueName")?.as_str()?.to_owned(); Some((key, r.as_object()?.clone())) }).collect(); }
    source.as_object().map(|o| o.iter().filter_map(|(key, r)| Some((r.get("uniqueName").and_then(Value::as_str).unwrap_or(key).to_owned(), r.as_object()?.clone()))).collect()).unwrap_or_default()
}

fn split(value: &Value) -> (BTreeMap<String, Map<String, Value>>, BTreeMap<String, Map<String, Value>>) {
    let mut relics = BTreeMap::new(); let mut arcanes = BTreeMap::new();
    for (key, record) in records(value) { if key.contains("/CosmeticEnhancers/") { arcanes.insert(key, record); } else { relics.insert(key, record); } }
    (relics, arcanes)
}

fn ordered(record: Map<String, Value>) -> Map<String, Value> { record.into_iter().collect::<BTreeMap<_, _>>().into_iter().collect() }

fn merge_map(mirror: &BTreeMap<String, Map<String, Value>>, de: &BTreeMap<String, Map<String, Value>>, added: &mut usize, mirror_only: &mut usize, changed: &mut usize) -> Value {
    let keys = mirror.keys().chain(de.keys()).cloned().collect::<BTreeSet<_>>(); let mut output = Map::new();
    for key in keys {
        match (mirror.get(&key), de.get(&key)) {
            (None, Some(record)) => { output.insert(key, Value::Object(ordered(record.clone()))); *added += 1; }
            (Some(record), None) => { output.insert(key, Value::Object(ordered(record.clone()))); *mirror_only += 1; }
            (Some(mirror_record), Some(de_record)) => { let mut result = mirror_record.clone(); let mut did_change = false; for (field, value) in de_record { if field == "uniqueName" { continue; } if result.get(field) != Some(value) { did_change = true; } result.insert(field.clone(), value.clone()); } if did_change { *changed += 1; } output.insert(key, Value::Object(ordered(result))); }
            _ => unreachable!(),
        }
    }
    Value::Object(output)
}

fn merge(mirror_relics: &Value, mirror_arcanes: &Value, de: &Value) -> (Value, Value, MergeSummary) {
    let (de_relics, de_arcanes) = split(de); let to_map = |v: &Value| -> BTreeMap<String, Map<String, Value>> { v.as_object().map(|o| o.iter().filter_map(|(k, r)| r.as_object().map(|m| (k.clone(), m.clone()))).collect()).unwrap_or_default() }; let mirror_relics = to_map(mirror_relics); let mirror_arcanes = to_map(mirror_arcanes); let mut summary = MergeSummary::default();
    let relics = merge_map(&mirror_relics, &de_relics, &mut summary.relics_added, &mut summary.relics_mirror_only, &mut summary.changed);
    let arcanes = merge_map(&mirror_arcanes, &de_arcanes, &mut summary.arcanes_added, &mut summary.arcanes_mirror_only, &mut summary.changed);
    (relics, arcanes, summary)
}

/// An official copy must hold at least this many records to be trusted.
const MIN_OFFICIAL_RECORDS: usize = 100;

/// Sanity check shared by the download path and the saved-copy path: the
/// official data needs at least `min_total` records, and at least 80% of the
/// relics and of the arcanes that the basic copy already holds.
fn validate_official(official: &Value, mirror_relics: &Value, mirror_arcanes: &Value, min_total: usize) -> Result<(), String> {
    let total = records(official).len(); let (relics, arcanes) = split(official);
    if total < min_total || relics.len() * 100 < mirror_relics.as_object().map(|x| x.len()).unwrap_or(0) * 80 || arcanes.len() * 100 < mirror_arcanes.as_object().map(|x| x.len()).unwrap_or(0) * 80 { return Err(format!("DE relic/arcane validation failed: total {}, relics {}, arcanes {}", total, relics.len(), arcanes.len())); }
    Ok(())
}

/// Sanity check, then merge. Nothing is modified; the caller decides what to write.
fn merged_from_official(mirror_relics: &Value, mirror_arcanes: &Value, official: &Value, min_total: usize) -> Result<(Value, Value, MergeSummary), String> {
    validate_official(official, mirror_relics, mirror_arcanes, min_total)?;
    Ok(merge(mirror_relics, mirror_arcanes, official))
}

/// Used when the DE download fails: re-apply the official copy saved by an
/// earlier successful refresh on top of the current basic ExportRelics.json /
/// ExportArcanes.json. If the saved copy is missing, unreadable or fails the
/// sanity check, an error is returned and the basic files are left untouched.
pub fn merge_from_saved_copy(export_dir: &Path) -> Result<MergeSummary, String> { merge_from_saved_copy_with(export_dir, MIN_OFFICIAL_RECORDS) }

fn merge_from_saved_copy_with(export_dir: &Path, min_total: usize) -> Result<MergeSummary, String> {
    let mirror_relic_path = export_dir.join("ExportRelics.json"); let mirror_arcane_path = export_dir.join("ExportArcanes.json");
    let saved_path = export_dir.join("de/ExportRelicArcane_en.json");
    if !saved_path.exists() { return Err("no saved official copy (de/ExportRelicArcane_en.json) exists".into()); }
    let saved: Value = serde_json::from_slice(&std::fs::read(&saved_path).map_err(|e| format!("saved official copy unreadable: {}", e))?).map_err(|e| format!("saved official copy not valid JSON: {}", e))?;
    let mirror_relics: Value = serde_json::from_slice(&std::fs::read(&mirror_relic_path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mirror_arcanes: Value = serde_json::from_slice(&std::fs::read(&mirror_arcane_path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let (relics, arcanes, summary) = merged_from_official(&mirror_relics, &mirror_arcanes, &saved, min_total).map_err(|e| format!("saved official copy rejected: {}", e))?;
    // Only rewrite when something actually changed, so the basic files keep their
    // own age and are still re-downloaded on schedule.
    if summary.relics_added + summary.arcanes_added + summary.changed > 0 { crate::write_export_json_atomic(&mirror_relic_path, &relics)?; crate::write_export_json_atomic(&mirror_arcane_path, &arcanes)?; }
    Ok(summary)
}

pub async fn refresh_de_relics(client: &reqwest::Client, export_dir: &Path) -> Result<MergeSummary, String> {
    let mirror_relic_path = export_dir.join("ExportRelics.json"); let mirror_arcane_path = export_dir.join("ExportArcanes.json");
    let mirror_relics: Value = serde_json::from_slice(&std::fs::read(&mirror_relic_path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mirror_arcanes: Value = serde_json::from_slice(&std::fs::read(&mirror_arcane_path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let cache_path = export_dir.join("de/ExportRelicArcane_en.json");
    let de = {
        let index = client.get(INDEX_URL).header("User-Agent", "KiedasOrbiter/1.3.3").send().await.map_err(|e| e.to_string())?; if !index.status().is_success() { return Err(format!("DE relic index HTTP {}", index.status())); }
        let text = crate::read_index_text(index, "DE relic index").await?;
        let line = text.lines().map(str::trim).find(|line| line.starts_with("ExportRelicArcane_en.json!")).ok_or("ExportRelicArcane_en.json missing from DE index")?.to_owned();
        tokio::time::sleep(Duration::from_secs(1)).await;
        let response = client.get(format!("{}/{}", MANIFEST_BASE, line.replace('!', "%21"))).send().await.map_err(|e| e.to_string())?; if !response.status().is_success() { return Err(format!("DE relic/arcane HTTP {}", response.status())); }
        let bytes = response.bytes().await.map_err(|e| e.to_string())?; let value: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?; validate_official(&value, &mirror_relics, &mirror_arcanes, MIN_OFFICIAL_RECORDS)?; crate::write_export_json_atomic(&cache_path, &value)?; value
    };
    let (relics, arcanes, summary) = merge(&mirror_relics, &mirror_arcanes, &de); crate::write_export_json_atomic(&mirror_relic_path, &relics)?; crate::write_export_json_atomic(&mirror_arcane_path, &arcanes)?; Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn basic_relics() -> Value {
        json!({
            "/Lotus/Types/Game/Projectiles/Lith/LithA": { "name": "Lith A1 Relic", "era": "Lith", "relicRewards": [{ "rewardName": "Old Part", "rarity": "COMMON" }] },
            "/Lotus/Types/Game/Projectiles/Meso/MesoA": { "name": "Meso A1 Relic", "era": "Meso", "relicRewards": [] }
        })
    }
    fn basic_arcanes() -> Value { json!({ "/Lotus/Upgrades/CosmeticEnhancers/Zariman/ArcaneOne": { "name": "Arcane One", "rarity": "COMMON" } }) }
    fn official_with_citrine() -> Value {
        json!({ "ExportRelicArcane": [
            { "uniqueName": "/Lotus/Types/Game/Projectiles/Lith/LithA", "category": "relic", "era": "Lith" },
            { "uniqueName": "/Lotus/Types/Game/Projectiles/Meso/MesoA", "category": "relic", "era": "Meso" },
            { "uniqueName": "/Lotus/Types/Game/Projectiles/Citrine/CitrinePrimeA", "name": "Meso C11 Relic", "category": "relic", "era": "Meso",
              "relicRewards": [{ "rewardName": "Citrine Prime Part", "rarity": "RARE", "tier": 3 }] },
            { "uniqueName": "/Lotus/Upgrades/CosmeticEnhancers/Zariman/ArcaneOne", "rarity": "COMMON" }
        ] })
    }
    fn temp_export_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("kiedas_de_relics_saved_{}_{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(dir.join("de")).unwrap(); dir
    }

    #[test]
    fn official_fields_replace_matching_fields_and_keep_mirror_extras() {
        let relic_key = "/Lotus/Types/Game/Projectiles/Lith/LithA";
        let arcane_key = "/Lotus/Upgrades/CosmeticEnhancers/Zariman/ArcaneOne";
        let official = json!({ "ExportRelicArcane": [
            { "uniqueName": relic_key, "name": "Official relic", "description": "Official description", "relicRewards": [{"rewardName": "Part"}] },
            { "uniqueName": arcane_key, "name": "Official arcane", "levelStats": [{"stats": ["Official"]}], "newField": 7 }
        ] });
        let (relics, arcanes, summary) = merge(&basic_relics(), &basic_arcanes(), &official);
        assert_eq!(relics[relic_key]["name"], "Official relic");
        assert_eq!(relics[relic_key]["relicRewards"][0]["rewardName"], "Part");
        assert_eq!(relics[relic_key]["era"], "Lith");
        assert!(relics[relic_key].get("uniqueName").is_none());
        assert_eq!(arcanes[arcane_key]["name"], "Official arcane");
        assert_eq!(arcanes[arcane_key]["levelStats"][0]["stats"][0], "Official");
        assert_eq!(arcanes[arcane_key]["rarity"], "COMMON");
        assert_eq!(arcanes[arcane_key]["newField"], 7);
        assert_eq!(summary.changed, 2);
        assert_eq!(summary.relics_mirror_only, 1);
    }

    #[test]
    fn de_relics_saved_merge_adds_citrine_relic_with_its_rewards() {
        let (relics, arcanes, summary) = merged_from_official(&basic_relics(), &basic_arcanes(), &official_with_citrine(), 2).unwrap();
        let citrine = relics.get("/Lotus/Types/Game/Projectiles/Citrine/CitrinePrimeA").expect("Citrine relic should be added");
        assert_eq!(citrine.get("name").and_then(Value::as_str), Some("Meso C11 Relic"));
        let rewards = citrine.get("relicRewards").and_then(Value::as_array).expect("rewards kept");
        assert_eq!(rewards.len(), 1);
        assert_eq!(rewards[0].get("rewardName").and_then(Value::as_str), Some("Citrine Prime Part"));
        assert_eq!(summary.relics_added, 1);
        assert_eq!(summary.arcanes_added, 0);
        assert_eq!(relics.as_object().unwrap().len(), 3);
        assert_eq!(arcanes.as_object().unwrap().len(), 1);
    }

    #[test]
    fn de_relics_saved_merge_keeps_existing_relic_rewards() {
        let (relics, _, _) = merged_from_official(&basic_relics(), &basic_arcanes(), &official_with_citrine(), 2).unwrap();
        let lith = relics.get("/Lotus/Types/Game/Projectiles/Lith/LithA").unwrap();
        assert_eq!(lith.get("relicRewards").and_then(Value::as_array).map(|a| a.len()), Some(1));
    }

    #[test]
    fn de_relics_saved_copy_with_too_few_records_is_rejected_and_basic_data_unchanged() {
        let relics_before = basic_relics(); let arcanes_before = basic_arcanes();
        let tiny = json!({ "ExportRelicArcane": [{ "uniqueName": "/Lotus/Types/Game/Projectiles/Citrine/CitrinePrimeA", "category": "relic" }] });
        let result = merged_from_official(&relics_before, &arcanes_before, &tiny, 2);
        assert!(result.is_err());
        assert_eq!(relics_before, basic_relics());
        assert_eq!(arcanes_before, basic_arcanes());
    }

    #[test]
    fn de_relics_saved_copy_below_80_percent_of_basic_is_rejected() {
        let tiny = json!({ "ExportRelicArcane": [{ "uniqueName": "/Lotus/Types/Game/Projectiles/Citrine/CitrinePrimeA", "category": "relic" }] });
        assert!(validate_official(&tiny, &basic_relics(), &basic_arcanes(), 1).is_err());
        assert!(validate_official(&official_with_citrine(), &basic_relics(), &basic_arcanes(), 1).is_ok());
    }

    #[test]
    fn de_relics_saved_file_is_merged_into_basic_files_on_disk() {
        let dir = temp_export_dir("merge");
        std::fs::write(dir.join("ExportRelics.json"), serde_json::to_vec(&basic_relics()).unwrap()).unwrap();
        std::fs::write(dir.join("ExportArcanes.json"), serde_json::to_vec(&basic_arcanes()).unwrap()).unwrap();
        std::fs::write(dir.join("de/ExportRelicArcane_en.json"), serde_json::to_vec(&official_with_citrine()).unwrap()).unwrap();
        let summary = merge_from_saved_copy_with(&dir, 2).unwrap();
        assert_eq!(summary.relics_added, 1);
        let written: Value = serde_json::from_slice(&std::fs::read(dir.join("ExportRelics.json")).unwrap()).unwrap();
        assert!(written.get("/Lotus/Types/Game/Projectiles/Citrine/CitrinePrimeA").is_some());
        // A second run finds nothing new.
        assert_eq!(merge_from_saved_copy_with(&dir, 2).unwrap().relics_added, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn de_relics_saved_file_failing_sanity_check_leaves_basic_files_untouched() {
        let dir = temp_export_dir("reject");
        let relics_bytes = serde_json::to_vec(&basic_relics()).unwrap(); let arcanes_bytes = serde_json::to_vec(&basic_arcanes()).unwrap();
        std::fs::write(dir.join("ExportRelics.json"), &relics_bytes).unwrap();
        std::fs::write(dir.join("ExportArcanes.json"), &arcanes_bytes).unwrap();
        let tiny = json!({ "ExportRelicArcane": [{ "uniqueName": "/Lotus/Types/Game/Projectiles/Citrine/CitrinePrimeA", "category": "relic" }] });
        std::fs::write(dir.join("de/ExportRelicArcane_en.json"), serde_json::to_vec(&tiny).unwrap()).unwrap();
        assert!(merge_from_saved_copy_with(&dir, 2).is_err());
        assert_eq!(std::fs::read(dir.join("ExportRelics.json")).unwrap(), relics_bytes);
        assert_eq!(std::fs::read(dir.join("ExportArcanes.json")).unwrap(), arcanes_bytes);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn de_relics_saved_copy_missing_reports_clear_reason_and_changes_nothing() {
        let dir = temp_export_dir("missing");
        let relics_bytes = serde_json::to_vec(&basic_relics()).unwrap();
        std::fs::write(dir.join("ExportRelics.json"), &relics_bytes).unwrap();
        std::fs::write(dir.join("ExportArcanes.json"), serde_json::to_vec(&basic_arcanes()).unwrap()).unwrap();
        let err = merge_from_saved_copy_with(&dir, 2).unwrap_err();
        assert!(err.contains("no saved official copy"), "{}", err);
        assert_eq!(std::fs::read(dir.join("ExportRelics.json")).unwrap(), relics_bytes);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
