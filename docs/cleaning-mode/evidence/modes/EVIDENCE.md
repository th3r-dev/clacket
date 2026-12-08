# Evidence: Cleaning mode timer, Space ×10, version and update check (#60, PR #61)

Recorded 2026-12-08 on macOS 27.3 (build 26C5047e), Apple silicon, release bundle built from `feat/60-cleaning-modes`.

## Automated

| Check | Result | File |
|---|---|---|
| `cargo test --locked` | 35 passed, 0 failed (8 new: modes, Space counting, `m:ss`, version compare) | `cargo-test.txt` |
| Network guard | passes; one HTTP client, hosts: pay.th33raphat.dev, api.github.com (on click only) | `no-network.txt` |
| CI build | ubuntu-22.04, windows-latest, macos-latest | PR #61 checks |

## Manual

| Test | Result | File |
|---|---|---|
| M-M1 / M-M7: Cleaning mode row shows the orange icon, opens five choices | ✅ driven | `tray-submenu-icon.png` |
| M-M5: no Accessibility grant, choosing "1 minute" locks nothing and opens System Settings | ✅ driven (pane is named System & App Protection Override on macOS 27) | — |
| M-M8: Settings › Permissions shows Input Monitoring On, override grant with Grant + scope steps | ✅ rendered | `settings-permissions.png` |
| M-M2, M-M3, M-M4, M-M6, M-M9, grant hand-back after a lock | run by the owner on the test build; results not reported before release | — |

## Found while testing

- macOS 27.3 draws no image on any NSMenuItem, Apple's own SF Symbols included (checked with a plain AppKit status menu). On macOS the icon now rides in the row's attributed title.
- macOS 27 moved Accessibility's event-control grant to System & App Protection Override, scoped to the whole Mac or chosen apps. Clacket names it and says which scope to pick, and hands the grant back (`tccutil reset Accessibility app.clacket`, no admin rights) when each lock ends.
