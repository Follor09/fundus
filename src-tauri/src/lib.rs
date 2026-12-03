mod commands;
pub mod engine;
mod runtime;
pub mod settings;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder =
        tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            runtime::show_search(app);
        }));
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        runtime::show_search(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            commands::search,
            commands::index_status,
            commands::get_settings,
            commands::save_settings,
            commands::reindex,
            commands::hide_window,
            commands::copy_text,
            commands::install_channel
        ])
        .setup(|app| {
            runtime::setup(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start Fundus")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                runtime::persist_now(app);
            }
        });
}
