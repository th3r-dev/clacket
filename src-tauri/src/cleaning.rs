//! Cleaning mode: a timed input lock so the keyboard, trackpad and Touch Bar can be wiped.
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

pub const DURATION: Duration = Duration::from_secs(60);
pub const HOLD: Duration = Duration::from_secs(2);
const SHIFTS: [&str; 2] = ["ShiftLeft", "ShiftRight"];

pub struct Lock {
    ends: Instant,
    held: HashSet<&'static str>,
    shifts_since: Option<Instant>,
}

impl Lock {
    pub fn new(now: Instant) -> Self {
        Self { ends: now + DURATION, held: HashSet::new(), shifts_since: None }
    }

    /// Tracks held keys. Both Shifts held, and nothing else, starts the early-exit hold;
    /// any other change restarts it.
    pub fn key(&mut self, code: &'static str, down: bool, now: Instant) {
        if down { self.held.insert(code); } else { self.held.remove(code); }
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

#[cfg(test)]
mod tests {
    use super::*;
    const S: Duration = Duration::from_secs(1);
    const MS: Duration = Duration::from_millis(1);

    #[test]
    fn finish_ends_it_now() {
        let t = Instant::now();
        let mut l = Lock::new(t);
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
        let l = Lock::new(t);
        assert!(!l.done(t));
        assert_eq!(l.secs_left(t), 60);
        assert!(!l.done(t + DURATION - MS));
        assert!(l.done(t + DURATION));
        assert_eq!(l.secs_left(t + DURATION + S), 0);
    }

    #[test]
    fn both_shifts_for_two_seconds_end_it() {
        let t = Instant::now();
        let mut l = Lock::new(t);
        l.key("ShiftLeft", true, t);
        assert!(!l.done(t + 5 * S), "one Shift alone never ends it");
        l.key("ShiftRight", true, t + S);
        assert!(!l.done(t + 3 * S - MS));
        assert!(l.done(t + 3 * S));
    }

    #[test]
    fn other_key_restarts_the_hold() {
        let t = Instant::now();
        let mut l = Lock::new(t);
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
        let mut l = Lock::new(t);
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
