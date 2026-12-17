//! TASK-125B: remove stale unpacked AppImage copies from the temporary folder.
//!
//! In "extract and run" mode the packaged app unpacks itself to
//! `<temp>/appimage_extracted_<hash>/` on every start and nothing ever removed
//! the previous copies (~514 MB each). This module deletes the stale ones at
//! start-up, from a background thread, so it can never delay or stop the app.
//!
//! A folder counts as an "unpacked app copy" only if:
//!   - its name starts with `appimage_extracted_`,
//!   - it is a real directory directly inside `temp_dir` (not a symlink),
//!   - it holds `usr/bin/kiedas-orbiter-preview`.
//!
//! Safety rules: the app's own folder is never removed; if ANY running
//! process has its program file inside a matching folder, nothing at all is
//! removed this start; processes whose `exe` cannot be read are ignored;
//! copies younger than `min_age` are skipped.

use std::path::{Path, PathBuf};
use std::time::Duration;

const COPY_PREFIX: &str = "appimage_extracted_";
const APP_BIN_RELPATH: &str = "usr/bin/kiedas-orbiter-preview";

/// True when `child` is `dir` or a path inside `dir`. Tries the lexical
/// comparison first and falls back to canonicalized paths (temp_dir may be
/// reached through a symlink such as `/tmp` -> `/private/tmp`).
fn is_inside(child: &Path, dir: &Path) -> bool {
    if child.starts_with(dir) {
        return true;
    }
    if let (Ok(c), Ok(d)) = (child.canonicalize(), dir.canonicalize()) {
        return c.starts_with(d);
    }
    false
}

fn is_unpacked_copy(entry: &std::fs::DirEntry) -> bool {
    let name = entry.file_name();
    let Some(name) = name.to_str() else {
        return false;
    };
    if !name.starts_with(COPY_PREFIX) {
        return false;
    }
    // entry.file_type() does not follow symlinks, so a symlinked folder is
    // rejected here.
    match entry.file_type() {
        Ok(file_type) => file_type.is_dir(),
        Err(_) => false,
    }
}

fn holds_app_program(copy_dir: &Path) -> bool {
    copy_dir.join(APP_BIN_RELPATH).is_file()
}

