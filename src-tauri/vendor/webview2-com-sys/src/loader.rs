//! Runs the Microsoft WebView2 loader DLL from a copy embedded in the EXE.
use std::{ffi::c_void, os::windows::ffi::OsStrExt, path::PathBuf, sync::OnceLock};

static DLL: &[u8] = include_bytes!("../x64/WebView2Loader.dll");

#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryExW(name: *const u16, file: *mut c_void, flags: u32) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
}

fn unpack() -> Option<PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    let dir = base.join("VYROX").join("IGI-1072").join("runtime");
    std::fs::create_dir_all(&dir).ok()?;
    let file = dir.join("WebView2Loader.dll");
    // Always compare contents, so a damaged or replaced copy is never loaded.
    if std::fs::read(&file).map(|b| b == DLL).unwrap_or(false) {
        return Some(file);
    }
    if std::fs::write(&file, DLL).is_ok() {
        return Some(file);
    }
    let alt = dir.join(format!("WebView2Loader-{}.dll", std::process::id()));
    std::fs::write(&alt, DLL).ok()?;
    Some(alt)
}

fn module() -> usize {
    static M: OnceLock<usize> = OnceLock::new();
    *M.get_or_init(|| {
        let Some(path) = unpack() else { return 0 };
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        // LOAD_WITH_ALTERED_SEARCH_PATH
        unsafe { LoadLibraryExW(wide.as_ptr(), std::ptr::null_mut(), 0x8) as usize }
    })
}

pub(crate) fn symbol(name: &str) -> Option<*mut c_void> {
    let m = module();
    if m == 0 {
        return None;
    }
    let p = unsafe { GetProcAddress(m as *mut c_void, name.as_ptr()) };
    (!p.is_null()).then_some(p)
}
