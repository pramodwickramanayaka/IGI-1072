//! Turns the browser down in the Windows volume mixer while a friend talks, and back up afterwards.
//! Only the volume of browsers is ever touched, and the player's own setting always comes back:
//! after the talking, when the app closes, and on the next start if the app was stopped by force.
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{mpsc, OnceLock},
    time::Duration,
};

/// One browser entry in the volume mixer.
pub trait Slider {
    fn id(&self) -> String;
    fn get(&self) -> f32;
    fn set(&self, v: f32);
}

/// What each entry was set to before, and what it was last turned to.
#[derive(Default)]
pub struct Ducker {
    held: HashMap<String, (f32, f32)>,
}

const STEPS: u32 = 6;

impl Ducker {
    /// Moves every slider one step closer. level 1.0 means the player's own volume. True when finished.
    pub fn step(&mut self, sliders: &[Box<dyn Slider>], level: f32, left: u32) -> bool {
        for s in sliders {
            let (id, now) = (s.id(), s.get());
            let Some((own, last)) = self.held.get(&id).copied() else {
                if level < 1.0 && now > 0.0 {
                    let to = now + (now * level - now) / left as f32;
                    s.set(to);
                    self.held.insert(id, (now, to));
                }
                continue;
            };
            // The player moved the slider by hand. Their choice wins until the next time.
            if (now - last).abs() > 0.02 {
                self.held.insert(id, (now, now));
                continue;
            }
            let goal = own * level;
            let to = if left <= 1 { goal } else { now + (goal - now) / left as f32 };
            s.set(to);
            self.held.insert(id, (own, to));
        }
        if left <= 1 && level >= 1.0 {
            self.held.clear();
        }
        left <= 1
    }

    pub fn idle(&self) -> bool {
        self.held.is_empty()
    }

    /// Text for the note that survives a crash.
    fn note(&self) -> String {
        self.held.iter().map(|(id, (own, last))| format!("{own}\t{last}\t{id}\n")).collect()
    }

    fn read(text: &str) -> Self {
        let held = text.lines().filter_map(|l| {
            let mut p = l.splitn(3, '\t');
            let (own, last) = (p.next()?.parse::<f32>().ok()?, p.next()?.parse::<f32>().ok()?);
            ((0.0..=1.0).contains(&own) && (0.0..=1.0).contains(&last)).then_some((p.next()?.to_string(), (own, last)))
        });
        Self { held: held.collect() }
    }
}

enum Job {
    Level(f32),
    Stop(mpsc::Sender<()>),
}
static JOBS: OnceLock<mpsc::Sender<Job>> = OnceLock::new();

pub fn set(level: f32) {
    if let Some(j) = JOBS.get() {
        let _ = j.send(Job::Level(level.clamp(0.1, 1.0)));
    }
}

/// Puts every volume back before the app closes.
pub fn stop() {
    let Some(j) = JOBS.get() else { return };
    let (tx, rx) = mpsc::channel();
    if j.send(Job::Stop(tx)).is_ok() {
        let _ = rx.recv_timeout(Duration::from_millis(900));
    }
}

pub fn start(note: PathBuf) {
    let (tx, rx) = mpsc::channel();
    let _ = JOBS.set(tx);
    std::thread::spawn(move || {
        let mixer = crate::mixer::Mixer::new();
        let mut d = std::fs::read_to_string(&note).map(|t| Ducker::read(&t)).unwrap_or_default();
        let mut level = 1.0f32;
        let mut left = if d.idle() { 0 } else { 1 }; // a note left behind: put things back now
        loop {
            let job = if left == 0 { rx.recv().ok() } else { rx.recv_timeout(Duration::from_millis(25)).ok() };
            match job {
                Some(Job::Level(v)) if v != level => {
                    level = v;
                    left = STEPS;
                }
                Some(Job::Stop(done)) => {
                    if !d.idle() {
                        d.step(&mixer.sliders(), 1.0, 1);
                    }
                    let _ = std::fs::remove_file(&note);
                    let _ = done.send(());
                    return;
                }
                None if left == 0 => return, // the app is gone
                _ => {}
            }
            if left == 0 {
                continue;
            }
            let fresh = d.idle();
            let done = d.step(&mixer.sliders(), level, left);
            left = if done { 0 } else { left - 1 };
            if d.idle() {
                let _ = std::fs::remove_file(&note);
            } else if fresh || done {
                if let Some(dir) = note.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                let _ = std::fs::write(&note, d.note());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, rc::Rc};

    struct Fake(&'static str, Rc<Cell<f32>>);
    impl Slider for Fake {
        fn id(&self) -> String {
            self.0.into()
        }
        fn get(&self) -> f32 {
            self.1.get()
        }
        fn set(&self, v: f32) {
            self.1.set(v)
        }
    }
    fn run(d: &mut Ducker, v: &Rc<Cell<f32>>, level: f32) {
        for left in (1..=STEPS).rev() {
            d.step(&[Box::new(Fake("chrome", v.clone()))], level, left);
        }
    }

    #[test]
    fn goes_down_and_comes_back() {
        let (v, mut d) = (Rc::new(Cell::new(0.8)), Ducker::default());
        run(&mut d, &v, 0.4);
        assert!((v.get() - 0.32).abs() < 1e-4, "{}", v.get());
        run(&mut d, &v, 0.4);
        assert!((v.get() - 0.32).abs() < 1e-4);
        run(&mut d, &v, 1.0);
        assert!((v.get() - 0.8).abs() < 1e-4, "{}", v.get());
        assert!(d.idle());
    }

    #[test]
    fn the_player_moves_the_slider() {
        let (v, mut d) = (Rc::new(Cell::new(1.0)), Ducker::default());
        run(&mut d, &v, 0.4);
        v.set(0.9);
        run(&mut d, &v, 1.0);
        assert!((v.get() - 0.9).abs() < 1e-4, "{}", v.get());
    }

    #[test]
    fn a_crash_is_repaired() {
        let (v, mut d) = (Rc::new(Cell::new(0.5)), Ducker::default());
        run(&mut d, &v, 0.4);
        let mut next = Ducker::read(&d.note());
        next.step(&[Box::new(Fake("chrome", v.clone()))], 1.0, 1);
        assert!((v.get() - 0.5).abs() < 1e-4, "{}", v.get());
    }

    #[test]
    fn a_silent_browser_stays_silent() {
        let (v, mut d) = (Rc::new(Cell::new(0.0)), Ducker::default());
        run(&mut d, &v, 0.4);
        run(&mut d, &v, 1.0);
        assert_eq!(v.get(), 0.0);
    }
}
