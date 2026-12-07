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
