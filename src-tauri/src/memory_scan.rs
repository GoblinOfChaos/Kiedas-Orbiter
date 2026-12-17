use std::fs;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

const NEEDLE: &[u8] = b"?accountId=";
const NONCE_PREFIX: &[u8] = b"&nonce=";
const SESSION_PREFIX: &[u8] = b"&sessionId=";
const SESSION_SEARCH_RANGE: usize = 200;
const REPLY_NONCE_PREFIX: &[u8] = b"\"Nonce\":";
const REPLY_BUILD_TAIL: &[u8] = b",\"BuildLabel\":\"";
const REPLY_ID_PREFIX: &[u8] = b"\"id\":\"";
const REPLY_ID_SEARCH_RANGE: usize = 8192;
const MAX_REPLY_NONCE_DIGITS: usize = 30;
const CHUNK: u64 = 65536;
const OVERLAP: usize = 8192 + 64;

pub(crate) struct MemRegion {
    pub(crate) start: u64,
    pub(crate) end: u64,
}

/// Caches the anonymous memory region where the auth string was last found.
/// Warframe typically reuses the same heap buffer for API URL construction,
/// so a cached region is likely to contain the active auth token on the next
/// periodic fetch - avoids a full region walk on the common path.
static AUTH_LOCATION: Mutex<Option<MemRegion>> = Mutex::new(None);
static SCAN_IN_PROGRESS: AtomicBool = AtomicBool::new(false);
static CACHED_AUTH: Mutex<AuthSlot> = Mutex::new(AuthSlot::new());
static WATCHER_STARTED: AtomicBool = AtomicBool::new(false);

struct AuthSlot {
    auth: Option<String>,
    pid: Option<u32>,
    /// Bumped whenever the stored value is dropped, so a scan that started
    /// before the drop cannot put the old value back.
    generation: u64,
}

impl AuthSlot {
    const fn new() -> Self {
        Self { auth: None, pid: None, generation: 0 }
    }

    fn store(&mut self, pid: u32, auth: String) {
        self.pid = Some(pid);
        self.auth = Some(auth);
    }

    fn get(&self) -> Option<String> {
        self.auth.clone()
    }

    fn clear(&mut self) {
        self.auth = None;
        self.generation = self.generation.wrapping_add(1);
    }

    /// Drops the stored auth string when Warframe exits (`None`) or restarts
    /// with a new PID. Returns `true` when a process is running.
    fn sync_pid(&mut self, current_pid: Option<u32>) -> bool {
        match current_pid {
            None => {
                self.clear();
                self.pid = None;
                false
            }
            Some(pid) => {
                if self.pid != Some(pid) {
                    self.clear();
                    self.pid = Some(pid);
                }
                true
            }
        }
    }
}

pub fn get_cached_auth() -> Option<String> {
    CACHED_AUTH.lock().ok().and_then(|slot| slot.get())
}

pub fn clear_cached_auth() {
    if let Ok(mut slot) = CACHED_AUTH.lock() {
        slot.clear();
    }
}

fn current_generation() -> u64 {
    CACHED_AUTH.lock().map(|s| s.generation).unwrap_or(0)
}

/// Stores only if nothing was dropped since `generation` was read.
fn store_cached_auth_if_current(pid: u32, auth: &str, generation: u64) {
    if let Ok(mut slot) = CACHED_AUTH.lock() {
        if slot.generation == generation {
            slot.store(pid, auth.to_string());
        }
    }
}

fn clear_auth_location() {
    if let Ok(mut cache) = AUTH_LOCATION.lock() {
        *cache = None;
    }
}

fn scan_cached_region(pid: u32) -> Option<String> {
    let region = {
        let cache = AUTH_LOCATION.lock().ok()?;
        cache.as_ref().map(|r| MemRegion { start: r.start, end: r.end })
    }?;
    scan_single_region(pid, &region)
}

