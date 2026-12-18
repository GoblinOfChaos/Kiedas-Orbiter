//! Downloading and refreshing the game data files (exports, drop tables, glyphs, vault trader, DE manifest) and the pricer and text-reading model checks, with their tests.
//! Moved out of main.rs (Phase 4).
use super::*;

// --- Export Management ---
//
// JSON exports come from the warframe-public-export-plus mirror on GitHub and
// are cached in data/export/.  They're refreshed every 24 hours.
//
// Supplementary dictionary fields come from oracle.browse.wf (used for item
// name look-ups that aren't covered by the standard export files).
//
// TXT data files (arbitration/Steel Path data) come from browse.wf and are
// cached for 6 hours because they change more often.

pub(crate) const EXPORT_FILES: &[&str] = &[
    "ExportWarframes.json",
    "ExportWeapons.json",
    "ExportSentinels.json",
    "ExportUpgrades.json",
    "ExportAvionics.json",
    "ExportArcanes.json",
    "ExportResources.json",
    "ExportRelics.json",
    "ExportRewards.json",
    "ExportChallenges.json",
    "ExportRegions.json",
    "ExportNightwave.json",
    "ExportSyndicates.json",
    "ExportBoosterPacks.json",
    "ExportBundles.json",
    "ExportRecipes.json",
    "ExportKeys.json",
    "ExportCustoms.json",
    "ExportVendors.json",
    "ExportGear.json",
    "ExportImages.json",
    "ExportTextIcons.json",
    "ExportFlavour.json",
    "ExportCodex.json",
    "dict.json",
    "supp-dict.json",
];

pub(crate) const BASE_URL: &str =
    "https://raw.githubusercontent.com/calamity-inc/warframe-public-export-plus/master";

// TXT files are optional - download failures are non-fatal.
pub(crate) const TXT_FILES: &[(&str, &str)] = &[
    ("arbys.txt",         "https://browse.wf/arbys.txt"),
    ("sp-incursions.txt", "https://browse.wf/sp-incursions.txt"),
];
// DE public manifest files (locale-specific ExportUpgrades/ExportAvionics)
// are fetched from content.warframe.com/PublicExport/Manifest/ via the
// index_{locale}.txt.lzma index which contains filename+contentHash pairs.
// These give us localized levelStats for mod descriptions (the GitHub mirror
// only ships English). ExportAvionics is not in the DE manifest, so it stays
// English-only (see v0.8 MOD_STAT_TRANSLATIONS plan).
pub(crate) const DE_MANIFEST_BASE: &str = "https://content.warframe.com/PublicExport";

/// Fetch the DE manifest index for `locale`, extract the contentHash for
/// `ExportUpgrades_{locale}.json`, and download that file to the export dir.
/// Returns true if the file was successfully written. Failures are non-fatal
/// (falls back to English _fixed.json stat descriptions).
pub(crate) async fn download_locale_upgrades(client: &reqwest::Client, export_dir: &std::path::Path, locale: &str) -> Result<(), String> {
    let index_url = format!("{}/index_{}.txt.lzma", DE_MANIFEST_BASE, locale);
    let index_resp = client.get(&index_url).send().await.map_err(|e| e.to_string())?;
    if !index_resp.status().is_success() {
        return Err(format!("DE manifest index for {} returned HTTP {}", locale, index_resp.status()));
    }
    let (index_status, index_content_type) = response_meta(&index_resp);
    let index_bytes = index_resp.bytes().await.map_err(|e| e.to_string())?;
    let index_text = decompress_index_logged("DE locale upgrades index", index_status, index_content_type.as_deref(), &index_bytes).map_err(|e| format!("LZMA decompress index: {}", e))?;

    // Format: "ExportUpgrades_de.json!00_<contentHash>" per line
    let target_file = format!("ExportUpgrades_{}.json", locale);
    let line = index_text.lines()
        .find(|l| l.starts_with(&target_file))
        .ok_or_else(|| format!("{} not found in manifest index", target_file))?;
    let line = line.trim();

    let dest = export_dir.join(&target_file);
    let file_url = format!("{}/Manifest/{}", DE_MANIFEST_BASE, line.replace('!', "%21"));
    download_file(client, &file_url, &dest).await?;
    Ok(())
}

// Drop data (warframe-drop-data) and Varzia's live rotation are extra JSON
// files from the WFCD-maintained warframestat.us APIs. Refreshed once per day
// like the main exports.
pub(crate) const DROPDATA_FILES: &[(&str, &str)] = &[
    ("DropsAll.json", "https://drops.warframestat.us/data/all.json"),
    ("VaultTrader.json", "https://api.warframestat.us/pc/vaultTrader"),
];
pub(crate) const DE_DROP_TABLE_FILE: &str = "de/DropTables.json";

// Creator/Partner redemption details are a browse.wf community supplement,
// not Digital Extremes Public Export data. Keep this file separate from the
// DE-derived export directory and never merge it over an export record.
pub(crate) const GLYPH_SUPPLEMENT_FILE: &str = "data/assets/data/browse-wf-glyphs.json";
pub(crate) const GLYPH_SUPPLEMENT_PROVENANCE: &str = "data/assets/data/browse-wf-glyphs.provenance.json";
pub(crate) const GLYPH_SUPPLEMENT_URL: &str = "https://browse.wf/supplemental-data/glyphs.json";

/// True if the cached VaultTrader.json's own `expiry` timestamp has already
/// passed - i.e. Varzia's rotation has definitely changed since this file
/// was last downloaded, regardless of the file's age. Missing/unreadable/
/// unparsable data is treated as "not expired" (no forced refresh) so a
/// transient read glitch can never spam the API; the existing 24h TTL still
/// catches those cases on its own schedule.
pub(crate) fn vault_trader_expired(path: &std::path::Path) -> bool {
    let Ok(bytes) = std::fs::read(path) else { return false };
    let Ok(cached) = serde_json::from_slice::<Value>(&bytes) else { return false };
    let Some(expiry) = cached.get("expiry").and_then(|v| v.as_str()) else { return false };
    let Ok(expiry_time) = chrono::DateTime::parse_from_rfc3339(expiry) else { return false };
    chrono::Utc::now() >= expiry_time
}

/// Re-checks VaultTrader.json's own expiry (see `vault_trader_expired`) and
/// redownloads it if Varzia's rotation has changed. Called both once at
/// startup (inside check_exports) and periodically while the app is open
/// (see the frontend's worldstate poll), since a session left running
/// continuously through a rotation changeover would otherwise never notice
/// - check_exports itself only ever runs once per launch.
#[tauri::command]
pub(crate) async fn refresh_vault_trader() -> Result<bool, String> {
    let export_dir = resolve_path("data/export");
    let path = export_dir.join("VaultTrader.json");
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .user_agent("KiedasOrbiter/1.3.3")
        .build()
        .map_err(|e| e.to_string())?;
    let mut updated = false;
    if vault_trader_expired(&path) {
        download_file(&client, "https://api.warframestat.us/pc/vaultTrader", &path)
            .await
            .map_err(|e| e.to_string())?;
        updated = true;
    }
    match refresh_glyph_supplement(&client).await {
        Ok(was_updated) => updated |= was_updated,
        Err(e) => crate::logger::log_message(&format!("Warning: could not refresh glyph supplement: {}", e)),
    }
    Ok(updated)
}

