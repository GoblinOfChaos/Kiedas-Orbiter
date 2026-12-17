use std::path::Path;
use std::time::Duration;

use reqwest::Client;
use serde_json::Value;

const DE_BASE: &str = "https://content.warframe.com/PublicExport";
const DE_LOCALES: &[&str] = &[
    "de", "es", "fr", "it", "ja", "ko", "pl", "pt", "ru", "tc", "th", "tr", "uk", "zh",
];

pub const DE_LOCALE_CATEGORIES: &[&str] = &[
    "ExportWarframes",
    "ExportWeapons",
    "ExportUpgrades",
    "ExportCustoms",
    "ExportFlavour",
    "ExportResources",
    "ExportRelicArcane",
    "ExportGear",
    "ExportRegions",
    "ExportSentinels",
    "ExportKeys",
    "ExportDrones",
    "ExportFusionBundles",
    "ExportSortieRewards",
];

pub(crate) const DE_ENGLISH_EXTRA_CATEGORIES: &[&str] = &[
    "ExportDrones",
    "ExportFusionBundles",
    "ExportSortieRewards",
];

fn categories_for_locale(locale: &str) -> Result<&'static [&'static str], String> {
    if locale == "en" {
        Ok(DE_ENGLISH_EXTRA_CATEGORIES)
    } else if DE_LOCALES.contains(&locale) {
        Ok(DE_LOCALE_CATEGORIES)
    } else {
        Err(format!("unsupported DE locale {}", locale))
    }
}

fn count_records(value: &Value, category: &str) -> usize {
    if let Some(records) = value.as_array() {
        return records.len();
    }
    let Some(object) = value.as_object() else {
        return 0;
    };
    if let Some(records) = object.get(category).and_then(Value::as_array) {
        return records.len();
    }
    object
        .values()
        .filter_map(Value::as_array)
        .map(Vec::len)
        .sum()
}

fn index_target(category: &str, locale: &str, index: &str) -> Result<String, String> {
    let target = format!("{}_{}.json", category, locale);
    index
        .lines()
        .map(str::trim)
        .find(|line| line.starts_with(&target))
        .map(|line| line.replace('!', "%21"))
        .ok_or_else(|| format!("{} missing from DE manifest index", target))
}

async fn fetch_json(client: &Client, url: &str) -> Result<Value, String> {
    let response = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "DE locale returned HTTP {} for {}",
            response.status(),
            url
        ));
    }
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|e| format!("invalid JSON from {}: {}", url, e))
}

async fn refresh_category(
    client: &Client,
    de_dir: &Path,
    category: &str,
    locale: &str,
    index_text: &str,
    force: bool,
) -> Result<bool, String> {
    let destination = de_dir.join(format!("{}_{}.json", category, locale));
    if !force && destination.exists() && crate::file_age_secs(&destination) <= 86_400 {
        return Ok(false);
    }
    let manifest_line = index_target(category, locale, index_text)?;
    tokio::time::sleep(Duration::from_secs(1)).await;
    let url = format!("{}/Manifest/{}", DE_BASE, manifest_line);
    let value = fetch_json(client, &url).await?;
    let count = count_records(&value, category);
    if count < 1 {
        return Err(format!("{} has no records", category));
    }
    if let Ok(previous_bytes) = std::fs::read(&destination) {
        if let Ok(previous) = serde_json::from_slice::<Value>(&previous_bytes) {
            let previous_count = count_records(&previous, category);
            if previous_count > 0 && count * 100 < previous_count * 80 {
                return Err(format!(
                    "{} count collapsed from {} to {}",
                    category, previous_count, count
                ));
            }
        }
    }
    crate::write_export_json_atomic(&destination, &value)?;
    Ok(true)
}

/// Refreshes literal DE PublicExport localization tables. A failed category
/// never removes its previous good file or stops the remaining categories;
/// callers treat all failures as non-fatal.
pub async fn refresh_de_locale(
    client: &Client,
    export_dir: &Path,
    locale: &str,
    force: bool,
) -> Result<u32, String> {
    let categories = categories_for_locale(locale)?;
    let de_dir = export_dir.join("de");
    let needs_index = force
        || categories.iter().any(|category| {
            let path = de_dir.join(format!("{}_{}.json", category, locale));
            !path.exists() || crate::file_age_secs(&path) > 86_400
        });
    if !needs_index {
        return Ok(0);
    }

    tokio::time::sleep(Duration::from_secs(1)).await;
    let index_url = format!("{}/index_{}.txt.lzma", DE_BASE, locale);
    let index_response = client
        .get(&index_url)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !index_response.status().is_success() {
        return Err(format!(
            "DE locale index returned HTTP {}",
            index_response.status()
        ));
    }
    let (index_status, index_content_type) = crate::response_meta(&index_response);
    let index_bytes = index_response.bytes().await.map_err(|e| e.to_string())?;
    let index_text = crate::decompress_index_logged("DE locale index", index_status, index_content_type.as_deref(), &index_bytes)?;
    let mut updated = 0u32;
    let mut failures = Vec::new();
    for category in categories {
        match refresh_category(client, &de_dir, category, locale, &index_text, force).await {
            Ok(true) => updated += 1,
            Ok(false) => {}
            Err(e) => failures.push(format!("{}_{}: {}", category, locale, e)),
        }
    }
    if failures.is_empty() {
        Ok(updated)
    } else {
        Err(failures.join("; "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn english_refresh_selects_only_the_three_extra_files() {
        assert_eq!(categories_for_locale("en").unwrap(), &[
            "ExportDrones", "ExportFusionBundles", "ExportSortieRewards"
        ]);
    }

    #[test]
    fn other_locales_keep_their_existing_categories() {
        for locale in DE_LOCALES {
            assert_eq!(categories_for_locale(locale).unwrap(), DE_LOCALE_CATEGORIES);
        }
        assert!(categories_for_locale("invalid").is_err());
    }
}
