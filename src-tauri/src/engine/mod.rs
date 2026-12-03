mod persist;
mod scan;
mod search;
mod watch;

pub use persist::{load_index, save_index_bytes, write_index_file};
pub use scan::{reconcile, reconcile_shared};
pub use search::{SearchHit, SearchOutcome, SearchQuery};
pub use watch::{POLL_INTERVAL, WatchGuard, WatchMsg, start_watching, update_mode};

use std::collections::{HashMap, HashSet};
use std::fs::{self, Metadata};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const NONE: u32 = u32::MAX;

#[derive(Clone, Debug)]
pub struct DirRec {
    pub path: String,
    pub path_lower: String,
    pub parent: u32,
    pub mtime: i64,
    pub listed: bool,
    pub structural: bool,
}

#[derive(Clone, Debug)]
pub struct Entry {
    pub name: String,
    pub name_lower: String,
    pub path_lower: String,
    pub ext: String,
    pub parent_dir: u32,
    pub size: u64,
    pub modified_ms: i64,
    pub is_dir: bool,
    pub alive: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Excludes {
    pub names: HashSet<String>,
    pub prefixes: Vec<PathBuf>,
}

#[derive(Debug, Default)]
pub struct Visit {
    pub children: Vec<PathBuf>,
    pub listed: bool,
    pub errors: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ScanStats {
    pub dirs_listed: u64,
    pub errors: u64,
}

pub struct Index {
    pub(crate) dirs: Vec<DirRec>,
    pub(crate) entries: Vec<Entry>,
    pub(crate) dir_index: HashMap<String, u32>,
    pub(crate) entry_index: HashMap<String, u32>,
    pub(crate) children: HashMap<u32, HashMap<String, u32>>,
    pub dirty: bool,
    pub epoch: u64,
    alive_count: usize,
}

impl Default for Index {
    fn default() -> Self {
        Self::new()
    }
}

impl Index {
    pub fn new() -> Self {
        Self {
            dirs: Vec::new(),
            entries: Vec::new(),
            dir_index: HashMap::new(),
            entry_index: HashMap::new(),
            children: HashMap::new(),
            dirty: false,
            epoch: 0,
            alive_count: 0,
        }
    }

    pub fn len(&self) -> usize {
        self.alive_count
    }

    pub fn is_empty(&self) -> bool {
        self.alive_count == 0
    }

    pub fn search(&self, query: &SearchQuery) -> SearchOutcome {
        search::search(self, query)
    }

    pub fn reconcile(&mut self, roots: &[PathBuf], excludes: &Excludes, force: bool) -> ScanStats {
        scan::reconcile(self, roots, excludes, force)
    }

    pub fn apply_fs_event(&mut self, path: &Path, roots: &[PathBuf], excludes: &Excludes) {
        if !under_any_root(path, roots) {
            return;
        }
        if path_is_excluded(path, roots, excludes) {
            self.remove_tree(path);
            return;
        }
        match fs::symlink_metadata(path) {
            Err(_) => self.remove_tree(path),
            Ok(meta) => {
                if meta.file_type().is_symlink() || meta.is_file() {
                    self.upsert_file(path, &meta);
                } else if meta.is_dir() {
                    let _ = self.visit_dir(path, roots, excludes, true);
                }
            }
        }
    }

    pub fn remove_tree(&mut self, path: &Path) {
        let key = normalize(path);
        let prefix = child_prefix(&key);
        let entry_keys: Vec<String> = self
            .entry_index
            .keys()
            .filter(|k| *k == &key || k.starts_with(&prefix))
            .cloned()
            .collect();
        for entry_key in entry_keys {
            if let Some(id) = self.entry_index.remove(&entry_key) {
                self.kill_entry(id);
            }
        }
        let dir_keys: Vec<String> = self
            .dir_index
            .keys()
            .filter(|k| *k == &key || k.starts_with(&prefix))
            .cloned()
            .collect();
        for dir_key in dir_keys {
            if let Some(id) = self.dir_index.remove(&dir_key) {
                self.dirs[id as usize].path.clear();
                self.children.remove(&id);
            }
        }
        self.touch();
    }

