//! One listen-only CGEventTap for keys, mouse, scroll and trackpad gestures, plus an active tap
//! that drops every event while Cleaning mode runs (created only the first time it's used, since
//! it needs Accessibility, not just Input Monitoring).
//! rdev isn't used on macOS: it looks up keyboard layouts off the main thread and crashes
//! on recent macOS releases.
use crate::mouse::Input;
use core_foundation::runloop::{kCFRunLoopCommonModes, CFRunLoop, CFRunLoopSource};
use core_foundation::base::TCFType;
use std::{collections::HashSet, ffi::c_void, sync::{atomic::Ordering::Relaxed, Mutex}};

type Callback = Box<dyn Fn(Input) + Send + Sync>;

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn CGEventTapCreate(tap: u32, place: u32, options: u32, mask: u64,
        cb: extern "C" fn(*mut c_void, u32, *mut c_void, *mut c_void) -> *mut c_void,
        info: *mut c_void) -> *mut c_void;
    fn CGEventTapEnable(tap: *mut c_void, enable: bool);
    fn CGEventTapIsEnabled(tap: *mut c_void) -> bool;
    fn CGEventGetIntegerValueField(e: *mut c_void, field: u32) -> i64;
    fn CGEventGetDoubleValueField(e: *mut c_void, field: u32) -> f64;
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
    fn CFMachPortCreateRunLoopSource(alloc: *const c_void, port: *mut c_void, order: isize) -> *mut c_void;
    fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
    fn AXIsProcessTrusted() -> bool;
    fn CGEventGetLocation(e: *mut c_void) -> CGPoint;
}

#[repr(C)]
struct CGPoint { x: f64, y: f64 }

const KEY_DOWN: u32 = 10;
const KEY_UP: u32 = 11;
const FLAGS_CHANGED: u32 = 12;
const SCROLL: u32 = 22;
const GESTURE: u32 = 29;
const TAP_DISABLED_TIMEOUT: u32 = 0xFFFF_FFFE;
const TAP_DISABLED_USER: u32 = 0xFFFF_FFFF;
// CGEventField
const F_AUTOREPEAT: u32 = 8;
const F_KEYCODE: u32 = 9;
const F_PRESSURE: u32 = 2;
const F_DELTA_X: u32 = 4;
const F_DELTA_Y: u32 = 5;
const F_SCROLL_PT_Y: u32 = 96;
const F_SCROLL_PT_X: u32 = 97;
const F_GESTURE_HID_TYPE: u32 = 110;

struct State {
    cb: Callback,
    held: Mutex<HashSet<i64>>,
    tap: Mutex<usize>,
}

pub fn permitted() -> bool {
    unsafe { CGPreflightListenEventAccess() }
}

pub fn request_permission() {
    unsafe { CGRequestListenEventAccess(); }
}

/// macOS 27 moved Accessibility's event-control grant to Privacy & Security › System & App
/// Protection Override, where each app gets a scope (Override System Protections, or Choose Apps).
pub fn protection_override() -> bool {
    objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion().majorVersion >= 27
}

/// Accessibility: only Cleaning mode needs it (its tap drops events). Checked without a prompt.
pub fn accessibility() -> bool {
    unsafe { AXIsProcessTrusted() }
}

/// Shows macOS's Accessibility prompt and opens the pane, since macOS shows the prompt only once
/// and a second ask would otherwise do nothing visible. True if already granted.
pub fn request_accessibility() -> bool {
    if ax_trusted_or_prompt() {
        return true;
    }
    let _ = std::process::Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility").spawn();
    false
}

#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn IsSecureEventInputEnabled() -> u8;
}

pub fn secure_input() -> bool {
    unsafe { IsSecureEventInputEnabled() != 0 }
}

pub fn reset_permission(bundle_id: &str) -> Result<(), String> {
    let reset = std::process::Command::new("/usr/bin/tccutil")
        .args(["reset", "ListenEvent", bundle_id])
        .status()
        .is_ok_and(|s| s.success());
    if !reset {
        return Err("Couldn't reset the permission. Remove Clacket from Input Monitoring with the minus button, then add it again.".into());
    }
    request_permission();
    Ok(())
}

type Handler = extern "C" fn(*mut c_void, u32, *mut c_void, *mut c_void) -> *mut c_void;

