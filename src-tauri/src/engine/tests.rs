use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Mutex, mpsc};
use std::time::{Duration, Instant};

use std::fs::FileTimes;
use std::time::UNIX_EPOCH;
use tempfile::tempdir;

use super::search::glob_match;
use super::*;

fn set_mtime(path: &std::path::Path, secs: u64) {
    let modified = UNIX_EPOCH + Duration::from_secs(secs);
    fs::set_times(path, FileTimes::new().set_modified(modified)).unwrap();
}

fn excludes_with(names: &[&str], prefixes: &[PathBuf]) -> Excludes {
    Excludes {
        names: names.iter().map(|name| name.to_lowercase()).collect(),
        prefixes: prefixes.to_vec(),
    }
}

fn query(text: &str) -> SearchQuery {
    SearchQuery {
        text: text.into(),
        ..SearchQuery::default()
    }
}

#[test]
fn substring_wildcard_extension_kind_and_sort() {
    let mut index = Index::new();
    index.insert_synthetic("/data", "a.txt", 30, 50, false);
    index.insert_synthetic("/data", "b.txt", 10, 100, false);
    index.insert_synthetic("/data", "c.txt", 20, 200, false);
    index.insert_synthetic("/data", "my report.pdf", 5, 10, false);
    index.insert_synthetic("/data/projects", "readme.txt", 1, 1, false);
    index.insert_synthetic("/data", "pictures", 0, 1, true);
    index.insert_synthetic("/data", "Übung.txt", 2, 2, false);
    index.insert_synthetic("/data", "archive.tar.gz", 9, 9, false);

    let names = |text: &str| {
        index
            .search(&query(text))
            .hits
            .into_iter()
            .map(|hit| hit.name)
            .collect::<Vec<_>>()
    };

    assert_eq!(names("report pdf"), vec!["my report.pdf".to_string()]);
    assert!(names("report txt").is_empty());
    assert_eq!(names("\"my report\""), vec!["my report.pdf".to_string()]);
    assert_eq!(names("übung"), vec!["Übung.txt".to_string()]);
    assert_eq!(names("*.pdf"), vec!["my report.pdf".to_string()]);
    assert_eq!(names("*.tar.gz"), vec!["archive.tar.gz".to_string()]);
    assert_eq!(names("type:folder"), vec!["pictures".to_string()]);
    assert!(names("type:file type:folder").is_empty());

    let mut path_query = query("proj");
    path_query.match_path = false;
    assert!(index.search(&path_query).hits.is_empty());
    path_query.match_path = true;
    assert_eq!(index.search(&path_query).hits[0].name, "readme.txt");

    let mut by_size = query("txt");
    by_size.extensions = vec!["txt".into()];
    by_size.sort = "size".into();
    by_size.ascending = false;
    by_size.limit = 2;
    let sized = index.search(&by_size);
    assert!(sized.total >= 2);
    assert_eq!(sized.hits.len(), 2);
    assert!(sized.hits[0].size >= sized.hits[1].size);

    let mut by_name = query(".txt");
    by_name.sort = "name".into();
    by_name.ascending = true;
    let named = index.search(&by_name);
    let got: Vec<_> = named.hits.iter().map(|hit| hit.name_lower()).collect();
    let mut sorted = got.clone();
    sorted.sort();
    assert_eq!(got, sorted);
}

trait NameLower {
    fn name_lower(&self) -> String;
}

impl NameLower for SearchHit {
    fn name_lower(&self) -> String {
        self.name.to_lowercase()
    }
}

#[test]
fn glob_matcher_covers_stars_and_questions() {
    assert!(glob_match("*", "anything"));
    assert!(glob_match("*.txt", "a.txt"));
    assert!(!glob_match("*.txt", "a.txt.bak"));
    assert!(glob_match("a?c", "abc"));
    assert!(!glob_match("a?c", "ac"));
    assert!(glob_match("*a*b*", "zzayyb"));
    assert!(glob_match("*.tar.gz", "archive.tar.gz"));
    assert!(!glob_match("*.tar.gz", "archive.tar"));
}

