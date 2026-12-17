use std::fs::{self, OpenOptions};
use std::io::{Write, Read};
use tauri::AppHandle;
use chrono::{Local, NaiveDate};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Per-session JSONL cap. Generous for real diagnostic use (a normal
/// session writes a small fraction of this), but bounds the damage if a
/// bug ever causes a write storm again - it happened once already (a
/// global fetch() patch recursively logging Tauri's own IPC transport,
/// ~1GB/minute) before this cap existed.
const SESSION_SIZE_CAP_BYTES: u64 = 25 * 1024 * 1024;
// After the normal cap, retain only the small screen-opening diagnostics.
// Two rotating files keep at most 2 MiB per session and use the existing
// session-log cleanup and ZIP collection rules.
const SCREEN_TIMING_CAP_BYTES: u64 = 1024 * 1024;
const SCREEN_TIMING_MAX_EVENT_BYTES: usize = 4096;
static SCREEN_TIMING_WRITE_LOCK: Mutex<()> = Mutex::new(());
/// Total logs-directory budget enforced at startup cleanup, independent of
/// the per-session cap - a defense-in-depth net covering many small
/// sessions (one per window) or any other future growth path.
const LOG_DIR_BUDGET_BYTES: u64 = 500 * 1024 * 1024;

static CAPPED_SESSIONS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Versioned JSONL envelope shared with src/lib/logging/eventEnvelope.js.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredEvent {
    pub schema: u32,
    pub event_id: String,
    pub session_id: String,
    pub sequence: u64,
    pub timestamp_utc: String,
    pub monotonic_ms: f64,
    pub process: String,
    pub window: String,
    pub source: String,
    pub level: String,
    pub event: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub component: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interaction: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub correlation_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_event_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<String>,
    #[serde(default)]
    pub payload: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<Value>,
    #[serde(default)]
    pub build: Value,
}

fn get_log_dir() -> PathBuf {
    let root = crate::get_data_root();
    let path = root.join("data/user/logs");
    let _ = fs::create_dir_all(&path);
    path
}

pub fn log_to_disk(_app: &AppHandle, message: &str) {
    log_message(message);
}

fn redact_log_text(message: &str) -> String {
    let mut out = String::with_capacity(message.len());
    let bytes = message.as_bytes();
    let mut i = 0;

    while i < message.len() {
        let rest = &message[i..];

        // Hide every web address (http:// or https://).
        if rest.len() >= 7
            && (rest.get(..7).map_or(false, |p| p.eq_ignore_ascii_case("http://"))
                || rest.get(..8).map_or(false, |p| p.eq_ignore_ascii_case("https://")))
        {
            out.push_str("[REDACTED]");
            while i < bytes.len()
                && !bytes[i].is_ascii_whitespace()
                && !matches!(bytes[i], b'"' | b'\'' | b'<' | b'>')
            {
                i += 1;
            }
            continue;
        }

        // Hide login query parameters (accountId=, nonce=, sessionId=).
        let mut matched_param = None;
        for key in ["accountId=", "nonce=", "sessionId="] {
            // get() not [..n]: n may fall inside a multi-byte character.
            if rest.get(..key.len()).map_or(false, |p| p.eq_ignore_ascii_case(key)) {
                matched_param = Some(key.len());
                break;
            }
        }
        if let Some(key_len) = matched_param {
            out.push_str(&message[i..i + key_len]);
            out.push_str("[redacted]");
            i += key_len;
            while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'&' {
                i += 1;
            }
            continue;
        }

        // Hide file paths at the start or in the middle of a message.
        let at_boundary = i == 0 || matches!(bytes[i - 1], b' ' | b'\t' | b'\n' | b'\r' | b'"' | b'\'' | b'=' | b'(' | b':');
        if at_boundary {
            let is_win_path = rest.len() >= 3
                && bytes[i].is_ascii_alphabetic()
                && bytes[i + 1] == b':'
                && matches!(bytes[i + 2], b'\\' | b'/');
            let is_unix_path = bytes[i] == b'/' && rest[1..].contains('/');
            if is_win_path || (is_unix_path && !rest[1..].starts_with('/')) {
                let end_rel = rest
                    .find(|c: char| c.is_ascii_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '(' | ')'))
                    .unwrap_or(rest.len());
                if is_win_path || rest[1..end_rel].contains('/') {
                    out.push_str("[REDACTED]");
                    i += end_rel;
                    continue;
                }
            }
        }

        let ch = rest.chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

pub fn log_message(message: &str) {
    let path = get_log_dir();
    let now = Local::now();
    let date_str = now.format("%Y-%m-%d").to_string();
    let log_file = path.join(format!("app-{}.log", date_str));
    
    let wall_time = now.format("%H:%M:%S%.3f").to_string();
    let safe_message = redact_log_text(message);
    let line = format!("[{}] {}", wall_time, safe_message);

    let _ = writeln!(std::io::stderr().lock(), "{line}");

    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_file) 
    {
        let _ = writeln!(file, "{line}");
    }
}

#[cfg(target_os = "linux")]
fn parse_memory_mb(contents: &str, key: &str) -> std::io::Result<f64> {
    let value = contents.lines().find_map(|line| line.strip_prefix(key))
        .and_then(|value| {
            let mut fields = value.split_whitespace();
            let kb = fields.next()?.parse::<u64>().ok()?;
            (fields.next()? == "kB").then_some(kb as f64 / 1024.0)
        });
    value.ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidData, format!("invalid or missing {key}")))
}