// WFCD's warframe-items data, fetched live from GitHub's master branch
// rather than the bundled npm package. The npm package (last published
// April 2025) is over a year stale despite the GitHub repo actively
// committing through the present - npm publishing has stalled but the
// repo itself hasn't. This is a gap-fill source only: our main data
// (ExportWeapons/ExportCustoms, from warframe-public-export-plus) is
// itself typically about a month behind the live game, so a brand-new
// item can be missing from it for a while. Confirmed concretely, not
// theoretically: as of this writing, Mesa's entire Heirloom cosmetic set
// (7 pieces) is missing from export-plus's ExportCustoms.json but
// present in this live WFCD Skins.json. The frontend cross-checks each
// of these against the corresponding main-source table and only uses an
// entry to fill a genuine gap - never to override or duplicate anything
// that already exists there. Refreshed once a day like the other
// exports; failures here are non-fatal, since losing this source only
// means missing a very recently released item, not breaking anything
// that works today.
pub(crate) const WFCD_GAPFILL_FILES: &[(&str, &str)] = &[
    ("WFCD_Primary.json", "https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Primary.json"),
    ("WFCD_Secondary.json", "https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Secondary.json"),
    ("WFCD_Melee.json", "https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Melee.json"),
    ("WFCD_Skins.json", "https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Skins.json"),
    ("WFCD_Mods.json", "https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Mods.json"),
];

// --- Shared Download Helper ---

/// Download a file from `url` and write it to `dest` atomically.
/// Writes to a `.tmp` sibling first, then renames into place so concurrent
/// readers never see a torn/incomplete write (fixes a cross-window race
/// between `check_exports` writing and `sidebar_load_data` reading).
/// When the destination has a `.json` extension the content is validated
/// as valid JSON before the rename, so network-truncated garbage is never
/// atomically committed.
/// Returns `Ok(true)` on success, or an error string on failure.
pub(crate) async fn download_file(client: &reqwest::Client, url: &str, dest: &std::path::Path) -> Result<bool, String> {
    let result: Result<usize, String> = async {
        let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} for {}", resp.status(), url));
        }
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?;

        let tmp = dest.with_extension("tmp");
        fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;

        // Validate JSON before committing the rename
        if dest.extension().and_then(|e| e.to_str()) == Some("json") {
            serde_json::from_slice::<serde_json::Value>(&bytes)
                .map_err(|e| format!("Invalid JSON in downloaded {}: {}", url, e))?;
        }

        fs::rename(&tmp, dest).map_err(|e| e.to_string())?;
        Ok(bytes.len())
    }.await;

    match result {
        Ok(byte_count) => {
            crate::logger::log_message(&format!("Download succeeded: url={} file={} bytes={}", url, dest.file_name().unwrap_or_default().to_string_lossy(), byte_count));
            Ok(true)
        }
        Err(error) => {
            crate::logger::log_message(&format!("Warning: download failed: url={} error={}", url, error));
            Err(error)
        }
    }
}

/// Refresh the non-DE Creator Glyph redemption supplement without risking the
/// last-known-good copy. The object is validated before an atomic replacement;
/// a large count collapse is treated as a bad response and retained locally.
pub(crate) async fn refresh_glyph_supplement(client: &reqwest::Client) -> Result<bool, String> {
    let path = resolve_path(GLYPH_SUPPLEMENT_FILE);
    if path.exists() && file_age_secs(&path) <= 86_400 {
        return Ok(false);
    }
    let response = client.get(GLYPH_SUPPLEMENT_URL).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {} for {}", response.status(), GLYPH_SUPPLEMENT_URL));
    }
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Invalid JSON in glyph supplement: {}", e))?;
    let object = value.as_object().ok_or("glyph supplement must be a JSON object")?;
    if object.is_empty() || object.len() > 10_000 || object.values().any(|entry| !entry.is_object()) {
        return Err(format!("glyph supplement has invalid entry shape or count {}", object.len()));
    }
    if let Ok(previous_bytes) = fs::read(&path) {
        if let Ok(previous) = serde_json::from_slice::<Value>(&previous_bytes) {
            if let Some(previous_count) = previous.as_object().map(|entries| entries.len()) {
                if object.len() < previous_count / 2 {
                    return Err(format!("glyph supplement count collapsed from {} to {}", previous_count, object.len()));
                }
            }
        }
    }
    write_bytes_atomic(&path, &bytes).map_err(|e| e.to_string())?;
    let provenance = serde_json::json!({
        "source": GLYPH_SUPPLEMENT_URL,
        "fetchedAt": chrono::Utc::now().to_rfc3339(),
        "entryCount": object.len(),
        "bytes": bytes.len(),
        "authority": "community supplement; not Digital Extremes data",
    });
    write_json_atomic(&resolve_path(GLYPH_SUPPLEMENT_PROVENANCE), &provenance)?;
    Ok(true)
}

/// Files whose last good download dates each source for the in-app age alarm
/// (src/lib/sourceAgeWarnings.js). A source's age is its oldest file's age, so
/// one failing file is enough to raise the alarm. The official drop page is
/// dated inside its own copy instead (see dropListWarning.js).
pub(crate) const SOURCE_AGE_FILES: &[(&str, &[&str])] = &[
    ("official-data", &["data/export/de/ExportWarframes_en.json", "data/export/de/ExportWeapons_en.json", "data/export/de/ExportRecipes_en.json"]),
    ("export-plus", &["data/export/ExportWeapons.json", "data/export/ExportWarframes.json"]),
    ("fan-drops", &["data/export/DropsAll.json"]),
    ("fan-items", &["data/export/WFCD_Mods.json", crate::wfcd_live::WFCD_LIVE_PROVENANCE]),
    ("varzia", &["data/export/VaultTrader.json"]),
    ("browse-wf", &["data/export/arbys.txt", "data/export/sp-incursions.txt", GLYPH_SUPPLEMENT_FILE, "data/export/supp-dict.json"]),
];

/// Oldest age in seconds among the files that exist; None when none exist yet.
pub(crate) fn source_age(ages: &[Option<u64>]) -> Option<u64> {
    ages.iter().flatten().copied().max()
}