/// Starts a throttled background loop that captures the auth string while
/// Warframe is running (fast cached-region scan every 5s, full scan at most
/// once every 60s) and drops it if the game exits.
pub fn start_auth_watcher() {
    if WATCHER_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let spawned = std::thread::Builder::new()
        .name("auth-watcher".to_string())
        .spawn(|| {
            const POLL_INTERVAL: std::time::Duration = std::time::Duration::from_secs(5);
            const FULL_SCAN_INTERVAL: std::time::Duration = std::time::Duration::from_secs(60);
            let mut last_pid: Option<u32> = None;
            let mut last_full_scan: Option<std::time::Instant> = None;

            loop {
                let current_pid = crate::log_scanner::get_warframe_pid();
                let running = CACHED_AUTH
                    .lock()
                    .map(|mut slot| slot.sync_pid(current_pid))
                    .unwrap_or(false);

                if !running {
                    if last_pid.is_some() {
                        clear_auth_location();
                        last_pid = None;
                        last_full_scan = None;
                    }
                } else if let Some(pid) = current_pid {
                    if last_pid != Some(pid) {
                        clear_auth_location();
                        last_pid = Some(pid);
                        last_full_scan = None;
                    }

                    let generation = current_generation();
                    if let Some(auth) = scan_cached_region(pid) {
                        store_cached_auth_if_current(pid, &auth, generation);
                    } else {
                        let due_for_full = last_full_scan
                            .map_or(true, |t| t.elapsed() >= FULL_SCAN_INTERVAL);
                        if due_for_full {
                            last_full_scan = Some(std::time::Instant::now());
                            if let Some(auth) = scan_auth(pid) {
                                store_cached_auth_if_current(pid, &auth, generation);
                            }
                        }
                    }
                }

                std::thread::sleep(POLL_INTERVAL);
            }
        });

    if spawned.is_err() {
        WATCHER_STARTED.store(false, Ordering::SeqCst);
    }
}

pub fn scan_auth(pid: u32) -> Option<String> {
    // Fast path: try the region where auth was found last time.
    if let Some(auth) = scan_cached_region(pid) {
        return Some(auth);
    }

    // Reentrancy guard: collapse concurrent full walks into one.
    if SCAN_IN_PROGRESS.swap(true, Ordering::SeqCst) {
        return None;
    }
    let start = std::time::Instant::now();
    let result = (|| {
        let regions = readable_anonymous_regions(pid)?;

        #[cfg(target_os = "linux")]
        {
            let mem_file = fs::File::open(format!("/proc/{pid}/mem")).ok()?;
            for region in &regions {
                if let Some(auth) = scan_region_linux(&mem_file, region) {
                    if let Ok(mut cache) = AUTH_LOCATION.lock() {
                        *cache = Some(MemRegion { start: region.start, end: region.end });
                    }
                    return Some(auth);
                }
            }
        }

        #[cfg(target_os = "windows")]
        {
            for region in &regions {
                if let Some(auth) = scan_region_windows(pid, region) {
                    if let Ok(mut cache) = AUTH_LOCATION.lock() {
                        *cache = Some(MemRegion { start: region.start, end: region.end });
                    }
                    return Some(auth);
                }
            }
        }

        #[cfg(not(any(target_os = "linux", target_os = "windows")))]
        let _ = regions;

        None
    })();
    eprintln!("[AUTH_SCAN] full walk took {:?}, found={}", start.elapsed(), result.is_some());
    SCAN_IN_PROGRESS.store(false, Ordering::SeqCst);
    result
}

/// Quick one-region scan used by the auth location cache fast path.
fn scan_single_region(pid: u32, region: &MemRegion) -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        let mem_file = fs::File::open(format!("/proc/{pid}/mem")).ok()?;
        scan_region_linux(&mem_file, region)
    }
    #[cfg(target_os = "windows")]
    {
        scan_region_windows(pid, region)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    { let _ = (pid, region); None }
}

// ── Shared chunk scanning logic ─────────────────────────────────────────────
// Both platforms call scan_chunk_for_auth with the raw bytes read from a chunk,
// avoiding duplication of the pattern-matching and extraction logic.

