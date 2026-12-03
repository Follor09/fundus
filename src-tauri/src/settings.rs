use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::engine::Excludes;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Hotkey {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    #[serde(rename = "super")]
    pub super_key: bool,
    pub code: String,
}

impl Default for Hotkey {
    fn default() -> Self {
        Self {
            ctrl: true,
            alt: true,
            shift: false,
            super_key: false,
            code: "Space".into(),
        }
    }
}

impl Hotkey {
    pub fn validate(&self) -> Result<(), String> {
        if !(self.ctrl || self.alt || self.shift || self.super_key) {
            return Err("hotkey needs a modifier".into());
        }
        if self.code.trim().is_empty() {
            return Err("hotkey needs a key".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub roots: Vec<String>,
    pub excluded_paths: Vec<String>,
    pub excluded_dir_names: Vec<String>,
    pub hotkey: Hotkey,
    pub start_at_login: bool,
    pub language: String,
    #[serde(default = "default_auto_check_updates")]
    pub auto_check_updates: bool,
}

fn default_auto_check_updates() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            roots: default_roots(),
            excluded_paths: Vec::new(),
            excluded_dir_names: default_excluded_names(),
            hotkey: Hotkey::default(),
            start_at_login: false,
            language: "system".into(),
            auto_check_updates: true,
        }
    }
}

impl Settings {
    pub fn excludes(&self) -> Excludes {
        Excludes {
            names: self
                .excluded_dir_names
                .iter()
                .map(|name| name.trim().to_lowercase())
                .filter(|name| !name.is_empty())
                .collect(),
            prefixes: self
                .excluded_paths
                .iter()
                .map(|path| PathBuf::from(path.trim()))
                .filter(|path| !path.as_os_str().is_empty())
                .collect(),
        }
    }

    pub fn root_paths(&self) -> Vec<PathBuf> {
        normalize_roots(self.roots.clone())
            .into_iter()
            .map(PathBuf::from)
            .collect()
    }

    pub fn normalized(&self) -> Self {
        let mut copy = self.clone();
        copy.roots = normalize_roots(copy.roots);
        copy.excluded_paths = copy
            .excluded_paths
            .into_iter()
            .map(|path| path.trim().to_string())
            .filter(|path| !path.is_empty())
            .collect();
        copy.excluded_dir_names = copy
            .excluded_dir_names
            .into_iter()
            .map(|name| name.trim().to_string())
            .filter(|name| !name.is_empty())
            .collect();
        copy.language = match copy.language.as_str() {
            "de" | "en" | "system" => copy.language,
            _ => "system".into(),
        };
        copy
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
        let text = serde_json::to_string_pretty(self).map_err(|err| err.to_string())?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, text).map_err(|err| err.to_string())?;
        fs::rename(&tmp, path).map_err(|err| err.to_string())?;
        Ok(())
    }
}

pub fn load_or_create(path: &Path) -> Result<(Settings, bool), String> {
    if path.exists() {
        let text = fs::read_to_string(path).map_err(|err| err.to_string())?;
        let settings: Settings = serde_json::from_str(&text).map_err(|err| err.to_string())?;
        return Ok((settings.normalized(), false));
    }
    let mut settings = Settings::default();
    if let Ok(root) = std::env::var("FUNDUS_ROOT") {
        let root = root.trim();
        if !root.is_empty() {
            settings.roots = vec![root.to_string()];
        }
    }
    settings = settings.normalized();
    settings.save(path)?;
    Ok((settings, true))
}

pub fn resolve_language(setting: &str) -> &'static str {
    match setting {
        "de" => "de",
        "en" => "en",
        _ => system_language(),
    }
}

pub fn system_language() -> &'static str {
    match sys_locale::get_locale() {
        Some(locale) if locale.to_lowercase().starts_with("de") => "de",
        _ => "en",
    }
}

pub fn normalize_roots(roots: Vec<String>) -> Vec<String> {
    let mut paths: Vec<PathBuf> = Vec::new();
    for root in roots {
        let path = PathBuf::from(root.trim());
        if path.as_os_str().is_empty() || !path.exists() {
            continue;
        }
        if paths.iter().any(|kept| kept == &path) {
            continue;
        }
        paths.push(path);
    }
    paths.sort_by_key(|path| component_len(path));
    let mut kept: Vec<PathBuf> = Vec::new();
    for path in paths {
        if kept.iter().any(|parent| path.starts_with(parent)) {
            continue;
        }
        kept.push(path);
    }
    kept.sort();
    kept.into_iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

fn component_len(path: &Path) -> usize {
    path.components().count()
}

fn default_roots() -> Vec<String> {
    dirs::home_dir()
        .map(|path| vec![path.to_string_lossy().into_owned()])
        .unwrap_or_default()
}

pub fn default_excluded_names() -> Vec<String> {
    [
        ".git",
        "node_modules",
        "__pycache__",
        ".cache",
        ".npm",
        ".pnpm-store",
        ".cargo",
        ".venv",
        "venv",
        ".tox",
        ".next",
        ".nuxt",
        "bower_components",
        ".Trash",
        "Trash",
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_roots_keep_the_parent() {
        let temp = tempfile::tempdir().unwrap();
        let parent = temp.path().join("parent");
        let child = parent.join("child");
        fs::create_dir_all(&child).unwrap();
        let kept = normalize_roots(vec![
            child.to_string_lossy().into_owned(),
            parent.to_string_lossy().into_owned(),
            parent.to_string_lossy().into_owned(),
        ]);
        assert_eq!(kept, vec![parent.to_string_lossy().into_owned()]);
    }

    #[test]
    fn missing_roots_are_dropped() {
        let kept = normalize_roots(vec!["/this/path/should/not/exist/fundus".into()]);
        assert!(kept.is_empty());
    }

    #[test]
    fn hotkey_requires_a_modifier() {
        let mut hotkey = Hotkey::default();
        assert!(hotkey.validate().is_ok());
        hotkey.ctrl = false;
        hotkey.alt = false;
        assert!(hotkey.validate().is_err());
    }
}
