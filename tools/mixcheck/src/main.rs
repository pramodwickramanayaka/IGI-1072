//! Checks the volume code against a real mixer. "chrome.exe play" makes a sound entry, and "mixcheck" turns it down and up.
#![allow(dead_code)]
#[path = "../../../src-tauri/src/duck.rs"]
mod duck;
#[path = "../../../src-tauri/src/mixer.rs"]
mod mixer;
#[path = "../../../src-tauri/src/play.rs"]
mod play;
use std::time::Duration;

fn sound() -> windows::core::Result<()> {
    use windows::Win32::{Media::Audio::*, System::Com::*};
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let all: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let client: IAudioClient = all.GetDefaultAudioEndpoint(eRender, eMultimedia)?.Activate(CLSCTX_ALL, None)?;
        let f = client.GetMixFormat()?;
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 10_000_000, 0, f, None)?;
        let out: IAudioRenderClient = client.GetService()?;
        client.Start()?;
        for _ in 0..600 {
            let free = client.GetBufferSize()? - client.GetCurrentPadding()?;
            out.GetBuffer(free)?;
            out.ReleaseBuffer(free, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)?;
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    Ok(())
}
fn main() {
    if std::env::args().any(|a| a == "play") {
        if let Err(e) = sound() {
            println!("no sound output: {e}");
        }
        return;
    }
    let show = |what: &str| {
        let list: Vec<String> = mixer::Mixer::new().sliders().iter().map(|s| format!("{:.2}", s.get())).collect();
        println!("{what}: {}", if list.is_empty() { "no browser entry".into() } else { list.join(" ") });
    };
    if std::env::args().any(|a| a == "show") {
        return show("volume");
    }
    let note = std::env::temp_dir().join("mixcheck.txt");
    if std::env::args().any(|a| a == "crash") {
        duck::start(note);
        duck::set(0.4);
        std::thread::sleep(Duration::from_millis(500));
        show("down, then killed");
        std::process::exit(1);
    }
    show("before");
    duck::start(note.clone());
    std::thread::sleep(Duration::from_millis(400));
    show("after start");
    duck::set(0.4);
    std::thread::sleep(Duration::from_millis(600));
    show("friend talks");
    println!("note kept: {}", note.exists());
    duck::set(1.0);
    std::thread::sleep(Duration::from_millis(600));
    show("friend stops");
    duck::set(0.25);
    std::thread::sleep(Duration::from_millis(400));
    show("friend talks again");
    duck::stop();
    show("app closed");
    println!("note kept: {}", note.exists());
}