#[test]
fn scan_respects_excludes_and_directory_mtime() {
    let temp = tempdir().unwrap();
    let root = temp.path().to_path_buf();
    fs::create_dir_all(root.join("sub")).unwrap();
    fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
    fs::create_dir_all(root.join("skip")).unwrap();
    fs::create_dir_all(root.join("target")).unwrap();
    fs::write(root.join("a.txt"), b"a").unwrap();
    fs::write(root.join("sub").join("b.txt"), b"b").unwrap();
    fs::write(root.join("node_modules").join("pkg").join("index.js"), b"x").unwrap();
    fs::write(root.join("skip").join("hidden.txt"), b"h").unwrap();
    fs::write(root.join("target").join("secret.txt"), b"s").unwrap();
    fs::write(root.join("target.txt"), b"keep").unwrap();
    fs::write(root.join("Übung.txt"), "ä".as_bytes()).unwrap();

    let excludes = excludes_with(&["node_modules", "target"], &[root.join("skip")]);
    let roots = vec![root.clone()];
    let mut index = Index::new();
    let first = index.reconcile(&roots, &excludes, false);
    assert!(first.dirs_listed >= 2);
    assert!(index.search(&query("a.txt")).total >= 1);
    assert_eq!(index.search(&query("b.txt")).hits[0].name, "b.txt");
    assert_eq!(index.search(&query("übung")).hits.len(), 1);
    assert_eq!(index.search(&query("index.js")).total, 0);
    assert_eq!(index.search(&query("hidden.txt")).total, 0);
    assert_eq!(index.search(&query("secret.txt")).total, 0);
    assert_eq!(index.search(&query("target.txt")).hits.len(), 1);
    let root_name = root.file_name().unwrap().to_string_lossy().to_string();
    assert_eq!(index.search(&query(&root_name)).hits.len(), 1);

    let second = index.reconcile(&roots, &excludes, false);
    assert_eq!(second.dirs_listed, 0);
    assert_eq!(index.search(&query("a.txt")).total, 1);

    fs::write(root.join("c.txt"), b"c").unwrap();
    set_mtime(&root, 9_000_000_000);
    let third = index.reconcile(&roots, &excludes, false);
    assert!(third.dirs_listed >= 1);
    assert_eq!(index.search(&query("c.txt")).hits.len(), 1);

    fs::remove_file(root.join("a.txt")).unwrap();
    set_mtime(&root, 9_000_000_100);
    index.reconcile(&roots, &excludes, false);
    assert_eq!(index.search(&query("a.txt")).total, 0);

    fs::rename(root.join("c.txt"), root.join("d.txt")).unwrap();
    set_mtime(&root, 9_000_000_200);
    index.reconcile(&roots, &excludes, false);
    assert_eq!(index.search(&query("c.txt")).total, 0);
    assert_eq!(
        index.search(&query("d.txt")).hits[0].path,
        root.join("d.txt").to_string_lossy()
    );
}

#[test]
fn shared_reconcile_matches_direct_reconcile() {
    let temp = tempdir().unwrap();
    fs::write(temp.path().join("one.txt"), b"1").unwrap();
    let roots = vec![temp.path().to_path_buf()];
    let excludes = Excludes::default();
    let index = Mutex::new(Index::new());
    let stats = reconcile_shared(&index, &roots, &excludes, false, &AtomicBool::new(false));
    assert!(stats.dirs_listed >= 1);
    let guard = index.lock().unwrap();
    assert_eq!(guard.search(&query("one.txt")).hits.len(), 1);
}

#[test]
fn apply_event_adds_renames_and_removes() {
    let temp = tempdir().unwrap();
    let root = temp.path().to_path_buf();
    fs::write(root.join("seed.txt"), b"s").unwrap();
    let roots = vec![root.clone()];
    let excludes = Excludes::default();
    let mut index = Index::new();
    index.reconcile(&roots, &excludes, false);

    let created = root.join("alpha.txt");
    fs::write(&created, b"hi").unwrap();
    index.apply_fs_event(&created, &roots, &excludes);
    assert_eq!(index.search(&query("alpha.txt")).hits.len(), 1);

    let renamed = root.join("beta.txt");
    fs::rename(&created, &renamed).unwrap();
    index.apply_fs_event(&created, &roots, &excludes);
    index.apply_fs_event(&renamed, &roots, &excludes);
    assert_eq!(index.search(&query("alpha.txt")).total, 0);
    assert_eq!(index.search(&query("beta.txt")).hits.len(), 1);

    fs::remove_file(&renamed).unwrap();
    index.apply_fs_event(&renamed, &roots, &excludes);
    assert_eq!(index.search(&query("beta.txt")).total, 0);
}

