//! The two extra windows: the overlay on top of the game, and the small card for invites.
//! Neither ever takes the keyboard away from the game. The overlay lets every click through.
use crate::{sys, BROWSER_ARGS};
use serde_json::Value;
use std::sync::{atomic::{AtomicBool, Ordering::Relaxed}, Mutex};
use tauri::{webview::WebviewWindowBuilder, AppHandle, Emitter, LogicalSize, Manager, WebviewUrl, WebviewWindow};

const OVERLAY_HEIGHT: f64 = 400.0;
const NOTICE: (f64, f64) = (366.0, 122.0);

static BOTTOM: AtomicBool = AtomicBool::new(false);
static SHOWING: AtomicBool = AtomicBool::new(false);
static OVERLAY: Mutex<Value> = Mutex::new(Value::Null);
static CARD: Mutex<Value> = Mutex::new(Value::Null);

fn build(app: &AppHandle, label: &str, page: &str, size: (f64, f64)) -> Result<WebviewWindow, String> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title("IGI 1072")
        .inner_size(size.0, size.1)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        .devtools(false)
        .additional_browser_args(BROWSER_ARGS)
        .on_navigation(crate::own_page)
        .build()
        .map_err(|e| e.to_string())
}

/// The overlay window exists only while the player is in a room.
#[tauri::command]
pub async fn overlay_open(app: AppHandle, on: bool) -> Result<(), String> {
    let now = app.get_webview_window("overlay");
    if !on {
        SHOWING.store(false, Relaxed);
        *OVERLAY.lock().unwrap() = Value::Null;
        if let Some(w) = now {
            let _ = w.destroy();
        }
        return Ok(());
    }
    if now.is_none() {
        let w = build(&app, "overlay", "overlay.html", (1280.0, OVERLAY_HEIGHT))?;
        w.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn overlay_place(app: AppHandle, bottom: bool) {
    BOTTOM.store(bottom, Relaxed);
    if SHOWING.load(Relaxed) {
        place(&app);
    }
}

fn place(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("overlay") {
        sys::show_strip(&w, OVERLAY_HEIGHT, BOTTOM.load(Relaxed));
    }
}

/// show is false when there is nothing to draw. The window is then hidden, so it costs the game nothing.
#[tauri::command]
pub fn overlay_send(app: AppHandle, data: Value, show: bool) {
    *OVERLAY.lock().unwrap() = data.clone();
    let _ = app.emit_to("overlay", "overlay", data);
    if SHOWING.swap(show, Relaxed) == show {
        return;
    }
    if show {
        place(&app);
    } else if let Some(w) = app.get_webview_window("overlay") {
        sys::hide(&w);
    }
}

#[tauri::command]
pub fn overlay_last() -> Value {
    OVERLAY.lock().unwrap().clone()
}

#[tauri::command]
pub async fn notice_show(app: AppHandle, data: Value) -> Result<(), String> {
    *CARD.lock().unwrap() = data.clone();
    if app.get_webview_window("notice").is_some() {
        let _ = app.emit_to("notice", "notice-data", data);
        return Ok(());
    }
    build(&app, "notice", "notice.html", NOTICE).map(|_| ())
}

#[tauri::command]
pub fn notice_last() -> Value {
    CARD.lock().unwrap().clone()
}

/// The page has drawn itself, so the window can appear without a flash.
#[tauri::command]
pub fn notice_ready(app: AppHandle) {
    if let Some(w) = app.get_webview_window("notice") {
        let _ = w.set_size(LogicalSize::new(NOTICE.0, NOTICE.1));
        sys::show_corner(&w, NOTICE);
    }
}

#[tauri::command]
pub fn notice_reply(app: AppHandle, yes: bool) {
    *CARD.lock().unwrap() = Value::Null;
    if let Some(w) = app.get_webview_window("notice") {
        let _ = w.destroy();
    }
    let _ = app.emit_to("main", "notice", yes);
}
