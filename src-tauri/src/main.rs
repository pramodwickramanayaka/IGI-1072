// IGI 1072 by VYROX Team: the small Windows shell around the voice interface in ../ui
#![windows_subsystem = "windows"]

mod play;
mod sys;
mod update;

use std::{
    sync::atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
    time::Duration,
};
use tauri::{
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{PageLoadEvent, PermissionKind, PermissionResponse, WebviewWindowBuilder},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WindowEvent, Wry,
};

const FULL: (f64, f64) = (380.0, 620.0);
const MINI: (f64, f64) = (340.0, 56.0);
/// Without a key press or mouse move for this long, the game does not count as being played.
const IDLE_LIMIT: u32 = 600;

static PTT_KEY: AtomicU32 = AtomicU32::new(0);
static MUTE_KEY: AtomicU32 = AtomicU32::new(0);
static WATCH_GAME: AtomicBool = AtomicBool::new(false);
static IS_MINI: AtomicBool = AtomicBool::new(false);
static START_HIDDEN: AtomicBool = AtomicBool::new(false);

struct TrayState {
    mute: CheckMenuItem<Wry>,
    deafen: CheckMenuItem<Wry>,
    leave: MenuItem<Wry>,
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn reveal(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = app.emit("shown", true);
    }
}

fn conceal(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.hide();
        let _ = app.emit("shown", false);
    }
}

#[tauri::command]
fn win_hide(app: AppHandle) {
    conceal(&app);
}

#[tauri::command]
fn win_minimize(app: AppHandle) {
    if let Some(w) = main_window(&app) {
        let _ = w.minimize();
    }
}

#[tauri::command]
fn win_mini(app: AppHandle, on: bool) {
    let Some(w) = main_window(&app) else { return };
    if IS_MINI.swap(on, Relaxed) == on {
        return;
    }
    let (width, height) = if on { MINI } else { FULL };
    let _ = w.set_size(LogicalSize::new(width, height));
    let _ = w.set_always_on_top(on);
    let _ = w.set_skip_taskbar(on);
    keep_on_screen(&w, width, height);
}