    pub(crate) fn visit_dir(
        &mut self,
        dir: &Path,
        roots: &[PathBuf],
        excludes: &Excludes,
        force: bool,
    ) -> Visit {
        let mut visit = Visit::default();
        let meta = match fs::symlink_metadata(dir) {
            Ok(meta) => meta,
            Err(_) => {
                self.remove_tree(dir);
                return visit;
            }
        };
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return visit;
        }
        let dir_id = self.ensure_dir(dir);
        let mtime = mtime_secs(&meta);
        let listed = self.dirs[dir_id as usize].listed;
        let recorded = self.dirs[dir_id as usize].mtime;
        if !force && listed && recorded == mtime {
            visit.children = self.child_dir_paths(dir_id);
            return visit;
        }
        let entries: Vec<_> = match fs::read_dir(dir) {
            Ok(reader) => reader.collect(),
            Err(_) => {
                visit.errors = 1;
                return visit;
            }
        };
        let mut seen = HashSet::new();
        let mut children = Vec::new();
        for result in entries {
            let Ok(ent) = result else {
                visit.errors += 1;
                continue;
            };
            let name = ent.file_name().to_string_lossy().into_owned();
            if name.is_empty() || name == "." || name == ".." {
                continue;
            }
            let child_path = ent.path();
            let file_type = ent.file_type().ok();
            let is_symlink = file_type.as_ref().is_some_and(|kind| kind.is_symlink());
            let is_dir = file_type.as_ref().is_some_and(|kind| kind.is_dir());
            if (is_dir && !is_symlink && path_is_excluded(&child_path, roots, excludes))
                || excludes.prefixes.iter().any(|prefix| child_path == *prefix)
            {
                self.remove_tree(&child_path);
                continue;
            }
            let child_meta = ent.metadata().ok();
            let size = if is_dir || is_symlink {
                0
            } else {
                child_meta.as_ref().map(Metadata::len).unwrap_or(0)
            };
            let modified = child_meta.as_ref().and_then(mtime_ms).unwrap_or(0);
            self.upsert_child(dir_id, &name, is_dir && !is_symlink, size, modified);
            seen.insert(name);
            if is_dir && !is_symlink {
                children.push(child_path);
            }
        }
        let existing: Vec<String> = self
            .children
            .get(&dir_id)
            .map(|map| map.keys().cloned().collect())
            .unwrap_or_default();
        let parent_path = self.dirs[dir_id as usize].path.clone();
        for name in existing {
            if !seen.contains(&name) {
                let child = PathBuf::from(join_path(&parent_path, &name));
                self.remove_tree(&child);
            }
        }
        if let Some(slot) = self.dirs.get_mut(dir_id as usize) {
            slot.mtime = mtime;
            slot.listed = true;
            slot.structural = false;
        }
        self.touch();
        visit.children = children;
        visit.listed = true;
        visit
    }

    pub fn ensure_root_entry(&mut self, root: &Path) {
        match fs::symlink_metadata(root) {
            Ok(meta) if meta.is_file() || meta.file_type().is_symlink() => {
                self.upsert_file(root, &meta);
            }
            Ok(meta) if meta.is_dir() => {
                let _ = self.ensure_dir(root);
                self.ensure_dir_entry(root, Some(&meta));
            }
            _ => self.remove_tree(root),
        }
    }

    fn ensure_dir_entry(&mut self, path: &Path, meta: Option<&Metadata>) {
        let name = file_name(path);
        let parent_id = match path.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => self.ensure_dir(parent),
            _ => NONE,
        };
        let modified = meta.and_then(mtime_ms).unwrap_or(0);
        self.upsert_child(parent_id, &name, true, 0, modified);
    }

    fn upsert_file(&mut self, path: &Path, meta: &Metadata) {
        let Some(parent) = path.parent() else {
            return;
        };
        if parent.as_os_str().is_empty() {
            return;
        }
        let parent_id = self.ensure_dir(parent);
        let name = file_name(path);
        let modified = mtime_ms(meta).unwrap_or(0);
        let size = if meta.is_file() { meta.len() } else { 0 };
        self.upsert_child(parent_id, &name, false, size, modified);
    }

