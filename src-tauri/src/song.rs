//! The song that is playing on this PC, as Windows itself shows it next to the volume buttons.
//! YouTube in Chrome tells Windows the title, the channel and the time. Nothing is read while the switch is off.

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Song {
    pub title: String,
    pub artist: String,
    /// Seconds from the beginning, and the whole length. A length of 0 means it is not known, as in a live stream.
    pub at: f64,
    pub length: f64,
}

/// A page that does not say what it plays shows up with its web address as the artist. Those are left out,
/// so only real songs and videos with a title are ever shared.
pub fn clean(title: &str, artist: &str) -> Option<(String, String)> {
    let cut = |s: &str, n: usize| s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(n).collect::<String>();
    let (title, artist) = (cut(title, 100), cut(artist, 60));
    let artist = artist.strip_suffix(" - Topic").unwrap_or(&artist).to_string();
    let host = artist.split(':').next().unwrap_or("");
    let address = !host.contains(' ')
        && host.rsplit_once('.').is_some_and(|(a, b)| !a.is_empty() && b.len() >= 2 && b.chars().all(|c| c.is_ascii_lowercase()));
    let local = host == "localhost" || (!host.is_empty() && host.chars().all(|c| c.is_ascii_digit() || c == '.'));
    (!title.is_empty() && !artist.is_empty() && !address && !(local && artist.contains(['.', ':']))).then_some((title, artist))
}

/// Whether this is still the same song going on, and not a new one or a jump to another place in it.
pub fn same(a: &Option<(Song, std::time::Instant)>, b: &Option<Song>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some((a, then)), Some(b)) => {
            a.title == b.title
                && a.artist == b.artist
                && (a.length - b.length).abs() < 1.0
                && (a.at + then.elapsed().as_secs_f64() - b.at).abs() < 2.5
        }
        _ => false,
    }
}

#[cfg(windows)]
mod imp {
    use super::{clean, Song};
    use windows::{
        Media::Control::{
            GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        },
        Win32::System::{
            Com::{CoInitializeEx, COINIT_MULTITHREADED},
            SystemInformation::GetSystemTimeAsFileTime,
        },
    };

    pub struct Player(Option<Manager>);

    impl Player {
        pub fn new() -> Self {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            }
            Self(None)
        }
        pub fn now(&mut self) -> Option<Song> {
            if self.0.is_none() {
                self.0 = Manager::RequestAsync().and_then(|m| m.join()).ok();
            }
            let all = self.0.as_ref()?.GetSessions().ok()?;
            // The one Windows shows first comes first.
            let first = self.0.as_ref()?.GetCurrentSession().ok();
            first.into_iter().chain((0..all.Size().unwrap_or(0)).filter_map(|i| all.GetAt(i).ok())).find_map(|s| read(&s).ok().flatten())
        }
    }

    fn read(s: &Session) -> windows::core::Result<Option<Song>> {
        let owner = s.SourceAppUserModelId()?.to_string().to_ascii_lowercase();
        if owner.contains("igi-1072") || owner.contains("webview") {
            return Ok(None);
        }
        if s.GetPlaybackInfo()?.PlaybackStatus()? != Status::Playing {
            return Ok(None);
        }
        let about = s.TryGetMediaPropertiesAsync()?.join()?;
        let Some((title, artist)) = clean(&about.Title()?.to_string(), &about.Artist()?.to_string()) else { return Ok(None) };
        let (mut at, mut length) = (0.0, 0.0);
        if let Ok(t) = s.GetTimelineProperties() {
            let secs = |d: windows::core::Result<windows::Foundation::TimeSpan>| d.map(|d| d.Duration as f64 / 1e7).unwrap_or(0.0);
            length = secs(t.EndTime()) - secs(t.StartTime());
            // Windows keeps the place where the song was when the player last spoke, and when that was.
            let now = unsafe { GetSystemTimeAsFileTime() };
            let now = ((now.dwHighDateTime as i64) << 32) | now.dwLowDateTime as i64;
            let told = t.LastUpdatedTime().map(|d| d.UniversalTime).unwrap_or(0);
            let since = if told > 0 { ((now - told) as f64 / 1e7).max(0.0) } else { 0.0 };
            let speed = s.GetPlaybackInfo()?.PlaybackRate().and_then(|r| r.Value()).unwrap_or(1.0);
            at = secs(t.Position()) + since * speed;
            if !(1.0..86_400.0).contains(&length) {
                (at, length) = (0.0, 0.0);
            }
            at = at.clamp(0.0, length);
        }
        Ok(Some(Song { title, artist, at, length }))
    }
}

/// Stand-in for the Linux build machine.
#[cfg(not(windows))]
mod imp {
    pub struct Player;
    impl Player {
        pub fn new() -> Self {
            Self
        }
        pub fn now(&mut self) -> Option<super::Song> {
            None
        }
    }
}

pub use imp::Player;

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn only_things_with_a_title_and_a_channel() {
        assert_eq!(clean(" Shape  of You ", "Ed Sheeran"), Some(("Shape of You".into(), "Ed Sheeran".into())));
        assert_eq!(clean("Manike", "Yohani - Topic").unwrap().1, "Yohani");
        assert_eq!(clean("සඳ එළිය", "සංගීත").unwrap().0, "සඳ එළිය");
        for site in ["www.playigi.com", "example.lk", "localhost:3000", "127.0.0.1", "192.168.1.4:80", "site.co.uk", ""] {
            assert_eq!(clean("Some page", site), None, "{site}");
        }
        assert!(clean("Song", "Mr. Bean").is_some());
        assert!(clean("Song", "Dr.Dre").is_some());
        assert_eq!(clean("", "Someone"), None);
        assert_eq!(clean(&"a".repeat(500), "b").unwrap().0.len(), 100);
    }

    #[test]
    fn notices_a_jump() {
        let s = |t: &str, at: f64| Song { title: t.into(), artist: "x".into(), at, length: 200.0 };
        let then = Some((s("a", 10.0), Instant::now() - Duration::from_secs(20)));
        assert!(same(&then, &Some(s("a", 30.5))));
        assert!(!same(&then, &Some(s("a", 90.0))));
        assert!(!same(&then, &Some(s("b", 30.0))));
        assert!(!same(&then, &None));
        assert!(same(&None, &None));
    }
}