fn scan_chunk_for_auth(buf: &[u8], search_end: usize) -> Option<String> {
    for i in 0..search_end.saturating_sub(NEEDLE.len()) {
        if buf[i..i + NEEDLE.len()] != *NEEDLE {
            continue;
        }
        let acct_start = i + NEEDLE.len();
        let acct_end = acct_start + 24;
        if acct_end > search_end {
            continue;
        }
        if !buf[acct_start..acct_end].iter().all(|&b| b.is_ascii_hexdigit()) {
            continue;
        }
        let account_id = match std::str::from_utf8(&buf[acct_start..acct_end]) {
            Ok(s) => s,
            Err(_) => continue,
        };

        let remaining = &buf[acct_end..search_end];
        let url_end = remaining
            .iter()
            .position(|&b| b == 0 || b.is_ascii_whitespace() || matches!(b, b'"' | b'\'' | b'<' | b'>'))
            .unwrap_or(remaining.len());
        let same_url = &remaining[..url_end];
        // A value that runs to the end of the address is complete only when a
        // separator really follows it in the buffer (not just the buffer end).
        let url_terminated = url_end < remaining.len();
        let nonce_pos = match same_url.windows(NONCE_PREFIX.len()).position(|w| w == NONCE_PREFIX) {
            Some(p) => p,
            None => continue,
        };
        let nonce_start = acct_end + nonce_pos + NONCE_PREFIX.len();
        let nonce_end = nonce_start
            + same_url[nonce_pos + NONCE_PREFIX.len()..]
                .iter()
                .position(|&b| !b.is_ascii_alphanumeric())
                .unwrap_or(if url_terminated { same_url.len() - (nonce_pos + NONCE_PREFIX.len()) } else { 0 });
        let nonce = match std::str::from_utf8(&buf[nonce_start..nonce_end]) {
            Ok(s) => s,
            Err(_) => continue,
        };
        if nonce.is_empty() {
            continue;
        }

        let mut auth = format!("?accountId={account_id}&nonce={nonce}");

        let session_search_end = (nonce_end + SESSION_SEARCH_RANGE).min(acct_end + url_end);
        let session_region = &buf[nonce_end..session_search_end];
        if let Some(sess_pos) = session_region.windows(SESSION_PREFIX.len()).position(|w| w == SESSION_PREFIX) {
            let sess_start = nonce_end + sess_pos + SESSION_PREFIX.len();
            let sess_end = sess_start
                + session_region[sess_pos + SESSION_PREFIX.len()..]
                    .iter()
                    .position(|&b| !b.is_ascii_hexdigit())
                    .unwrap_or(if url_terminated && session_search_end == acct_end + url_end { session_region.len() - (sess_pos + SESSION_PREFIX.len()) } else { 0 });
            if sess_end > sess_start {
                if let Ok(session_id) = std::str::from_utf8(&buf[sess_start..sess_end]) {
                    if !session_id.is_empty() {
                        auth.push_str("&sessionId=");
                        auth.push_str(session_id);
                    }
                }
            }
        }

        return Some(auth);
    }
    parse_login_reply(buf, 0, search_end)
}

fn find_hex_id_24(slice: &[u8]) -> Option<String> {
    let mut pos = 0;
    while let Some(rel) = slice[pos..]
        .windows(REPLY_ID_PREFIX.len())
        .position(|w| w == REPLY_ID_PREFIX)
    {
        let id_start = pos + rel + REPLY_ID_PREFIX.len();
        let id_end = id_start + 24;
        if id_end < slice.len()
            && slice[id_start..id_end].iter().all(|&b| b.is_ascii_hexdigit())
            && slice[id_end] == b'"'
        {
            if let Ok(id_str) = std::str::from_utf8(&slice[id_start..id_end]) {
                return Some(id_str.to_ascii_lowercase());
            }
        }
        pos = pos + rel + 1;
    }
    None
}