/// Seconds since each source's last good download, for the age alarm.
#[tauri::command]
pub(crate) fn data_source_ages() -> std::collections::HashMap<String, Option<u64>> {
    SOURCE_AGE_FILES
        .iter()
        .map(|(id, files)| {
            let ages: Vec<Option<u64>> = files
                .iter()
                .map(|f| resolve_path(f))
                .map(|p| p.exists().then(|| file_age_secs(&p)))
                .collect();
            (id.to_string(), source_age(&ages))
        })
        .collect()
}

/// Return the age in seconds of a file on disk, or `u64::MAX` if the metadata
/// can't be read (treats unreadable files as needing a refresh).
pub(crate) fn file_age_secs(path: &std::path::Path) -> u64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .map(|d| d.as_secs())
        .unwrap_or(u64::MAX)
}

pub(crate) fn should_refresh(force: bool, cache_age_secs: Option<u64>, mirror_freshly_downloaded: bool) -> bool {
    force || cache_age_secs.map(|age| age > 86_400).unwrap_or(true) || mirror_freshly_downloaded
}

pub(crate) async fn ensure_de_manifest(client: &reqwest::Client, export_dir: &Path) -> Result<(), String> {
    let index_url = "https://origin.warframe.com/PublicExport/index_en.txt.lzma";
    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    let index = client.get(index_url).send().await.map_err(|e| e.to_string())?;
    if !index.status().is_success() { return Err(format!("DE manifest index HTTP {}", index.status())); }
    let text = read_index_text(index, "DE manifest index").await?;
    let line = text.lines().map(str::trim)
        .find(|line| line.starts_with("ExportManifest.json!"))
        .ok_or("ExportManifest.json missing from DE index")?;
    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    let response = client.get(format!("https://content.warframe.com/PublicExport/Manifest/{}", line.replace('!', "%21"))).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() { return Err(format!("DE manifest HTTP {}", response.status())); }
    let manifest: Value = response.json().await.map_err(|e| e.to_string())?;
    write_export_json_atomic(&export_dir.join("de/ExportManifest.json"), &manifest)
}

#[cfg(test)]
mod export_refresh_tests {
    use super::should_refresh;

    #[test]
    fn source_age_is_the_oldest_existing_file() {
        assert_eq!(crate::source_age(&[Some(10), None, Some(300_000)]), Some(300_000));
        assert_eq!(crate::source_age(&[None, None]), None);
        assert_eq!(crate::SOURCE_AGE_FILES.len(), 6);
    }

    #[test]
    fn force_or_missing_or_old_or_fresh_mirror_refreshes() {
        assert!(should_refresh(true, Some(0), false));
        assert!(should_refresh(false, None, false));
        assert!(should_refresh(false, Some(86_401), false));
        assert!(should_refresh(false, Some(0), true));
        assert!(!should_refresh(false, Some(86_400), false));
    }

    use super::describe_index_bytes;

    #[test]
    fn describe_index_bytes_html_text_shows_text_and_marks_printable() {
        let body = b"<!DOCTYPE html><html><body>Access Denied</body></html>";
        let text = describe_index_bytes(403, Some("text/html; charset=utf-8"), body);
        assert!(text.contains("HTTP 403"), "{}", text);
        assert!(text.contains("text/html"), "{}", text);
        assert!(text.contains("54 bytes"), "{}", text);
        assert!(text.contains("3C 21 44 4F 43 54 59 50 45 20 68 74 6D 6C 3E 3C"), "{}", text);
        assert!(text.contains("printable text: yes"), "{}", text);
        assert!(text.contains("<!DOCTYPE html>"), "{}", text);
    }

    #[test]
    fn describe_index_bytes_never_shows_more_than_80_characters_of_text() {
        let body = vec![b'A'; 500];
        let text = describe_index_bytes(200, None, &body);
        assert!(text.contains("500 bytes"), "{}", text);
        assert!(text.contains("Content-Type none"), "{}", text);
        assert!(text.contains(&"A".repeat(80)), "{}", text);
        assert!(!text.contains(&"A".repeat(81)), "{}", text);
    }

    #[test]
    fn describe_index_bytes_lzma_alone_header_is_not_printable() {
        let body = [0x5Du8, 0x00, 0x00, 0x80, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00, 0x24, 0x1A, 0x99, 0x01];
        let text = describe_index_bytes(200, Some("application/octet-stream"), &body);
        assert!(text.contains("18 bytes"), "{}", text);
        assert!(text.contains("5D 00 00 80 00 FF FF FF FF FF FF FF FF 00 24 1A"), "{}", text);
        assert!(text.contains("printable text: no"), "{}", text);
        assert!(!text.contains("text starts"), "{}", text);
    }

    #[test]
    fn describe_index_bytes_xz_header_is_not_printable() {
        let body = [0xFDu8, 0x37, 0x7A, 0x58, 0x5A, 0x00, 0x00, 0x04];
        let text = describe_index_bytes(200, Some("application/x-xz"), &body);
        assert!(text.contains("8 bytes"), "{}", text);
        assert!(text.contains("FD 37 7A 58 5A 00 00 04"), "{}", text);
        assert!(text.contains("printable text: no"), "{}", text);
    }

    #[test]
    fn describe_index_bytes_empty_body_is_reported_without_panicking() {
        let text = describe_index_bytes(204, None, &[]);
        assert!(text.contains("HTTP 204"), "{}", text);
        assert!(text.contains("0 bytes"), "{}", text);
        assert!(text.contains("printable text: no"), "{}", text);
        assert!(!text.contains("text starts"), "{}", text);
    }

    use super::decompress_lzma;

    const SAMPLE_INDEX_TEXT: &str = "ExportRelicArcane_en.json!abc123\nExportWarframes_en.json!def456\n";

    /// Compress `text` in the old LZMA-alone (".lzma") format.
    fn encode_lzma_alone(text: &str) -> Vec<u8> {
        use std::io::Write;
        let options = xz2::stream::LzmaOptions::new_preset(6).unwrap();
        let stream = xz2::stream::Stream::new_lzma_encoder(&options).unwrap();
        let mut encoder = xz2::write::XzEncoder::new_stream(Vec::new(), stream);
        encoder.write_all(text.as_bytes()).unwrap();
        encoder.finish().unwrap()
    }

    /// Compress `text` as one normal ".xz" container stream.
    fn encode_xz_container(text: &str) -> Vec<u8> {
        use std::io::Write;
        let mut encoder = xz2::write::XzEncoder::new(Vec::new(), 6);
        encoder.write_all(text.as_bytes()).unwrap();
        encoder.finish().unwrap()
    }

    #[test]
    fn decompress_lzma_reads_lzma_alone_stream() {
        let bytes = encode_lzma_alone(SAMPLE_INDEX_TEXT);
        // The old LZMA-alone format starts with the properties byte 0x5D, not the xz magic FD 37 7A 58 5A 00.
        assert_eq!(bytes[0], 0x5D, "{:02X?}", &bytes[..bytes.len().min(16)]);
        assert_eq!(decompress_lzma(&bytes), Ok(SAMPLE_INDEX_TEXT.to_owned()));
    }