#[cfg(target_os = "linux")]
pub fn start_memory_monitor() {
    let result = std::thread::Builder::new().name("memory-monitor".into()).spawn(|| loop {
        std::thread::sleep(std::time::Duration::from_secs(60));
        let sample = (|| -> std::io::Result<(f64, f64)> {
            let rss = parse_memory_mb(&fs::read_to_string("/proc/self/status")?, "VmRSS:")?;
            let available = parse_memory_mb(&fs::read_to_string("/proc/meminfo")?, "MemAvailable:")?;
            Ok((rss, available))
        })();
        match sample {
            Ok((rss, available)) => {
                let level = if rss > 2048.0 || available < 2048.0 { "Warning: " } else { "" };
                log_message(&format!("{level}MEMORY app_rss_mb={rss:.1} mem_available_mb={available:.1}"));
            }
            Err(error) => {
                log_message(&format!("Warning: MEMORY monitor stopped: {error}"));
                break;
            }
        }
    });
    if let Err(error) = result {
        log_message(&format!("Warning: MEMORY monitor could not start: {error}"));
    }
}

/// Save panic details before preserving the existing panic output.
pub fn install_panic_hook() {
    let previous_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let message = if let Some(message) = info.payload().downcast_ref::<&str>() {
            *message
        } else if let Some(message) = info.payload().downcast_ref::<String>() {
            message.as_str()
        } else {
            "unknown"
        };
        let location = info.location()
            .map(|location| format!("{}:{}", location.file(), location.line()))
            .unwrap_or_else(|| "unknown".to_string());
        let thread = std::thread::current();
        let thread_name = thread.name().unwrap_or("unnamed");
        log_message(&format!("Rust panic: {} at {} on thread {}", message, location, thread_name));
        previous_hook(info);
    }));
}

/// Append a bounded frontend batch to the active session JSONL file. This is
/// deliberately separate from log_to_disk so legacy human-readable output
/// remains unchanged during the phased migration.
pub fn write_structured_batch(events: &[StructuredEvent]) -> Result<(), String> {
    if events.is_empty() { return Ok(()); }
    write_structured_batch_in(&get_log_dir(), events)
}

