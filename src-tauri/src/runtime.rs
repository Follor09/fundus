use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

use crate::engine::{
    Excludes, Index, POLL_INTERVAL, WatchGuard, WatchMsg, load_index, reconcile_shared,
    save_index_bytes, start_watching, update_mode, write_index_file,
};
use crate::settings::{self, Hotkey, Settings};

pub struct AppState {
    pub index: Arc<Mutex<Index>>,
    pub settings: Arc<Mutex<Settings>>,
    pub status: Arc<Mutex<LiveStatus>>,
    pub paths: StorePaths,
    pub save_lock: Arc<Mutex<()>>,
    pub scan_lock: Arc<Mutex<()>>,
    stop: Mutex<Arc<AtomicBool>>,
    live: Mutex<Option<Live>>,
}

pub struct LiveStatus {
    pub scanning: bool,
    pub mode: String,
    pub error: String,
}

pub struct StorePaths {
    pub index_file: PathBuf,
    pub settings_file: PathBuf,
}

#[derive(Serialize)]
pub struct SaveResponse {
    pub settings: Settings,
    pub warning: String,
}

struct Live {
    watch: Option<WatchGuard>,
    threads: Vec<JoinHandle<()>>,
}

impl Live {
    fn shutdown(mut self) {
        self.watch.take();
        for thread in self.threads.drain(..) {
            let _ = thread.join();
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatusPayload {
    scanning: bool,
    indexed: usize,
    mode: String,
    error: String,
}

pub fn setup(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let config_dir = app.path().app_config_dir()?;
    let data_dir = app.path().app_data_dir()?;
    fs::create_dir_all(&config_dir)?;
    fs::create_dir_all(&data_dir)?;
    let paths = StorePaths {
        settings_file: config_dir.join("settings.json"),
        index_file: data_dir.join("index.bin"),
    };
    let (settings, first_run) = settings::load_or_create(&paths.settings_file)?;
    let index = match load_index(&paths.index_file) {
        Ok(index) => index,
        Err(err) => {
            if paths.index_file.exists() {
                eprintln!("fundus: ignoring unreadable index ({err})");
            }
            Index::new()
        }
    };
    let mode = "idle".to_string();
    let state = AppState {
        index: Arc::new(Mutex::new(index)),
        settings: Arc::new(Mutex::new(settings.clone())),
        status: Arc::new(Mutex::new(LiveStatus {
            scanning: false,
            mode,
            error: String::new(),
        })),
        paths,
        save_lock: Arc::new(Mutex::new(())),
        scan_lock: Arc::new(Mutex::new(())),
        stop: Mutex::new(Arc::new(AtomicBool::new(false))),
        live: Mutex::new(None),
    };
    app.manage(state);
    let state = app.state::<AppState>();
    if let Err(err) = install_tray(app, &settings.language) {
        eprintln!("fundus: tray unavailable: {err}");
    }
    install_close_behavior(app);
    if let Err(err) = register_hotkey(app, &settings.hotkey) {
        set_error(&state, err);
    }
    if let Err(err) = sync_autostart(app, settings.start_at_login) {
        eprintln!("fundus: autostart: {err}");
    }
    restart_live(app, &state);
    spawn_persist(app.clone());
    request_reindex(app, &state, false);
    let minimized = std::env::args().any(|arg| arg == "--minimized");
    if first_run || (cfg!(debug_assertions) && !minimized) {
        show_search(app);
    }
    Ok(())
}

pub fn show_search(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.center();
        let _ = window.set_focus();
        let _ = app.emit("focus-search", ());
    }
}

pub fn hide_search(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

pub fn persist_now(app: &AppHandle) {
    let state = app.state::<AppState>();
    let _save = state
        .save_lock
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    let (bytes, epoch) = {
        let mut index = state.index.lock().unwrap_or_else(|err| err.into_inner());
        if !index.dirty {
            return;
        }
        match save_index_bytes(&mut index) {
            Ok(saved) => saved,
            Err(err) => {
                eprintln!("fundus: could not serialize index: {err}");
                return;
            }
        }
    };
    if let Err(err) = write_index_file(&state.paths.index_file, &bytes) {
        eprintln!("fundus: could not write index: {err}");
        return;
    }
    let mut index = state.index.lock().unwrap_or_else(|err| err.into_inner());
    if index.epoch == epoch {
        index.dirty = false;
    }
}

pub fn apply_settings(
    app: &AppHandle,
    state: &AppState,
    incoming: Settings,
) -> Result<SaveResponse, String> {
    let next = incoming.normalized();
    next.hotkey.validate()?;
    let warning = if next.roots.len() < incoming.roots.len() {
        "Some folders were skipped because they are missing or already covered.".into()
    } else {
        String::new()
    };
    let previous = {
        let mut guard = state.settings.lock().unwrap_or_else(|err| err.into_inner());
        let previous = guard.clone();
        *guard = next.clone();
        previous
    };
    if let Err(err) = next.save(&state.paths.settings_file) {
        let mut guard = state.settings.lock().unwrap_or_else(|err| err.into_inner());
        *guard = previous;
        return Err(err);
    }
    if next.hotkey != previous.hotkey {
        register_hotkey(app, &next.hotkey)?;
    }
    if next.start_at_login != previous.start_at_login {
        sync_autostart(app, next.start_at_login)?;
    }
    if next.language != previous.language {
        let _ = install_tray(app, &next.language);
    }
    let index_changed = next.roots != previous.roots
        || next.excluded_paths != previous.excluded_paths
        || next.excluded_dir_names != previous.excluded_dir_names;
    if index_changed {
        let removed: Vec<PathBuf> = previous
            .root_paths()
            .into_iter()
            .filter(|root| !next.root_paths().iter().any(|kept| kept == root))
            .collect();
        if !removed.is_empty() {
            let mut index = state.index.lock().unwrap_or_else(|err| err.into_inner());
            for root in removed {
                index.remove_tree(&root);
            }
        }
        restart_live(app, state);
        request_reindex(app, state, true);
    }
    Ok(SaveResponse {
        settings: next,
        warning,
    })
}

pub fn request_reindex(app: &AppHandle, state: &AppState, force: bool) {
    let index = Arc::clone(&state.index);
    let settings = Arc::clone(&state.settings);
    let status = Arc::clone(&state.status);
    let scan_lock = Arc::clone(&state.scan_lock);
    let stop = Arc::clone(&state.stop.lock().unwrap_or_else(|err| err.into_inner()));
    let app = app.clone();
    thread::spawn(move || {
        let _guard = scan_lock.lock().unwrap_or_else(|err| err.into_inner());
        if stop.load(Ordering::Relaxed) {
            return;
        }
        set_scanning(&status, true);
        emit_status(&app, &index, &status);
        let (roots, excludes) = {
            let guard = settings.lock().unwrap_or_else(|err| err.into_inner());
            (guard.root_paths(), guard.excludes())
        };
        let _stats = reconcile_shared(&index, &roots, &excludes, force, &stop);
        set_scanning(&status, false);
        emit_status(&app, &index, &status);
    });
}

fn restart_live(app: &AppHandle, state: &AppState) {
    {
        let mut stop = state.stop.lock().unwrap_or_else(|err| err.into_inner());
        stop.store(true, Ordering::SeqCst);
        *stop = Arc::new(AtomicBool::new(false));
    }
    if let Some(live) = state
        .live
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .take()
    {
        live.shutdown();
    }
    let stop = Arc::clone(&state.stop.lock().unwrap_or_else(|err| err.into_inner()));
    let roots = {
        let guard = state.settings.lock().unwrap_or_else(|err| err.into_inner());
        guard.root_paths()
    };
    let (tx, rx) = mpsc::channel::<WatchMsg>();
    let watch = start_watching(&roots, Duration::from_millis(150), tx);
    let watch_ok = watch.is_ok();
    if let Err(err) = &watch {
        set_error(
            state,
            format!("Live watch unavailable, checking folders every 5s ({err})"),
        );
    } else {
        set_error(state, String::new());
    }
    set_mode(state, update_mode(watch_ok));
    let mut threads = Vec::new();
    if watch_ok {
        let index = Arc::clone(&state.index);
        let settings = Arc::clone(&state.settings);
        let status = Arc::clone(&state.status);
        let app_handle = app.clone();
        let stop_flag = Arc::clone(&stop);
        threads.push(thread::spawn(move || {
            while let Ok(message) = rx.recv() {
                if stop_flag.load(Ordering::Relaxed) {
                    break;
                }
                match message {
                    WatchMsg::Paths(paths) => {
                        let (roots, excludes) = current_scope(&settings);
                        {
                            let mut index = index.lock().unwrap_or_else(|err| err.into_inner());
                            for path in paths {
                                index.apply_fs_event(&path, &roots, &excludes);
                            }
                        }
                        emit_status(&app_handle, &index, &status);
                    }
                    WatchMsg::Failed(err) => {
                        set_status_error(
                            &status,
                            format!("Watch failed, switching to a 5s check ({err})"),
                        );
                        set_status_mode(&status, "poll");
                        emit_status(&app_handle, &index, &status);
                    }
                }
            }
        }));
    }
    let index = Arc::clone(&state.index);
    let settings = Arc::clone(&state.settings);
    let status = Arc::clone(&state.status);
    let scan_lock = Arc::clone(&state.scan_lock);
    let app_handle = app.clone();
    let fallback = Arc::new(AtomicBool::new(!watch_ok));
    let stop_poll = Arc::clone(&stop);
    threads.push(thread::spawn(move || {
        while !stop_poll.load(Ordering::Relaxed) {
            if !fallback.load(Ordering::Relaxed) && status_mode(&status) != "poll" {
                thread::sleep(Duration::from_millis(400));
                continue;
            }
            if stop_poll.load(Ordering::Relaxed) {
                break;
            }
            {
                let _guard = scan_lock.lock().unwrap_or_else(|err| err.into_inner());
                if stop_poll.load(Ordering::Relaxed) {
                    break;
                }
                set_scanning(&status, true);
                emit_status(&app_handle, &index, &status);
                let (roots, excludes) = current_scope(&settings);
                let _stats = reconcile_shared(&index, &roots, &excludes, false, &stop_poll);
                set_scanning(&status, false);
                emit_status(&app_handle, &index, &status);
            }
            sleep_until(&stop_poll, POLL_INTERVAL);
        }
    }));
    *state.live.lock().unwrap_or_else(|err| err.into_inner()) = Some(Live {
        watch: watch.ok(),
        threads,
    });
}

fn spawn_persist(app: AppHandle) {
    thread::spawn(move || {
        loop {
            sleep_until(&AtomicBool::new(false), Duration::from_secs(15));
            persist_now(&app);
        }
    });
}

fn current_scope(settings: &Mutex<Settings>) -> (Vec<PathBuf>, Excludes) {
    let guard = settings.lock().unwrap_or_else(|err| err.into_inner());
    (guard.root_paths(), guard.excludes())
}

fn emit_status(app: &AppHandle, index: &Mutex<Index>, status: &Mutex<LiveStatus>) {
    let indexed = index.lock().unwrap_or_else(|err| err.into_inner()).len();
    let guard = status.lock().unwrap_or_else(|err| err.into_inner());
    let _ = app.emit(
        "index-status",
        StatusPayload {
            scanning: guard.scanning,
            indexed,
            mode: guard.mode.clone(),
            error: guard.error.clone(),
        },
    );
}

fn set_scanning(status: &Mutex<LiveStatus>, scanning: bool) {
    status
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .scanning = scanning;
}

fn set_mode(state: &AppState, mode: &str) {
    state
        .status
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .mode = mode.to_string();
}

fn set_status_mode(status: &Mutex<LiveStatus>, mode: &str) {
    status.lock().unwrap_or_else(|err| err.into_inner()).mode = mode.to_string();
}

fn set_error(state: &AppState, error: impl Into<String>) {
    state
        .status
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .error = error.into();
}

fn set_status_error(status: &Mutex<LiveStatus>, error: String) {
    status.lock().unwrap_or_else(|err| err.into_inner()).error = error;
}

fn status_mode(status: &Mutex<LiveStatus>) -> String {
    status
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .mode
        .clone()
}

fn sleep_until(stop: &AtomicBool, total: Duration) {
    let step = Duration::from_millis(200);
    let mut left = total;
    while left > Duration::ZERO {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        let pause = step.min(left);
        thread::sleep(pause);
        left = left.saturating_sub(pause);
    }
}

fn install_close_behavior(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.hide();
            }
        }
    });
}