/// Creates a session tap on its own run-loop thread. None if macOS refused it.
/// options: 0 = active (may drop events, needs Accessibility), 1 = listen only.
fn spawn_tap(name: &str, options: u32, mask: u64, handler: Handler, cb: Callback) -> Option<&'static State> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new().name(name.into()).spawn(move || unsafe {
        let state: &'static State = Box::leak(Box::new(State { cb, held: Mutex::default(), tap: Mutex::new(0) }));
        // 1 = kCGSessionEventTap, 0 = head insert
        let tap = CGEventTapCreate(1, 0, options, mask, handler, state as *const State as *mut c_void);
        if tap.is_null() {
            let _ = tx.send(None);
            return;
        }
        *state.tap.lock().unwrap() = tap as usize;
        let src = CFRunLoopSource::wrap_under_create_rule(CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0) as _);
        CFRunLoop::get_current().add_source(&src, kCFRunLoopCommonModes);
        CGEventTapEnable(tap, true);
        let _ = tx.send(Some(state));
        CFRunLoop::run_current();
    }).unwrap();
    rx.recv().ok().flatten()
}

/// Keeps privacy's front app current from NSWorkspace's activation notifications (key events
/// go to the active app; CGEvent's target-pid field is not set for hardware keys). Call once on
/// the main thread.
pub fn watch_front() {
    use objc2_app_kit::{NSWorkspace, NSWorkspaceDidActivateApplicationNotification};
    fn read() {
        let app = NSWorkspace::sharedWorkspace().frontmostApplication();
        let path = app.and_then(|a| a.executableURL()).and_then(|u| u.path()).map(|p| p.to_string());
        crate::privacy::set_front(path);
    }
    read();
    let block = block2::RcBlock::new(|_n: std::ptr::NonNull<objc2_foundation::NSNotification>| read());
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    let observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(Some(NSWorkspaceDidActivateApplicationNotification), None, None, &block)
    };
    std::mem::forget(observer); // lives as long as the app
}

/// Starts the listen-only tap. Returns false if macOS refused it (Input Monitoring not granted).
pub fn start(cb: impl Fn(Input) + Send + Sync + 'static) -> bool {
    let mut mask: u64 = 0;
    for t in [1u32, 2, 3, 4, 5, 6, 7, KEY_DOWN, KEY_UP, FLAGS_CHANGED, SCROLL, 25, 26, 27, GESTURE, 30, 31] {
        mask |= 1 << t;
    }
    spawn_tap("clacket-input", 1, mask, handler, Box::new(cb)).is_some()
}

static BLOCK: Mutex<Option<&'static State>> = Mutex::new(None);

fn ax_trusted_or_prompt() -> bool {
    use core_foundation::{boolean::CFBoolean, dictionary::CFDictionary, string::CFString};
    // the value of kAXTrustedCheckOptionPrompt
    let opts = CFDictionary::from_CFType_pairs(&[(CFString::from_static_string("AXTrustedCheckOptionPrompt"), CFBoolean::true_value())]);
    unsafe { AXIsProcessTrustedWithOptions(opts.as_concrete_TypeRef() as *const c_void) }
}

/// Cleaning mode on: the active tap starts dropping every event. `cb` gets the key events
/// (the Shift escape) and is kept with the tap it was made for. False when Clacket isn't trusted:
/// nothing is blocked, and System Settings opens at Accessibility, since macOS shows its own
/// prompt only once and a later click would otherwise do nothing visible.
pub fn block_start(cb: impl Fn(Input) + Send + Sync + 'static) -> bool {
    if !request_accessibility() {
        return false;
    }
    let mut slot = BLOCK.lock().unwrap();
    // the grant is handed back after every lock (release_accessibility), which can leave the old
    // tap dead; a tap that won't switch back on is replaced.
    // ponytail: the dead tap's idle run-loop thread stays, one per re-grant; stop it if that adds up
    if let Some(st) = *slot {
        let tap = *st.tap.lock().unwrap() as *mut c_void;
        unsafe { CGEventTapEnable(tap, true) };
        if unsafe { CGEventTapIsEnabled(tap) } {
            st.held.lock().unwrap().clear();
            return true;
        }
        *slot = None;
    }
    // every event type, media keys and Touch Bar buttons (type 14) included
    match spawn_tap("clacket-block", 0, u64::MAX, block_handler, Box::new(cb)) {
        Some(st) => {
            *slot = Some(st);
            true
        }
        None => false,
    }
}

/// After a lock: hands the Accessibility grant (System & App Protection Override on macOS 27)
/// back, since only Cleaning mode uses it and it would otherwise let Clacket control the Mac
/// between cleans. Input Monitoring stays. The next Cleaning mode asks again.
pub fn release_accessibility(bundle_id: &str) {
    let id = bundle_id.to_string();
    std::thread::spawn(move || {
        let _ = std::process::Command::new("/usr/bin/tccutil").args(["reset", "Accessibility", &id]).status();
    });
}

