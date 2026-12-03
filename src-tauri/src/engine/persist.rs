use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::{DirRec, Entry, Index};

const MAGIC: &[u8] = b"FUNDUS1\0";
const VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
struct Snapshot {
    version: u32,
    dirs: Vec<DirSnap>,
    entries: Vec<EntrySnap>,
}

#[derive(Serialize, Deserialize)]
struct DirSnap {
    path: String,
    parent: u32,
    mtime: i64,
    listed: bool,
    structural: bool,
}

#[derive(Serialize, Deserialize)]
struct EntrySnap {
    name: String,
    parent_dir: u32,
    size: u64,
    modified_ms: i64,
    is_dir: bool,
}

pub fn save_index_bytes(index: &mut Index) -> Result<(Vec<u8>, u64), String> {
    index.compact();
    let snapshot = Snapshot::from(&*index);
    let payload = bincode::serialize(&snapshot).map_err(|err| err.to_string())?;
    let mut bytes = Vec::with_capacity(MAGIC.len() + payload.len());
    bytes.extend_from_slice(MAGIC);
    bytes.extend_from_slice(&payload);
    Ok((bytes, index.epoch))
}

pub fn write_index_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
    }
    let tmp = path.with_extension("bin.tmp");
    fs::write(&tmp, bytes).map_err(|err| err.to_string())?;
    fs::rename(&tmp, path).map_err(|err| err.to_string())?;
    Ok(())
}

pub fn load_index(path: &Path) -> Result<Index, String> {
    let bytes = fs::read(path).map_err(|err| err.to_string())?;
    index_from_bytes(&bytes)
}

pub fn index_from_bytes(bytes: &[u8]) -> Result<Index, String> {
    if bytes.len() < MAGIC.len() || &bytes[..MAGIC.len()] != MAGIC {
        return Err("unrecognized index file".into());
    }
    let snapshot: Snapshot =
        bincode::deserialize(&bytes[MAGIC.len()..]).map_err(|err| err.to_string())?;
    if snapshot.version != VERSION {
        return Err(format!("unsupported index version {}", snapshot.version));
    }
    Ok(snapshot.into_index())
}

impl From<&Index> for Snapshot {
    fn from(index: &Index) -> Self {
        Self {
            version: VERSION,
            dirs: index
                .dirs
                .iter()
                .filter(|dir| !dir.path.is_empty())
                .map(|dir| DirSnap {
                    path: dir.path.clone(),
                    parent: dir.parent,
                    mtime: dir.mtime,
                    listed: dir.listed,
                    structural: dir.structural,
                })
                .collect(),
            entries: index
                .entries
                .iter()
                .filter(|entry| entry.alive)
                .map(|entry| EntrySnap {
                    name: entry.name.clone(),
                    parent_dir: entry.parent_dir,
                    size: entry.size,
                    modified_ms: entry.modified_ms,
                    is_dir: entry.is_dir,
                })
                .collect(),
        }
    }
}

impl Snapshot {
    fn into_index(self) -> Index {
        let mut index = Index::new();
        index.dirs = self
            .dirs
            .into_iter()
            .map(|dir| DirRec {
                path_lower: String::new(),
                path: dir.path,
                parent: dir.parent,
                mtime: dir.mtime,
                listed: dir.listed,
                structural: dir.structural,
            })
            .collect();
        index.entries = self
            .entries
            .into_iter()
            .map(|entry| Entry {
                name_lower: String::new(),
                path_lower: String::new(),
                ext: String::new(),
                name: entry.name,
                parent_dir: entry.parent_dir,
                size: entry.size,
                modified_ms: entry.modified_ms,
                is_dir: entry.is_dir,
                alive: true,
            })
            .collect();
        index.rebuild_maps();
        index.dirty = false;
        index.epoch = 0;
        index
    }
}