/// Returns the list of stale unpacked app copy folders that were removed.
/// Never panics: every fallible operation is checked and ignored on failure.
pub fn remove_stale_copies(
    temp_dir: &Path,
    own_exe: &Path,
    proc_dir: &Path,
    min_age: Duration,
) -> Vec<PathBuf> {
    let mut removed = Vec::new();

    let entries = match std::fs::read_dir(temp_dir) {
        Ok(entries) => entries,
        Err(_) => return removed,
    };

    let mut matches: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok())
        .filter(|entry| is_unpacked_copy(entry))
        .map(|entry| entry.path())
        .filter(|path| holds_app_program(path))
        .collect();

    if matches.is_empty() {
        return removed;
    }

    // Rule: never remove the app's own folder. This must happen before the
    // process scan, because the running app's own /proc/<pid>/exe points into
    // its own folder and would otherwise block every clean-up.
    matches.retain(|copy_dir| !is_inside(own_exe, copy_dir));

    if matches.is_empty() {
        return removed;
    }

    // Rule: if ANY running process executes a program inside a matching
    // folder, remove nothing at all this start. If proc_dir itself cannot be
    // read, skip cleanup rather than deleting a copy that may be in use.
    // Processes whose individual exe cannot be read (for example other users'
    // processes) are still ignored.
    let Ok(proc_entries) = std::fs::read_dir(proc_dir) else {
        return removed;
    };
    for entry in proc_entries.filter_map(|entry| entry.ok()) {
        let pid = entry.file_name();
        let pid = pid.to_string_lossy();
        if pid.is_empty() || !pid.bytes().all(|byte| byte.is_ascii_digit()) {
            continue;
        }
        // read_link fails for unreadable exe links; that is fine, skip it.
        let Ok(target) = std::fs::read_link(entry.path().join("exe")) else {
            continue;
        };
        if matches.iter().any(|copy_dir| is_inside(&target, copy_dir)) {
            return removed;
        }
    }

    // Rule: skip copies modified less than min_age ago (another start may
    // still be unpacking), then remove exactly the remaining folder paths.
    let now = std::time::SystemTime::now();
    for copy_dir in &matches {
        let old_enough = std::fs::symlink_metadata(copy_dir)
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|modified| now.duration_since(modified).ok())
            .map(|age| age >= min_age)
            .unwrap_or(false);
        if !old_enough {
            continue;
        }
        if std::fs::remove_dir_all(copy_dir).is_ok() {
            removed.push(copy_dir.clone());
        }
    }

    removed
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static NEXT_DIR: AtomicUsize = AtomicUsize::new(0);

    fn fresh_root(tag: &str) -> PathBuf {
        let unique = NEXT_DIR.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "stale_copies_test_{}_{}_{}",
            std::process::id(),
            tag,
            unique
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create test root");
        dir
    }

    struct RootGuard(PathBuf);
    impl Drop for RootGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn make_copy(temp_dir: &Path, name: &str, with_app_file: bool) -> PathBuf {
        let dir = temp_dir.join(name);
        fs::create_dir_all(dir.join("usr/bin")).expect("create copy dirs");
        if with_app_file {
            fs::write(dir.join(APP_BIN_RELPATH), b"stub").expect("write app file");
        }
        dir
    }

    fn make_proc_entry(proc_dir: &Path, pid: u32, exe_target: Option<&Path>) -> PathBuf {
        let dir = proc_dir.join(pid.to_string());
        fs::create_dir_all(&dir).expect("create proc entry");
        if let Some(target) = exe_target {
            std::os::unix::fs::symlink(target, dir.join("exe")).expect("create exe symlink");
        }
        dir
    }

    fn app_program_path(copy_dir: &Path) -> PathBuf {
        copy_dir.join(APP_BIN_RELPATH)
    }

    // (a) an old copy older than min_age is removed (min_age of zero).
    #[test]
    fn old_copy_with_min_age_zero_is_removed() {
        let root = fresh_root("old_removed");
        let _guard = RootGuard(root.clone());
        let temp_dir = root.join("temp");
        let proc_dir = root.join("proc");
        fs::create_dir_all(&temp_dir).expect("temp");
        fs::create_dir_all(&proc_dir).expect("proc");

        let stale = make_copy(&temp_dir, "appimage_extracted_abc123", true);
        let removed = remove_stale_copies(&temp_dir, Path::new("/nonexistent/path/app"), &proc_dir, Duration::ZERO);

        assert_eq!(removed, vec![stale.clone()], "wrong removal list");
        assert!(!stale.exists(), "stale copy still exists");
    }

    // (b) a copy that a fake process exe points into is left alone and
    // NOTHING else is removed.
    #[test]
    fn running_process_blocks_every_removal() {
        let root = fresh_root("running_blocks");
        let _guard = RootGuard(root.clone());
        let temp_dir = root.join("temp");
        let proc_dir = root.join("proc");
        fs::create_dir_all(&temp_dir).expect("temp");
        fs::create_dir_all(&proc_dir).expect("proc");

        let copy_a = make_copy(&temp_dir, "appimage_extracted_aaa", true);
        let copy_b = make_copy(&temp_dir, "appimage_extracted_bbb", true);
        make_proc_entry(&proc_dir, 4242, Some(&app_program_path(&copy_b)));

        let removed = remove_stale_copies(&temp_dir, Path::new("/nonexistent/path/app"), &proc_dir, Duration::ZERO);

        assert!(removed.is_empty(), "removed {:?}, expected nothing", removed);
        assert!(copy_a.exists(), "copy A was removed while a process was running inside copy B");
        assert!(copy_b.exists(), "running copy was removed");
    }

    // (c) a process with no readable exe does not stop removal.
    #[test]
    fn unreadable_exe_does_not_stop_removal() {
        let root = fresh_root("unreadable_exe");
        let _guard = RootGuard(root.clone());
        let temp_dir = root.join("temp");
        let proc_dir = root.join("proc");
        fs::create_dir_all(&temp_dir).expect("temp");
        fs::create_dir_all(&proc_dir).expect("proc");

        let stale = make_copy(&temp_dir, "appimage_extracted_abc123", true);
        // A proc entry with no exe symlink at all: read_link fails, as it does
        // for another user's processes on a real system.
        make_proc_entry(&proc_dir, 111, None);
        // An exe pointing somewhere unrelated must also be ignored.
        make_proc_entry(&proc_dir, 112, Some(&root.join("something-else")));

        let removed = remove_stale_copies(&temp_dir, Path::new("/nonexistent/path/app"), &proc_dir, Duration::ZERO);

        assert_eq!(removed, vec![stale.clone()], "wrong removal list");
        assert!(!stale.exists(), "stale copy still exists");
    }

    // (d) the app's own folder is kept.
    #[test]
    fn own_folder_is_kept() {
        let root = fresh_root("own_kept");
        let _guard = RootGuard(root.clone());
        let temp_dir = root.join("temp");
        let proc_dir = root.join("proc");
        fs::create_dir_all(&temp_dir).expect("temp");
        fs::create_dir_all(&proc_dir).expect("proc");

        let own = make_copy(&temp_dir, "appimage_extracted_self", true);
        let stale = make_copy(&temp_dir, "appimage_extracted_abc123", true);
        let own_exe = app_program_path(&own);

        let removed = remove_stale_copies(&temp_dir, &own_exe, &proc_dir, Duration::ZERO);

        assert!(removed.contains(&stale), "stale copy not removed; removed {:?}", removed);
        assert!(!removed.contains(&own), "own folder was reported as removed; removed {:?}", removed);
        assert!(own.exists(), "own folder was removed");
        assert!(app_program_path(&own).exists(), "own app file missing after tidy-up");
        assert!(!stale.exists(), "stale copy still exists");
    }

    // (e) a symlinked appimage_extracted_x, a folder without the app file, an
    // unrelated folder and an unrelated file are untouched.
    #[test]
    fn non_matches_are_untouched() {
        let root = fresh_root("non_matches");
        let _guard = RootGuard(root.clone());
        let temp_dir = root.join("temp");
        let proc_dir = root.join("proc");
        fs::create_dir_all(&temp_dir).expect("temp");
        fs::create_dir_all(&proc_dir).expect("proc");
        fs::create_dir_all(root.join("symlink_target")).expect("symlink target");

        // Symlinked copy (with app file behind the link) must not be touched.
        let linked_target = make_copy(&root.join("symlink_target"), "appimage_extracted_x", true);
        let symlinked = root.join("symlink_target").join("link_appimage_extracted_x");
        std::os::unix::fs::symlink(&linked_target, &symlinked).expect("create symlink");

        let no_app_file = make_copy(&temp_dir, "appimage_extracted_nofile", false);
        let unrelated_dir = temp_dir.join("unrelated_folder");
        fs::create_dir_all(&unrelated_dir).expect("unrelated dir");
        let unrelated_file = temp_dir.join("unrelated.txt");
        fs::write(&unrelated_file, b"keep me").expect("unrelated file");

        // A stale copy so we know the tidy-up actually ran.
        let stale = make_copy(&temp_dir, "appimage_extracted_abc123", true);

        let removed = remove_stale_copies(&temp_dir, Path::new("/nonexistent/path/app"), &proc_dir, Duration::ZERO);

        assert_eq!(removed, vec![stale.clone()], "wrong removal list");
        assert!(symlinked.symlink_metadata().is_ok(), "symlinked copy was removed");
        assert!(linked_target.exists(), "symlink target was removed");
        assert!(no_app_file.exists(), "folder without app file was removed");
        assert!(unrelated_dir.exists(), "unrelated folder was removed");
        assert!(unrelated_file.exists(), "unrelated file was removed");
        assert!(!stale.exists(), "stale copy still exists");
    }

    // (f) a copy younger than min_age is kept.
    #[test]
    fn young_copy_is_kept() {
        let root = fresh_root("young_kept");
        let _guard = RootGuard(root.clone());
        let temp_dir = root.join("temp");
        let proc_dir = root.join("proc");
        fs::create_dir_all(&temp_dir).expect("temp");
        fs::create_dir_all(&proc_dir).expect("proc");

        let young = make_copy(&temp_dir, "appimage_extracted_new", true);

        let removed = remove_stale_copies(&temp_dir, Path::new("/nonexistent/path/app"), &proc_dir, Duration::from_secs(60));

        assert!(removed.is_empty(), "removed {:?}, expected nothing", removed);
        assert!(young.exists(), "young copy was removed");
    }

    // (g) if proc_dir itself cannot be read, cleanup is skipped.
    #[test]
    fn unreadable_proc_dir_skips_cleanup() {
        let root = fresh_root("unreadable_proc");
        let _guard = RootGuard(root.clone());
        let temp_dir = root.join("temp");
        let missing_proc_dir = root.join("missing_proc");
        fs::create_dir_all(&temp_dir).expect("temp");

        let stale = make_copy(&temp_dir, "appimage_extracted_abc123", true);

        let removed = remove_stale_copies(&temp_dir, Path::new("/nonexistent/path/app"), &missing_proc_dir, Duration::ZERO);

        assert!(removed.is_empty(), "removed {:?}, expected nothing", removed);
        assert!(stale.exists(), "stale copy was removed when proc_dir could not be read");
    }
}
