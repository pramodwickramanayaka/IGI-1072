//! Direct Windows calls: key state, start with Windows, opening links and error boxes.
#[cfg(windows)]
mod imp {
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            Foundation::{ERROR_SUCCESS, HWND},
            Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTOPRIMARY},
            System::{
                Com::Urlmon::URLDownloadToFileW,
                Registry::{RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ},
                SystemInformation::GetTickCount,
            },
            UI::{
                HiDpi::GetDpiForMonitor,
                HiDpi::MDT_EFFECTIVE_DPI,
                Input::KeyboardAndMouse::{
                    GetAsyncKeyState, GetLastInputInfo, RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, LASTINPUTINFO, MOD_ALT,
                    MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
                },
                Shell::ShellExecuteW,
                WindowsAndMessaging::{
                    GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, MessageBoxW, IDOK, MB_ICONERROR, MB_ICONINFORMATION,
                    MB_OK, MB_OKCANCEL, SW_SHOWNORMAL, PeekMessageW, SetWindowPos, HWND_TOPMOST, MSG, PM_REMOVE, SWP_NOACTIVATE,
                    SWP_SHOWWINDOW, ShowWindow, SW_HIDE, WM_HOTKEY,
                },
            },
        },
    };

    const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
    const NAME: PCWSTR = w!("IGI 1072");

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    pub fn key_down(vk: u32) -> bool {
        unsafe { GetAsyncKeyState(vk as i32) as u16 & 0x8000 != 0 }
    }

    /// The program and title of the window in front.
    pub fn front_window() -> Option<(String, String)> {
        unsafe {
            let win = GetForegroundWindow();
            if win.is_invalid() {
                return None;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(win, Some(&mut pid));
            let name = crate::mixer::program(pid)?;
            let mut title = [0u16; 512];
            let n = GetWindowTextW(win, &mut title).max(0) as usize;
            Some((name, String::from_utf16_lossy(&title[..n])))
        }
    }

    // ---- keys taken from the game while it is in front -------------------------------------------
    pub fn hotkey_take(id: i32, mods: u32, vk: u32) -> bool {
        let mut m = MOD_NOREPEAT;
        for (bit, flag) in [(1, MOD_ALT), (2, MOD_CONTROL), (4, MOD_SHIFT)] {
            if mods & bit != 0 {
                m = HOT_KEY_MODIFIERS(m.0 | flag.0);
            }
        }
        unsafe { RegisterHotKey(None, id, m, vk).is_ok() }
    }
    pub fn hotkey_free(id: i32) {
        let _ = unsafe { UnregisterHotKey(None, id) };
    }
    /// The next key pressed, on the thread that took it.
    pub fn hotkey_next() -> Option<i32> {
        let mut m = MSG::default();
        unsafe { PeekMessageW(&mut m, None, WM_HOTKEY, WM_HOTKEY, PM_REMOVE).as_bool().then_some(m.wParam.0 as i32) }
    }

    // ---- windows that never take the focus --------------------------------------------------------
    /// The screen with the window that is in front: its whole area, the area without the taskbar, and its scale.
    fn screen() -> Option<([i32; 4], [i32; 4], f64)> {
        unsafe {
            let m = MonitorFromWindow(GetForegroundWindow(), MONITOR_DEFAULTTOPRIMARY);
            let mut i = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            if !GetMonitorInfoW(m, &mut i).as_bool() {
                return None;
            }
            let (mut x, mut y) = (96, 96);
            let _ = GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut x, &mut y);
            let r = |r: windows::Win32::Foundation::RECT| [r.left, r.top, r.right, r.bottom];
            Some((r(i.rcMonitor), r(i.rcWork), x as f64 / 96.0))
        }
    }
    fn show_at(w: &tauri::WebviewWindow, x: i32, y: i32, cx: i32, cy: i32) {
        if let Ok(h) = w.hwnd() {
            unsafe {
                let _ = SetWindowPos(HWND(h.0), Some(HWND_TOPMOST), x, y, cx, cy, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            }
        }
    }
    pub fn hide(w: &tauri::WebviewWindow) {
        if let Ok(h) = w.hwnd() {
            unsafe {
                let _ = ShowWindow(HWND(h.0), SW_HIDE);
            }
        }
    }
    /// Across the whole screen the game is on, at the top or the bottom.
    pub fn show_strip(w: &tauri::WebviewWindow, height: f64, bottom: bool) {
        let Some((all, _, scale)) = screen() else { return };
        let h = ((height * scale) as i32).min((all[3] - all[1]) / 2);
        show_at(w, all[0], if bottom { all[3] - h } else { all[1] }, all[2] - all[0], h);
    }
    pub fn show_corner(w: &tauri::WebviewWindow, size: (f64, f64)) {
        let Some((_, area, scale)) = screen() else { return };
        let (cx, cy, gap) = ((size.0 * scale) as i32, (size.1 * scale) as i32, (16.0 * scale) as i32);
        show_at(w, area[2] - cx - gap, area[3] - cy - gap, cx, cy);
    }

    /// Seconds since the keyboard or mouse was last used.
    pub fn idle_seconds() -> u32 {
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        unsafe {
            if GetLastInputInfo(&mut info).as_bool() { GetTickCount().wrapping_sub(info.dwTime) / 1000 } else { 0 }
        }
    }

    /// Uses Windows' own downloader, so proxies and certificates work the same as everywhere else.
    pub fn download(url: &str, to: &std::path::Path) -> Result<(), String> {
        let (u, f) = (wide(url), wide(&to.to_string_lossy()));
        unsafe { URLDownloadToFileW(None, PCWSTR(u.as_ptr()), PCWSTR(f.as_ptr()), 0, None) }
            .map_err(|e| format!("the download did not finish (code {:08X})", e.code().0))
    }

    fn command_line() -> Option<String> {
        Some(format!("\"{}\" --hidden", std::env::current_exe().ok()?.display()))
    }

    pub fn autostart_enabled() -> bool {
        let mut buf = [0u16; 1024];
        let mut len = std::mem::size_of_val(&buf) as u32;
        let r = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, RUN, NAME, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut len))
        };
        if r != ERROR_SUCCESS {
            return false;
        }
        let n = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        command_line().is_some_and(|c| c.eq_ignore_ascii_case(&String::from_utf16_lossy(&buf[..n])))
    }

    pub fn autostart_set(on: bool) -> Result<(), String> {
        let r = unsafe {
            if on {
                let v = wide(&command_line().ok_or("The app's location could not be read")?);
                RegSetKeyValueW(HKEY_CURRENT_USER, RUN, NAME, REG_SZ.0, Some(v.as_ptr().cast()), (v.len() * 2) as u32)
            } else {
                let r = RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, NAME);
                // 2 = the entry was not there, which is what was asked for.
                if r.0 == 2 { ERROR_SUCCESS } else { r }
            }
        };
        if r == ERROR_SUCCESS { Ok(()) } else { Err(format!("Windows refused the change (code {})", r.0)) }
    }

    pub fn open_url(url: &str) {
        let u = wide(url);
        unsafe {
            ShellExecuteW(None, w!("open"), PCWSTR(u.as_ptr()), None, None, SW_SHOWNORMAL);
        }
    }

    pub fn is_installed() -> bool {
        std::env::current_exe().ok().and_then(|p| Some(p.parent()?.join("Uninstall.exe").exists())).unwrap_or(false)
    }

    pub fn webview_missing() {
        let r = unsafe {
            MessageBoxW(
                None,
                w!("IGI 1072 needs Microsoft Edge WebView2 Runtime, a free part of Windows that is missing on this PC.\n\nPress OK to open Microsoft's download page. Install it, then start IGI 1072 again."),
                w!("IGI 1072"),
                MB_OKCANCEL | MB_ICONINFORMATION,
            )
        };
        if r == IDOK {
            open_url("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
        }
    }

    pub fn fatal(msg: &str) {
        let t = wide(&format!("IGI 1072 could not start.\n\n{msg}"));
        unsafe {
            MessageBoxW(None, PCWSTR(t.as_ptr()), w!("IGI 1072"), MB_OK | MB_ICONERROR);
        }
    }
}

