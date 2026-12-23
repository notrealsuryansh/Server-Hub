use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
#[cfg(not(debug_assertions))]
use std::time::{Duration, Instant};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, RunEvent, State, WebviewWindow, WindowEvent,
};
use tauri_plugin_liquid_glass::LiquidGlassExt;
#[cfg(target_os = "macos")]
use tauri_plugin_liquid_glass::{GlassMaterialVariant, LiquidGlassConfig};
use tauri_plugin_shell::process::CommandChild;
#[cfg(not(debug_assertions))]
use tauri_plugin_shell::ShellExt;

pub struct SidecarState {
    pub port: u16,
    pub child: Mutex<Option<CommandChild>>,
}

pub struct UpdaterState {
    pub configured: AtomicBool,
}

#[derive(Serialize)]
struct TauriRuntimeInfo {
    runtime: &'static str,
    os: &'static str,
    arch: &'static str,
    app_version: String,
    window_label: String,
    backend_url: String,
    native_glass_supported: bool,
}

#[derive(Serialize)]
struct NativeCommandResult {
    exit_code: i32,
    stdout: String,
    stderr: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct SavedWindowState {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    maximized: bool,
}

const SINGLE_INSTANCE_PORT: u16 = 47621;
const SINGLE_INSTANCE_MSG: &[u8] = b"SERVERHUB_SINGLE_INSTANCE_FOCUS_V1\n";
const SINGLE_INSTANCE_ACK: &[u8] = b"OK_SERVERHUB_V1\n";

enum SingleInstanceLock {
    Primary(TcpListener),
    FocusedExisting,
    Unavailable,
}

fn acquire_single_instance_lock() -> SingleInstanceLock {
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", SINGLE_INSTANCE_PORT)) {
        return SingleInstanceLock::Primary(listener);
    }
    // Check if an existing ServerHub instance owns the port and ask it to focus.
    if let Ok(mut stream) = TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], SINGLE_INSTANCE_PORT)),
        std::time::Duration::from_millis(600),
    ) {
        let _ = stream.set_read_timeout(Some(std::time::Duration::from_millis(600)));
        if stream.write_all(SINGLE_INSTANCE_MSG).is_ok() {
            let mut buf = [0u8; 32];
            if let Ok(n) = stream.read(&mut buf) {
                if buf[..n].starts_with(SINGLE_INSTANCE_ACK) {
                    return SingleInstanceLock::FocusedExisting;
                }
            }
        }
    }
    SingleInstanceLock::Unavailable
}

fn spawn_single_instance_listener(listener: TcpListener, app: AppHandle) {
    std::thread::spawn(move || {
        for incoming in listener.incoming() {
            if let Ok(mut stream) = incoming {
                let mut buf = [0u8; 64];
                let n = stream.read(&mut buf).unwrap_or(0);
                if buf[..n].starts_with(SINGLE_INSTANCE_MSG) {
                    let _ = stream.write_all(SINGLE_INSTANCE_ACK);
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.unminimize();
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            }
        }
    });
}

fn window_state_path(app: &AppHandle) -> std::path::PathBuf {
    resolve_serverhub_home(app).join("window-state.json")
}

fn save_window_state(window: &WebviewWindow) {
    let app = window.app_handle();
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let Ok(size) = window.outer_size() else { return };
    let Ok(pos) = window.outer_position() else { return };
    if size.width < 960 || size.height < 600 {
        return;
    }
    let state = SavedWindowState {
        width: size.width,
        height: size.height,
        x: pos.x,
        y: pos.y,
        maximized,
    };
    let target = window_state_path(&app);
    if let Some(parent) = target.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(&state) {
        let _ = std::fs::write(target, json);
    }
}

fn restore_window_state(window: &WebviewWindow) {
    let target = window_state_path(&window.app_handle());
    let Ok(raw) = std::fs::read_to_string(target) else {
        let _ = window.center();
        return;
    };
    let Ok(state) = serde_json::from_str::<SavedWindowState>(&raw) else {
        let _ = window.center();
        return;
    };
    if state.width >= 960 && state.height >= 600 && state.width <= 12000 && state.height <= 8000 {
        let _ = window.set_size(PhysicalSize::new(state.width, state.height));
        if state.x > -4000 && state.x < 16000 && state.y > -4000 && state.y < 10000 {
            let _ = window.set_position(PhysicalPosition::new(state.x, state.y));
        } else {
            let _ = window.center();
        }
        if state.maximized {
            let _ = window.maximize();
        }
    } else {
        let _ = window.center();
    }
}

fn pick_available_port() -> u16 {
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", 3000)) {
        drop(listener);
        return 3000;
    }
    TcpListener::bind(("127.0.0.1", 0))
        .and_then(|l| l.local_addr())
        .map(|addr| addr.port())
        .unwrap_or(3000)
}

