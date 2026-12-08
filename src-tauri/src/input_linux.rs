//! Linux input straight from evdev (/dev/input/event*), so it works on X11 and Wayland.
//! Needs read access to /dev/input: add the user to the `input` group. Untested on this Mac.
use crate::mouse::Input;
use evdev::{Device, EventSummary, KeyCode, RelativeAxisCode};

pub fn permitted() -> bool {
    evdev::enumerate().next().is_some()
}

pub fn request_permission() {}
pub fn accessibility() -> bool { true }
pub fn protection_override() -> bool { false }
pub fn request_accessibility() -> bool { true }

pub fn secure_input() -> bool {
    false
}

pub fn reset_permission(_bundle_id: &str) -> Result<(), String> {
    Ok(())
}

/// Cleaning mode: each reader thread grabs its device (EVIOCGRAB) while `cleaning::BLOCKING` is set.
pub fn block_start(_cb: impl Fn(Input) + Send + Sync + 'static) -> bool { true }
pub fn block_stop() {}
pub fn release_accessibility(_bundle_id: &str) {}

/// Privacy guard's front app, X11 only: a thread waits for `_NET_ACTIVE_WINDOW` to change and
/// caches the window's executable (`/proc/<pid>/exe`), or its WM_CLASS when the pid is from a
/// Flatpak/Snap namespace. Wayland hides the focused app from clients, and under XWayland the X11
/// view misses native Wayland windows, so both turn app detection off.
pub fn watch_front() {
    use std::sync::atomic::Ordering::Relaxed;
    use x11rb::{connection::Connection, protocol::{xproto::*, Event}};
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        crate::privacy::APP_DETECTION.store(false, Relaxed);
        return;
    }
    std::thread::Builder::new().name("clacket-front".into()).spawn(|| {
        let Ok((conn, screen)) = x11rb::connect(None) else {
            crate::privacy::APP_DETECTION.store(false, Relaxed);
            return;
        };
        let root = conn.setup().roots[screen].root;
        let atom = |name: &[u8]| conn.intern_atom(false, name).ok().and_then(|c| c.reply().ok()).map(|r| r.atom).unwrap_or(0);
        let (active, pid_atom) = (atom(b"_NET_ACTIVE_WINDOW"), atom(b"_NET_WM_PID"));
        let prop = |win, at, ty: AtomEnum, len| conn.get_property(false, win, at, ty, 0, len).ok().and_then(|c| c.reply().ok());
        let read = || {
            let win = prop(root, active, AtomEnum::WINDOW, 1).and_then(|r| r.value32().and_then(|mut v| v.next())).filter(|w| *w != 0);
            let front = win.and_then(|win| {
                let pid = prop(win, pid_atom, AtomEnum::CARDINAL, 1).and_then(|r| r.value32().and_then(|mut v| v.next()));
                pid.and_then(|p| std::fs::read_link(format!("/proc/{p}/exe")).ok()).map(|p| p.to_string_lossy().into_owned())
                    // WM_CLASS is "instance\0Class\0"; the class reads like the app's name
                    .or_else(|| prop(win, AtomEnum::WM_CLASS.into(), AtomEnum::STRING, 64).and_then(|r| {
                        r.value.split(|b| *b == 0).filter(|s| !s.is_empty()).last().map(|s| String::from_utf8_lossy(s).into_owned())
                    }))
            });
            crate::privacy::set_front(front);
        };
        let mask = ChangeWindowAttributesAux::new().event_mask(EventMask::PROPERTY_CHANGE);
        if conn.change_window_attributes(root, &mask).is_err() || conn.flush().is_err() {
            crate::privacy::APP_DETECTION.store(false, Relaxed);
            return;
        }
        read();
        while let Ok(ev) = conn.wait_for_event() {
            if matches!(ev, Event::PropertyNotify(p) if p.atom == active) {
                read();
            }
        }
    }).ok();
}

pub fn start(cb: impl Fn(Input) + Send + Sync + 'static) -> bool {
    let cb = std::sync::Arc::new(cb);
    let mut any = false;
    for (_, dev) in evdev::enumerate() {
        let keys = dev.supported_keys().is_some_and(|k| k.contains(KeyCode::KEY_A) || k.contains(KeyCode::BTN_LEFT));
        if !keys {
            continue;
        }
        any = true;
        let cb = cb.clone();
        std::thread::Builder::new().name("clacket-input".into()).spawn(move || run(dev, &*cb)).ok();
    }
    any
}

fn run(mut dev: Device, cb: &(dyn Fn(Input) + Send + Sync)) {
    let mut grabbed = false;
    loop {
        // collected first: fetch_events borrows dev, and grab() below needs it
        let events: Vec<_> = match dev.fetch_events() {
            Ok(it) => it.collect(),
            Err(_) => break,
        };
        // ponytail: grab state is checked when the next event arrives, so the first event after
        // Cleaning mode starts still reaches other apps, and the first one after it ends doesn't.
        // A wake-up pipe per device would make it exact.
        let block = crate::cleaning::BLOCKING.load(std::sync::atomic::Ordering::Relaxed);
        if block != grabbed {
            grabbed = if block { dev.grab().is_ok() } else { dev.ungrab().is_err() };
        }
        for e in events {
            let ev = match e.destructure() {
                // value: 1 press, 0 release, 2 auto-repeat (ignored)
                EventSummary::Key(_, k, v) if v != 2 => {
                    let down = v == 1;
                    match k {
                        KeyCode::BTN_LEFT => Some(Input::Button { which: "left", down, tap: false }),
                        KeyCode::BTN_RIGHT => Some(Input::Button { which: "right", down, tap: false }),
                        KeyCode::BTN_MIDDLE => Some(Input::Button { which: "middle", down, tap: false }),
                        // the privacy guard drops keys in paused apps (never while Cleaning mode locks)
                        _ if !block && crate::privacy::pause_keys(crate::privacy::front().as_deref()) => None,
                        _ => crate::keymap::code(k.code() as u32).map(|code| Input::Key { code, down }),
                    }
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_X, v) => Some(Input::Move { dx: v as f64, dy: 0.0 }),
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_Y, v) => Some(Input::Move { dx: 0.0, dy: v as f64 }),
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_WHEEL, v) => Some(Input::Scroll { dx: 0.0, dy: v as f64 * 40.0 }),
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_HWHEEL, v) => Some(Input::Scroll { dx: v as f64 * 40.0, dy: 0.0 }),
                _ => None,
            };
            if let Some(ev) = ev {
                cb(ev);
            }
        }
    }
}
