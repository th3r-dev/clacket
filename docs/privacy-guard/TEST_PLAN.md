# Test plan: Privacy guard (#64)

| Test ID | Requirement | Scenario | Type | Expected | Result |
|---|---|---|---|---|---|
| T-P1 | FR-P2 | macOS bundle path, Windows `.EXE` path, Linux path, bundle name ≠ binary name | unit `privacy::names_cover_each_platform` | lowercased file name without `.exe`, plus `.app` name | ✅ |
| T-P2 | FR-P1, FR-P2 | listed app pauses, unlisted doesn't, no front app (Wayland) doesn't, reason recorded | unit `privacy::pauses_listed_apps_and_password_fields_only` | as stated | ✅ |
| T-P3 | FR-P4 | password-field flag pauses with no app known | same unit | reason "a password field" | ✅ |
| T-P4 | FR-P3 | blank entries dropped by `set_apps` | same unit | no empty names | ✅ |
| T-P5 | FR-P3 | recently-front apps newest first, no repeats | unit `privacy::seen_is_newest_first_without_repeats` | as stated | ✅ |
| T-P6 | FR-P3 | settings without `pause_apps` load the password-manager defaults; `repair` trims, dedupes any case, drops blanks | unit `settings::pause_apps_default_and_repair` | as stated | ✅ |
| T-P7 | FR-P7 | `plain_name` refuses `../x`, `a/b`, `a\b`, empty; accepts `uuid.mp3` | unit `plain_name_refuses_paths` | as stated | ✅ |
| T-P8 | FR-P6 | activation body has only `key` and `device_hash` | grep in CI (`hostname` crate gone, no `device_name` in src) | no match | ✅ no `hostname`/`device_name` left |
| T-P9 | FR-P8 | README hosts = network-check allowlist | `scripts/check-no-network.sh` | passes | ✅ `evidence/no-network.txt` |
| T-P10 | FR-P1 (Win/Linux) | Windows and Linux code compiles | CI build on windows-latest, ubuntu-22.04 + scratch-crate type check | green | scratch crate ✅ (x86_64 Linux + Windows); full build: CI |
| M-P1 | FR-P1, FR-P5 | macOS: add TextEdit, type in TextEdit: no sound, tooltip "Clacket: paused in TextEdit"; switch to Notes: sound back | manual | as stated | to run (owner) |
| M-P2 | FR-P9 | macOS: hold Shift in TextEdit (paused), switch to Notes, release: no stuck Shift | manual | as stated | to run (owner) |
| M-P3 | NFR-P2 | Cleaning mode with a paused app in front: still locks, Shift×2 escape works | manual | as stated | to run (owner) |
| M-P4 | FR-P4 | Windows: type in a Windows credential box / Win32 `ES_PASSWORD` field: no sound | manual (Windows) | as stated | to run (owner) |
| M-P5 | FR-P1 | Windows: KeePassXC in front: no sound | manual (Windows) | as stated | to run (owner) |
| M-P6 | FR-P1, FR-P5 | Linux X11: KeePassXC in front: no sound; Wayland: Settings says the list can't work | manual (Linux) | as stated | to run (owner) |
