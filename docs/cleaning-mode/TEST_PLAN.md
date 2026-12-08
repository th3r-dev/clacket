# Test plan: Cleaning mode

Automated tests live in `src-tauri/src/cleaning.rs` (`cargo test cleaning`). Manual checks need a Mac with Accessibility granted to Clacket, because they lock real input.

| Test ID | Requirement | Scenario | Type | Expected | Status |
|---|---|---|---|---|---|
| T-1 | FR-3 | Deadline: not done at 59.999 s, done at 60 s, 0 s left after | unit `ends_at_deadline` | pass | ✅ |
| T-2 | FR-4 | One Shift for 5 s never ends it; both Shifts end it after exactly 2 s | unit `both_shifts_for_two_seconds_end_it` | pass | ✅ |
| T-3 | FR-5 | A third key held (cloth) blocks the end; the hold restarts when it lifts | unit `other_key_restarts_the_hold` | pass | ✅ |
| T-4 | FR-5 | Releasing a Shift restarts the hold; a stray key-up changes nothing | unit `releasing_a_shift_restarts_the_hold` | pass | ✅ |
| T-5 | FR-10 | `finish` ends it at once | unit `finish_ends_it_now` | pass | ✅ |
| T-6 | FR-10 | Clicks pass only inside the countdown rect, edges included/excluded correctly | unit `only_clicks_on_the_countdown_pass` | pass | ✅ |
| T-7 | all | Whole crate builds; existing 21 tests still pass | `cargo test --locked` | 27 passed | ✅ |
| T-8 | A7 | Windows and Linux type-check | CI matrix on the PR | green | CI |
| M-1 | FR-8 | No Accessibility: tray item shows the macOS prompt, nothing locks | manual | as stated | to run |
| M-2 | FR-2 | Typing in TextEdit, clicks, scroll, swipe, pinch, media key, Touch Bar button do nothing | manual | no effect | to run |
| M-3 | FR-2, FR-5 | Cloth wipe over keyboard and trackpad for the whole lock | manual | no stray text/clicks | to run |
| M-4 | FR-3, NFR-1 | Lock ends at 60 s; next keystroke reaches TextEdit | manual | text appears | to run |
| M-5 | FR-4 | Both Shifts for 2 s end it early | manual | ends | to run |
| M-6 | FR-10 | Short click on "Hold to finish" does nothing; 1 s hold ends it | manual | as stated | to run |
| M-7 | FR-6, FR-7, FR-11 | No sounds; countdown shows and closes; tray icon animates then resets | manual | as stated | to run |
| M-8 | FR-7 | Countdown page in light and dark, button held | screenshot (Playwright) | readable | ✅ |

## Timed and Space modes, version and updates ([SRS-modes.md](SRS-modes.md), #60)

| Test ID | Requirement | Scenario | Type | Expected | Status |
|---|---|---|---|---|---|
| T-M1 | FR-M1, FR-M2 | Menu ids map to modes; anything over 10 min is capped; junk ids start nothing | unit `menu_ids_map_to_modes_and_cap_at_ten_minutes` | pass | ✅ |
| T-M2 | FR-M2, FR-M3 | 10-minute lock shows `10:00`, not done at 9:59.999, done at 10:00 | unit `ten_minute_lock_ends_at_ten_minutes` | pass | ✅ |
| T-M3 | FR-M4 | Space mode: `9/10` after nine presses, ends on the tenth | unit `space_mode_ends_on_the_tenth_press_in_a_row` | pass | ✅ |
| T-M4 | FR-M4 | Another key resets to 0; a 4 s gap restarts at 1 | unit `other_key_or_slow_press_restarts_the_space_count` | pass | ✅ |
| T-M5 | FR-M4 | 20 Spaces in a timed lock change nothing; title reads `0:59` | unit `space_does_not_count_in_timed_mode` | pass | ✅ |
| T-M6 | NFR-M1 | Space mode ends at its hidden 10-minute deadline | unit `space_mode_still_ends_at_the_hidden_deadline` | pass | ✅ |
| T-M7 | FR-M3 | `m:ss` at 600, 61, 60, 9, 0 s | unit `mmss_formats` | pass | ✅ |
| T-M8 | FR-M8 | Version compare: `v` prefix, 0.10 > 0.9, equal/older/junk never newer | unit `version_compare` | pass | ✅ |
| T-M9 | all | Whole crate: `cargo test --locked` | unit | 35 passed | ✅ |
| T-M10 | FR-M8 | GitHub `releases/latest` returns `tag_name` (`v0.6.1` today) | curl | as stated | ✅ |
| T-M11 | FR-M5 | Countdown window, timed (`9:41`) and Space (`3 / 10`), light and dark | screenshot (Playwright) | readable, no bad wraps | ✅ |
| T-M12 | FR-M8 | Version row with "0.7.0 is out. Download" | screenshot (Playwright) | readable | ✅ |
| M-M1 | FR-M1 | Tray: "Cleaning mode" row with the orange icon opens five choices | manual | as stated | ✅ driven on macOS 27.3, `evidence/modes/tray-submenu-icon.png` |
| M-M2 | FR-M3 | 1-minute lock: `1:00` beside the tray icon, counting down | manual | as stated | user-run; result not reported before release |
| M-M3 | FR-M3 | Title is gone after the lock ends, by deadline, Shift hold and Hold to finish | manual | as stated | user-run; result not reported before release |
| M-M4 | FR-M4 | Space mode: nine Spaces keep the lock, the tenth ends it; tray shows `n/10` | manual | as stated | user-run; result not reported before release |
| M-M5 | FR-M7 | Accessibility off: choosing a row opens System Settings > Accessibility, nothing locks | manual | as stated | ✅ driven: no lock, System Settings opened at System & App Protection Override (macOS 27 name) |
| M-M6 | FR-M8 | Settings shows "Clacket 0.6.x"; Check for updates answers; offline shows the error | manual | as stated | user-run; result not reported before release |
| M-M7 | B13 | macOS 27.3: the orange icon shows on the Cleaning mode row | manual (driven) | icon visible | ✅ `evidence/modes/tray-submenu-icon.png` |
| M-M8 | FR-M7, B12 | Settings › Permissions shows each grant; after a lock ends the Accessibility / Protection Override grant is gone and Input Monitoring stays | manual | as stated | Permissions UI ✅ `evidence/modes/settings-permissions.png`; grant hand-back user-run, not reported |
| M-M9 | B12 | Scoped grant (Choose Apps: TextEdit): does the lock still block input in other apps? | manual | recorded | user-run; result not reported before release |
