use serde::Serialize;
use tauri::{AppHandle, State};

use crate::engine::{SearchHit, SearchOutcome, SearchQuery};
use crate::runtime::{self, AppState, SaveResponse};
use crate::settings::Settings;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub hits: Vec<SearchHit>,
    pub total: usize,
    pub elapsed_us: u64,
    pub indexed: usize,
    pub scanning: bool,
    pub mode: String,
    pub error: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusResponse {
    pub scanning: bool,
    pub indexed: usize,
    pub mode: String,
    pub error: String,
    pub roots: Vec<String>,
}

fn outcome_response(outcome: SearchOutcome, state: &AppState) -> SearchResponse {
    let status = state.status.lock().unwrap_or_else(|err| err.into_inner());
    let indexed = state
        .index
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .len();
    SearchResponse {
        hits: outcome.hits,
        total: outcome.total,
        elapsed_us: outcome.elapsed_us,
        indexed,
        scanning: status.scanning,
        mode: status.mode.clone(),
        error: status.error.clone(),
    }
}

#[tauri::command]
pub fn search(state: State<AppState>, request: SearchQuery) -> SearchResponse {
    let outcome = {
        let index = state.index.lock().unwrap_or_else(|err| err.into_inner());
        index.search(&request)
    };
    outcome_response(outcome, &state)
}

#[tauri::command]
pub fn index_status(state: State<AppState>) -> StatusResponse {
    let status = state.status.lock().unwrap_or_else(|err| err.into_inner());
    let indexed = state
        .index
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .len();
    let roots = state
        .settings
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .roots
        .clone();
    StatusResponse {
        scanning: status.scanning,
        indexed,
        mode: status.mode.clone(),
        error: status.error.clone(),
        roots,
    }
}

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Settings {
    state
        .settings
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .clone()
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    state: State<AppState>,
    settings: Settings,
) -> Result<SaveResponse, String> {
    runtime::apply_settings(&app, &state, settings)
}

#[tauri::command]
pub fn reindex(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    runtime::request_reindex(&app, &state, true);
    Ok(())
}

#[tauri::command]
pub fn hide_window(app: AppHandle) {
    runtime::hide_search(&app);
}

#[tauri::command]
pub fn copy_text(text: String) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|err| err.to_string())?;
    clipboard.set_text(text).map_err(|err| err.to_string())
}

/// How this build can apply an update. A `.deb` install cannot replace itself.
#[tauri::command]
pub fn install_channel() -> &'static str {
    install_channel_for(linux_is_appimage())
}

fn linux_is_appimage() -> bool {
    if std::env::var_os("APPIMAGE").is_some() {
        return true;
    }
    #[cfg(target_os = "linux")]
    if let Ok(path) = std::fs::read_link("/proc/self/exe") {
        let text = path.to_string_lossy();
        if text.contains(".mount_") || text.contains("AppImage") {
            return true;
        }
    }
    false
}

fn install_channel_for(appimage: bool) -> &'static str {
    #[cfg(target_os = "linux")]
    {
        return if appimage { "appimage" } else { "deb" };
    }
    #[cfg(target_os = "windows")]
    {
        let _ = appimage;
        return "windows";
    }
    #[cfg(target_os = "macos")]
    {
        let _ = appimage;
        return "macos";
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        let _ = appimage;
        "other"
    }
}

#[cfg(test)]
mod tests {
    use super::install_channel;

    #[test]
    fn install_channel_names_a_known_package() {
        let channel = install_channel();
        assert!(["appimage", "deb", "windows", "macos", "other"].contains(&channel));
    }
}