fn install_tray(app: &AppHandle, language: &str) -> Result<(), Box<dyn std::error::Error>> {
    let _ = app.remove_tray_by_id("fundus");
    let lang = settings::resolve_language(language);
    let open = MenuItem::with_id(
        app,
        "show",
        if lang == "de" {
            "Fundus öffnen"
        } else {
            "Open Fundus"
        },
        true,
        None::<&str>,
    )?;
    let settings_item = MenuItem::with_id(
        app,
        "settings",
        if lang == "de" {
            "Einstellungen"
        } else {
            "Settings"
        },
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        "quit",
        if lang == "de" { "Beenden" } else { "Quit" },
        true,
        None::<&str>,
    )?;
    let menu = Menu::with_items(app, &[&open, &settings_item, &quit])?;
    let mut builder = TrayIconBuilder::with_id("fundus")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_search(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_search(app),
            "settings" => {
                show_search(app);
                let _ = app.emit("open-settings", ());
            }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn sync_autostart(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let autostart = app.autolaunch();
    if enabled {
        autostart.enable().map_err(|err| err.to_string())
    } else {
        autostart.disable().map_err(|err| err.to_string())
    }
}

fn register_hotkey(app: &AppHandle, hotkey: &Hotkey) -> Result<(), String> {
    let shortcut = to_shortcut(hotkey)?;
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();
    shortcuts.register(shortcut).map_err(|err| err.to_string())
}

fn to_shortcut(hotkey: &Hotkey) -> Result<Shortcut, String> {
    let mut modifiers = Modifiers::empty();
    if hotkey.ctrl {
        modifiers |= Modifiers::CONTROL;
    }
    if hotkey.alt {
        modifiers |= Modifiers::ALT;
    }
    if hotkey.shift {
        modifiers |= Modifiers::SHIFT;
    }
    if hotkey.super_key {
        modifiers |= Modifiers::SUPER;
    }
    if modifiers.is_empty() {
        return Err("hotkey needs a modifier".into());
    }
    let code = code_from_dom(&hotkey.code)?;
    Ok(Shortcut::new(Some(modifiers), code))
}

fn code_from_dom(code: &str) -> Result<Code, String> {
    use Code::*;
    Ok(match code {
        "KeyA" => KeyA,
        "KeyB" => KeyB,
        "KeyC" => KeyC,
        "KeyD" => KeyD,
        "KeyE" => KeyE,
        "KeyF" => KeyF,
        "KeyG" => KeyG,
        "KeyH" => KeyH,
        "KeyI" => KeyI,
        "KeyJ" => KeyJ,
        "KeyK" => KeyK,
        "KeyL" => KeyL,
        "KeyM" => KeyM,
        "KeyN" => KeyN,
        "KeyO" => KeyO,
        "KeyP" => KeyP,
        "KeyQ" => KeyQ,
        "KeyR" => KeyR,
        "KeyS" => KeyS,
        "KeyT" => KeyT,
        "KeyU" => KeyU,
        "KeyV" => KeyV,
        "KeyW" => KeyW,
        "KeyX" => KeyX,
        "KeyY" => KeyY,
        "KeyZ" => KeyZ,
        "Digit0" => Digit0,
        "Digit1" => Digit1,
        "Digit2" => Digit2,
        "Digit3" => Digit3,
        "Digit4" => Digit4,
        "Digit5" => Digit5,
        "Digit6" => Digit6,
        "Digit7" => Digit7,
        "Digit8" => Digit8,
        "Digit9" => Digit9,
        "F1" => F1,
        "F2" => F2,
        "F3" => F3,
        "F4" => F4,
        "F5" => F5,
        "F6" => F6,
        "F7" => F7,
        "F8" => F8,
        "F9" => F9,
        "F10" => F10,
        "F11" => F11,
        "F12" => F12,
        "Space" => Space,
        "Enter" => Enter,
        "Tab" => Tab,
        "Escape" => Escape,
        "Backspace" => Backspace,
        "Delete" => Delete,
        "Minus" => Minus,
        "Equal" => Equal,
        "BracketLeft" => BracketLeft,
        "BracketRight" => BracketRight,
        "Backslash" => Backslash,
        "Semicolon" => Semicolon,
        "Quote" => Quote,
        "Comma" => Comma,
        "Period" => Period,
        "Slash" => Slash,
        "Backquote" => Backquote,
        "ArrowUp" => ArrowUp,
        "ArrowDown" => ArrowDown,
        "ArrowLeft" => ArrowLeft,
        "ArrowRight" => ArrowRight,
        "Home" => Home,
        "End" => End,
        "PageUp" => PageUp,
        "PageDown" => PageDown,
        other => return Err(format!("unsupported key {other}")),
    })
}
