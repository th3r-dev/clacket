//! Cleaning mode: an input lock, timed or ended by 10 Space presses, so the keyboard, trackpad and Touch Bar can be wiped.
//! Pure state, no OS calls. The input backends read `BLOCKING` and drop events while it's set;
//! a timer thread in main.rs ends the lock, so ending never depends on the user's input.
use std::{
    collections::HashSet,
    sync::{atomic::AtomicBool, Mutex},
    time::{Duration, Instant},
};

/// Read by every input backend on every event: true = swallow it.
pub static BLOCKING: AtomicBool = AtomicBool::new(false);

/// The countdown window's screen rect (x, y, w, h) in the backend's units: points on macOS,
/// physical pixels on Windows. Pointer buttons inside it get through, so "Hold to finish" works
/// while everything else stays locked.
pub static PASS_RECT: Mutex<Option<[f64; 4]>> = Mutex::new(None);

pub fn passes(x: f64, y: f64) -> bool {
    PASS_RECT.lock().unwrap().is_some_and(|[rx, ry, w, h]| x >= rx && x < rx + w && y >= ry && y < ry + h)
}

/// The longest lock. Space mode ends here too, unseen, so a lock never outlives it (NFR-M1).
pub const MAX: Duration = Duration::from_secs(600);
pub const HOLD: Duration = Duration::from_secs(2);
/// Space mode: presses in a row that end the lock, and the longest pause between two of them.
pub const SPACES: u8 = 10;
const SPACE_GAP: Duration = Duration::from_secs(3);
const SHIFTS: [&str; 2] = ["ShiftLeft", "ShiftRight"];

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Timed(Duration),
    /// No countdown; 10 Space presses in a row end it.
    Space,
}

impl Mode {
    /// Tray menu ids: `cleaning:<secs>` or `cleaning:space`.
    pub fn from_id(id: &str) -> Option<Mode> {
        match id.strip_prefix("cleaning:")? {
            "space" => Some(Mode::Space),
            n => n.parse().ok().map(|s| Mode::Timed(Duration::from_secs(s).min(MAX))),
        }
    }
}

pub struct Lock {
    pub mode: Mode,
    ends: Instant,
    held: HashSet<&'static str>,
    shifts_since: Option<Instant>,
    spaces: u8,
    last_space: Option<Instant>,
}

impl Lock {
    pub fn new(now: Instant, mode: Mode) -> Self {
        let ends = now + match mode { Mode::Timed(d) => d.min(MAX), Mode::Space => MAX };
        Self { mode, ends, held: HashSet::new(), shifts_since: None, spaces: 0, last_space: None }
    }

    pub fn spaces(&self) -> u8 {
        self.spaces
    }

    /// What the tray title and countdown show: `m:ss` left, or `n/10` Space presses.
    pub fn status(&self, now: Instant) -> String {
        match self.mode {
            Mode::Timed(_) => mmss(self.secs_left(now)),
            Mode::Space => format!("{}/{SPACES}", self.spaces),
        }
    }

    /// Tracks held keys. Both Shifts held, and nothing else, starts the early-exit hold;
    /// any other change restarts it.
    pub fn key(&mut self, code: &'static str, down: bool, now: Instant) {
        if down { self.held.insert(code); } else { self.held.remove(code); }
        // backends drop auto-repeat, so every key-down here is a real press
        if down && self.mode == Mode::Space {
            if code == "Space" {
                let in_row = self.last_space.is_some_and(|t| now.duration_since(t) <= SPACE_GAP);
                self.spaces = if in_row { self.spaces + 1 } else { 1 };
                self.last_space = Some(now);
                if self.spaces >= SPACES {
                    self.ends = now;
                }
            } else {
                self.spaces = 0;
                self.last_space = None;
            }
        }
        let only_shifts = self.held.len() == 2 && SHIFTS.iter().all(|s| self.held.contains(s));
        self.shifts_since = if only_shifts { Some(self.shifts_since.unwrap_or(now)) } else { None };
    }

    /// "Hold to finish" in the countdown window: end at the next timer tick.
    pub fn finish(&mut self, now: Instant) {
        self.ends = now;
    }

    pub fn done(&self, now: Instant) -> bool {
        now >= self.ends || self.shifts_since.is_some_and(|t| now.duration_since(t) >= HOLD)
    }

    pub fn secs_left(&self, now: Instant) -> u64 {
        self.ends.saturating_duration_since(now).as_secs_f64().ceil() as u64
    }
}

pub fn mmss(secs: u64) -> String {
    format!("{}:{:02}", secs / 60, secs % 60)
}

/// True when release tag `latest` (`v1.2.3` or `1.2.3`) is a higher version than `current`.
/// Anything that doesn't parse is never newer.
pub fn newer(latest: &str, current: &str) -> bool {
    let parse = |v: &str| -> Option<Vec<u64>> {
        v.trim().trim_start_matches('v').split('.').map(|p| p.parse().ok()).collect()
    };
    matches!((parse(latest), parse(current)), (Some(l), Some(c)) if l > c)
}

#[cfg(test)]
mod tests {
    use super::*;
    const S: Duration = Duration::from_secs(1);
    const MS: Duration = Duration::from_millis(1);
    const MIN1: Mode = Mode::Timed(Duration::from_secs(60));

    fn space(l: &mut Lock, at: Instant) {
        l.key("Space", true, at);
        l.key("Space", false, at + MS);
    }