    #[test]
    fn decompress_lzma_reads_xz_container_stream() {
        let bytes = encode_xz_container(SAMPLE_INDEX_TEXT);
        assert_eq!(&bytes[..6], &[0xFDu8, 0x37, 0x7A, 0x58, 0x5A, 0x00]);
        assert_eq!(decompress_lzma(&bytes), Ok(SAMPLE_INDEX_TEXT.to_owned()));
    }

    #[test]
    fn decompress_lzma_reads_two_concatenated_xz_streams() {
        let mut bytes = encode_xz_container("ExportRelicArcane_en.json!abc123\n");
        bytes.extend(encode_xz_container("ExportWarframes_en.json!def456\n"));
        assert_eq!(decompress_lzma(&bytes), Ok(SAMPLE_INDEX_TEXT.to_owned()));
    }

    #[test]
    fn decompress_lzma_rejects_html_error_page() {
        let page = b"<html><body>503 Service Unavailable</body></html>";
        assert!(decompress_lzma(page).is_err());
    }

    #[test]
    fn decompress_lzma_rejects_empty_input() {
        // With no bytes at all the decoder never reaches the end of a stream,
        // so the reader reports a premature end of input.
        assert!(decompress_lzma(&[]).is_err());
    }

    #[test]
    fn decompress_lzma_rejects_oversize_output() {
        let text = "a".repeat(16 * 1024 * 1024 + 1);
        let bytes = encode_xz_container(&text);
        assert!(decompress_lzma(&bytes).is_err());
    }

    // Real file from Digital Extremes (origin.warframe.com/PublicExport/index_en.txt.lzma),
    // kept as-is so a failure here reproduces the real-world unpack error.
    #[test]
    fn decompress_lzma_reads_real_de_index_fixture() {
        let bytes: &[u8] = include_bytes!("../test-fixtures/de_index_en.txt.lzma");
        let expected = include_str!("../test-fixtures/de_index_en.expected.txt");
        match decompress_lzma(bytes) {
            Ok(text) => assert_eq!(text, expected),
            Err(error) => panic!("decompress_lzma failed on the real DE index file: {error}"),
        }
    }

    #[test]
    fn decompress_lzma_real_de_index_fixture_has_relic_arcane_line() {
        let bytes: &[u8] = include_bytes!("../test-fixtures/de_index_en.txt.lzma");
        let text = decompress_lzma(bytes)
            .unwrap_or_else(|error| panic!("decompress_lzma failed on the real DE index file: {error}"));
        assert_eq!(text.lines().count(), 16, "unexpected number of lines");
        assert!(
            text.lines().any(|line| line.starts_with("ExportRelicArcane_en.json!")),
            "no ExportRelicArcane_en.json! line found"
        );
    }

    use super::lzma_alone_output_is_complete;

    /// 13-byte LZMA-alone header (properties 0x5D, dictionary 16 MiB, given size)
    /// followed by a few dummy bytes.
    fn lzma_alone_header_with_size(size_field: [u8; 8]) -> Vec<u8> {
        let mut input = vec![0x5D, 0x00, 0x00, 0x00, 0x01];
        input.extend_from_slice(&size_field);
        input.extend_from_slice(&[0x00, 0x11, 0x22, 0x33]);
        input
    }

    #[test]
    fn lzma_alone_output_is_complete_true_when_size_matches_header() {
        let input = lzma_alone_header_with_size(798u64.to_le_bytes());
        assert!(lzma_alone_output_is_complete(&input, 798));
    }

    #[test]
    fn lzma_alone_output_is_complete_false_when_size_differs() {
        let input = lzma_alone_header_with_size(798u64.to_le_bytes());
        assert!(!lzma_alone_output_is_complete(&input, 797));
        assert!(!lzma_alone_output_is_complete(&input, 799));
    }

    #[test]
    fn lzma_alone_output_is_complete_false_when_size_unknown() {
        let input = lzma_alone_header_with_size([0xFF; 8]);
        assert!(!lzma_alone_output_is_complete(&input, 0));
        assert!(!lzma_alone_output_is_complete(&input, 798));
        assert!(!lzma_alone_output_is_complete(&input, usize::MAX));
    }

    #[test]
    fn lzma_alone_output_is_complete_false_for_xz_magic_and_short_or_empty_input() {
        let mut xz = vec![0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00];
        xz.extend_from_slice(&[0u8; 20]);
        assert!(!lzma_alone_output_is_complete(&xz, 0));
        let full = lzma_alone_header_with_size(798u64.to_le_bytes());
        assert!(!lzma_alone_output_is_complete(&full[..12], 798));
        assert!(!lzma_alone_output_is_complete(&[], 0));
    }

    #[test]
    fn decompress_lzma_rejects_truncated_real_fixture() {
        let bytes: &[u8] = include_bytes!("../test-fixtures/de_index_en.txt.lzma");
        assert!(decompress_lzma(&bytes[..300]).is_err());
    }
}

/// Status code and Content-Type header of a response, read before its body is
/// consumed, so a failed unpack can be described in the log.
pub(crate) fn response_meta(response: &reqwest::Response) -> (u16, Option<String>) {
    let content_type = response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    (response.status().as_u16(), content_type)
}

/// One-line description of what a download actually returned: HTTP status,
/// Content-Type, byte length, the first 16 bytes in hex, whether those 16 bytes
/// are printable text and, only if so, at most the first 80 characters of it.
pub(crate) fn describe_index_bytes(status: u16, content_type: Option<&str>, bytes: &[u8]) -> String {
    let head = &bytes[..bytes.len().min(16)];
    let hex = if head.is_empty() {
        "(none)".to_owned()
    } else {
        head.iter().map(|b| format!("{:02X}", b)).collect::<Vec<_>>().join(" ")
    };
    let printable = !head.is_empty()
        && head.iter().all(|b| matches!(*b, 0x20..=0x7E | b'\n' | b'\r' | b'\t'));
    let content_type: String = content_type.unwrap_or("none").chars().take(80).collect();
    let mut text = format!(
        "HTTP {}, Content-Type {}, {} bytes, first 16 bytes {}, printable text: {}",
        status, content_type, bytes.len(), hex, if printable { "yes" } else { "no" }
    );
    if printable {
        let shown: String = String::from_utf8_lossy(&bytes[..bytes.len().min(80)])
            .chars()
            .take(80)
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect();
        text.push_str(&format!(", text starts: \"{}\"", shown));
    }
    text
}

/// Same as `decompress_lzma`, but when unpacking fails it also logs what was
/// received. The returned error text is unchanged.
pub(crate) fn decompress_index_logged(label: &str, status: u16, content_type: Option<&str>, bytes: &[u8]) -> Result<String, String> {
    decompress_lzma(bytes).map_err(|e| {
        crate::logger::log_message(&format!("{}: could not unpack DE index ({}); received: {}", label, e, describe_index_bytes(status, content_type, bytes)));
        e
    })
}

