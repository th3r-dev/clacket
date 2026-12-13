# SRS: Cleaning mode, timed and Space modes

Follows [SRS.md](SRS.md) (v1: one fixed 60 s lock). Everything there still holds unless a requirement below replaces it.

Terms: **Cleaning mode** locks the keyboard, trackpad and Touch Bar so they can be wiped. The **tray menu** is Clacket's menu-bar icon menu. The **countdown window** is the small always-on-top window shown during the lock, with a "Hold to finish" button.

## 1. Purpose
v1 offered one fixed 60-second lock from a tray item called "Cleaning Mode (1 min)". Users want to pick how long the lock lasts (up to 10 minutes), see the time left in the menu bar, and have a mode with no countdown that they end themselves by pressing Space 10 times. The open question is safety: a lock with no visible deadline must still end every time, and a cloth wiping the keyboard must not be able to end it by accident.

## 2. Scope
- In scope (also, added by the user mid-build): when macOS Accessibility is missing, starting Cleaning mode opens the Accessibility settings pane instead of doing nothing; the settings window shows the app version and a "Check for updates" button.
- In scope: a "Cleaning mode" tray submenu with a cleaning icon; timed choices of 1, 2, 5 and 10 minutes; the time left shown next to the tray icon during a timed lock; a "Space" mode that ends after 10 Space presses in a row; the countdown window showing whichever applies.
- Out of scope: a custom duration field; remembering the last choice; a settings-window control; changing the v1 blocking itself (FR-2, FR-8, FR-9 of v1 are unchanged).

