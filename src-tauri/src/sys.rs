//! Direct Windows calls: key state, start with Windows, opening links and error boxes.
#[cfg(windows)]
mod imp {
    use windows::{
        core::{w, PCWSTR, PWSTR},
        Win32::{
            Foundation::{CloseHandle, ERROR_SUCCESS},
            System::{
                Com::Urlmon::URLDownloadToFileW,
                Registry::{RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ},
                SystemInformation::GetTickCount,
                Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION},
            },
            UI::{
                Input::KeyboardAndMouse::{GetAsyncKeyState, GetLastInputInfo, LASTINPUTINFO},
                Shell::ShellExecuteW,
                WindowsAndMessaging::{
                    GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, MessageBoxW, IDOK, MB_ICONERROR, MB_ICONINFORMATION,
                    MB_OK, MB_OKCANCEL, SW_SHOWNORMAL,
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
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
            let _ = CloseHandle(process);
            named.ok()?;
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            let mut title = [0u16; 512];
            let n = GetWindowTextW(win, &mut title).max(0) as usize;
            Some((path.rsplit('\\').next()?.to_string(), String::from_utf16_lossy(&title[..n])))
        }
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