/// Growing back from the mini bar near a screen edge must not leave the window cut off.
fn keep_on_screen(w: &WebviewWindow, width: f64, height: f64) {
    let (Ok(pos), Ok(Some(m))) = (w.outer_position(), w.current_monitor()) else { return };
    let scale = m.scale_factor();
    let (ww, wh) = ((width * scale) as i32, (height * scale) as i32);
    let area = m.work_area();
    let (left, up) = (area.position.x, area.position.y);
    let (right, down) = (left + area.size.width as i32, up + area.size.height as i32);
    let x = pos.x.min(right - ww).max(left);
    let y = pos.y.min(down - wh).max(up);
    if (x, y) != (pos.x, pos.y) {
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
}

/// Keys are Windows virtual-key codes. Zero turns a key off.
#[tauri::command]
fn set_keys(ptt: u32, mute: u32) {
    PTT_KEY.store(ptt.min(254), Relaxed);
    MUTE_KEY.store(mute.min(254), Relaxed);
}

/// Off means the app never looks at which window is in front.
#[tauri::command]
fn play_watch(on: bool) {
    WATCH_GAME.store(on, Relaxed);
}

#[tauri::command]
async fn update_get(version: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || update::get(&version)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn update_run(app: AppHandle, version: String, hidden: bool) -> Result<(), String> {
    update::run(&version, hidden)?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn tray_state(app: AppHandle, in_room: bool, muted: bool, deafened: bool, tip: String) {
    let s = app.state::<TrayState>();
    let _ = s.mute.set_checked(muted);
    let _ = s.deafen.set_checked(deafened);
    let _ = s.mute.set_enabled(in_room);
    let _ = s.deafen.set_enabled(in_room);
    let _ = s.leave.set_enabled(in_room);
    if let Some(t) = app.tray_by_id("main") {
        let _ = t.set_tooltip(Some(tip.chars().take(100).collect::<String>()));
        let _ = t.set_icon(Some(if in_room && (muted || deafened) {
            tauri::include_image!("icons/tray-muted.png")
        } else {
            tauri::include_image!("icons/tray.png")
        }));
    }
}

#[tauri::command]
fn autostart_get() -> bool {
    sys::autostart_enabled()
}

#[tauri::command]
fn autostart_set(on: bool) -> Result<bool, String> {
    sys::autostart_set(on)?;
    Ok(sys::autostart_enabled())
}

/// Opens the project's own release page, and nothing else, in the default browser.
#[tauri::command]
fn open_release(url: String) -> Result<(), String> {
    if url.starts_with("https://github.com/pramodwickramanayaka/") && !url.contains(char::is_whitespace) {
        sys::open_url(&url);
        Ok(())
    } else {
        Err("This link is not allowed".into())
    }
}

#[tauri::command]
fn open_mic_privacy() {
    sys::open_url("ms-settings:privacy-microphone");
}

#[tauri::command]
fn about() -> serde_json::Value {
    serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "engine": tauri::webview_version().unwrap_or_default(),
        "installed": sys::is_installed(),
    })
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

/// Watches only the two chosen keys. The game still receives every key press.
fn watch_keys(app: AppHandle) {
    std::thread::spawn(move || {
        let (mut ptt_down, mut mute_down) = (false, false);
        loop {
            let (ptt, mute) = (PTT_KEY.load(Relaxed), MUTE_KEY.load(Relaxed));
            if ptt == 0 && mute == 0 {
                if std::mem::take(&mut ptt_down) {
                    let _ = app.emit("ptt", false);
                }
                mute_down = false;
                std::thread::sleep(Duration::from_millis(250));
                continue;
            }
            let p = ptt != 0 && sys::key_down(ptt);
            if p != ptt_down {
                ptt_down = p;
                let _ = app.emit("ptt", p);
            }
            let m = mute != 0 && sys::key_down(mute);
            if m && !mute_down {
                let _ = app.emit("hotkey-mute", ());
            }
            mute_down = m;
            std::thread::sleep(Duration::from_millis(15));
        }
    });
}

/// Tells the page when playigi.com comes to the front or goes away, and repeats it every 15 seconds while it is there.
fn watch_game(app: AppHandle) {
    std::thread::spawn(move || {
        let (mut was, mut since) = (false, 0);
        loop {
            std::thread::sleep(Duration::from_secs(3));
            let is = WATCH_GAME.load(Relaxed)
                && sys::front_window().is_some_and(|(program, title)| play::is_game(&program, &title))
                && sys::idle_seconds() < IDLE_LIMIT;
            since += 3;
            if is != was || (is && since >= 15) {
                (was, since) = (is, 0);
                let _ = app.emit("play", is);
            }
        }
    });
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open IGI 1072", true, None::<&str>)?;
    let mute = CheckMenuItem::with_id(app, "mute", "Mute", false, false, None::<&str>)?;
    let deafen = CheckMenuItem::with_id(app, "deafen", "Deafen", false, false, None::<&str>)?;
    let leave = MenuItem::with_id(app, "leave", "Leave room", false, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &PredefinedMenuItem::separator(app)?,
            &mute,
            &deafen,
            &leave,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    app.manage(TrayState { mute, deafen, leave });
    let icon: Image<'static> = tauri::include_image!("icons/tray.png");
    TrayIconBuilder::with_id("main")
        .icon(icon)
        .tooltip("IGI 1072")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => reveal(app),
            // The page leaves the room first, then calls the quit command. The timer is the fallback.
            "quit" => {
                let _ = app.emit("tray", "quit");
                let app = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(1500));
                    app.exit(0);
                });
            }
            id => {
                let _ = app.emit("tray", id.to_string());
            }
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                reveal(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    if tauri::webview_version().is_err() {
        sys::webview_missing();
        return;
    }
    START_HIDDEN.store(std::env::args().any(|a| a == "--hidden"), Relaxed);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| reveal(app)))
        .invoke_handler(tauri::generate_handler![
            win_hide,
            win_minimize,
            win_mini,
            set_keys,
            play_watch,
            update_get,
            update_run,
            tray_state,
            autostart_get,
            autostart_set,
            open_release,
            open_mic_privacy,
            about,
            quit
        ])
        .setup(|app| {
            build_tray(app)?;
            watch_keys(app.handle().clone());
            watch_game(app.handle().clone());
            // The installer of the version now running is no longer needed.
            std::thread::spawn(|| {
                std::thread::sleep(Duration::from_secs(3));
                update::clear();
            });
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("IGI 1072")
                .inner_size(FULL.0, FULL.1)
                .center()
                .resizable(false)
                .maximizable(false)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .visible(false)
                .devtools(false)
                // Keep voice timers running while the game covers this window or it sits in the tray.
                .additional_browser_args(concat!(
                    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion",
                    " --autoplay-policy=no-user-gesture-required",
                    " --disable-background-timer-throttling",
                    " --disable-renderer-backgrounding",
                    " --disable-backgrounding-occluded-windows"
                ))
                // Microphone only, and the page asks the player before it is ever requested.
                .on_permission_request(|_, kind| match kind {
                    PermissionKind::Microphone => PermissionResponse::Allow,
                    _ => PermissionResponse::Deny,
                })
                .on_navigation(|url| {
                    matches!(url.scheme(), "tauri" | "about") || url.host_str() == Some("tauri.localhost")
                })
                .on_page_load(|w, p| {
                    if p.event() == PageLoadEvent::Finished && !START_HIDDEN.swap(false, Relaxed) {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                })
                .build()?;
            Ok(())
        })
        .on_window_event(|w, e| {
            // Alt+F4 or closing from the taskbar keeps the call running in the tray.
            if let WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                conceal(w.app_handle());
            }
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| sys::fatal(&e.to_string()));
}