fn parse_login_reply(buf: &[u8], from: usize, search_end: usize) -> Option<String> {
    let end = search_end.min(buf.len());
    if from >= end {
        return None;
    }

    let mut pos = from;
    while let Some(rel) = buf[pos..end]
        .windows(REPLY_NONCE_PREFIX.len())
        .position(|w| w == REPLY_NONCE_PREFIX)
    {
        let nonce_key_start = pos + rel;
        let digits_start = nonce_key_start + REPLY_NONCE_PREFIX.len();

        let mut digits_end = digits_start;
        while digits_end < end && buf[digits_end].is_ascii_digit() {
            digits_end += 1;
        }
        let digit_len = digits_end - digits_start;
        if digit_len == 0 || digit_len > MAX_REPLY_NONCE_DIGITS {
            pos = digits_start;
            continue;
        }

        let after_nonce = digits_end + REPLY_BUILD_TAIL.len();
        if after_nonce > end || &buf[digits_end..after_nonce] != REPLY_BUILD_TAIL {
            pos = digits_start;
            continue;
        }

        let nonce = match std::str::from_utf8(&buf[digits_start..digits_end]) {
            Ok(s) => s,
            Err(_) => {
                pos = digits_start;
                continue;
            }
        };

        let ahead_limit = (after_nonce + REPLY_ID_SEARCH_RANGE).min(end);
        let ahead_slice = &buf[after_nonce..ahead_limit];
        let ahead_no_nul = match ahead_slice.iter().position(|&b| b == 0) {
            Some(nul_idx) => &ahead_slice[..nul_idx],
            None => ahead_slice,
        };

        let account_id = if let Some(id) = find_hex_id_24(ahead_no_nul) {
            Some(id)
        } else {
            let behind_start = nonce_key_start
                .saturating_sub(REPLY_ID_SEARCH_RANGE)
                .max(from);
            let behind_slice = &buf[behind_start..nonce_key_start];
            let behind_no_nul = match behind_slice.iter().rposition(|&b| b == 0) {
                Some(nul_idx) => &behind_slice[nul_idx + 1..],
                None => behind_slice,
            };
            find_hex_id_24(behind_no_nul)
        };

        if let Some(id) = account_id {
            return Some(format!("?accountId={id}&nonce={nonce}"));
        }

        pos = digits_start;
    }

    None
}

// ── Linux: /proc/<pid>/maps + /proc/<pid>/mem ───────────────────────────────

#[cfg(target_os = "linux")]
pub(crate) fn readable_anonymous_regions(pid: u32) -> Option<Vec<MemRegion>> {
    let maps = fs::read_to_string(format!("/proc/{pid}/maps")).ok()?;
    let mut regions = Vec::new();
    for line in maps.lines() {
        let mut cols = line.split_whitespace();
        let range = cols.next()?;
        let perms = cols.next()?;
        if !perms.starts_with('r') {
            continue;
        }
        let _ = (cols.next(), cols.next(), cols.next());
        let path = cols.next().unwrap_or("");
        let is_anon = path.is_empty() || path.starts_with('[');
        let is_writable = perms.contains('w');
        if !is_anon && !is_writable {
            continue;
        }
        let (s, e) = range.split_once('-')?;
        let start = u64::from_str_radix(s, 16).ok()?;
        let end = u64::from_str_radix(e, 16).ok()?;
        regions.push(MemRegion { start, end });
    }
    Some(regions)
}

#[cfg(target_os = "linux")]
fn scan_region_linux(mem_file: &fs::File, region: &MemRegion) -> Option<String> {
    use std::os::unix::fs::FileExt;

    let total = (region.end - region.start) as usize;
    let mut buf = vec![0u8; CHUNK as usize];
    let stride = CHUNK - OVERLAP as u64;
    let mut offset = 0u64;

    while offset < total as u64 {
        let want = (total as u64 - offset).min(CHUNK) as usize;
        if mem_file.read_at(&mut buf[..want], region.start + offset).ok()? < want {
            break;
        }
        if let Some(auth) = scan_chunk_for_auth(&buf, want) {
            return Some(auth);
        }
        if want < CHUNK as usize {
            break;
        }
        offset += stride;
    }

    None
}

// ── Windows: VirtualQueryEx + ReadProcessMemory ─────────────────────────────

