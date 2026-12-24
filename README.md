# IGI 1072

Voice chat for up to five friends playing together on Windows. Made by VYROX Team.
Unofficial and not connected to the makers of Project I.G.I. or PlayIGI.

**Download:** open [Releases](https://github.com/pramodwickramanayaka/IGI-1072/releases/latest) and get `IGI-1072-Setup`.

## What is in here

| Folder | What it holds |
| --- | --- |
| `ui/` | The interface, voice and account code (HTML, CSS, JavaScript) |
| `src-tauri/` | The Windows shell (Tauri 2, Rust): tray, hotkeys, mini bar, playigi.com check, updates |
| `installer/` | The NSIS installer script |
| `relay/worker.js` | Cloudflare Worker: temporary relay keys, and sign-in with a username |
| `database.rules.json` | Firebase Realtime Database rules, made by `tools/rules.py` |
| `tests/` | A stand-in for Firebase, rule checks, simulated players, and a test for real Windows |

## Privacy

- Voice goes straight between players, or through the relay when it can't. It is encrypted and never recorded.
- To show play time, the app checks whether the front browser window's title is playigi.com's. Only yes or no is used. Other titles are never saved or sent. It can be turned off.
- A player's email is stored by Firebase Authentication. The database only holds a locked copy that other players can't read.

## Make a new version

1. Change the version in `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` and `ui/js/config.js`, and write what is new in `CHANGES.md`.
2. Push a tag such as `v1.2.0`.

GitHub builds the app, tests it on Windows, signs it and publishes the release. Installed copies then update by themselves.
Signing needs the repository secret `UPDATE_KEY`. Keep a copy of that key somewhere safe: without it, installed copies refuse every update.

## Build it yourself on Windows

1. Install Rust (MSVC) and the Microsoft C++ Build Tools.
2. In `src-tauri`, run `cargo build --release`.
3. The app is `src-tauri/target/release/IGI-1072.exe`.
