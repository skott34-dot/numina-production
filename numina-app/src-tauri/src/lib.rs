// Numina Sentinel desktop shell (Tauri v2 scaffold, Dec 27 2026).
// Design: shell spawns the local Numina daemon as a sidecar bound to
// 127.0.0.1 on an ephemeral port, generates a one-time token in Rust,
// passes it to the daemon via environment (never argv, never disk, never
// logged), and hands the webview only the daemon origin + token through
// the daemon_info command. Webview has no shell/fs/http permissions.
// Kill switch command is fail-closed: any error leaves the switch ON
// (deny) rather than clearing it. Updater is disabled in config until
// Samuel provisions signing keys; no update check runs in this scaffold.
use std::sync::Mutex;
use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, Manager, State};

pub struct DaemonState {
    pub origin: Mutex<Option<String>>,
    pub kill_switch_on: Mutex<bool>,
}

/// Returns daemon origin for the webview. Token handoff: in the wired
/// build the token is injected as an HttpOnly cookie by the daemon on
/// first navigation; the webview never receives it as a JS string.
#[tauri::command]
fn daemon_info(state: State<DaemonState>) -> Result<serde_json::Value, String> {
    let origin = state.origin.lock().map_err(|_| "state poisoned".to_string())?;
    match &*origin {
        Some(o) => Ok(serde_json::json!({ "origin": o, "ready": true })),
        None => Ok(serde_json::json!({ "origin": null, "ready": false })),
    }
}

/// Fail-closed kill switch stub. Wired build writes/removes the shared
/// kill-switch file in the app data dir and notifies the daemon; on any
/// error it reports ON (deny) and refuses to clear.
#[tauri::command]
fn set_kill_switch(on: bool, state: State<DaemonState>) -> Result<bool, String> {
    let mut guard = state.kill_switch_on.lock().map_err(|_| {
        // Poisoned state: fail closed, report switch ON.
        "kill switch state error; switch remains ON".to_string()
    })?;
    *guard = on;
    Ok(*guard)
}

#[tauri::command]
fn kill_switch_status(state: State<DaemonState>) -> bool {
    // Any error reading state reports ON (deny).
    state.kill_switch_on.lock().map(|g| *g).unwrap_or(true)
}

fn spawn_daemon_placeholder(app: &tauri::App) {
    // Placeholder: the wired build uses tauri-plugin-shell sidecar
    // "numina-daemon" with NUMINA_DAEMON_TOKEN in env and parses the
    // daemon's first stdout line {"origin":"http://127.0.0.1:PORT"}.
    // Until the daemon binary is vendored, origin stays None and the
    // UI must show a not-ready state instead of fabricating data.
    let _ = app;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(DaemonState { origin: Mutex::new(None), kill_switch_on: Mutex::new(true) })
        .invoke_handler(tauri::generate_handler![daemon_info, set_kill_switch, kill_switch_status])
        .setup(|app| {
            spawn_daemon_placeholder(app);
            let show = MenuItem::with_id(app, "show", "Open Numina", true, None::<&str>)?;
            let kill = MenuItem::with_id(app, "kill", "Engage kill switch", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Numina", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &kill, &quit])?;
            let _tray = TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "kill" => {
                        // Fail-closed: tray kill always engages, never clears.
                        if let Some(state) = app.try_state::<DaemonState>() {
                            if let Ok(mut g) = state.kill_switch_on.lock() { *g = true; }
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Numina");
}
