// IGI 1072 by VYROX Team: the small Windows shell around the voice interface in ../ui
#![windows_subsystem = "windows"]

mod duck;
mod mixer;
mod over;
mod play;
mod song;
mod sys;
mod update;

use std::{
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
        Mutex,
    },
    time::Duration,
};
use tauri::{
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{PageLoadEvent, PermissionKind, PermissionResponse, WebviewWindowBuilder},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WindowEvent, Wry,
};

const FULL: (f64, f64) = (380.0, 660.0);
const MINI: (f64, f64) = (340.0, 56.0);
/// Without a key press or mouse move for this long, the game does not count as being played.
const IDLE_LIMIT: u32 = 600;

static PTT_KEY: AtomicU32 = AtomicU32::new(0);
static MUTE_KEY: AtomicU32 = AtomicU32::new(0);
static WATCH_GAME: AtomicBool = AtomicBool::new(false);
/// True while a room is open: the app then also needs to know quickly when the game comes to the front.
static WATCH_FRONT: AtomicBool = AtomicBool::new(false);
/// Whether the player wants the song they are playing to be shown. The number changes with every call, so the page hears the song again.
static WATCH_SONG: AtomicBool = AtomicBool::new(false);
static SONG_ASKED: AtomicU32 = AtomicU32::new(0);
static FRONT: AtomicBool = AtomicBool::new(false);
/// Keys for calls, sounds and reactions, with a number that changes whenever the list does.
static HOTKEYS: Mutex<(u32, Vec<Hotkey>)> = Mutex::new((0, Vec::new()));
static IS_MINI: AtomicBool = AtomicBool::new(false);
static START_HIDDEN: AtomicBool = AtomicBool::new(false);
/// Started with Windows and not opened yet. The page asks, because a hidden window looks like any other to it.
static UNSEEN: AtomicBool = AtomicBool::new(false);

/// Every window of the app must start the web engine with the same options.
pub const BROWSER_ARGS: &str = concat!(
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion",
    " --autoplay-policy=no-user-gesture-required",
    " --disable-background-timer-throttling",
    " --disable-renderer-backgrounding",
    " --disable-backgrounding-occluded-windows"
);

/// A Windows virtual-key code with the keys held with it: 1 Alt, 2 Ctrl, 4 Shift.
#[derive(Clone, serde::Deserialize)]
pub struct Hotkey {
    id: String,
    vk: u32,
    mods: u32,
}

/// The windows show the app's own pages and nothing else.
pub fn own_page(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "tauri" | "about") || url.host_str() == Some("tauri.localhost")
}

