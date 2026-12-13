//! Privacy guard: the input backends ask `pause_keys` before handing a key to Clacket, so a key
//! typed into a paused app or a password field never leaves the hook. Matching is by executable
//! name, the one identifier macOS, Windows and Linux all have.
use std::sync::{atomic::{AtomicBool, Ordering::Relaxed}, Mutex, OnceLock, RwLock};

/// Password managers, by executable name (see SRS A3). Matching ignores case and `.exe`.
pub const DEFAULT_APPS: &[&str] = &[
    "1Password", "Bitwarden", "KeePassXC", "KeePass", "Dashlane", "Enpass", "Proton Pass", "LastPass", "Keychain Access",
];

static APPS: RwLock<Vec<String>> = RwLock::new(Vec::new());
/// Windows sets this from its keyboard hook when the focused control is a password field.
pub static PASSWORD_FIELD: AtomicBool = AtomicBool::new(false);
/// Why keys were last dropped: an app name, or "a password field".
static REASON: Mutex<Option<String>> = Mutex::new(None);
/// The front app's executable path (or X11 WM_CLASS), kept current by the platform's watcher.
static FRONT: Mutex<Option<String>> = Mutex::new(None);
/// Names of apps that were recently in front, newest first, for the add box. Memory only.
static SEEN: Mutex<Vec<String>> = Mutex::new(Vec::new());
const SEEN_MAX: usize = 30;
/// False where the front app can't be known (Linux Wayland / XWayland).
pub static APP_DETECTION: AtomicBool = AtomicBool::new(true);
/// Called when the pause starts, changes app, or ends (the tray tooltip).
static NOTIFY: OnceLock<Box<dyn Fn(Option<String>) + Send + Sync>> = OnceLock::new();

pub fn on_change(f: impl Fn(Option<String>) + Send + Sync + 'static) {
    let _ = NOTIFY.set(Box::new(f));
}

/// Records the app now in front.
pub fn set_front(path: Option<String>) {
    if let Some(p) = &path {
        let name = display(p);
        let mut seen = SEEN.lock().unwrap();
        seen.retain(|n| *n != name);
        seen.insert(0, name);
        seen.truncate(SEEN_MAX);
    }
    *FRONT.lock().unwrap() = path;
}

pub fn front() -> Option<String> {
    FRONT.lock().unwrap().clone()
}

pub fn seen() -> Vec<String> {
    SEEN.lock().unwrap().clone()
}

pub fn set_apps(list: &[String]) {
    *APPS.write().unwrap() = list.iter().map(|a| norm(a)).filter(|a| !a.is_empty()).collect();
}

/// "/Applications/1Password.app/Contents/MacOS/1Password", "C:\\…\\KeePassXC.exe", "keepassxc"
/// -> the names it can be known by, lowercased with spaces removed: the file name without `.exe`, and on macOS the
/// `.app` bundle it sits in.
pub fn names(path: &str) -> Vec<String> {
    let parts: Vec<&str> = path.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    let mut out: Vec<String> = parts.last().map(|f| norm(f)).into_iter().collect();
    if let Some(app) = parts.iter().rev().find_map(|p| p.strip_suffix(".app")) {
        out.push(norm(app));
    }
    out
}

fn norm(s: &str) -> String {
    let s: String = s.to_lowercase().chars().filter(|c| !c.is_whitespace()).collect();
    s.strip_suffix(".exe").map(str::to_string).unwrap_or(s)
}

/// True when the key should be dropped. `front` is the receiving app's executable path, if the
/// platform can tell. Records the reason for Settings.
pub fn pause_keys(front: Option<&str>) -> bool {
    let reason = if PASSWORD_FIELD.load(Relaxed) {
        Some("a password field".to_string())
    } else {
        front.and_then(|path| {
            let apps = APPS.read().unwrap();
            let names = names(path);
            names.iter().find(|n| apps.contains(n)).map(|_| display(path))
        })
    };
    let pause = reason.is_some();
    let mut last = REASON.lock().unwrap();
    if *last != reason {
        *last = reason.clone();
        drop(last);
        if let Some(f) = NOTIFY.get() {
            f(reason);
        }
    }
    pause
}

/// The app's own name as shown to the user: the bundle name, else the file name without `.exe`.
fn display(path: &str) -> String {
    let parts: Vec<&str> = path.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    parts.iter().rev().find_map(|p| p.strip_suffix(".app"))
        .or(parts.last().map(|f| f.strip_suffix(".exe").unwrap_or(f)))
        .unwrap_or(path).to_string()
}

pub fn reason() -> Option<String> {
    REASON.lock().unwrap().clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_cover_each_platform() {
        assert_eq!(names("/Applications/1Password.app/Contents/MacOS/1Password"), ["1password", "1password"]);
        assert_eq!(names("/System/Applications/Utilities/Keychain Access.app/Contents/MacOS/Keychain Access"), ["keychainaccess", "keychainaccess"]);
        assert_eq!(names(r"C:\Program Files\KeePassXC\KeePassXC.EXE"), ["keepassxc"]);
        assert_eq!(names("/usr/bin/keepassxc"), ["keepassxc"]);
        // the bundle name matches even when the binary inside is named differently
        assert_eq!(names("/Applications/Proton Pass.app/Contents/MacOS/ProtonPass"), ["protonpass", "protonpass"]);
    }

    #[test]
    fn pauses_listed_apps_and_password_fields_only() {
        set_apps(&DEFAULT_APPS.iter().map(|s| s.to_string()).chain(["  ".to_string()]).collect::<Vec<_>>());
        assert!(pause_keys(Some(r"C:\Program Files\Bitwarden\Bitwarden.exe")));
        assert_eq!(reason().as_deref(), Some("Bitwarden"));
        assert!(pause_keys(Some("/Applications/1Password.app/Contents/MacOS/1Password")));
        assert_eq!(reason().as_deref(), Some("1Password"));
        assert!(pause_keys(Some(r"C:\Program Files\Proton Pass\ProtonPass.exe")), "spaces don't matter");
        assert!(!pause_keys(Some("/Applications/TextEdit.app/Contents/MacOS/TextEdit")));
        assert_eq!(reason(), None);
        assert!(!pause_keys(None)); // Wayland: no front app known
        assert!(!APPS.read().unwrap().iter().any(|a| a.is_empty()), "blank entries are dropped");
        PASSWORD_FIELD.store(true, Relaxed);
        assert!(pause_keys(None));
        assert_eq!(reason().as_deref(), Some("a password field"));
        PASSWORD_FIELD.store(false, Relaxed);
    }

    #[test]
    fn seen_is_newest_first_without_repeats() {
        set_front(Some("/Applications/Notes.app/Contents/MacOS/Notes".into()));
        set_front(Some(r"C:\x\Code.exe".into()));
        set_front(Some("/Applications/Notes.app/Contents/MacOS/Notes".into()));
        assert_eq!(seen()[..2], ["Notes".to_string(), "Code".to_string()]);
        assert_eq!(front().as_deref(), Some("/Applications/Notes.app/Contents/MacOS/Notes"));
    }
}
