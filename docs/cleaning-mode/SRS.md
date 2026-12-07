# SRS: Clacket Cleaning mode

## 1. Purpose
Clacket is a menu-bar ("tray") app that plays mechanical-keyboard sounds as you type. Wiping a laptop keyboard, trackpad and Touch Bar fires keystrokes, clicks and gestures into whatever app is in front. Cleaning mode locks that input for a short, bounded time so the user can wipe the machine without side effects. The uncertain part is safety: a lock that swallows every key and pointer event must always end, even though the user can't click or type their way out, and it must not need more OS permission than the moment requires.

## 2. Scope
- In scope: a "Cleaning Mode" tray item that blocks keyboard keys (including modifiers and media/Fn keys), trackpad/mouse buttons, pointer movement, scroll and gestures for 60 seconds, shows a countdown window, and ends early when both Shift keys are held for 2 seconds. macOS is the primary target; Windows and Linux get the same behaviour through their existing input hooks.
- Out of scope: blocking the power button, Touch ID, or Touch Bar control-strip sliders that talk to the system without producing key events (brightness/volume sliders); a configurable duration; a settings-window button; distinguishing a built-in trackpad from an external mouse; locking the screen.

## 3. Background / Prior Art
- macOS: an active (non listen-only) `CGEventTap` that returns `NULL` drops an event. Creating one needs Accessibility trust (`AXIsProcessTrusted`), which is separate from the Input Monitoring grant Clacket already asks for. KeyboardCleanTool and similar apps use the same mechanism.
- Touch Bar Esc/F-keys arrive as key events; media keys and control-strip buttons arrive as `NX_SYSDEFINED` (CGEvent type 14). Blocking every event type covers both.
- macOS disables a tap whose callback is slow (`kCGEventTapDisabledByTimeout`); the existing tap already re-enables itself. If the process dies, its tap dies with it, so a crash releases the lock.
- Windows: a `WH_KEYBOARD_LL` / `WH_MOUSE_LL` hook that returns non-zero instead of calling `CallNextHookEx` swallows the event. Ctrl+Alt+Del is never blockable, which is a feature here.
- Linux: `EVIOCGRAB` (evdev `Device::grab`) gives one reader exclusive access, so X11/Wayland stop seeing the device.
- Known pitfall: an escape combo that a cloth can press by accident. Two keys at opposite ends of the keyboard, with nothing else held, held for a set time, is rare when wiping.

## 4. Functional Requirements
- FR-1: The tray menu shall show a "Cleaning Mode" item; choosing it shall start Cleaning mode when it isn't already running.
- FR-2: While Cleaning mode runs, every event type the OS input hook can see shall be dropped: key down/up (including modifiers and Fn), mouse/trackpad buttons and drags (except inside the countdown window, FR-10), scroll, trackpad gestures (swipe, pinch, rotate) and system-defined events (media keys, Touch Bar buttons; CGEvent type 14 on macOS). On macOS the blocking tap uses the all-events mask, separate from the listen-only tap's mask. Plain pointer movement is let through so the user can reach the countdown window; hovering triggers nothing.
- FR-3: Cleaning mode shall end on its own 60 seconds after it starts.
- FR-4: Cleaning mode shall end early when Left Shift and Right Shift are both held, with no other keyboard key held, for 2 seconds without interruption. The hold is read in the blocking callback itself, so it works while every event is being dropped. Key auto-repeat does not reset it; mouse buttons don't count as keys.
- FR-5: Pressing any other key, or releasing either Shift, shall reset the 2-second hold; it restarts from the moment only both Shifts are held again. The held-key set starts empty each time Cleaning mode starts.
- FR-6: While Cleaning mode runs, Clacket shall play no key, mouse or gesture sounds. Both taps feed the one input handler, which checks Cleaning mode first, so it holds whether or not the listen-only tap still sees dropped events.
- FR-7: A countdown window shall stay on top and show "Cleaning mode", the seconds left, a "Hold to finish" button and "Or hold both Shift keys for 2 seconds", and shall close when Cleaning mode ends.
- FR-8 (macOS): If Accessibility permission is missing, or the blocking tap can't be created, Cleaning mode shall not start (no countdown window, nothing blocked), shall ask macOS to show its Accessibility prompt, and shall leave the rest of Clacket working.
- FR-10: Pressing and holding "Hold to finish" for 1 second shall end Cleaning mode; releasing earlier shall not. Clicks reach only that window (macOS and Windows; Linux keeps the Shift hold only, A6).
- FR-11: While Cleaning mode runs, the tray icon shall loop a 6-frame wipe-and-sparkle animation (5 frames/s) and return to the normal icon when it ends.
- FR-9 (macOS): If macOS disables the blocking tap mid-run (timeout or user input), the callback shall re-enable it at once, as the existing listen-only tap does.