    fn upsert_child(
        &mut self,
        parent_id: u32,
        name: &str,
        is_dir: bool,
        size: u64,
        modified_ms: i64,
    ) {
        let path_key = entry_key(parent_id, name, &self.dirs);
        if let Some(id) = self.entry_index.get(&path_key).copied() {
            let entry = &mut self.entries[id as usize];
            let was_alive = entry.alive;
            entry.alive = true;
            entry.is_dir = is_dir;
            entry.size = size;
            entry.modified_ms = modified_ms;
            entry.ext = if is_dir {
                String::new()
            } else {
                extension_of(name)
            };
            if !was_alive {
                self.alive_count += 1;
            }
            self.touch();
            return;
        }
        let path_lower = path_lower_for(parent_id, name, &self.dirs);
        let id = self.entries.len() as u32;
        self.entries.push(Entry {
            name_lower: name.to_lowercase(),
            ext: if is_dir {
                String::new()
            } else {
                extension_of(name)
            },
            name: name.to_string(),
            path_lower,
            parent_dir: parent_id,
            size,
            modified_ms,
            is_dir,
            alive: true,
        });
        self.entry_index.insert(path_key, id);
        if parent_id != NONE {
            self.children
                .entry(parent_id)
                .or_default()
                .insert(name.to_string(), id);
        }
        self.alive_count += 1;
        self.touch();
    }

    fn ensure_dir(&mut self, path: &Path) -> u32 {
        let key = normalize(path);
        if let Some(id) = self.dir_index.get(&key).copied() {
            return id;
        }
        let parent = match path.parent() {
            Some(parent) if !parent.as_os_str().is_empty() && normalize(parent) != key => {
                self.ensure_dir(parent)
            }
            _ => NONE,
        };
        let id = self.dirs.len() as u32;
        self.dirs.push(DirRec {
            path_lower: lower_path(&key),
            path: key.clone(),
            parent,
            mtime: 0,
            listed: false,
            structural: true,
        });
        self.dir_index.insert(key, id);
        id
    }

    fn child_dir_paths(&self, dir_id: u32) -> Vec<PathBuf> {
        let Some(map) = self.children.get(&dir_id) else {
            return Vec::new();
        };
        let parent = &self.dirs[dir_id as usize].path;
        let mut paths = Vec::new();
        for (name, id) in map {
            let entry = &self.entries[*id as usize];
            if entry.alive && entry.is_dir {
                paths.push(PathBuf::from(join_path(parent, name)));
            }
        }
        paths
    }

    fn kill_entry(&mut self, id: u32) {
        let entry = &self.entries[id as usize];
        if !entry.alive {
            return;
        }
        let parent = entry.parent_dir;
        let name = entry.name.clone();
        self.entries[id as usize].alive = false;
        if parent != NONE {
            if let Some(map) = self.children.get_mut(&parent) {
                if map.get(&name) == Some(&id) {
                    map.remove(&name);
                }
            }
        }
        self.alive_count = self.alive_count.saturating_sub(1);
    }

    pub(crate) fn touch(&mut self) {
        self.dirty = true;
        self.epoch = self.epoch.wrapping_add(1);
    }

    pub fn compact(&mut self) {
        let mut dir_map: HashMap<u32, u32> = HashMap::new();
        let mut new_dirs = Vec::new();
        for (old, dir) in self.dirs.iter().enumerate() {
            if dir.path.is_empty() {
                continue;
            }
            dir_map.insert(old as u32, new_dirs.len() as u32);
            new_dirs.push(dir.clone());
        }
        for dir in &mut new_dirs {
            dir.parent = remap(dir.parent, &dir_map);
        }
        let mut new_entries = Vec::new();
        for entry in self.entries.iter().filter(|entry| entry.alive) {
            let mut copy = entry.clone();
            copy.parent_dir = remap(copy.parent_dir, &dir_map);
            new_entries.push(copy);
        }
        self.dirs = new_dirs;
        self.entries = new_entries;
        self.rebuild_maps();
    }

    pub(crate) fn rebuild_maps(&mut self) {
        self.dir_index.clear();
        self.entry_index.clear();
        self.children.clear();
        for (id, dir) in self.dirs.iter_mut().enumerate() {
            dir.path_lower = lower_path(&dir.path);
            self.dir_index.insert(dir.path.clone(), id as u32);
        }
        for (id, entry) in self.entries.iter_mut().enumerate() {
            entry.name_lower = entry.name.to_lowercase();
            entry.ext = if entry.is_dir {
                String::new()
            } else {
                extension_of(&entry.name)
            };
            entry.path_lower = path_lower_for(entry.parent_dir, &entry.name, &self.dirs);
            let key = entry_key(entry.parent_dir, &entry.name, &self.dirs);
            self.entry_index.insert(key, id as u32);
            if entry.parent_dir != NONE {
                self.children
                    .entry(entry.parent_dir)
                    .or_default()
                    .insert(entry.name.clone(), id as u32);
            }
        }
        self.alive_count = self.entries.len();
    }