#[cfg(target_os = "windows")]
pub(crate) fn readable_anonymous_regions(pid: u32) -> Option<Vec<MemRegion>> {
    type HANDLE = *mut std::ffi::c_void;
    type BOOL = i32;
    type DWORD = u32;
    type LPCVOID = *const std::ffi::c_void;
    type SizeT = usize;

    const PROCESS_QUERY_INFORMATION: DWORD = 0x0400;
    const PROCESS_VM_READ: DWORD = 0x0010;
    const MEM_COMMIT: DWORD = 0x1000;
    const MEM_PRIVATE: DWORD = 0x20000;
    const PAGE_READONLY: DWORD = 0x02;
    const PAGE_READWRITE: DWORD = 0x04;
    const PAGE_EXECUTE_READ: DWORD = 0x20;
    const PAGE_EXECUTE_READWRITE: DWORD = 0x40;

    #[repr(C)]
    struct MEMORY_BASIC_INFORMATION {
        base_address: LPCVOID,
        allocation_base: LPCVOID,
        allocation_protect: DWORD,
        region_size: SizeT,
        state: DWORD,
        protect: DWORD,
        type_: DWORD,
    }

    extern "system" {
        fn OpenProcess(dwDesiredAccess: DWORD, bInheritHandle: BOOL, dwProcessId: DWORD) -> HANDLE;
        fn VirtualQueryEx(hProcess: HANDLE, lpAddress: LPCVOID, lpBuffer: *mut MEMORY_BASIC_INFORMATION, dwLength: SizeT) -> SizeT;
        fn CloseHandle(hObject: HANDLE) -> BOOL;
    }

    let handle = unsafe { OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid) };
    if handle.is_null() {
        return None;
    }

    let mut regions = Vec::new();
    let mut address: u64 = 0;
    loop {
        let mut mbi = MEMORY_BASIC_INFORMATION {
            base_address: std::ptr::null(),
            allocation_base: std::ptr::null(),
            allocation_protect: 0,
            region_size: 0,
            state: 0,
            protect: 0,
            type_: 0,
        };
        let ret = unsafe {
            VirtualQueryEx(
                handle,
                address as LPCVOID,
                &mut mbi,
                std::mem::size_of::<MEMORY_BASIC_INFORMATION>(),
            )
        };
        if ret == 0 {
            break;
        }
        if mbi.region_size > 0 {
            let is_readable = (mbi.protect
                & (PAGE_READONLY | PAGE_READWRITE | PAGE_EXECUTE_READ | PAGE_EXECUTE_READWRITE))
                != 0;
            let is_anon = mbi.type_ == MEM_PRIVATE;
            if is_readable && is_anon && mbi.state == MEM_COMMIT {
                regions.push(MemRegion {
                    start: address,
                    end: address + mbi.region_size as u64,
                });
            }
            address += mbi.region_size as u64;
        } else {
            break;
        }
    }

    unsafe { CloseHandle(handle); }
    if regions.is_empty() { None } else { Some(regions) }
}

#[cfg(target_os = "windows")]
fn scan_region_windows(pid: u32, region: &MemRegion) -> Option<String> {
    type HANDLE = *mut std::ffi::c_void;
    type BOOL = i32;
    type DWORD = u32;
    type LPCVOID = *const std::ffi::c_void;
    type LPVOID = *mut std::ffi::c_void;
    type SizeT = usize;
    type LpsizeT = *mut usize;

    const PROCESS_VM_READ: DWORD = 0x0010;

    extern "system" {
        fn OpenProcess(dwDesiredAccess: DWORD, bInheritHandle: BOOL, dwProcessId: DWORD) -> HANDLE;
        fn ReadProcessMemory(
            hProcess: HANDLE,
            lpBaseAddress: LPCVOID,
            lpBuffer: LPVOID,
            nSize: SizeT,
            lpNumberOfBytesRead: LpsizeT,
        ) -> BOOL;
        fn CloseHandle(hObject: HANDLE) -> BOOL;
    }

    let handle = unsafe { OpenProcess(PROCESS_VM_READ, 0, pid) };
    if handle.is_null() {
        return None;
    }

    let total = (region.end - region.start) as usize;
    let mut buf = vec![0u8; CHUNK as usize];
    let stride = CHUNK - OVERLAP as u64;
    let mut offset = 0u64;

    while offset < total as u64 {
        let want = (total as u64 - offset).min(CHUNK) as usize;
        let mut bytes_read: SizeT = 0;
        let ok = unsafe {
            ReadProcessMemory(
                handle,
                (region.start + offset) as LPCVOID,
                buf.as_mut_ptr() as LPVOID,
                want,
                &mut bytes_read as LpsizeT,
            )
        };
        if ok == 0 || bytes_read == 0 {
            break;
        }
        if let Some(auth) = scan_chunk_for_auth(&buf, bytes_read) {
            unsafe { CloseHandle(handle); }
            return Some(auth);
        }
        if bytes_read < CHUNK as usize {
            break;
        }
        offset += stride;
    }

    unsafe { CloseHandle(handle); }
    None
}

/// Score a buffer slice for EE.log-like content: lines starting with a
/// timestamp and containing known log channel tags.
fn ee_log_score(buf: &[u8]) -> usize {
    buf.split(|&b| b == b'\n')
        .filter(|l| l.len() > 12 && l[0].is_ascii_digit())
        .filter(|l| {
            let s = std::str::from_utf8(l).unwrap_or("");
            s.contains("EE [Info]: ")
                || s.contains("Sys [Info]: ")
                || s.contains("Script [Info]: ")
                || s.contains("Net [Info]: ")
                || s.contains("Game [Info]: ")
        })
        .count()
}