#[test]
fn index_roundtrip_preserves_search() {
    let temp = tempdir().unwrap();
    let root = temp.path().to_path_buf();
    fs::create_dir(root.join("nested")).unwrap();
    fs::write(root.join("nested").join("note.txt"), b"n").unwrap();
    let mut index = Index::new();
    index.reconcile(&[root.clone()], &Excludes::default(), false);
    let (bytes, _) = save_index_bytes(&mut index).unwrap();
    let file = temp.path().join("index.bin");
    write_index_file(&file, &bytes).unwrap();
    let loaded = load_index(&file).unwrap();
    assert!(!loaded.dirty);
    let hit = &loaded.search(&query("note.txt")).hits[0];
    assert_eq!(
        hit.path,
        root.join("nested").join("note.txt").to_string_lossy()
    );
    assert_eq!(hit.ext, "txt");
    assert!(!hit.is_dir);
}

#[test]
fn live_watch_create_rename_delete() {
    let temp = tempdir().unwrap();
    let root = temp.path().to_path_buf();
    fs::write(root.join("seed.txt"), b"s").unwrap();
    let roots = vec![root.clone()];
    let excludes = Excludes::default();
    let mut index = Index::new();
    index.reconcile(&roots, &excludes, false);

    let (tx, rx) = mpsc::channel();
    let guard = start_watching(&roots, Duration::from_millis(80), tx).unwrap();

    let alpha = root.join("alpha.txt");
    fs::write(&alpha, b"hi").unwrap();
    pump(
        &rx,
        &mut index,
        &roots,
        &excludes,
        Duration::from_secs(5),
        |index| index.search(&query("alpha.txt")).total == 1,
    );
    assert_eq!(index.search(&query("alpha.txt")).total, 1);

    let beta = root.join("beta.txt");
    fs::rename(&alpha, &beta).unwrap();
    pump(
        &rx,
        &mut index,
        &roots,
        &excludes,
        Duration::from_secs(5),
        |index| {
            index.search(&query("beta.txt")).total == 1
                && index.search(&query("alpha.txt")).total == 0
        },
    );
    assert_eq!(index.search(&query("beta.txt")).total, 1);
    assert_eq!(index.search(&query("alpha.txt")).total, 0);

    fs::remove_file(&beta).unwrap();
    pump(
        &rx,
        &mut index,
        &roots,
        &excludes,
        Duration::from_secs(5),
        |index| index.search(&query("beta.txt")).total == 0,
    );
    assert_eq!(index.search(&query("beta.txt")).total, 0);
    drop(guard);
}

fn pump(
    rx: &mpsc::Receiver<WatchMsg>,
    index: &mut Index,
    roots: &[PathBuf],
    excludes: &Excludes,
    budget: Duration,
    done: impl Fn(&Index) -> bool,
) {
    let deadline = Instant::now() + budget;
    while Instant::now() < deadline {
        if done(index) {
            return;
        }
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(WatchMsg::Paths(paths)) => {
                for path in paths {
                    index.apply_fs_event(&path, roots, excludes);
                }
            }
            Ok(WatchMsg::Failed(err)) => panic!("watcher failed: {err}"),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => return,
        }
    }
}

#[test]
fn selective_search_stays_interactive_on_a_large_index() {
    let count = if cfg!(debug_assertions) {
        50_000
    } else {
        300_000
    };
    let budget_ms = if cfg!(debug_assertions) { 800 } else { 50 };
    let mut index = Index::new();
    for i in 0..count {
        let name = if i % 10_000 == 0 {
            format!("quarterly-report-{i}.pdf")
        } else {
            format!("notes-{i}.txt")
        };
        index.insert_synthetic("/data", &name, i as u64, i as i64, false);
    }
    let started = Instant::now();
    let outcome = index.search(&query("quarterly-report"));
    let elapsed = started.elapsed();
    assert_eq!(outcome.total, count / 10_000);
    assert!(
        elapsed.as_millis() < budget_ms,
        "search took {}ms (budget {budget_ms}ms, {count} files)",
        elapsed.as_millis()
    );
}

#[test]
fn join_and_normalize_paths() {
    assert_eq!(join_path("/", "a.txt"), "/a.txt");
    assert_eq!(join_path("/tmp", "a.txt"), "/tmp/a.txt");
    assert_eq!(join_path("C:\\Users", "a.txt"), "C:\\Users\\a.txt");
    assert_eq!(normalize(PathBuf::from("/tmp/foo/").as_path()), "/tmp/foo");
}

#[test]
fn update_mode_names_the_fallback() {
    assert_eq!(update_mode(true), "watch");
    assert_eq!(update_mode(false), "poll");
}