struct TrayState {
    mute: CheckMenuItem<Wry>,
    deafen: CheckMenuItem<Wry>,
    leave: MenuItem<Wry>,
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn reveal(app: &AppHandle) {
    UNSEEN.store(false, Relaxed);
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

/// Off means the app never asks Windows what is playing.
#[tauri::command]
fn song_watch(on: bool) {
    WATCH_SONG.store(on, Relaxed);
    SONG_ASKED.fetch_add(1, Relaxed);
}

/// Only the keys in this list are taken, and only while the game is in front.
#[tauri::command]
fn set_hotkeys(list: Vec<Hotkey>) {
    let mut keys = HOTKEYS.lock().unwrap();
    keys.0 = keys.0.wrapping_add(1);
    keys.1 = list.into_iter().filter(|k| (1..255).contains(&k.vk) && k.mods < 8).take(40).collect();
}

#[tauri::command]
fn front_watch(on: bool) {
    WATCH_FRONT.store(on, Relaxed);
}

/// 1 is the player's own volume, 0.4 is 40% of it.
#[tauri::command]
fn duck(level: f32) {
    duck::set(level);
}

#[tauri::command]
fn win_show(app: AppHandle) {
    reveal(&app);
}

/// Saves the squad card in Pictures\IGI 1072.
#[tauri::command]
async fn save_card(app: AppHandle, png: String) -> Result<String, String> {
    use base64::Engine;
    let data = base64::engine::general_purpose::STANDARD.decode(png).map_err(|_| "The picture could not be read")?;
    if !data.starts_with(b"\x89PNG") || data.len() > 12_000_000 {
        return Err("The picture could not be read".into());
    }
    let dir = app.path().picture_dir().map_err(|_| "The Pictures folder could not be found")?.join("IGI 1072");
    std::fs::create_dir_all(&dir).map_err(|e| format!("The picture could not be saved: {e}"))?;
    let mut n = 1;
    let file = loop {
        let f = dir.join(format!("Squad card {n}.png"));
        if !f.exists() {
            break f;
        }
        n += 1;
    };
    std::fs::write(&file, data).map_err(|e| format!("The picture could not be saved: {e}"))?;
    Ok(file.display().to_string())
}

#[tauri::command]
async fn update_get(version: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || update::get(&version)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn update_run(app: AppHandle, version: String, hidden: bool) -> Result<(), String> {
    update::run(&version, hidden)?;
    duck::stop();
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
        "unseen": UNSEEN.load(Relaxed),
    })
}

#[tauri::command]
fn quit(app: AppHandle) {
    duck::stop();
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

/// Tells the page when a song starts, stops, or jumps. In between, the page counts the seconds itself.
fn watch_song(app: AppHandle) {
    std::thread::spawn(move || {
        let mut player = song::Player::new();
        let (mut told, mut asked, mut quiet) = (None, 0, 0);
        loop {
            std::thread::sleep(Duration::from_millis(1500));
            let ask = SONG_ASKED.load(Relaxed);
            let on = WATCH_SONG.load(Relaxed);
            let now = if on { player.now() } else { None };
            // A short gap between two songs is not worth telling.
            quiet = if now.is_none() { quiet + 1 } else { 0 };
            if on && quiet == 1 && told.is_some() && ask == asked {
                continue;
            }
            if ask != asked || !song::same(&told, &now) {
                asked = ask;
                let _ = app.emit_to("main", "song", now.clone());
                told = now.map(|s| (s, std::time::Instant::now()));
            }
        }
    });
}

/// In a room, notices the game coming to the front within a third of a second.
fn watch_front(app: AppHandle) {
    std::thread::spawn(move || loop {
        let on = WATCH_FRONT.load(Relaxed);
        let is = on && sys::front_window().is_some_and(|(program, title)| play::is_game(&program, &title));
        if FRONT.swap(is, Relaxed) != is {
            let _ = app.emit_to("main", "front", is);
        }
        std::thread::sleep(Duration::from_millis(if on { 300 } else { 700 }));
    });
}

/// The keys for calls and sounds. Windows hands them to this app instead of the game, so Alt+1 plays a sound
/// and does not also change the weapon. They are given back the moment the game is not in front.
fn watch_hotkeys(app: AppHandle) {
    std::thread::spawn(move || {
        let mut held: Vec<Hotkey> = Vec::new();
        let mut seen = None;
        let mut polled: Vec<(usize, bool)> = Vec::new(); // another program owns the key, so just look at it
        loop {
            let front = FRONT.load(Relaxed);
            let want = front.then(|| HOTKEYS.lock().unwrap().0);
            if want != seen {
                for i in 0..held.len() {
                    sys::hotkey_free(i as i32 + 1);
                }
                held = if front { HOTKEYS.lock().unwrap().1.clone() } else { Vec::new() };
                polled = (0..held.len()).filter(|i| !sys::hotkey_take(*i as i32 + 1, held[*i].mods, held[*i].vk)).map(|i| (i, true)).collect();
                seen = want;
            }
            while let Some(i) = sys::hotkey_next() {
                if let Some(k) = held.get((i - 1).max(0) as usize) {
                    let _ = app.emit_to("main", "hot", k.id.clone());
                }
            }
            for (i, was) in &mut polled {
                let k = &held[*i];
                let mods = [(0x12, 1), (0x11, 2), (0x10, 4)].iter().map(|(vk, m)| if sys::key_down(*vk) { *m } else { 0 }).sum::<u32>();
                let down = mods == k.mods && sys::key_down(k.vk);
                if down && !*was {
                    let _ = app.emit_to("main", "hot", k.id.clone());
                }
                *was = down;
            }
            std::thread::sleep(Duration::from_millis(if front { 20 } else { 150 }));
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
                    duck::stop();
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
    let hidden = std::env::args().any(|a| a == "--hidden");
    START_HIDDEN.store(hidden, Relaxed);
    UNSEEN.store(hidden, Relaxed);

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
            set_hotkeys,
            song_watch,
            front_watch,
            duck,
            win_show,
            save_card,
            over::overlay_open,
            over::overlay_place,
            over::overlay_send,
            over::overlay_last,
            over::notice_show,
            over::notice_last,
            over::notice_ready,
            over::notice_reply,
            open_release,
            open_mic_privacy,
            about,
            quit
        ])
        .setup(|app| {
            build_tray(app)?;
            watch_keys(app.handle().clone());
            watch_game(app.handle().clone());
            watch_front(app.handle().clone());
            watch_song(app.handle().clone());
            watch_hotkeys(app.handle().clone());
            if let Ok(dir) = app.path().app_local_data_dir() {
                duck::start(dir.join("volume.txt"));
            }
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
                .additional_browser_args(BROWSER_ARGS)
                // Microphone only, and the page asks the player before it is ever requested.
                .on_permission_request(|_, kind| match kind {
                    PermissionKind::Microphone => PermissionResponse::Allow,
                    _ => PermissionResponse::Deny,
                })
                .on_navigation(own_page)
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
                if w.label() == "main" {
                    api.prevent_close();
                    conceal(w.app_handle());
                }
            }
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| sys::fatal(&e.to_string()));
}
