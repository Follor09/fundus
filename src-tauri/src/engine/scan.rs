use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use super::{Excludes, Index, ScanStats, path_is_excluded};

pub fn reconcile(
    index: &mut Index,
    roots: &[PathBuf],
    excludes: &Excludes,
    force: bool,
) -> ScanStats {
    let mut stats = ScanStats::default();
    for root in roots {
        if path_is_excluded(root, roots, excludes) {
            continue;
        }
        if !root.exists() {
            index.remove_tree(root);
            continue;
        }
        index.ensure_root_entry(root);
        if root.is_file() {
            continue;
        }
        let mut stack = vec![root.clone()];
        while let Some(dir) = stack.pop() {
            let visit = index.visit_dir(&dir, roots, excludes, force);
            if visit.listed {
                stats.dirs_listed += 1;
            }
            stats.errors += visit.errors;
            stack.extend(visit.children);
        }
    }
    stats
}

pub fn reconcile_shared(
    index: &Mutex<Index>,
    roots: &[PathBuf],
    excludes: &Excludes,
    force: bool,
    stop: &AtomicBool,
) -> ScanStats {
    let mut stats = ScanStats::default();
    for root in roots {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        if path_is_excluded(root, roots, excludes) {
            continue;
        }
        {
            let mut guard = index.lock().unwrap_or_else(|err| err.into_inner());
            if !root.exists() {
                guard.remove_tree(root);
                continue;
            }
            guard.ensure_root_entry(root);
            if root.is_file() {
                continue;
            }
        }
        let mut stack = vec![root.clone()];
        while let Some(dir) = stack.pop() {
            if stop.load(Ordering::Relaxed) {
                return stats;
            }
            let visit = {
                let mut guard = index.lock().unwrap_or_else(|err| err.into_inner());
                guard.visit_dir(&dir, roots, excludes, force)
            };
            if visit.listed {
                stats.dirs_listed += 1;
            }
            stats.errors += visit.errors;
            stack.extend(visit.children);
        }
    }
    stats
}
