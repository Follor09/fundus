use std::path::PathBuf;
use std::sync::mpsc::Sender;
use std::time::Duration;

use notify::RecursiveMode;
use notify_debouncer_mini::{DebounceEventResult, new_debouncer};

pub const POLL_INTERVAL: Duration = Duration::from_secs(5);

pub enum WatchMsg {
    Paths(Vec<PathBuf>),
    Failed(String),
}

pub struct WatchGuard {
    _debouncer: notify_debouncer_mini::Debouncer<notify::RecommendedWatcher>,
}

pub fn update_mode(watch_ok: bool) -> &'static str {
    if watch_ok { "watch" } else { "poll" }
}

pub fn start_watching(
    paths: &[PathBuf],
    debounce: Duration,
    tx: Sender<WatchMsg>,
) -> Result<WatchGuard, String> {
    let mut debouncer = new_debouncer(debounce, move |result: DebounceEventResult| match result {
        Ok(events) => {
            let paths = events
                .into_iter()
                .map(|event| event.path)
                .collect::<Vec<_>>();
            if !paths.is_empty() {
                let _ = tx.send(WatchMsg::Paths(paths));
            }
        }
        Err(err) => {
            let _ = tx.send(WatchMsg::Failed(err.to_string()));
        }
    })
    .map_err(|err| err.to_string())?;

    for path in paths {
        debouncer
            .watcher()
            .watch(path, RecursiveMode::Recursive)
            .map_err(|err| err.to_string())?;
    }
    Ok(WatchGuard {
        _debouncer: debouncer,
    })
}