## 3. Background / Prior Art
- Tauri 2.12 `Submenu::set_icon` puts an image on a submenu row; muda does not mark it as a template image, so the icon uses the brand orange (#E8622C), which reads on light and dark menus.
- `TrayIcon::set_title` draws text beside the tray icon on macOS (and as an AppIndicator label on Linux); Windows has no tray title, so there it sets the tooltip as well.
- Key auto-repeat sends repeated key-down events while a key is held. The v1 `Lock` already keeps a held-key set, so a press counts only on the up-to-down change.
- A cloth on the keyboard presses Space together with other keys. Resetting the count on any other key press makes 10 in a row hard to hit by accident.

## 4. Functional Requirements
- FR-M1: The tray menu shall show a "Cleaning mode" submenu with a cleaning icon in place of "Cleaning Mode (1 min)". It shall list "1 minute", "2 minutes", "5 minutes", "10 minutes", a separator, and "Until I press Space 10×". Choosing one starts Cleaning mode in that mode if none is running.
- FR-M2: A timed lock shall end on its own after the chosen duration. No duration above 10 minutes can be chosen.
- FR-M3: During a timed lock the tray shall show the time left as `m:ss` beside its icon, updated every second, and shall clear it when the lock ends. The countdown window shall show the same `m:ss`.
- FR-M4: A Space-mode lock shall show no countdown. Each Space key-down adds one (every backend already drops auto-repeat, so holding Space adds nothing). Any other key going down, or a gap over 3 s since the last Space, restarts the count. At 10 the lock ends.
- FR-M5: The Space-mode window shall show "Press Space 10 times in a row to finish", a live count "n / 10", and that the lock also ends by itself after 10 minutes. The window learns its mode from an initialization script that runs before the page (`window.CLEANING_MODE`), and the tick event carries `{left, spaces}`. The tray title shows `n/10`.
- FR-M7: If macOS Accessibility isn't granted, choosing a Cleaning mode row shall open System Settings at Privacy & Security > Accessibility as well as the system prompt, and lock nothing.
- FR-M8: The settings window shall show "Clacket <version>" and a "Check for updates" button. The check reads the latest GitHub release of th3r-dev/clacket and shows either "You're up to date" or "<version> is out" with a Download link to the release page; offline shows an error and changes nothing.
- While a lock runs, choosing another row does nothing (v1 FR-1).
- FR-M6: The v1 exits stay in both modes: both Shifts for 2 s (FR-4/5) and "Hold to finish" for 1 s (FR-10).

## 5. Non-Functional Requirements
- NFR-M1 (safety): Every lock has a deadline enforced by the timer thread (v1 NFR-1). A Space-mode lock gets a hidden 10-minute deadline, so it ends even if no key event arrives (Secure Input, A8 in v1).

## 6. Assumptions
- B1: "Timer max 10 minutes" read as the fixed choices 1, 2, 5, 10 minutes; a free-form field is more UI for no clear gain.
- B2: "Instant mode" is labelled by what ends it ("Until I press Space 10×"), so the row explains itself.
- B3: "Press Space 10 times" read as 10 in a row; any other key resets it. A cloth hits several keys at once, so this keeps an accidental exit unlikely.
- B4: Space mode keeps a hidden 10-minute safety deadline (NFR-M1). The user asked for no countdown, and none is shown; a lock with no deadline at all could trap the machine if key events stop arriving.
- B5 (Expansionist, accepted): the tray title is a status string any mode fills: `m:ss` for timed, `n/10` for Space.
- B7 (First Principles, rejected): drop Space mode as redundant with the Shift hold. The user asked for it by name; it stays.
- B8 (Contrarian, accepted): a 3 s maximum gap between Space presses, so slow cloth taps over minutes never add up to 10.
- B9 (Contrarian, rejected): clear stale held keys on tap re-enable. Space counting uses key-downs, not the held set, so a lost key-up can't freeze the count.
- B10: update check is notify-and-link, not self-install. Tauri's updater plugin needs a signing key pair and a `latest.json` in every release; the GitHub API plus a download link needs neither. Upgrade path: tauri-plugin-updater.
- B12 (superseded 2026-12-13, see B13): Clacket handed the Accessibility grant back (`tccutil reset Accessibility <bundle id>`, no admin rights needed) when each lock ends, since only Cleaning mode uses it. The next lock asks again; Input Monitoring is untouched. macOS 27 shows this grant as System & App Protection Override, scoped to the whole Mac or to chosen apps.
- B13 (user decision, 2026-12-13): Clacket keeps the Accessibility grant after a lock. `tccutil reset` removes Clacket from System Settings' list, so the next lock could only be granted by adding the app again with +, and Cleaning mode worked once. The blocking tap is still switched off whenever no lock runs.
- B13 (found in live testing): macOS 27.3 draws no NSMenuItem image in any menu, so on macOS the submenu icon rides in the row's attributed title.
- B11: Windows has no tray title, so FR-M3 there shows only in the countdown window.
- B6: PR targets `main`, as #56 did. The repo's `dev` branch is behind `main` and no longer used.

## 7. Success Criteria
- Automated (`cargo test cleaning`): a 10-minute lock is not done at 9:59.999 and is done at 10:00; Space mode ends at exactly the 10th press; auto-repeat and other keys behave per FR-M4; Space mode ends at its hidden deadline; `m:ss` formatting is right at 600, 61, 60, 9 and 0 s.
- Automated: version compare (`0.6.1 < 0.7.0`, `0.10.0 > 0.9.9`, a `v` prefix, junk is never newer).
- Manual on a Mac (tray title, submenu icon and window are separate checks): the submenu shows the icon and five choices; a 1-minute lock shows `1:00` then counts down beside the tray icon; the title is gone after the lock ends, whichever exit ended it; Space mode ends on the 10th Space in a row and not before; without Accessibility the settings pane opens; the settings window shows the version and the update check answers.
- Disproven if a lock outlives its deadline, Space mode ends before 10 presses in a row, or the tray title stays after the lock ends.

## 8. Council Review
- **Agrees:** the window must learn its mode up front (an initialization script), not from a racing first event (Executor, Contrarian); the 10-minute Space deadline must be told to the user (Outsider, First Principles, Expansionist); `m:ss` starts at the ceiling (`1:00`), and `0:00` is never shown (Contrarian).
- **Clashes:** First Principles and Contrarian called Space mode redundant with the Shift hold; the spec keeps it because the user asked for it, and adds the 3 s gap so it stays deliberate. Expansionist wanted a general lock engine; taken only as far as `Mode::{Timed, Space}` and a shared status string.
- **Blind spots:** whether the backends drop auto-repeat (checked: macOS, Windows and Linux all do, so counting key-downs is safe).
- **Verdict:** build FR-M1..M8 as amended; Space mode counts key-downs with a 3 s gap and a visible 10-minute limit.
- **First move:** `cleaning.rs` `Mode` + Space counting tests.
- Council ran as five sonnet advisors; the blind peer review (step B) was skipped to save cost, since the five reports didn't conflict on facts.