## 5. Non-Functional Requirements
- NFR-1 (safety): The 60 s deadline is enforced by a thread that does not depend on input events. When it fires it clears the blocking flag and disables the blocking tap/hook path, so the next keystroke after the end reaches other apps.
- NFR-2 (latency): The blocking callback does constant work per event (an atomic flag read, plus one short mutex hold for key events), well under macOS's ~1 s tap timeout.

## 6. Assumptions
- A1: 60 seconds fixed. Enough for one wipe; running it again is one click. No setting (YAGNI).
- A2: Free feature, not Pro. It is a utility, not a sound feature.
- A3: Escape combo is both Shift keys for 2 s. Both platforms have them, and they sit at opposite ends of the bottom row.
- A4: All pointer devices are blocked, external mice included. macOS gives no public per-device field in a CGEvent.
- A5: The macOS blocking tap is a second tap created only when Cleaning mode first starts, so users who never use it never see the Accessibility prompt.
- A6: Linux grabs a device on the first event it reads after Cleaning mode starts, so that one event can leak. Ceiling marked in code.
- A7: Windows and Linux are type-checked only (as with the rest of the input code); they can't run on the developer's Mac. Kept in scope (First Principles asked to drop them) because the ending logic is shared and the per-OS blocking is a few lines each.
- A8: Known leaks, by OS design: power button, Touch ID, Touch Bar control-strip sliders, and keys typed while macOS Secure Input is on (a focused password field); in the Secure Input case the Shift escape can't be seen either and the 60 s deadline ends the lock.
- A9: The deadline uses a monotonic clock. If the Mac sleeps mid-lock the remaining time resumes after wake; the lock never outlives 60 s of awake time.
- A10 (council, rejected): duration parameter, mute_sounds mode flag, start_lock(mode), URL/CLI triggers (Expansionist). YAGNI for one fixed mode; the entry point is already one function, so adding a trigger later is one call.
- A12 (user request, after the council): an easy way out once the wipe is done. Chosen: "Hold to finish" with a 1 s press, because a short tap from a cloth brushing the trackpad can't end it; the Shift hold and the 60 s deadline stay as fallbacks.
- A13 (user request): animated tray icon. No `web-asset-generator` skill is installed; the installed `svg-icon-generator` skill gave no concrete steps, so the frames follow brand/tray-template.svg and are rendered by scripts/gen-cleaning-tray.py.
- A11 (council, rejected): a separate 30-line spike before the feature (First Principles). The feature is small enough that the spike would be the feature; the manual checklist in §7 is run on the real build instead.

## 7. Success Criteria
- Automated: `cleaning.rs` tests cover FR-3, FR-4 and FR-5 with an injected clock; `cargo test` passes and macOS, Windows and Linux targets type-check.
- Manual checklist on a Mac (run on the built app, results in TEST_PLAN.md):
  1. Without Accessibility: tray item shows the macOS prompt, nothing locks (FR-8).
  2. With it: typing in TextEdit, clicking, pointer move, scroll, two-finger swipe, pinch, a media key and a Touch Bar button (if present) all do nothing (FR-2).
  3. Wipe the keyboard and trackpad with a cloth for the full lock: no stray text or clicks (FR-2, FR-5).
  4. Lock ends at 60 s and the next keystroke reaches TextEdit (FR-3, NFR-1).
  5. Holding both Shifts for 2 s ends it early (FR-4).
  5b. A short click on "Hold to finish" does nothing; a 1 s hold ends it; clicks elsewhere stay blocked (FR-10).
  5c. The tray icon animates during the lock and is back to normal after (FR-11).
  6. No sounds play during the lock (FR-6); countdown shows and closes (FR-7).
- Disproven if: the lock outlives its deadline, input still reaches other apps during the lock (beyond the A8 leaks), or the Accessibility prompt appears for users who never start Cleaning mode.

## 8. Council Review
- **Agrees:** The state-machine tests prove timer logic, not the OS event path, so §7 needs a manual checklist on real hardware (First Principles, Executor, Contrarian). The deadline must disable the blocking path, not only flip a flag (First Principles, Executor). The macOS blocking mask must include type 14. "No other key held" needed a definition (Executor, Outsider).
- **Clashes:** Expansionist wanted a general lock primitive (duration param, mode flags, URL/CLI triggers); the other four and all five peer reviewers called it scope creep. Spec stays one fixed mode (A10). First Principles wanted Windows/Linux out of scope; kept in, type-check only (A7).
- **Blind spots (peer review):** where the Shift hold is read while the tap drops everything (now FR-4: in the blocking callback); Secure Input silently disabling key blocking and the escape (A8); sleep mid-lock (A9); whether the countdown window must be clickable (FR-7: display-only); how the existing listen-only tap stays silent (FR-6).
- **Verdict:** Build it as specced with the tightened FR-2/4/5/7/8, the new FR-9, and the §7 manual checklist; a dead or uncreatable tap fails open, never closed.
- **First move:** `src-tauri/src/cleaning.rs` with tests for FR-3/4/5, then the macOS blocking tap.
- Council ran as five sonnet advisors and five haiku blind reviewers.