/// Cleaning mode off: the active tap stops seeing events at all.
pub fn block_stop() {
    if let Some(st) = *BLOCK.lock().unwrap() {
        unsafe { CGEventTapEnable(*st.tap.lock().unwrap() as *mut c_void, false) };
    }
}

extern "C" fn block_handler(_proxy: *mut c_void, ty: u32, e: *mut c_void, info: *mut c_void) -> *mut c_void {
    let st = unsafe { &*(info as *const State) };
    let blocking = crate::cleaning::BLOCKING.load(Relaxed);
    if ty == TAP_DISABLED_TIMEOUT || ty == TAP_DISABLED_USER {
        if blocking {
            unsafe { CGEventTapEnable(*st.tap.lock().unwrap() as *mut c_void, true) };
        }
        return e;
    }
    if !blocking {
        return e;
    }
    match ty {
        5 => return e, // the pointer moves, so it can reach "Hold to finish"; hovering does nothing
        1..=4 | 6 | 7 | 25..=27 => {
            let p = unsafe { CGEventGetLocation(e) };
            if crate::cleaning::passes(p.x, p.y) {
                return e;
            }
        }
        _ => {}
    }
    if matches!(ty, KEY_DOWN | KEY_UP | FLAGS_CHANGED) {
        if let Some(ev) = parse(st, ty, e) {
            (st.cb)(ev);
        }
    }
    std::ptr::null_mut() // dropped: no app sees it
}

extern "C" fn handler(_proxy: *mut c_void, ty: u32, e: *mut c_void, info: *mut c_void) -> *mut c_void {
    let st = unsafe { &*(info as *const State) };
    if ty == TAP_DISABLED_TIMEOUT || ty == TAP_DISABLED_USER {
        unsafe { CGEventTapEnable(*st.tap.lock().unwrap() as *mut c_void, true) };
        return e;
    }
    // parse first: it keeps the held-key state right even for a key the pause drops
    if let Some(ev) = parse(st, ty, e) {
        let paused = matches!(ev, Input::Key { .. })
            && !crate::cleaning::BLOCKING.load(Relaxed)
            && crate::privacy::pause_keys(crate::privacy::front().as_deref());
        if !paused {
            (st.cb)(ev);
        }
    }
    e
}

fn parse(st: &State, ty: u32, e: *mut c_void) -> Option<Input> {
    let int = |f| unsafe { CGEventGetIntegerValueField(e, f) };
    let dbl = |f| unsafe { CGEventGetDoubleValueField(e, f) };
    match ty {
        KEY_DOWN | KEY_UP => {
            if ty == KEY_DOWN && int(F_AUTOREPEAT) != 0 {
                return None;
            }
            let kc = int(F_KEYCODE);
            let mut held = st.held.lock().unwrap();
            let down = ty == KEY_DOWN;
            if down { held.insert(kc); } else { held.remove(&kc); }
            crate::keymap::code(kc as u32).map(|code| Input::Key { code, down })
        }
        FLAGS_CHANGED => {
            // modifiers come as flag changes; toggle on the keycode
            let kc = int(F_KEYCODE);
            let mut held = st.held.lock().unwrap();
            let down = held.insert(kc);
            if !down { held.remove(&kc); }
            crate::keymap::code(kc as u32).map(|code| Input::Key { code, down })
        }
        1..=4 | 25 | 26 => {
            let which = match ty { 1 | 2 => "left", 3 | 4 => "right", _ => "middle" };
            let down = matches!(ty, 1 | 3 | 25);
            // ponytail: tap-to-click heuristic — a tap has no pressure, a physical click does
            let tap = down && dbl(F_PRESSURE) < 0.01;
            Some(Input::Button { which, down, tap })
        }
        5..=7 | 27 => Some(Input::Move { dx: int(F_DELTA_X) as f64, dy: int(F_DELTA_Y) as f64 }),
        SCROLL => Some(Input::Scroll { dx: dbl(F_SCROLL_PT_X), dy: dbl(F_SCROLL_PT_Y) }),
        GESTURE | 30 | 31 => {
            // IOHIDEventType: 5 rotation, 7 scale, 8 zoom, 16 navigation swipe, 23 dock swipe
            // ponytail: undocumented field; burst-debounced by the caller
            match int(F_GESTURE_HID_TYPE) {
                7 | 8 => Some(Input::Gesture("pinch")),
                16 | 23 => Some(Input::Gesture("swipe")),
                _ => None,
            }
        }
        _ => None,
    }
}