    #[test]
    fn menu_ids_map_to_modes_and_cap_at_ten_minutes() {
        assert_eq!(Mode::from_id("cleaning:300"), Some(Mode::Timed(Duration::from_secs(300))));
        assert_eq!(Mode::from_id("cleaning:space"), Some(Mode::Space));
        assert_eq!(Mode::from_id("cleaning:9999"), Some(Mode::Timed(MAX)));
        assert_eq!(Mode::from_id("cleaning:x"), None);
        assert_eq!(Mode::from_id("settings"), None);
    }

    #[test]
    fn ten_minute_lock_ends_at_ten_minutes() {
        let t = Instant::now();
        let l = Lock::new(t, Mode::Timed(MAX));
        assert_eq!(l.status(t), "10:00");
        assert!(!l.done(t + MAX - MS));
        assert!(l.done(t + MAX));
    }

    #[test]
    fn space_mode_ends_on_the_tenth_press_in_a_row() {
        let t = Instant::now();
        let mut l = Lock::new(t, Mode::Space);
        for i in 1..SPACES as u32 {
            space(&mut l, t + i * S);
        }
        assert_eq!(l.status(t + 9 * S), "9/10");
        assert!(!l.done(t + 9 * S + MS));
        space(&mut l, t + 10 * S);
        assert!(l.done(t + 10 * S));
    }

    #[test]
    fn other_key_or_slow_press_restarts_the_space_count() {
        let t = Instant::now();
        let mut l = Lock::new(t, Mode::Space);
        for i in 0..5 { space(&mut l, t + i * S); }
        l.key("KeyA", true, t + 5 * S); // a cloth
        assert_eq!(l.spaces(), 0);
        for i in 6..9 { space(&mut l, t + i * S); }
        assert_eq!(l.spaces(), 3);
        space(&mut l, t + 12 * S); // 4 s gap
        assert_eq!(l.spaces(), 1);
        assert!(!l.done(t + 12 * S));
    }

    #[test]
    fn space_does_not_count_in_timed_mode() {
        let t = Instant::now();
        let mut l = Lock::new(t, MIN1);
        for i in 0..20 { space(&mut l, t + i * MS * 10); }
        assert!(!l.done(t + S));
        assert_eq!(l.status(t + S), "0:59");
    }

    #[test]
    fn space_mode_still_ends_at_the_hidden_deadline() {
        let t = Instant::now();
        let l = Lock::new(t, Mode::Space);
        assert!(!l.done(t + MAX - MS));
        assert!(l.done(t + MAX));
    }

    #[test]
    fn mmss_formats() {
        assert_eq!([600, 61, 60, 9, 0].map(mmss), ["10:00", "1:01", "1:00", "0:09", "0:00"]);
    }

    #[test]
    fn version_compare() {
        assert!(newer("v0.7.0", "0.6.1"));
        assert!(newer("0.10.0", "0.9.9"));
        assert!(!newer("v0.6.1", "0.6.1"));
        assert!(!newer("v0.5.9", "0.6.1"));
        assert!(!newer("nightly", "0.6.1"));
        assert!(!newer("", "0.6.1"));
    }

    #[test]
    fn finish_ends_it_now() {
        let t = Instant::now();
        let mut l = Lock::new(t, MIN1);
        l.finish(t + 5 * S);
        assert!(l.done(t + 5 * S));
        assert_eq!(l.secs_left(t + 5 * S), 0);
    }

    #[test]
    fn only_clicks_on_the_countdown_pass() {
        *PASS_RECT.lock().unwrap() = Some([100.0, 50.0, 420.0, 220.0]);
        assert!(passes(100.0, 50.0) && passes(519.9, 269.9));
        assert!(!passes(99.9, 60.0) && !passes(520.0, 60.0) && !passes(200.0, 270.0));
        *PASS_RECT.lock().unwrap() = None;
        assert!(!passes(200.0, 100.0));
    }

    #[test]
    fn ends_at_deadline() {
        let t = Instant::now();
        let l = Lock::new(t, MIN1);
        assert!(!l.done(t));
        assert_eq!(l.secs_left(t), 60);
        assert!(!l.done(t + 60 * S - MS));
        assert!(l.done(t + 60 * S));
        assert_eq!(l.secs_left(t + 61 * S), 0);
    }

    #[test]
    fn both_shifts_for_two_seconds_end_it() {
        let t = Instant::now();
        let mut l = Lock::new(t, MIN1);
        l.key("ShiftLeft", true, t);
        assert!(!l.done(t + 5 * S), "one Shift alone never ends it");
        l.key("ShiftRight", true, t + S);
        assert!(!l.done(t + 3 * S - MS));
        assert!(l.done(t + 3 * S));
    }

    #[test]
    fn other_key_restarts_the_hold() {
        let t = Instant::now();
        let mut l = Lock::new(t, MIN1);
        l.key("ShiftLeft", true, t);
        l.key("ShiftRight", true, t);
        l.key("KeyA", true, t + S); // a cloth on the keys
        assert!(!l.done(t + 10 * S));
        l.key("KeyA", false, t + 10 * S);
        assert!(!l.done(t + 12 * S - MS), "hold restarts when A lifts");
        assert!(l.done(t + 12 * S));
    }

    #[test]
    fn releasing_a_shift_restarts_the_hold() {
        let t = Instant::now();
        let mut l = Lock::new(t, MIN1);
        l.key("ShiftLeft", true, t);
        l.key("ShiftRight", true, t);
        l.key("ShiftRight", false, t + S);
        l.key("ShiftRight", true, t + S + MS);
        assert!(!l.done(t + 2 * S + MS));
        assert!(l.done(t + 3 * S + MS));
        // a stray key-up for a key never seen down changes nothing
        l.key("KeyZ", false, t + 3 * S + MS);
        assert!(l.done(t + 3 * S + MS));
    }
}