/// One-shot discovery: scan all anonymous readable regions for EE.log ring
/// buffer content.  Returns the VA + size of the best-scoring candidate,
/// or None if no region scores above the threshold.
///
/// `buffer_size` is set to the full discovered region size (capped at 1MB
/// as a safety ceiling — real ring buffer allocations are typically
/// 128 KB - 512 KB).  This matters because the delta-diff cycle reads
/// exactly `buffer_size` bytes every poll; if the read window is smaller
/// than the actual ring buffer, log lines written outside the window are
/// invisible until the write cursor wraps around, producing the "hella
/// delayed" riven overlay symptom.
pub fn discover_ring_buffer(pid: u32) -> Option<(u64, usize)> {
    const MIN_LOG_SCORE: usize = 3;
    const SCORE_OVERLAP: u64 = 256;
    const MAX_READ_SIZE: usize = 1024 * 1024;

    let regions = readable_anonymous_regions(pid)?;

    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::FileExt;
        let mem_file = fs::File::open(format!("/proc/{pid}/mem")).ok()?;
        let mut best_score: usize = 0;
        let mut best_va: u64 = 0;
        let mut best_end: u64 = 0;
        let mut buf = vec![0u8; CHUNK as usize];
        let stride = CHUNK - SCORE_OVERLAP;

        for region in &regions {
            let total = region.end - region.start;
            let mut offset = 0u64;
            while offset < total {
                let want = (total - offset).min(CHUNK) as usize;
                if mem_file.read_at(&mut buf[..want], region.start + offset).is_err() {
                    break;
                }
                let score = ee_log_score(&buf[..want]);
                if score > best_score {
                    best_score = score;
                    best_va = region.start + offset;
                    best_end = region.end;
                }
                if want < CHUNK as usize {
                    break;
                }
                offset += stride;
            }
        }

        if best_score < MIN_LOG_SCORE {
            return None;
        }
        let read_size = (best_end.saturating_sub(best_va)).min(MAX_READ_SIZE as u64) as usize;
        Some((best_va, read_size))
    }

    #[cfg(target_os = "windows")]
    {
        type HANDLE = *mut std::ffi::c_void;
        type BOOL = i32;
        type DWORD = u32;
        type LPCVOID = *const std::ffi::c_void;
        type LPVOID = *mut std::ffi::c_void;
        type SizeT = usize;
        type LpsizeT = *mut usize;

        const PROCESS_VM_READ: DWORD = 0x0010;

        extern "system" {
            fn OpenProcess(dwDesiredAccess: DWORD, bInheritHandle: BOOL, dwProcessId: DWORD) -> HANDLE;
            fn ReadProcessMemory(
                hProcess: HANDLE,
                lpBaseAddress: LPCVOID,
                lpBuffer: LPVOID,
                nSize: SizeT,
                lpNumberOfBytesRead: LpsizeT,
            ) -> BOOL;
            fn CloseHandle(hObject: HANDLE) -> BOOL;
        }

        let handle = unsafe { OpenProcess(PROCESS_VM_READ, 0, pid) };
        if handle.is_null() {
            return None;
        }

        let mut best_score: usize = 0;
        let mut best_va: u64 = 0;
        let mut best_end: u64 = 0;
        let mut buf = vec![0u8; CHUNK as usize];
        let stride = CHUNK - SCORE_OVERLAP;

        for region in &regions {
            let total = region.end - region.start;
            let mut offset = 0u64;
            while offset < total {
                let want = (total - offset).min(CHUNK) as usize;
                let mut bytes_read: SizeT = 0;
                let ok = unsafe {
                    ReadProcessMemory(
                        handle,
                        (region.start + offset) as LPCVOID,
                        buf.as_mut_ptr() as LPVOID,
                        want,
                        &mut bytes_read as LpsizeT,
                    )
                };
                if ok == 0 || bytes_read == 0 {
                    break;
                }
                let score = ee_log_score(&buf[..bytes_read]);
                if score > best_score {
                    best_score = score;
                    best_va = region.start + offset;
                    best_end = region.end;
                }
                if bytes_read < CHUNK as usize {
                    break;
                }
                offset += stride;
            }
        }

        unsafe { CloseHandle(handle); }
        if best_score < MIN_LOG_SCORE {
            return None;
        }
        let read_size = (best_end.saturating_sub(best_va)).min(MAX_READ_SIZE as u64) as usize;
        Some((best_va, read_size))
    }

    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    { let _ = regions; None }
}