#[cfg(not(debug_assertions))]
fn wait_for_port_ready(port: u16, timeout: Duration) {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return;
        }
        std::thread::sleep(Duration::from_millis(45));
    }
}

#[tauri::command]
fn get_backend_url(state: State<'_, SidecarState>) -> String {
    format!("http://127.0.0.1:{}", state.port)
}

#[tauri::command]
fn get_tauri_runtime_info(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, SidecarState>,
) -> TauriRuntimeInfo {
    TauriRuntimeInfo {
        runtime: "tauri-v2",
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        app_version: app.package_info().version.to_string(),
        window_label: window.label().to_string(),
        backend_url: format!("http://127.0.0.1:{}", state.port),
        native_glass_supported: app.liquid_glass().is_supported(),
    }
}

#[tauri::command]
fn window_minimize(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: WebviewWindow) -> Result<bool, String> {
    let is_max = window.is_maximized().map_err(|e| e.to_string())?;
    if is_max {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn window_toggle_fullscreen(window: WebviewWindow) -> Result<bool, String> {
    let is_fs = window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(!is_fs).map_err(|e| e.to_string())?;
    Ok(!is_fs)
}

#[tauri::command]
fn window_close_or_hide(window: WebviewWindow, hide_to_tray: bool) -> Result<(), String> {
    if hide_to_tray {
        window.hide().map_err(|e| e.to_string())
    } else {
        window.close().map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn show_main_window(window: WebviewWindow) -> Result<(), String> {
    if !window.is_visible().unwrap_or(false) {
        window.show().map_err(|e| e.to_string())?;
    }
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
fn run_git_native(args: Vec<String>, cwd: String) -> Result<NativeCommandResult, String> {
    if args.is_empty() {
        return Err("Git arguments cannot be empty".into());
    }
    let output = Command::new("git")
        .args(&args)
        .current_dir(&cwd)
        .output()
        .map_err(|e| format!("Failed to run git: {}", e))?;

    Ok(NativeCommandResult {
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[tauri::command]
fn detect_runtime_native(binary: String) -> Result<Option<String>, String> {
    if binary.trim().is_empty()
        || !binary
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err("Invalid runtime binary name".into());
    }
    match Command::new(&binary).arg("--version").output() {
        Ok(out) => {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let err_text = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let line = if !text.is_empty() { text } else { err_text };
            Ok(Some(line.lines().next().unwrap_or("").to_string()))
        }
        Err(_) => Ok(None),
    }
}

#[tauri::command]
fn ping_native_bridge(state: State<'_, SidecarState>) -> serde_json::Value {
    serde_json::json!({
        "ok": true,
        "bridge": "tauri-ipc",
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "backendUrl": format!("http://127.0.0.1:{}", state.port)
    })
}

#[tauri::command]
fn is_updater_configured(state: State<'_, UpdaterState>) -> bool {
    state.configured.load(Ordering::Relaxed)
}

fn resolve_serverhub_home(app: &AppHandle) -> std::path::PathBuf {
    if let Ok(custom) = std::env::var("SERVERHUB_HOME") {
        if !custom.trim().is_empty() {
            return std::path::PathBuf::from(custom.trim());
        }
    }
    app.path()
        .home_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join(".serverhub")
}

#[cfg(not(debug_assertions))]
fn migrate_legacy_app_data_db(app: &AppHandle, target_data_dir: &std::path::Path) {
    let target_db = target_data_dir.join("serverhub.db");
    if target_db.exists() {
        return;
    }
    if let Ok(legacy_dir) = app.path().app_data_dir() {
        let legacy_db = legacy_dir.join("serverhub.db");
        if legacy_db.exists() && legacy_db != target_db {
            let _ = std::fs::create_dir_all(target_data_dir);
            let _ = std::fs::copy(&legacy_db, &target_db);
            for suffix in ["-wal", "-shm"] {
                let side = legacy_dir.join(format!("serverhub.db{suffix}"));
                if side.exists() {
                    let _ = std::fs::copy(&side, target_data_dir.join(format!("serverhub.db{suffix}")));
                }
            }
        }
    }
}

#[tauri::command]
fn open_serverhub_home(app: AppHandle) -> Result<String, String> {
    let home = resolve_serverhub_home(&app);
    std::fs::create_dir_all(&home).map_err(|e| format!("Failed to create .serverhub directory: {e}"))?;
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&home)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&home)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&home)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
    }
    Ok(home.to_string_lossy().to_string())
}

#[tauri::command]
fn open_updates_folder(app: AppHandle) -> Result<String, String> {
    let updates_dir = resolve_serverhub_home(&app).join("updates");
    std::fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("Failed to create updates directory: {e}"))?;
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&updates_dir)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&updates_dir)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&updates_dir)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
    }
    Ok(updates_dir.to_string_lossy().to_string())
}

