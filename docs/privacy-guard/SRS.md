# SRS: Privacy guard for key capture (macOS, Windows, Linux)

## 1. Purpose
Clacket installs a global keyboard hook on every platform. It only ever reads physical key codes
(`KeyA`), never characters, but a user still has to take that on trust, and today only macOS stops
listening in password fields (the OS does it, via Secure Input). This work proves that Clacket can
stop listening in the places people care about most on all three platforms: in apps the user
names (password managers by default) and in password fields where the OS can tell. The key code
must be dropped inside the hook itself, so it never reaches the sound engine or the window. The
privacy claims the app and README make must match what the code does.

## 2. Scope
- In scope: per-app pause list on macOS, Windows and Linux (X11); password-field pause on Windows
  (MSAA protected state) next to macOS Secure Input; the pause shown in Settings; stop sending the
  computer name at activation; README and privacy text brought in line with the code; a `..` check
  on `set_sound`.
- Out of scope: code signing and notarization (needs the owner's Apple Developer ID and a Windows
  code-signing certificate, both paid); password fields on Linux (needs AT-SPI over D-Bus); app
  detection on Wayland (the protocol gives no client the focused app, by design).

## 3. Background / Prior Art
- macOS: `NSWorkspace` posts `didActivateApplicationNotification` with the `NSRunningApplication`,
  whose `executableURL` is the front app. (`kCGEventTargetUnixProcessID` is not reliably set on
  hardware key events, council §8.) Secure Input already stops event taps in password fields,
  and Safari and Chrome turn it on in their password inputs.
- Windows: `GetForegroundWindow` → `GetWindowThreadProcessId` → `QueryFullProcessImageNameW` gives
  the front app. Password fields: `GetGUIThreadInfo` → `hwndFocus` → `ES_PASSWORD` in its style,
  which native Win32 password boxes have. All three calls are non-blocking, so they are safe inside
  the low-level hook (which Windows unhooks past ~300 ms). MSAA `STATE_SYSTEM_PROTECTED` would
  also cover browsers, but needs cross-process COM and switches Chromium's accessibility mode on
  for every user, so it is not used (council §8).
- Linux: evdev sees keys on X11 and Wayland, but only X11 says which window has focus
  (`_NET_ACTIVE_WINDOW` → `_NET_WM_PID` → `/proc/<pid>/exe`, with `WM_CLASS` as the fallback when
  the pid is from a Flatpak/Snap namespace). Wayland compositors deliberately hide it, and under
  XWayland `_NET_ACTIVE_WINDOW` only knows X11 windows, so both count as unsupported.
- Password managers' process names: 1Password, Bitwarden, KeePassXC, KeePass, Dashlane, Enpass,
  Proton Pass, LastPass, Keychain Access (macOS).

## 4. Functional Requirements
- FR-P1: When the app receiving keys is in the pause list, the input backend shall drop key events
  before calling Clacket's callback, on macOS, Windows and Linux X11. Mouse, scroll and gestures
  keep working.
- FR-P2: An app shall match a list entry when its executable's file name, without `.exe` and
  case-insensitively, equals the entry; on macOS the `.app` bundle name also matches.
- FR-P3: The list shall start with the password managers in §3, persist in settings, and be
  editable in Settings (add a name, remove one). An empty or blank name is not added. The add box
  suggests apps that were recently in front (kept in memory only, never saved or sent).
- FR-P4: On Windows, key events shall be dropped while the focused control is a native password
  box (`ES_PASSWORD`). On macOS, Secure Input keeps doing this.
- FR-P5: While keys are paused, the tray tooltip shall say so ("Clacket: paused in 1Password");
  Settings shall list the paused apps and, on Linux Wayland/XWayland, say the list can't work there.
- FR-P9: A key-down dropped by the pause shall still update the held-key state, so switching apps
  mid-press never leaves a key or modifier stuck.
- FR-P6: Activation shall send only the key and the device hash (no computer name).
- FR-P7: `set_sound` shall reject a file name containing a path separator or `..`, like `preview`.
- FR-P8: The README, the Settings privacy note and the code's own header comment shall describe the
  network calls that exist (activation, deactivation, the update check on click) and what key
  capture reads.

## 5. Non-Functional Requirements
- NFR-P1: The pause check adds no more than one cached lookup per key event on the hook thread; the
  executable name is cached per process id.
- NFR-P2: Cleaning mode is unaffected: while it locks, keys are still blocked and the Shift escape
  still works, whatever the front app.

## 6. Assumptions
- A1: Pause drops keys only. Clicks and scrolls carry no text, and dropping them would make the
  pause feel like a bug.
- A2: Matching is by executable name, not bundle ID or path: it is the one identifier all three
  platforms share, and users can read it in Activity Monitor / Task Manager / `ps`.
- A3: The list is on by default with password managers, because the people who most need it are
  the least likely to find the setting.
- A4: No toggle for the Windows password-field pause: it is always on, like macOS Secure Input.
- A5: Windows and Linux paths are checked by CI compilation only; there is no Windows or Linux
  machine here. Runtime checks on those are left to the owner (TEST_PLAN manual rows).
- A6: Linux X11 detection uses `x11rb` (already in the lock file through Tauri) on one thread that
  waits for `_NET_ACTIVE_WINDOW` changes, so key events only read a cached value; when
  `WAYLAND_DISPLAY` is set or X11 can't connect, it reports "unsupported".
- A8: Browser password fields on Windows and Linux are not covered (Windows: see §3; Linux: needs
  AT-SPI). The README says so plainly rather than implying it.
- A9: The first key or two after focus moves can be judged against the previous app on macOS and
  Linux (the notification arrives asynchronously); accepted for a best-effort pause.
- A7: Signing stays out of scope (§2); the README says how builds are signed today.

## 7. Success Criteria
- With 1Password (or TextEdit added to the list) in front on macOS, typing makes no sound and the
  key never reaches the Settings key display; switching away restores sound on the next key.
- Unit tests prove the name matching (FR-P2), defaults and settings round-trip (FR-P3), and the
  `set_sound` check (FR-P7). CI builds on macOS, Windows and Linux.
- The README's network section lists exactly the hosts `scripts/check-no-network.sh` allows.

## 8. Council Review
Five lenses (Contrarian, First Principles, Expansionist, Outsider, Executor), one reviewer.
- Agrees: FR-P6/P7/P8 and name matching are cheap and right; Windows password fields are the risk;
  Windows/Linux can only be compile-checked here (A5).
- Clashes: MSAA on a separate thread vs cutting it; an app picker vs deferring it; covering
  browsers vs what an executable list can do.
- Accepted: drop MSAA for the non-blocking `ES_PASSWORD` check (§3, FR-P4); macOS front app from
  NSWorkspace, not CGEvent field 40 (§3); held-key state updated before dropping (FR-P9); Linux is
  best-effort with `WM_CLASS` fallback and XWayland treated as unsupported (§3, A6); a tray-tooltip
  indicator (FR-P5); suggestions from recently-front apps instead of a running-apps picker (FR-P3);
  honest browser wording (A8).
- Rejected: cutting Linux X11 entirely (owner asked for cross-platform; it is small and isolated).
- Verdict: build with the changes above. First move: name matching + the two cheap fixes.