/// Stand-ins so the shell can be run and checked on a Linux build machine. Never part of the EXE.
#[cfg(not(windows))]
mod imp {
    use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
    static BOOT: AtomicBool = AtomicBool::new(false);
    pub fn key_down(vk: u32) -> bool {
        std::path::Path::new(&format!("/tmp/igi-key-{vk}")).exists()
    }
    pub fn front_window() -> Option<(String, String)> {
        std::fs::read_to_string("/tmp/igi-front").ok().map(|t| ("chrome.exe".into(), t.trim().into()))
    }
    pub fn idle_seconds() -> u32 {
        0
    }
    pub fn hotkey_take(_: i32, _: u32, _: u32) -> bool {
        false
    }
    pub fn hotkey_free(_: i32) {}
    pub fn hotkey_next() -> Option<i32> {
        None
    }
    pub fn show_strip(w: &tauri::WebviewWindow, height: f64, bottom: bool) {
        if let Ok(Some(m)) = w.primary_monitor() {
            let s = m.size();
            let _ = w.set_size(tauri::PhysicalSize::new(s.width, height as u32));
            let _ = w.set_position(tauri::PhysicalPosition::new(0, if bottom { s.height as i32 - height as i32 } else { 0 }));
        }
        let _ = w.show();
    }
    pub fn hide(w: &tauri::WebviewWindow) {
        let _ = w.hide();
    }
    pub fn show_corner(w: &tauri::WebviewWindow, size: (f64, f64)) {
        if let Ok(Some(m)) = w.primary_monitor() {
            let s = m.size();
            let _ = w.set_position(tauri::PhysicalPosition::new(s.width as i32 - size.0 as i32 - 16, s.height as i32 - size.1 as i32 - 16));
        }
        let _ = w.show();
    }
    pub fn download(_: &str, _: &std::path::Path) -> Result<(), String> {
        Err("not on this system".into())
    }
    pub fn autostart_enabled() -> bool {
        BOOT.load(Relaxed)
    }
    pub fn autostart_set(on: bool) -> Result<(), String> {
        BOOT.store(on, Relaxed);
        Ok(())
    }
    pub fn open_url(url: &str) {
        println!("open {url}");
    }
    pub fn is_installed() -> bool {
        false
    }
    pub fn webview_missing() {}
    pub fn fatal(msg: &str) {
        eprintln!("{msg}");
    }
}

pub use imp::*;
