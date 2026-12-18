//! Facts the game-reading watchdog needs (decision rules: src/lib/readingHealth.js): is the game
//! running, and which game version is it. The version is the "Build Label" on the game log's
//! second line, for example "Sys [Diag]: Build Label: 2026.12.16.14.24 Retail Windows x64 [Stripped]".
use serde::Serialize;
use std::io::Read;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingFacts {
    pub game_running: bool,
    pub build_label: Option<String>,
}

/// "2026.12.16.14.24" from the first lines of the game log; nothing when the line is missing.
pub(crate) fn parse_build_label(text: &str) -> Option<String> {
    text.lines().take(40).find_map(|line| {
        let rest = line.split("Build Label:").nth(1)?.trim();
        let label = rest.split_whitespace().next()?;
        (label.len() <= 40 && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')).then(|| label.to_string())
    })
}

fn read_head(path: &std::path::Path) -> Option<String> {
    let mut buf = vec![0u8; 8192];
    let n = std::fs::File::open(path).ok()?.read(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf[..n]).into_owned())
}

#[tauri::command]
pub async fn reading_facts(ee_log_path: String) -> ReadingFacts {
    let game_running = tokio::task::spawn_blocking(|| crate::log_scanner::get_warframe_pid().is_some()).await.unwrap_or(false);
    let build_label = crate::ee_log::effective_path(&ee_log_path).and_then(|p| read_head(&p)).and_then(|t| parse_build_label(&t));
    ReadingFacts { game_running, build_label }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_label_is_read_from_the_real_log_shape() {
        let log = "0.000 Sys [Info]: Log started\n0.075 Sys [Diag]: Build Label: 2026.12.16.14.24 Retail Windows x64 [Stripped]\n0.080 Sys [Info]: more\n";
        assert_eq!(parse_build_label(log).as_deref(), Some("2026.12.16.14.24"));
    }

    #[test]
    fn missing_or_odd_build_label_gives_nothing() {
        assert_eq!(parse_build_label("0.1 Sys [Info]: nothing here\n"), None);
        assert_eq!(parse_build_label(""), None);
        assert_eq!(parse_build_label("Build Label: bad/label\n"), None);
        assert_eq!(parse_build_label("Build Label:\n"), None);
    }

    #[test]
    fn only_the_start_of_the_log_is_searched() {
        let mut log = String::new();
        for i in 0..60 { log.push_str(&format!("{i}.0 Sys [Info]: filler\n")); }
        log.push_str("9.0 Sys [Diag]: Build Label: 2026.01.01.00.00 Retail\n");
        assert_eq!(parse_build_label(&log), None);
    }
}