/// Read a successful index response body and unpack it, logging what was
/// received if unpacking fails.
pub(crate) async fn read_index_text(response: reqwest::Response, label: &str) -> Result<String, String> {
    let (status, content_type) = response_meta(&response);
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    decompress_index_logged(label, status, content_type.as_deref(), &bytes)
}

/// Decompress raw LZMA-compressed bytes (the DE manifest index is .txt.lzma).
/// Returns the decompressed text. The auto decoder detects both the old
/// LZMA-alone format and the .xz container, and the concatenated flag keeps
/// files made of several .xz streams working.
pub(crate) fn decompress_lzma(bytes: &[u8]) -> Result<String, String> {
    use xz2::stream::{Action, Status, Stream, CONCATENATED};

    const MAX_OUTPUT: usize = 16 * 1024 * 1024;
    let mut stream = Stream::new_auto_decoder(64 * 1024 * 1024, CONCATENATED).map_err(|e| e.to_string())?;
    let mut out: Vec<u8> = Vec::new();
    let mut pos = 0usize;

    loop {
        let mut buffer = [0u8; 4096];
        let before_in = stream.total_in();
        let before_pos = pos;
        let before_out = out.len();
        let before_total_out = stream.total_out();
        // All input is already in memory, so `Finish` from the start is correct.
        let result = stream.process(&bytes[pos.min(bytes.len())..], &mut buffer, Action::Finish);
        pos = pos.saturating_add((stream.total_in() - before_in) as usize);
        let produced = (stream.total_out() - before_total_out) as usize;
        if produced > MAX_OUTPUT - out.len() {
            return Err("decompressed data exceeds 16 MiB limit".to_string());
        }
        out.extend_from_slice(&buffer[..produced]);

        match result {
            Ok(Status::StreamEnd) => break,
            Ok(_) => {
                // More output room needed or a notification: keep going, but
                // only while the decoder is actually making progress.
                if pos == before_pos && out.len() == before_out {
                    return Err("premature end of compressed data".to_string());
                }
            }
            Err(e) => {
                // Why this exception exists: the older liblzma 5.2.5 (used on
                // the Ubuntu 22.04 build machine, bundled into the AppImage) is
                // stricter than newer versions about how the very end of an
                // old-style LZMA-alone stream looks. For Digital Extremes'
                // index file it produces every correct byte and then still
                // reports a data error. xz2's `Read` wrapper drops the bytes
                // produced in the same call as the error (its bufread.rs
                // returns the error before reporting them), so this function
                // drives `Stream::process` directly, which keeps the
                // produced bytes in `out`. We only accept the result when the
                // amount produced matches, exactly, the size that the file's own
                // header declares. Anything else returns the original error.
                if lzma_alone_output_is_complete(bytes, out.len()) {
                    break;
                }
                return Err(e.to_string());
            }
        }
    }

    String::from_utf8(out).map_err(|e| format!("manifest index not UTF-8: {}", e))
}

/// True only when `input` is an old-style LZMA-alone file whose header declares
/// a known uncompressed size and `produced_len` is exactly that size.
/// Header layout: byte 0 = properties (must be below 225), bytes 1..5 =
/// dictionary size, bytes 5..13 = uncompressed size (little-endian u64;
/// all 0xFF means "unknown"). The .xz container (starts FD 37 7A 58 5A 00)
/// never qualifies.
pub(crate) fn lzma_alone_output_is_complete(input: &[u8], produced_len: usize) -> bool {
    const XZ_MAGIC: [u8; 6] = [0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00];
    if input.len() < 13 || input.starts_with(&XZ_MAGIC) || input[0] >= 225 {
        return false;
    }
    let mut size_bytes = [0u8; 8];
    size_bytes.copy_from_slice(&input[5..13]);
    let declared = u64::from_le_bytes(size_bytes);
    declared != u64::MAX && produced_len as u64 == declared
}

// --- Tauri Commands ---
//
// All functions marked `#[tauri::command]` are callable from the frontend via
// `invoke('command_name', args)`.  See MonitoringContext.jsx for the primary
// call sites.

pub(crate) fn refresh_summary(updated: u32, failed: &[String]) -> String {
    let summary = format!("Updated {} files", updated);
    if failed.is_empty() {
        return summary;
    }
    let step = if failed.len() == 1 { "step" } else { "steps" };
    format!("{}; {} {} failed: {}", summary, failed.len(), step, failed.join(", "))
}

#[cfg(test)]
#[test]
pub(crate) fn refresh_summary_reports_failed_steps() {
    assert_eq!(refresh_summary(0, &[]), "Updated 0 files");
    assert_eq!(refresh_summary(3, &[]), "Updated 3 files");
    assert_eq!(refresh_summary(3, &["locale upgrades".to_string()]), "Updated 3 files; 1 step failed: locale upgrades");
    assert_eq!(refresh_summary(3, &["DE Warframes".to_string(), "relics/arcanes (used saved copy)".to_string()]), "Updated 3 files; 2 steps failed: DE Warframes, relics/arcanes (used saved copy)");
}