// ── macOS ───────────────────────────────────────────────────────────────────

#[cfg(target_os = "macos")]
pub(crate) fn readable_anonymous_regions(pid: u32) -> Option<Vec<MemRegion>> {
    let _ = pid;
    None
}

#[cfg(test)]
mod tests {
    use super::{AuthSlot, parse_login_reply, scan_chunk_for_auth, CHUNK, OVERLAP};

    #[test]
    fn auth_slot_store_and_reuse() {
        let mut slot = AuthSlot::new();
        let fake_auth = "?accountId=000000000000000000000000&nonce=fakenonce123".to_string();
        assert_eq!(slot.get(), None);

        slot.store(1001, fake_auth.clone());
        assert_eq!(slot.get().as_deref(), Some(fake_auth.as_str()));
        assert_eq!(slot.get().as_deref(), Some(fake_auth.as_str()));
    }

    #[test]
    fn auth_slot_drop_on_game_exit() {
        let mut slot = AuthSlot::new();
        let fake_auth = "?accountId=000000000000000000000000&nonce=fakenonce456".to_string();
        slot.store(1001, fake_auth.clone());

        assert!(slot.sync_pid(Some(1001)));
        assert_eq!(slot.get().as_deref(), Some(fake_auth.as_str()));

        // Process exit drops the stored auth string.
        assert!(!slot.sync_pid(None));
        assert_eq!(slot.get(), None);

        // Restarting with a new PID also drops any prior string.
        slot.store(1001, fake_auth);
        assert!(slot.sync_pid(Some(2002)));
        assert_eq!(slot.get(), None);
    }

    #[test]
    fn auth_slot_generation_changes_on_drop() {
        let mut slot = AuthSlot::new();
        slot.store(1001, "?accountId=000000000000000000000000&nonce=fakenonce000".to_string());
        let before = slot.generation;
        slot.clear();
        assert_ne!(slot.generation, before);
        assert!(!slot.sync_pid(None));
        assert_ne!(slot.generation, before.wrapping_add(1));
    }

    #[test]
    fn auth_slot_drop_on_failure() {
        let mut slot = AuthSlot::new();
        let fake_auth = "?accountId=000000000000000000000000&nonce=fakenonce789".to_string();
        slot.store(1001, fake_auth);
        assert!(slot.get().is_some());

        slot.clear();
        assert_eq!(slot.get(), None);
    }