#[tauri::command]
fn launch_downloaded_installer(path: String, app: AppHandle) -> Result<(), String> {
    let updates_dir = resolve_serverhub_home(&app).join("updates");
    let canonical_updates = std::fs::canonicalize(&updates_dir)
        .map_err(|e| format!("Updates directory not accessible: {e}"))?;
    let canonical_file = std::fs::canonicalize(std::path::PathBuf::from(&path))
        .map_err(|e| format!("Installer file not found: {e}"))?;
    if !canonical_file.starts_with(&canonical_updates) || !canonical_file.is_file() {
        return Err("Installer must reside inside ~/.serverhub/updates/".into());
    }
    #[cfg(target_os = "windows")]
    {
        let raw_path = canonical_file.to_string_lossy();
        let clean_path = raw_path.strip_prefix(r"\\?\").unwrap_or(&raw_path);
        let ext = canonical_file
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        let spawn_result = if ext == "msi" {
            Command::new("msiexec").args(["/i", clean_path]).spawn()
        } else if ext == "exe" {
            Command::new(clean_path).spawn()
        } else {
            Command::new("explorer").arg(clean_path).spawn()
        };
        spawn_result.map_err(|e| format!("Failed to launch Windows installer: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&canonical_file)
            .spawn()
            .map_err(|e| format!("Failed to open macOS installer: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let ext = canonical_file
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if ext == "appimage" {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = std::fs::metadata(&canonical_file) {
                let mut perms = meta.permissions();
                perms.set_mode(0o755);
                let _ = std::fs::set_permissions(&canonical_file, perms);
            }
            Command::new(&canonical_file)
                .spawn()
                .map_err(|e| format!("Failed to launch AppImage: {e}"))?;
        } else {
            Command::new("xdg-open")
                .arg(&canonical_file)
                .spawn()
                .map_err(|e| format!("Failed to open Linux installer: {e}"))?;
        }
    }
    Ok(())
}

#[cfg(desktop)]
fn has_updater_pubkey(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|cfg| cfg.get("pubkey"))
        .and_then(|v| v.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
}

fn shutdown_sidecar(app: &AppHandle) {
    let state = app.state::<SidecarState>();
    let child = state.child.lock().ok().and_then(|mut guard| guard.take());
    if let Some(child) = child {
        let _ = child.kill();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let single_instance_listener = match acquire_single_instance_lock() {
        SingleInstanceLock::Primary(listener) => Some(listener),
        SingleInstanceLock::FocusedExisting => return,
        SingleInstanceLock::Unavailable => None,
    };

    let sidecar_port = if cfg!(debug_assertions) {
        3000
    } else {
        pick_available_port()
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_liquid_glass::init())
        .manage(SidecarState {
            port: sidecar_port,
            child: Mutex::new(None),
        })
        .manage(UpdaterState {
            configured: AtomicBool::new(false),
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if let Some(wv) = window.app_handle().get_webview_window("main") {
                        save_window_state(&wv);
                        let _ = wv.hide();
                    }
                    api.prevent_close();
                }
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                    if let Some(wv) = window.app_handle().get_webview_window("main") {
                        save_window_state(&wv);
                    }
                }
                _ => {}
            }
        })
        .setup(move |app| {
            if let Some(listener) = single_instance_listener {
                spawn_single_instance_listener(listener, app.handle().clone());
            }
            if let Some(window) = app.get_webview_window("main") {
                restore_window_state(&window);
            }
            #[cfg(desktop)]
            if has_updater_pubkey(app.handle()) {
                match app.handle().plugin(tauri_plugin_updater::Builder::new().build()) {
                    Ok(()) => {
                        app.state::<UpdaterState>()
                            .configured
                            .store(true, Ordering::Relaxed);
                    }
                    Err(err) => {
                        eprintln!("ServerHub updater plugin disabled: {err}");
                    }
                }
            }
            #[cfg(target_os = "macos")]
            if app.liquid_glass().is_supported() {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = app.liquid_glass().set_effect(
                        &window,
                        LiquidGlassConfig {
                            enabled: false,
                            corner_radius: 24.0,
                            tint_color: None,
                            variant: GlassMaterialVariant::Clear,
                            ..Default::default()
                        },
                    );
                }
            }
            #[cfg(not(debug_assertions))]
            {
                let serverhub_home = resolve_serverhub_home(app.handle());
                let data_dir = serverhub_home.join("data");
                let backups_dir = serverhub_home.join("backups");
                let updates_dir = serverhub_home.join("updates");
                let _ = std::fs::create_dir_all(&data_dir);
                let _ = std::fs::create_dir_all(&backups_dir);
                let _ = std::fs::create_dir_all(&updates_dir);
                migrate_legacy_app_data_db(app.handle(), &data_dir);
                let workspace_dir = app
                    .path()
                    .home_dir()
                    .unwrap_or_else(|_| std::path::PathBuf::from("."));

                let port_str = sidecar_port.to_string();
                let sidecar_cmd = app
                    .shell()
                    .sidecar("serverhub-backend")
                    .map_err(|e| format!("Failed to locate ServerHub backend sidecar: {e}"))?
                    .args(["--sidecar", "--port", &port_str])
                    .env("NODE_ENV", "production")
                    .env("SERVERHUB_SIDECAR", "1")
                    .env("SERVERHUB_PORT", &port_str)
                    .env("SERVERHUB_HOME", serverhub_home.to_string_lossy().as_ref())
                    .env("SERVERHUB_DATA_DIR", data_dir.to_string_lossy().as_ref())
                    .env("SERVERHUB_BACKUPS_DIR", backups_dir.to_string_lossy().as_ref())
                    .env("SERVERHUB_UPDATES_DIR", updates_dir.to_string_lossy().as_ref())
                    .env(
                        "SERVERHUB_WORKSPACE_ROOT",
                        workspace_dir.to_string_lossy().as_ref(),
                    );

                let (_rx, child) = sidecar_cmd
                    .spawn()
                    .map_err(|e| format!("Failed to spawn ServerHub backend sidecar: {e}"))?;

                if let Ok(mut guard) = app.state::<SidecarState>().child.lock() {
                    *guard = Some(child);
                }

                wait_for_port_ready(sidecar_port, Duration::from_secs(4));
            }

            let show_item = MenuItem::with_id(app, "show", "Open ServerHub", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit ServerHub", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => {
                        if let Some(w) = app.get_webview_window("main") {
                            save_window_state(&w);
                        }
                        shutdown_sidecar(app);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder.build(app)?;

            // Safety fallback: ensure main window never stays hidden if JS fails to invoke show_main_window.
            let reveal_handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(2500));
                if let Some(w) = reveal_handle.get_webview_window("main") {
                    if !w.is_visible().unwrap_or(false) {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_backend_url,
            get_tauri_runtime_info,
            window_minimize,
            window_toggle_maximize,
            window_toggle_fullscreen,
            window_close_or_hide,
            run_git_native,
            detect_runtime_native,
            ping_native_bridge,
            is_updater_configured,
            open_serverhub_home,
            open_updates_folder,
            launch_downloaded_installer,
            show_main_window
        ])
        .build(tauri::generate_context!())
        .expect("error while building ServerHub Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            shutdown_sidecar(app_handle);
        }
    });
}