    pub fn display_path(&self, entry: &Entry) -> String {
        if entry.parent_dir == NONE {
            return entry.name.clone();
        }
        join_path(&self.dirs[entry.parent_dir as usize].path, &entry.name)
    }

    pub fn parent_path(&self, entry: &Entry) -> String {
        if entry.parent_dir == NONE {
            return String::new();
        }
        self.dirs[entry.parent_dir as usize].path.clone()
    }

    #[cfg(test)]
    pub fn insert_synthetic(
        &mut self,
        dir: &str,
        name: &str,
        size: u64,
        modified_ms: i64,
        is_dir: bool,
    ) {
        let parent = self.ensure_dir(Path::new(dir));
        self.dirs[parent as usize].structural = false;
        self.dirs[parent as usize].listed = true;
        self.upsert_child(parent, name, is_dir, size, modified_ms);
    }
}

fn remap(id: u32, map: &HashMap<u32, u32>) -> u32 {
    if id == NONE {
        NONE
    } else {
        map.get(&id).copied().unwrap_or(NONE)
    }
}

pub fn path_is_excluded(path: &Path, roots: &[PathBuf], excludes: &Excludes) -> bool {
    if roots.iter().any(|root| root == path) {
        return false;
    }
    if excludes
        .prefixes
        .iter()
        .any(|prefix| path == prefix || path.starts_with(prefix))
    {
        return true;
    }
    if let Some(root) = roots.iter().find(|root| path.starts_with(root)) {
        if let Ok(relative) = path.strip_prefix(root) {
            for component in relative.components() {
                if let std::path::Component::Normal(name) = component {
                    if excludes
                        .names
                        .contains(&name.to_string_lossy().to_lowercase())
                    {
                        return true;
                    }
                }
            }
        }
    }
    false
}

fn under_any_root(path: &Path, roots: &[PathBuf]) -> bool {
    roots
        .iter()
        .any(|root| path == root || path.starts_with(root))
}

pub fn normalize(path: &Path) -> String {
    let raw = path.to_string_lossy().into_owned();
    if raw.len() <= 1 {
        return raw;
    }
    let as_path = Path::new(&raw);
    if as_path.parent().is_some() {
        raw.trim_end_matches(['/', '\\']).to_string()
    } else {
        raw
    }
}

pub fn join_path(parent: &str, name: &str) -> String {
    if parent == "/" {
        format!("/{name}")
    } else if parent.ends_with('/') || parent.ends_with('\\') {
        format!("{parent}{name}")
    } else if parent.contains('\\') && !parent.contains('/') {
        format!("{parent}\\{name}")
    } else {
        format!("{parent}/{name}")
    }
}

fn child_prefix(path: &str) -> String {
    if path.ends_with('/') || path.ends_with('\\') {
        path.to_string()
    } else if path.contains('\\') && !path.contains('/') {
        format!("{path}\\")
    } else {
        format!("{path}/")
    }
}

pub fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| normalize(path))
}

fn entry_key(parent_id: u32, name: &str, dirs: &[DirRec]) -> String {
    if parent_id == NONE {
        normalize(Path::new(name))
    } else {
        join_path(&dirs[parent_id as usize].path, name)
    }
}

fn path_lower_for(parent_id: u32, name: &str, dirs: &[DirRec]) -> String {
    let name_lower = name.to_lowercase();
    if parent_id == NONE {
        return lower_path(&name_lower);
    }
    let dir = &dirs[parent_id as usize].path_lower;
    if dir == "/" {
        format!("/{name_lower}")
    } else {
        format!("{dir}/{name_lower}")
    }
}

pub(crate) fn lower_path(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

pub(crate) fn extension_of(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() => ext.to_lowercase(),
        _ => String::new(),
    }
}

pub(crate) fn mtime_ms(meta: &Metadata) -> Option<i64> {
    meta.modified().ok().and_then(|time| {
        time.duration_since(UNIX_EPOCH)
            .ok()
            .map(|duration| duration.as_millis() as i64)
    })
}

pub(crate) fn mtime_secs(meta: &Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|time| time.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests;