    #[test]
    fn parse_login_reply_id_after_nonce() {
        let mut buf = Vec::new();
        buf.extend_from_slice(br#"{"Nonce":123456,"BuildLabel":"2026.12.08.23.26","#);
        buf.extend_from_slice(&vec![b'x'; 750]);
        buf.extend_from_slice(br#","id":"000000000000000000000000"}"#);

        let res = parse_login_reply(&buf, 0, buf.len());
        assert_eq!(
            res.as_deref(),
            Some("?accountId=000000000000000000000000&nonce=123456")
        );
    }

    #[test]
    fn parse_login_reply_id_before_nonce() {
        let mut buf = Vec::new();
        buf.extend_from_slice(br#"{"id":"000000000000000000000000","#);
        buf.extend_from_slice(&vec![b'x'; 750]);
        buf.extend_from_slice(br#","Nonce":123456,"BuildLabel":"2026.12.08.23.26"}"#);

        let res = parse_login_reply(&buf, 0, buf.len());
        assert_eq!(
            res.as_deref(),
            Some("?accountId=000000000000000000000000&nonce=123456")
        );
    }

    #[test]
    fn parse_login_reply_rejects_null_and_missing_build_label() {
        let null_nonce = br#"{"nonce":null,"id":"000000000000000000000000"}"#;
        assert_eq!(parse_login_reply(null_nonce, 0, null_nonce.len()), None);

        let no_tail = br#"{"Nonce":123456,"Other":"abc","id":"000000000000000000000000"}"#;
        assert_eq!(parse_login_reply(no_tail, 0, no_tail.len()), None);
    }

    #[test]
    fn parse_login_reply_stops_at_nul_byte() {
        let mut buf_ahead = Vec::new();
        buf_ahead.extend_from_slice(br#"{"Nonce":123456,"BuildLabel":"2026.12.08.23.26""#);
        buf_ahead.push(0);
        buf_ahead.extend_from_slice(br#","id":"000000000000000000000000"}"#);
        assert_eq!(parse_login_reply(&buf_ahead, 0, buf_ahead.len()), None);

        let mut buf_behind = Vec::new();
        buf_behind.extend_from_slice(br#"{"id":"000000000000000000000000""#);
        buf_behind.push(0);
        buf_behind.extend_from_slice(br#","Nonce":123456,"BuildLabel":"2026.12.08.23.26"}"#);
        assert_eq!(parse_login_reply(&buf_behind, 0, buf_behind.len()), None);
    }

    #[test]
    fn parse_login_reply_rejects_23_or_25_hex_id() {
        let id_23 = br#"{"Nonce":123456,"BuildLabel":"2026.12.08.23.26","id":"00000000000000000000000"}"#;
        assert_eq!(parse_login_reply(id_23, 0, id_23.len()), None);

        let id_25 = br#"{"Nonce":123456,"BuildLabel":"2026.12.08.23.26","id":"0000000000000000000000000"}"#;
        assert_eq!(parse_login_reply(id_25, 0, id_25.len()), None);
    }

    #[test]
    fn parse_login_reply_rejects_nonce_over_30_digits() {
        let mut buf = Vec::new();
        buf.extend_from_slice(br#"{"Nonce":"#);
        buf.extend_from_slice(&vec![b'1'; 31]);
        buf.extend_from_slice(br#","BuildLabel":"2026.12.08.23.26","id":"000000000000000000000000"}"#);
        assert_eq!(parse_login_reply(&buf, 0, buf.len()), None);
    }

    #[test]
    fn login_reply_crosses_chunk_edge() {
        // A reply whose id lies past the end of the first read block must still be
        // found in the second block, because blocks overlap by OVERLAP bytes.
        let mut data = vec![b' '; CHUNK as usize + 8000];
        let nonce = b"\"Nonce\":123456,\"BuildLabel\":\"fake\"";
        let id = b"\"id\":\"000000000000000000000000\"";
        let start = CHUNK as usize - 3000;
        data[start..start + nonce.len()].copy_from_slice(nonce);
        let id_start = start + 7000;
        data[id_start..id_start + id.len()].copy_from_slice(id);
        let next = CHUNK as usize - OVERLAP;
        assert!(scan_chunk_for_auth(&data[..CHUNK as usize], CHUNK as usize).is_none());
        assert!(scan_chunk_for_auth(&data[next..], data.len() - next).is_some());
    }

    #[test]
    fn scan_chunk_falls_back_to_login_reply() {
        let buf = br#"{"Nonce":123456,"BuildLabel":"2026.12.08.23.26","id":"000000000000000000000000"}"#;
        let res = scan_chunk_for_auth(buf, buf.len());
        assert_eq!(
            res.as_deref(),
            Some("?accountId=000000000000000000000000&nonce=123456")
        );
    }

    #[test]
    fn scan_chunk_does_not_pair_across_different_urls() {
        let cross_space = b"https://first.invalid/api?accountId=000000000000000000000000 https://second.invalid/api?foo=1&nonce=999999";
        assert_eq!(scan_chunk_for_auth(cross_space, cross_space.len()), None);

        let cross_nul = b"https://first.invalid/api?accountId=000000000000000000000000\0https://second.invalid/api?foo=1&nonce=999999";
        assert_eq!(scan_chunk_for_auth(cross_nul, cross_nul.len()), None);

        // Real memory: the login code is the last item of the address, then a separator.
        let nonce_last = b"https://first.invalid/api?accountId=000000000000000000000000&nonce=111111\0more";
        assert_eq!(
            scan_chunk_for_auth(nonce_last, nonce_last.len()).as_deref(),
            Some("?accountId=000000000000000000000000&nonce=111111")
        );

        let same_url = b"https://first.invalid/api?accountId=000000000000000000000000&nonce=111111&sessionId=abcdef0123456789\0";
        assert_eq!(
            scan_chunk_for_auth(same_url, same_url.len()).as_deref(),
            Some("?accountId=000000000000000000000000&nonce=111111&sessionId=abcdef0123456789")
        );
    }
}
