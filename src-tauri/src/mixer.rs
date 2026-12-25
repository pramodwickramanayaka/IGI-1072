//! The Windows volume mixer: finds the entries that belong to browsers.
#[cfg(windows)]
mod imp {
    use windows::{
        core::{Interface, PWSTR},
        Win32::{
            Foundation::CloseHandle,
            Media::Audio::{
                eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
                DEVICE_STATE_ACTIVE,
            },
            System::{
                Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED},
                Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION},
            },
        },
    };

    /// The file name of a running program, such as "chrome.exe".
    pub fn program(pid: u32) -> Option<String> {
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
            let _ = CloseHandle(process);
            named.ok()?;
            Some(String::from_utf16_lossy(&buf[..len as usize]).rsplit('\\').next()?.to_string())
        }
    }

    pub struct Mixer(Option<IMMDeviceEnumerator>);
    struct Entry(String, ISimpleAudioVolume);
    impl crate::duck::Slider for Entry {
        fn id(&self) -> String {
            self.0.clone()
        }
        fn get(&self) -> f32 {
            unsafe { self.1.GetMasterVolume().unwrap_or(0.0) }
        }
        fn set(&self, v: f32) {
            let _ = unsafe { self.1.SetMasterVolume(v.clamp(0.0, 1.0), std::ptr::null()) };
        }
    }
    impl Mixer {
        pub fn new() -> Self {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                Self(CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok())
            }
        }
        /// Every browser entry on every output that is plugged in.
        pub fn sliders(&self) -> Vec<Box<dyn crate::duck::Slider>> {
            let mut out: Vec<Box<dyn crate::duck::Slider>> = Vec::new();
            let _ = self.collect(&mut out);
            out
        }
        fn collect(&self, out: &mut Vec<Box<dyn crate::duck::Slider>>) -> windows::core::Result<()> {
            let Some(all) = &self.0 else { return Ok(()) };
            unsafe {
                let devices = all.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
                for d in 0..devices.GetCount()? {
                    let Ok(manager) = devices.Item(d).and_then(|x| x.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)) else { continue };
                    let Ok(list) = manager.GetSessionEnumerator() else { continue };
                    for i in 0..list.GetCount().unwrap_or(0) {
                        let Ok(s) = list.GetSession(i).and_then(|s| s.cast::<IAudioSessionControl2>()) else { continue };
                        let browser = s.GetProcessId().ok().and_then(program).is_some_and(|p| crate::play::BROWSERS.contains(&p.to_ascii_lowercase().as_str()));
                        if !browser {
                            continue;
                        }
                        let (Ok(volume), Ok(name)) = (s.cast::<ISimpleAudioVolume>(), s.GetSessionInstanceIdentifier()) else { continue };
                        let id = name.to_string().unwrap_or_default();
                        CoTaskMemFree(Some(name.0.cast()));
                        out.push(Box::new(Entry(id, volume)));
                    }
                }
            }
            Ok(())
        }
    }
}

/// Stand-in for the Linux build machine.
#[cfg(not(windows))]
mod imp {
    pub struct Mixer;
    impl Mixer {
        pub fn new() -> Self {
            Self
        }
        pub fn sliders(&self) -> Vec<Box<dyn crate::duck::Slider>> {
            Vec::new()
        }
    }
}

pub use imp::*;