fn write_structured_batch_in(dir: &Path, events: &[StructuredEvent]) -> Result<(), String> {
    if events.is_empty() { return Ok(()); }
    let session_id = events[0].session_id.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect::<String>();
    if session_id.is_empty() { return Err("structured log session id is empty".into()); }
    let path = dir.join(format!("session-{session_id}.jsonl"));
    let mut file = OpenOptions::new().create(true).append(true).open(&path).map_err(|e| e.to_string())?;

    let already_capped = CAPPED_SESSIONS.lock().map(|c| c.contains(&session_id)).unwrap_or(false);
    if already_capped { return write_screen_timing_batch(dir, &events[0].session_id, &session_id, events); }
    if file.metadata().map(|m| m.len()).unwrap_or(0) >= SESSION_SIZE_CAP_BYTES {
        if let Ok(mut capped) = CAPPED_SESSIONS.lock() { capped.push(session_id.clone()); }
        let notice = serde_json::json!({
            "schema": 1, "event_id": format!("cap-{}", Local::now().timestamp_nanos_opt().unwrap_or_default()),
            "session_id": session_id, "sequence": 0, "timestamp_utc": Local::now().to_rfc3339(),
            "monotonic_ms": 0.0, "process": "kiedas-orbiter", "window": "main", "source": "rust",
            "level": "warn", "event": "logger.session.capped", "phase": "complete", "outcome": "dropped",
            "payload": { "cap_bytes": SESSION_SIZE_CAP_BYTES },
            "build": { "app_version": env!("CARGO_PKG_VERSION") },
        });
        let _ = writeln!(file, "{notice}");
        return write_screen_timing_batch(dir, &events[0].session_id, &session_id, events);
    }

    for event in events {
        if event.schema != 1 || event.session_id != events[0].session_id { continue; }
        let line = serde_json::to_string(event).map_err(|e| e.to_string())?;
        writeln!(file, "{line}").map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn write_screen_timing_batch(dir: &Path, session_id: &str, safe_session_id: &str, events: &[StructuredEvent]) -> Result<(), String> {
    let _guard = SCREEN_TIMING_WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    let path = dir.join(format!("session-{safe_session_id}-screen-timings.jsonl"));
    let previous = dir.join(format!("session-{safe_session_id}-screen-timings.previous.jsonl"));
    for event in events {
        if event.schema != 1 || event.session_id != session_id { continue; }
        if !matches!(event.event.as_str(),
            "screen.navigation.started" | "screen.navigation.completed" | "screen.navigation.slow" |
            "screen.mount.started" | "screen.mount.completed" | "screen.render.slow"
        ) { continue; }
        let line = serde_json::to_string(event).map_err(|e| e.to_string())?;
        if line.len() + 1 > SCREEN_TIMING_MAX_EVENT_BYTES { continue; }
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if size + line.len() as u64 + 1 > SCREEN_TIMING_CAP_BYTES {
            if previous.exists() { fs::remove_file(&previous).map_err(|e| e.to_string())?; }
            fs::rename(&path, &previous).map_err(|e| e.to_string())?;
        }
        let mut file = OpenOptions::new().create(true).append(true).open(&path).map_err(|e| e.to_string())?;
        writeln!(file, "{line}").map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn write_legacy_structured(message: &str) {
    let now = Local::now();
    let event = StructuredEvent {
        schema: 1,
        event_id: format!("legacy-{}", now.timestamp_nanos_opt().unwrap_or_default()),
        session_id: "native-legacy".into(),
        sequence: now.timestamp_millis().max(0) as u64,
        timestamp_utc: now.to_rfc3339(),
        monotonic_ms: 0.0,
        process: "kiedas-orbiter".into(),
        window: "main".into(),
        source: "rust".into(),
        level: "info".into(),
        event: "legacy.log_terminal".into(),
        screen: None, route: None, component: None, control_id: None,
        interaction: None, correlation_id: None, parent_event_id: None,
        phase: Some("complete".into()), duration_ms: None, outcome: Some("success".into()),
        payload: serde_json::json!({ "message": { "redacted": true, "type": "string", "length": message.len() } }),
        error: None,
        build: serde_json::json!({ "app_version": env!("CARGO_PKG_VERSION") }),
    };
    let _ = write_structured_batch(&[event]);
}

pub fn cleanup_old_logs() {
    let path = get_log_dir();
    let now = Local::now().naive_local().date();

    if let Ok(entries) = fs::read_dir(&path) {
        for entry in entries.flatten() {
            if let Ok(file_type) = entry.file_type() {
                if file_type.is_file() {
                    let file_name = entry.file_name().to_string_lossy().into_owned();
                    if file_name.starts_with("app-") && file_name.ends_with(".log") {
                        let date_part = &file_name[4..file_name.len()-4];
                        if let Ok(log_date) = NaiveDate::parse_from_str(date_part, "%Y-%m-%d") {
                            let diff = now.signed_duration_since(log_date);
                            if diff.num_days() > 7 {
                                let _ = fs::remove_file(entry.path());
                            }
                        }
                    }
                }
            }
        }
    }

    // session-*.jsonl files have no date in their name (the session id is a
    // UUID), so age them out by mtime instead - same seven-day policy as the
    // legacy app-*.log files above.
    let cutoff = SystemTime::now().checked_sub(std::time::Duration::from_secs(7 * 24 * 3600));
    if let (Ok(entries), Some(cutoff)) = (fs::read_dir(&path), cutoff) {
        for entry in entries.flatten() {
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if !file_name.starts_with("session-") || !file_name.ends_with(".jsonl") { continue; }
            if let Ok(metadata) = entry.metadata() {
                if metadata.is_file() {
                    if let Ok(modified) = metadata.modified() {
                        if modified < cutoff { let _ = fs::remove_file(entry.path()); }
                    }
                }
            }
        }
    }

    enforce_log_dir_budget(&path);
}

/// Defense-in-depth on top of the per-session write cap and the age sweep
/// above: if the logs directory is still over budget after both of those
/// (many small sessions, one per window, or a future growth path neither
/// of the other two anticipated), delete the oldest-by-mtime files until
/// under budget. Skips anything modified in the last 5 minutes as a
/// still-likely-active-session heuristic, so this never deletes out from
/// under a file that's currently being written.
fn enforce_log_dir_budget(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let recently_active_cutoff = SystemTime::now().checked_sub(std::time::Duration::from_secs(5 * 60));
    let mut files: Vec<(PathBuf, u64, SystemTime)> = entries.flatten()
        .filter_map(|e| {
            let metadata = e.metadata().ok()?;
            if !metadata.is_file() { return None; }
            let modified = metadata.modified().ok()?;
            if let Some(cutoff) = recently_active_cutoff { if modified >= cutoff { return None; } }
            Some((e.path(), metadata.len(), modified))
        })
        .collect();

    let total: u64 = files.iter().map(|(_, size, _)| size).sum();
    if total <= LOG_DIR_BUDGET_BYTES { return; }

    files.sort_by_key(|(_, _, modified)| *modified);
    let mut remaining = total;
    for (path, size, _) in files {
        if remaining <= LOG_DIR_BUDGET_BYTES { break; }
        if fs::remove_file(&path).is_ok() { remaining = remaining.saturating_sub(size); }
    }
}

pub fn zip_logs(desktop_path: &Path) -> Result<PathBuf, String> {
    let log_dir = get_log_dir();
    let zip_path = desktop_path.join("Kiedas-Orbiter-Logs.zip");
    
    let file = fs::File::create(&zip_path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    
    if let Ok(entries) = fs::read_dir(&log_dir) {
        for entry in entries.flatten() {
            if let Ok(file_type) = entry.file_type() {
                if file_type.is_file() {
                    let path = entry.path();
                    if matches!(path.extension().and_then(|s| s.to_str()), Some("log") | Some("jsonl")) {
                        let name = path.file_name().unwrap().to_string_lossy();
                        if zip.start_file(name.as_ref(), options).is_ok() {
                            if let Ok(mut f) = fs::File::open(&path) {
                                let mut buffer = Vec::new();
                                if f.read_to_end(&mut buffer).is_ok() {
                                    let _ = zip.write_all(&buffer);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    
    zip.finish().map_err(|e| e.to_string())?;
    Ok(zip_path)
}

#[cfg(test)]
mod tests {
    // Not run by TASK-63: its brief forbids Rust compilation. These exercise
    // the real writer, with files isolated inside this copy's tests directory.
    struct TimingTestDir(std::path::PathBuf);

    impl TimingTestDir {
        fn new() -> Self {
            let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join(format!("../tests/.task63-native-{}-{stamp}", std::process::id()));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TimingTestDir {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
    }

    fn timing_event(session_id: &str, event: &str) -> super::StructuredEvent {
        serde_json::from_value(serde_json::json!({
            "schema": 1, "event_id": "test-event", "session_id": session_id,
            "sequence": 1, "timestamp_utc": "2026-11-12T00:00:00Z", "monotonic_ms": 4000.0,
            "process": "test", "window": "main", "source": "frontend", "level": "info",
            "event": event, "screen": "relics", "route": "relics", "duration_ms": 4000.0,
            "correlation_id": "test-opening", "payload": {}, "build": {},
        })).unwrap()
    }

    #[test]
    fn screen_timings_survive_first_and_subsequent_capped_batches() {
        let dir = TimingTestDir::new();
        let session_id = dir.0.file_name().unwrap().to_str().unwrap().replace('.', "");
        let ordinary = timing_event(&session_id, "ui.pointerdown");
        super::write_structured_batch_in(&dir.0, &[ordinary.clone()]).unwrap();
        let main = dir.0.join(format!("session-{session_id}.jsonl"));
        assert!(std::fs::read_to_string(&main).unwrap().contains("ui.pointerdown"));
        std::fs::OpenOptions::new().write(true).open(&main).unwrap().set_len(super::SESSION_SIZE_CAP_BYTES).unwrap();

        let names = ["screen.navigation.started", "screen.navigation.completed", "screen.navigation.slow",
            "screen.mount.started", "screen.mount.completed", "screen.render.slow"];
        let mut events: Vec<_> = names.iter().map(|name| timing_event(&session_id, name)).collect();
        events.push(ordinary);
        events.push(timing_event("different-session", "screen.navigation.completed"));
        let mut invalid = timing_event(&session_id, "screen.navigation.completed");
        invalid.schema = 2;
        events.push(invalid);
        let mut oversized = timing_event(&session_id, "screen.navigation.completed");
        oversized.payload = serde_json::json!({ "screen": "x".repeat(super::SCREEN_TIMING_MAX_EVENT_BYTES) });
        events.push(oversized);
        super::write_structured_batch_in(&dir.0, &events).unwrap();
        let capped_size = std::fs::metadata(&main).unwrap().len();
        super::write_structured_batch_in(&dir.0, &[timing_event(&session_id, names[1])]).unwrap();
        assert_eq!(std::fs::metadata(&main).unwrap().len(), capped_size);
        let saved = std::fs::read_to_string(dir.0.join(format!("session-{session_id}-screen-timings.jsonl"))).unwrap();
        let rows: Vec<super::StructuredEvent> = saved.lines().map(|line| serde_json::from_str(line).unwrap()).collect();
        assert_eq!(rows.len(), 7);
        for (row, expected) in rows.iter().zip(names.iter().chain(std::iter::once(&names[1]))) {
            assert_eq!(row.event, *expected);
            assert_eq!(row.session_id, session_id);
            assert_eq!(row.duration_ms, Some(4000.0));
            assert_eq!(row.correlation_id.as_deref(), Some("test-opening"));
        }
    }

    #[test]
    fn screen_timing_rotation_keeps_two_bounded_files() {
        let dir = TimingTestDir::new();
        let path = dir.0.join("session-test-screen-timings.jsonl");
        let previous = dir.0.join("session-test-screen-timings.previous.jsonl");
        let event = timing_event("test", "screen.navigation.completed");
        for fill in [b'a', b'b'] {
            std::fs::write(&path, vec![fill; super::SCREEN_TIMING_CAP_BYTES as usize]).unwrap();
            super::write_screen_timing_batch(&dir.0, "test", "test", &[event.clone()]).unwrap();
            assert_eq!(std::fs::read(&previous).unwrap()[0], fill);
            assert!(std::fs::metadata(&path).unwrap().len() <= super::SCREEN_TIMING_CAP_BYTES);
            assert_eq!(std::fs::metadata(&previous).unwrap().len(), super::SCREEN_TIMING_CAP_BYTES);
        }
        assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), 2);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn parses_memory_fields_in_mb() {
        let sample = "Name:\torbiter\nVmRSS:\t1572864 kB\nMemAvailable: 3145728 kB\n";
        assert_eq!(super::parse_memory_mb(sample, "VmRSS:").unwrap(), 1536.0);
        assert_eq!(super::parse_memory_mb(sample, "MemAvailable:").unwrap(), 3072.0);
        for invalid in ["", "VmRSS: unknown kB", "VmRSS: 1024 MB", "VmRSS: -1 kB"] {
            assert!(super::parse_memory_mb(invalid, "VmRSS:").is_err());
        }
    }

    // XDG_DATA_HOME isolates Linux Preview logs; other builds use other roots.
    #[cfg(all(feature = "preview", target_os = "linux"))]
    #[test]
    fn panic_hook_writes_crash_note() {
        use std::fs;
        use std::path::Path;
        use std::time::{SystemTime, UNIX_EPOCH};

        fn contains_crash_note(dir: &Path) -> bool {
            fs::read_dir(dir).expect("read temporary log directory").any(|entry| {
                let entry = entry.expect("read temporary log entry");
                let path = entry.path();
                if entry.file_type().expect("read log entry type").is_dir() {
                    return contains_crash_note(&path);
                }
                if path.extension().and_then(|extension| extension.to_str()) != Some("log") {
                    return false;
                }
                fs::read_to_string(&path).expect("read temporary log file").lines().any(|line| {
                    line.contains("Rust panic: task66 test panic")
                        && line.contains("task66-crash-test")
                })
            })
        }

        let unique = SystemTime::now().duration_since(UNIX_EPOCH)
            .expect("current time follows the Unix epoch").as_nanos();
        let temp_root = std::env::temp_dir().join(format!(
            "task66-crash-test-{}-{unique}", std::process::id()
        ));
        fs::create_dir(&temp_root).expect("create unique temporary data directory");
        let previous_data_home = std::env::var_os("XDG_DATA_HOME");
        let previous_hook = std::panic::take_hook();

        // Run this filtered test on its own: the environment and hook are global.
        let outcome = std::panic::catch_unwind(|| {
            // This crate uses Rust 2021, where set_var does not require unsafe.
            std::env::set_var("XDG_DATA_HOME", &temp_root);
            assert_eq!(crate::get_data_root(), temp_root.join("kiedas-orbiter-preview"));
            super::install_panic_hook();
            let thread = std::thread::Builder::new()
                .name("task66-crash-test".to_string())
                .spawn(|| panic!("task66 test panic"))
                .expect("spawn the test panic thread");
            let _ = thread.join();
            assert!(contains_crash_note(&temp_root), "missing saved panic message and thread name");
        });

        // Restore process state and delete test data even when an assertion fails.
        std::panic::set_hook(previous_hook);
        match previous_data_home {
            Some(value) => std::env::set_var("XDG_DATA_HOME", value),
            None => std::env::remove_var("XDG_DATA_HOME"),
        }
        fs::remove_dir_all(&temp_root).expect("remove temporary test data");
        if let Err(payload) = outcome {
            std::panic::resume_unwind(payload);
        }
    }

    // Makes the real bug-report zip from the real log folder, opens it again,
    // and checks no entry carries login values (accountId / nonce with a value).
    #[test]
    fn bug_report_zip_opens_and_holds_no_login_values() {
        use std::io::Read;
        let dir = std::env::temp_dir().join(format!("orbiter-zip-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let zip_path = super::zip_logs(&dir).unwrap();
        let mut archive = zip::ZipArchive::new(std::fs::File::open(&zip_path).unwrap()).unwrap();
        let mut bad = Vec::new();
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).unwrap();
            let name = entry.name().map(|n| n.into_owned()).unwrap_or_default();
            assert!(name.ends_with(".log") || name.ends_with(".jsonl"), "unexpected entry {name}");
            let mut text = String::new();
            let _ = entry.read_to_string(&mut text);
            for key in ["accountId=", "nonce=", "sessionId="] {
                for (at, _) in text.match_indices(key) {
                    let value = &text[at + key.len()..];
                    if !value.starts_with("[redacted]") && value.chars().next().map_or(false, |c| c.is_ascii_alphanumeric()) {
                        bad.push(format!("{name}: {key}"));
                    }
                }
            }
        }
        let count = archive.len();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(bad.is_empty(), "login values found in zip: {bad:?}");
        println!("zip entries checked: {count}");
    }

    #[test]
    fn redact_log_text_hides_paths_urls_and_login_values() {
        let msg = "Opened /home/alice/EE.log and C:\\Users\\alice\\app.log from https://example.invalid/api?accountId=FAKE123&nonce=FAKE456";
        let cleaned = super::redact_log_text(msg);
        assert!(!cleaned.contains("/home/alice"));
        assert!(!cleaned.contains("C:\\Users\\alice"));
        assert!(!cleaned.contains("https://example.invalid"));
        assert!(!cleaned.contains("FAKE123"));
        assert!(!cleaned.contains("FAKE456"));
        assert_eq!(super::redact_log_text("nonce=FAKE456"), "nonce=[redacted]");
        // accented text must not crash the cleaner
        assert_eq!(super::redact_log_text("Öffnen fehlgeschlagen ñññññññ"), "Öffnen fehlgeschlagen ñññññññ");
    }
}