/// Download or refresh all game data exports (JSON + TXT).
/// Called by MonitoringContext on startup and on each monitoring cycle.
/// JSON exports are refreshed every 24 h; TXT files every 6 h.
/// Pass `force: true` to skip the age check and re-download all.
#[tauri::command]
pub(crate) async fn check_exports(locale: String, force: Option<bool>) -> Result<String, String> {
    let force = force.unwrap_or(false);
    let export_dir = resolve_path("data/export");
    if !export_dir.exists() {
        fs::create_dir_all(&export_dir).map_err(|e| e.to_string())?;
    }

    // Clean up old locale-specific filenames if they exist
    for old in &["dict.en.json", "supp-dict-en.json"] {
        let old_path = export_dir.join(old);
        let _ = fs::remove_file(&old_path);
    }

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .user_agent("KiedasOrbiter/1.3.3")
        .build()
        .map_err(|e| e.to_string())?;
    let mut updated_count = 0u32;
    let mut failed_steps: Vec<String> = Vec::new();
    let mut freshly_downloaded = HashSet::new();

    // Creator Glyph redemption details are a separate browse.wf supplement;
    // refresh them safely without ever changing DE-derived export files.
    match refresh_glyph_supplement(&client).await {
        Ok(true) => updated_count += 1,
        Ok(false) => {},
        Err(e) => {
            failed_steps.push("glyph supplement".to_string());
            eprintln!("Warning: could not refresh glyph supplement: {}", e);
        }
    }

    // JSON exports - refresh once per day
    for file_name in EXPORT_FILES {
        let path = export_dir.join(file_name);
        let needs_update = force || !path.exists() || file_age_secs(&path) > 86_400;

        if needs_update {
            let url = match *file_name {
                "dict.json" => format!("{}/dict.{}.json", BASE_URL, locale),
                "supp-dict.json" => format!("https://oracle.browse.wf/dicts/{}.json", locale),
                _ => format!("{}/{}", BASE_URL, file_name),
            };
            download_file(&client, &url, &path).await.map_err(|e| {
                format!("Failed to download {}: {}", file_name, e)
            })?;
            freshly_downloaded.insert((*file_name).to_owned());
            updated_count += 1;
        }
    }

    let warframes_needed = should_refresh(force, export_dir.join("de/ExportWarframes_en.json").exists().then(|| file_age_secs(&export_dir.join("de/ExportWarframes_en.json"))), freshly_downloaded.contains("ExportWarframes.json"));
    if warframes_needed {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        match de_warframes::refresh_de_warframes(&client, &export_dir).await {
            Ok(summary) => {
                if summary.changed + summary.added > 0 { updated_count += 1; }
                crate::logger::log_message(&format!("DE Warframes merge: {} changed, {} added, {} mirror-only retained", summary.changed, summary.added, summary.mirror_only));
            }
            Err(e) => {
                failed_steps.push("DE Warframes".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh DE Warframes; retained mirror: {}", e));
            }
        }
    }

    // The DE Weapons asset is a non-fatal hybrid overlay, with the same daily
    // TTL and validation guarantees as the Warframes overlay.
    let weapons_needed = should_refresh(force, export_dir.join("de/ExportWeapons_en.json").exists().then(|| file_age_secs(&export_dir.join("de/ExportWeapons_en.json"))), freshly_downloaded.contains("ExportWeapons.json"));
    if weapons_needed {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        match de_weapons::refresh_de_weapons(&client, &export_dir).await {
            Ok(summary) => {
                if summary.changed + summary.added > 0 { updated_count += 1; }
                crate::logger::log_message(&format!("DE Weapons merge: {} changed, {} added, {} mirror-only retained", summary.changed, summary.added, summary.mirror_only));
            }
            Err(e) => {
                failed_steps.push("DE Weapons".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh DE Weapons; retained mirror: {}", e));
            }
        }
    }

    // DE recipes/resources/images are a non-fatal hybrid overlay. If any
    // request, shape, or count validation fails, the mirror exports remain.
    let de_recipe_cache = export_dir.join("de/ExportRecipes_en.json");
    let recipes_needed = should_refresh(force, de_recipe_cache.exists().then(|| file_age_secs(&de_recipe_cache)), freshly_downloaded.contains("ExportRecipes.json") || freshly_downloaded.contains("ExportResources.json") || freshly_downloaded.contains("ExportImages.json"));
    let de_relic_cache = export_dir.join("de/ExportRelicArcane_en.json");
    let relics_needed = should_refresh(force, de_relic_cache.exists().then(|| file_age_secs(&de_relic_cache)), freshly_downloaded.contains("ExportRelics.json") || freshly_downloaded.contains("ExportArcanes.json"));
    let de_upgrades_cache = export_dir.join("de/ExportUpgrades_en.json");
    let upgrades_needed = should_refresh(force, de_upgrades_cache.exists().then(|| file_age_secs(&de_upgrades_cache)), freshly_downloaded.contains("ExportUpgrades.json") || freshly_downloaded.contains("ExportImages.json"));
    let de_customs_cache = export_dir.join("de/ExportCustoms_en.json");
    let de_flavour_cache = export_dir.join("de/ExportFlavour_en.json");
    let customs_needed = force || !de_customs_cache.exists() || !de_flavour_cache.exists() || file_age_secs(&de_customs_cache) > 86_400 || file_age_secs(&de_flavour_cache) > 86_400 || freshly_downloaded.contains("ExportCustoms.json") || freshly_downloaded.contains("ExportFlavour.json") || freshly_downloaded.contains("ExportImages.json");
    let de_regions_cache = export_dir.join("de/ExportRegions_en.json");
    let de_keys_cache = export_dir.join("de/ExportKeys_en.json");
    let keys_regions_needed = should_refresh(
        force,
        (de_regions_cache.exists() && de_keys_cache.exists())
            .then(|| file_age_secs(&de_regions_cache).max(file_age_secs(&de_keys_cache))),
        freshly_downloaded.contains("ExportRegions.json") || freshly_downloaded.contains("ExportKeys.json"),
    );
    let manifest_needed = recipes_needed || upgrades_needed || customs_needed;
    let recipes_merge_images = recipes_needed;
    let upgrades_merge_images = !recipes_needed && upgrades_needed;
    let customs_merge_images = !recipes_needed && !upgrades_needed && customs_needed;
    if manifest_needed {
        if let Err(e) = ensure_de_manifest(&client, &export_dir).await {
            failed_steps.push("DE manifest".to_string());
            crate::logger::log_message(&format!("Warning: could not refresh DE manifest; retained mirror: {}", e));
        }
    }
    if recipes_needed {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        match de_recipes::refresh_de_recipes(&client, &export_dir, recipes_merge_images).await {
            Ok(summary) => {
                if summary.recipes_added + summary.recipes_changed + summary.resources_added + summary.images_added > 0 { updated_count += 1; }
                crate::logger::log_message(&format!("DE recipes merge: {} recipes added, {} resources added, {} images added", summary.recipes_added, summary.resources_added, summary.images_added));
            }
            Err(e) => {
                failed_steps.push("recipes/resources/images".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh DE recipes/resources/images; retained mirror: {}", e));
            }
        }
    }

    if relics_needed {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        match de_relics::refresh_de_relics(&client, &export_dir).await {
            Ok(summary) => { if summary.relics_added + summary.arcanes_added + summary.changed > 0 { updated_count += 1; } crate::logger::log_message(&format!("DE relics/arcanes merge: {} relics added, {} arcanes added, {} mirror-only retained", summary.relics_added, summary.arcanes_added, summary.relics_mirror_only + summary.arcanes_mirror_only)); }
            Err(e) => {
                crate::logger::log_message(&format!("Warning: could not refresh DE relics/arcanes; retained mirror: {}", e));
                // The mirror copy was just rewritten without the newest relics.
                // Re-apply the saved official copy from an earlier successful
                // refresh so those relics are not lost.
                match de_relics::merge_from_saved_copy(&export_dir) {
                    Ok(summary) => {
                        failed_steps.push("relics/arcanes (used saved copy)".to_string());
                        if summary.relics_added + summary.arcanes_added + summary.changed > 0 { updated_count += 1; }
                        crate::logger::log_message(&format!("DE relics/arcanes merge from saved official copy: {} relics added, {} arcanes added", summary.relics_added, summary.arcanes_added));
                    }
                    Err(saved_err) => {
                        failed_steps.push("relics/arcanes".to_string());
                        crate::logger::log_message(&format!("Warning: could not use saved official DE relics/arcanes copy; basic copy left as it is: {}", saved_err));
                    }
                }
            }
        }
    }

    // DE upgrades are the authoritative source for mod numeric fields and
    // levelStats. The mirror remains the base so its localization and
    // mirror-only records survive a failed or incomplete DE refresh.
    if upgrades_needed {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        match de_upgrades::refresh_de_upgrades(&client, &export_dir, upgrades_merge_images).await {
            Ok(summary) => {
                if summary.changed + summary.added + summary.images_added > 0 { updated_count += 1; }
                crate::logger::log_message(&format!("DE upgrades merge: {} changed, {} added, {} mirror-only retained, {} images added", summary.changed, summary.added, summary.mirror_only, summary.images_added));
            }
            Err(e) => {
                failed_steps.push("upgrades".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh DE upgrades; retained mirror: {}", e));
            }
        }
    }

    if customs_needed {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        match de_customs::refresh_de_customs(&client, &export_dir, customs_merge_images).await {
            Ok(summary) => { if summary.customs_added + summary.flavour_added + summary.images_added > 0 { updated_count += 1; } crate::logger::log_message(&format!("DE customs/flavour merge: {} customs added, {} flavour added, {} mirror-only retained", summary.customs_added, summary.flavour_added, summary.customs_mirror_only + summary.flavour_mirror_only)); }
            Err(e) => {
                failed_steps.push("customs/flavour".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh DE customs/flavour; retained mirror: {}", e));
            }
        }
    }

    // Regions and keys are a non-fatal add-only DE overlay. The mirror remains
    // authoritative for localized text, graph fields, quest stages, rewards,
    // icons, and replay metadata; FusionBundles intentionally stays separate.
    if keys_regions_needed {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        match de_keys_regions::refresh_de_keys_regions(&client, &export_dir).await {
            Ok(summary) => {
                if summary.regions.changed + summary.regions.added + summary.keys.changed + summary.keys.added > 0 { updated_count += 1; }
                crate::logger::log_message(&format!("DE regions/keys merge: {} regions changed, {} regions added, {} keys changed, {} keys added, {} mirror-only regions, {} mirror-only keys, {} unresolved region references", summary.regions.changed, summary.regions.added, summary.keys.changed, summary.keys.added, summary.regions.mirror_only, summary.keys.mirror_only, summary.unresolved_region_refs));
            }
            Err(e) => {
                failed_steps.push("regions/keys".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh DE regions/keys; retained mirror: {}", e));
            }
        }
    }

    let de_sentinel_cache = export_dir.join("de/ExportSentinels_en.json");
    let de_gear_cache = export_dir.join("de/ExportGear_en.json");
    let sentgear_needed = should_refresh(force, (de_sentinel_cache.exists() && de_gear_cache.exists()).then(|| file_age_secs(&de_sentinel_cache).max(file_age_secs(&de_gear_cache))), freshly_downloaded.contains("ExportSentinels.json") || freshly_downloaded.contains("ExportGear.json"));
    if sentgear_needed {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        match de_sentgear::refresh_de_sentgear(&client, &export_dir).await {
            Ok(summary) => { if summary.sentinels_changed + summary.gear_changed + summary.sentinels_added + summary.gear_added > 0 { updated_count += 1; } crate::logger::log_message(&format!("DE Sentinels/Gear merge: {} / {} changed, {} / {} added, {} / {} mirror-only retained", summary.sentinels_changed, summary.gear_changed, summary.sentinels_added, summary.gear_added, summary.sentinels_mirror_only, summary.gear_mirror_only)); }
            Err(e) => {
                failed_steps.push("Sentinels/Gear".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh DE Sentinels/Gear; retained mirror: {}", e));
            }
        }
    }

    // DE public manifest: locale-specific ExportUpgrades_{locale}.json gives us
    // localized mod descriptions (levelStats). English uses the same manifest
    // file (ExportUpgrades_en.json), which supersedes the bundled
    // ExportUpgrades_fixed.json patch (retired in v0.8).
    let locale_path = export_dir.join(format!("ExportUpgrades_{}.json", locale));
    let needs_update = force || !locale_path.exists() || file_age_secs(&locale_path) > 86_400;
    if needs_update {
        match download_locale_upgrades(&client, &export_dir, &locale).await {
            Ok(_) => updated_count += 1,
            Err(e) => {
                failed_steps.push("locale upgrades".to_string());
                crate::logger::log_message(&format!("Warning: could not download DE locale upgrades: {}", e));
            }
        }
    }
    for de_locale in if locale == "en" { vec!["en"] } else { vec!["en", locale.as_str()] } {
        match de_i18n::refresh_de_locale(&client, &export_dir, de_locale, force).await {
            Ok(count) => updated_count += count,
            Err(e) => {
                failed_steps.push("locale literals".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh DE locale literals for {}: {}", de_locale, e));
            }
        }
    }
    // TXT data files - refresh every 6 hours; failures are non-fatal
    for (file_name, url) in TXT_FILES {
        let path = export_dir.join(file_name);
        let needs_update = force || !path.exists() || file_age_secs(&path) > 21_600;

        if needs_update {
            match download_file(&client, url, &path).await {
                Ok(_) => updated_count += 1,
                Err(e) => {
                    failed_steps.push((*file_name).to_string());
                    crate::logger::log_message(&format!("Warning: could not download {}: {}", file_name, e));
                }
            }
        }
    }

    // Drop data files (warframe-drop-data) - refresh every 24 hours; non-fatal
    for (file_name, url) in DROPDATA_FILES {
        let path = export_dir.join(file_name);
        let mut needs_update = force || !path.exists() || file_age_secs(&path) > 86_400;

        // VaultTrader (Varzia's Prime Resurgence rotation) changes at an
        // exact scheduled moment carried in its own `expiry` field, not on
        // a rolling 24h clock like the other drop-data files. A blind 24h
        // TTL can keep serving the old rotation for hours after the real
        // changeover if the last refresh happened to land shortly before
        // it (confirmed live: this showed stale rotation data the day
        // Varzia's stock last rolled over). Force a refresh whenever the
        // cached rotation has already expired, regardless of file age. See
        // also `vault_trader_expired()` / `refresh_vault_trader` below,
        // which re-runs this same check periodically while the app is
        // open (this block here only ever runs once, at startup).
        if !needs_update && *file_name == "VaultTrader.json" && vault_trader_expired(&path) {
            needs_update = true;
        }

        if needs_update {
            match download_file(&client, url, &path).await {
                Ok(_) => updated_count += 1,
                Err(e) => {
                    failed_steps.push((*file_name).to_string());
                    crate::logger::log_message(&format!("Warning: could not download {}: {}", file_name, e));
                }
            }
        }
    }

    if de_droptables::DE_DROP_TABLES_REFRESH_ENABLED {
        match de_droptables::refresh_de_drop_tables(&client, &export_dir, force).await {
            Ok(true) => updated_count += 1,
            Ok(false) => {},
            Err(e) => {
                failed_steps.push("official drop tables".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh official DE drop tables; retained mirror: {}", e));
            }
        }
    }

    // WFCD weapon gap-fill files - refresh every 24 hours; non-fatal. See the
    // WFCD_GAPFILL_FILES doc comment for why this exists alongside the main
    // weapon export.
    for (file_name, url) in WFCD_GAPFILL_FILES {
        let path = export_dir.join(file_name);
        let needs_update = force || !path.exists() || file_age_secs(&path) > 86_400;

        if needs_update {
            match download_file(&client, url, &path).await {
                Ok(_) => updated_count += 1,
                Err(e) => {
                    failed_steps.push((*file_name).to_string());
                    eprintln!("Warning: could not download {}: {}", file_name, e);
                }
            }
        }
    }

    // Full WFCD items list, replaced only when WFCD publishes a new release
    // (see wfcd_live.rs); checked once a day; non-fatal.
    let wfcd_record = resolve_path(crate::wfcd_live::WFCD_LIVE_PROVENANCE);
    if force || !wfcd_record.exists() || file_age_secs(&wfcd_record) > 86_400 {
        let big_client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(180))
            .user_agent("KiedasOrbiter/1.3.3")
            .build()
            .map_err(|e| e.to_string())?;
        match crate::wfcd_live::refresh_wfcd_live(&big_client).await {
            Ok(true) => updated_count += 1,
            Ok(false) => {},
            Err(e) => {
                failed_steps.push("WFCD items list".to_string());
                crate::logger::log_message(&format!("Warning: could not refresh WFCD items list; kept saved copy: {}", e));
            }
        }
    }

    // Prepared game-data file from the home check (see data_feed.rs): a tiny note is read on every
    // launch and the file is downloaded only when its version changed; non-fatal.
    {
        let feed_client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(60))
            .user_agent("KiedasOrbiter/1.3.3")
            .build()
            .map_err(|e| e.to_string())?;
        match crate::data_feed::refresh_data_feed(&feed_client).await {
            Ok(true) => updated_count += 1,
            Ok(false) => {},
            Err(e) => crate::logger::log_message(&format!("Warning: could not refresh the prepared data file; kept saved copy: {}", e)),
        }
    }

    let summary = refresh_summary(updated_count, &failed_steps);
    let warning = if failed_steps.is_empty() { "" } else { "Warning: " };
    crate::logger::log_message(&format!("{}Data refresh finished: {}", warning, summary));
    Ok(summary)
}

/// Download the riven pricing ONNX model and vocab files if not already cached.
/// Unlike OCR models these ship in the repo (not from a third-party), but they
/// are large enough that bundling bloats every release, so we just fetch them
/// on first run like we do for OCR.
#[tauri::command]
pub(crate) async fn check_pricer_models() -> Result<String, String> {
    let models_dir = crate::pricer::get_models_dir();
    if !models_dir.exists() {
        std::fs::create_dir_all(&models_dir).map_err(|e| e.to_string())?;
    }
    let base = "https://raw.githubusercontent.com/GoblinOfChaos/Kiedas-Orbiter/main/src-tauri/data/bin/pricer-models";
    let files = &[
        "price_model.onnx",
        "weapon_vocab.json",
        "attr_vocab.json",
        "items_data.json",
        "attribute_name_shortcuts.json",
        "effect_to_url_name.json",
        "weapon_ranking_information.json",
        "global_price_freq.json",
    ];
    let client = reqwest::Client::new();
    let mut downloaded = 0u32;
    for file in files {
        let path = models_dir.join(file);
        if !path.exists() {
            let url = format!("{}/{}", base, file);
            download_file(&client, &url, &path).await.map_err(|e| {
                format!("Failed to download pricer model {}: {}", file, e)
            })?;
            downloaded += 1;
        }
    }
    Ok(format!("Downloaded {} pricer model files", downloaded))
}

/// Download PP-OCRv5 models for ocr-rs if not already cached.
#[tauri::command]
pub(crate) async fn check_ocr_models() -> Result<String, String> {
    let models_dir = crate::ocr_engine::models_dir();
    if !models_dir.exists() {
        std::fs::create_dir_all(&models_dir).map_err(|e| e.to_string())?;
    }
    let rec_path = models_dir.join("PP-OCRv5_mobile_rec.mnn");
    let keys_path = models_dir.join("ppocr_keys_v5.txt");
    let mut downloaded = 0u32;
    let client = reqwest::Client::new();
    let base = "https://raw.githubusercontent.com/zibo-chen/rust-paddle-ocr/main/models";
    let det_path = models_dir.join("PP-OCRv5_mobile_det.mnn");
    if !det_path.exists() {
        let url = format!("{}/PP-OCRv5_mobile_det.mnn", base);
        download_file(&client, &url, &det_path).await.map_err(|e| {
            format!("Failed to download PP-OCRv5 detection model: {}", e)
        })?;
        downloaded += 1;
    }
    if !rec_path.exists() {
        let url = format!("{}/PP-OCRv5_mobile_rec.mnn", base);
        download_file(&client, &url, &rec_path).await.map_err(|e| {
            format!("Failed to download PP-OCRv5 recognition model: {}", e)
        })?;
        downloaded += 1;
    }
    if !keys_path.exists() {
        let url = format!("{}/ppocr_keys_v5.txt", base);
        download_file(&client, &url, &keys_path).await.map_err(|e| {
            format!("Failed to download PP-OCRv5 charset: {}", e)
        })?;
        downloaded += 1;
    }
    Ok(format!("Downloaded {} OCR model files", downloaded))
}

/// Read a cached TXT file from data/export/ and return its contents as a string.
/// Returns an empty string if the file doesn't exist (e.g. first run offline).
/// Called by the Dashboard to load arbitration/Steel Path data.
#[tauri::command]
pub(crate) async fn load_txt_file(app_handle: tauri::AppHandle, name: String) -> Result<String, String> {
    // Reject traversal/absolute paths in the frontend-supplied `name` before
    // ever touching the filesystem - this command previously joined it
    // directly with no check (GitHub issue #109, SEC-PATH-001), unlike most
    // other file commands which already route through safe_relative_join.
    let path = safe_relative_join(&resolve_path("data/export"), &name)?;
    if path.exists() {
        return fs::read_to_string(&path).map_err(|e| e.to_string());
    }

    if let Some(bundled) = resolve_bundled_path(&app_handle, &safe_relative_join(std::path::Path::new("data/export"), &name)?.to_string_lossy()) {
        if bundled.exists() {
            return fs::read_to_string(&bundled).map_err(|e| e.to_string());
        }
    }

    Ok(String::new())
}
