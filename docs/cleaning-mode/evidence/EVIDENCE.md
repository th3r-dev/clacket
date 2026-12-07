# Cleaning mode: test evidence

Collected 2026-12-07 on branch `feat/55-cleaning-mode` (PR #56). Each row links the requirement in `../SRS.md`.

## Automated (`cargo test --locked`, 27 passing, full log in `cargo-test.txt`)

| Test | Requirement | Asserts | Result |
|---|---|---|---|
| `ends_at_deadline` | FR-3 | not done at 59.999 s, done at 60 s | ✅ |
| `both_shifts_for_two_seconds_end_it` | FR-4 | one Shift never ends it; both Shifts end it at exactly 2 s | ✅ |
| `other_key_restarts_the_hold` | FR-5 | a third key (cloth) blocks the end; hold restarts when it lifts | ✅ |
| `releasing_a_shift_restarts_the_hold` | FR-5 | releasing a Shift restarts; a stray key-up changes nothing | ✅ |
| `finish_ends_it_now` | FR-10 | "Hold to finish" ends it at once | ✅ |
| `only_clicks_on_the_countdown_pass` | FR-10 | clicks pass only inside the countdown window's rect | ✅ |
| the other 21 tests | — | nothing existing broke | ✅ |

## Build checks

| Check | Result |
|---|---|
| macOS `cargo build` and `cargo clippy` | ✅ no new warnings |
| `scripts/check-no-network.sh` | ✅ still one HTTP client, one host (`no-network.txt`) |
| Windows (CI) | ✅ passed on the first push |
| Linux (CI) | ❌ on the first push (a borrow error in `input_linux.rs`), fixed in the next commit; see the PR checks |
| SonarCloud | ❌ fails on every recent PR (#47, #49, #50, #51), not caused by this change |

## Visual

| File | Shows |
|---|---|
| `tray-frames.png` | the 6 tray animation frames, rendered by `scripts/gen-cleaning-tray.py` |
| `countdown-light.png` | the countdown window, light mode |
| `countdown-dark-holding.png` | dark mode, "Hold to finish" half-way through its 1 s hold |

The countdown screenshots come from a browser with the Tauri API stubbed, not from the running app.

## Not yet proven

The live lock on a real Mac (M-1 to M-7 in `../TEST_PLAN.md`) has not been run: it locks real input and needs Accessibility granted by hand. Until it runs, there's no evidence that events are actually dropped, that the lock ends, or that the tray icon animates in the menu bar.
