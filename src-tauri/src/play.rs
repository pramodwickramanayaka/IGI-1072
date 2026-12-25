//! Decides whether the window in front is playigi.com. Only the answer, yes or no, ever leaves this file.

pub const BROWSERS: [&str; 14] = [
    "chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe", "chromium.exe", "browser.exe",
    "arc.exe", "zen.exe", "librewolf.exe", "waterfox.exe", "thorium.exe", "floorp.exe",
];

/// The game page is titled "Project IGI". The other play pages, in every language, end in "| playigi.com".
/// Browsers add their own name after the title.
pub fn is_game(program: &str, title: &str) -> bool {
    if !BROWSERS.contains(&program.to_ascii_lowercase().as_str()) {
        return false;
    }
    if title.contains("| playigi.com") {
        return true;
    }
    let Some(rest) = title.strip_prefix("Project IGI") else { return false };
    if rest.is_empty() {
        return true;
    }
    // Edge: "Project IGI and 3 more pages - Personal - Microsoft Edge"
    let rest = match rest.strip_prefix(" and ") {
        Some(r) => match r.split_once(" more page") {
            Some((n, tail)) if n.parse::<u32>().is_ok() => tail.trim_start_matches('s'),
            _ => return false,
        },
        None => rest,
    };
    let Some(name) = [" - ", " – ", " — "].iter().find_map(|s| rest.strip_prefix(s)) else { return false };
    let edge = |s: &str| s.starts_with("Microsoft") && s.ends_with("Edge");
    ["Google Chrome", "Mozilla Firefox", "Brave", "Opera", "Vivaldi", "Chromium"].iter().any(|b| name.starts_with(b))
        || edge(name)
        || name.split_once(" - ").is_some_and(|(_, last)| edge(last))
        || program.eq_ignore_ascii_case("arc.exe")
}

#[cfg(test)]
mod tests {
    use super::is_game;

    #[test]
    fn the_game_counts() {
        for (p, t) in [
            ("chrome.exe", "Project IGI - Google Chrome"),
            ("Chrome.exe", "Play IGI 1 Online in Your Browser (PC and Mobile) | playigi.com - Google Chrome"),
            ("chrome.exe", "IGI 1 බ්‍රවුසරයෙන් සබැඳිව ක්‍රීඩා කරන්න (පරිගණක සහ දුරකථන) | playigi.com - Google Chrome"),
            ("chrome.exe", "Project IGI"),
            ("chrome.exe", "Project IGI - Google Chrome - Aruna"),
            ("msedge.exe", "Project IGI - Personal - Microsoft\u{200b} Edge"),
            ("msedge.exe", "Project IGI and 12 more pages - Personal - Microsoft\u{200b} Edge"),
            ("msedge.exe", "Project IGI and 1 more page - Personal - Microsoft\u{200b} Edge"),
            ("firefox.exe", "Project IGI — Mozilla Firefox"),
            ("brave.exe", "Project IGI - Brave"),
        ] {
            assert!(is_game(p, t), "{p}: {t}");
        }
    }

    #[test]
    fn everything_else_does_not() {
        for (p, t) in [
            ("chrome.exe", "Project IGI - YouTube - Google Chrome"),
            ("chrome.exe", "Project IGI gameplay mission 3 - YouTube - Google Chrome"),
            ("chrome.exe", "Project I.G.I. - Wikipedia - Google Chrome"),
            ("chrome.exe", "playigi.com - Google Search - Google Chrome"),
            ("chrome.exe", "Inbox (3) - Gmail - Google Chrome"),
            ("msedge.exe", "Project IGI - Wikipedia - Personal - Microsoft\u{200b} Edge"),
            ("msedge.exe", "Project IGI and friends - Personal - Microsoft\u{200b} Edge"),
            ("notepad.exe", "Project IGI"),
            ("explorer.exe", "Project IGI"),
            ("chrome.exe", ""),
        ] {
            assert!(!is_game(p, t), "{p}: {t}");
        }
    }
}
