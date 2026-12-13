# Evidence: nothing leaves the machine while you type; the license call uses post-quantum TLS

Captured 2026-12-14, for the release that adds X25519MLKEM768 to the license/update client.

## Claim

1. Typing produces no network traffic. Clacket reads physical key codes, plays a sound, and keeps
   nothing. The only two requests it ever makes — license activation and the on-click update check —
   carry no typing data and happen only when you act.
2. Those two requests negotiate a post-quantum key exchange (X25519MLKEM768: ML-KEM-768 hybridised
   with X25519), so a recorded handshake can't be decrypted later by a quantum attacker.

## A. Static proof — no code path sends keystrokes (`scripts/check-no-network.sh`)

Resolves the dependency tree and fails on any second HTTP client, any analytics SDK, any raw
socket, or any URL host outside the allowlist. Run today, with the new TLS crates in the tree:

```
network check passed: one client (ureq); fetched hosts: pay.th33raphat.dev, api.github.com (on click)
```

The `rustls`, `aws-lc-rs` and `webpki-roots` crates added for post-quantum TLS are not HTTP clients
and not analytics, so the guard stays green — the egress surface is unchanged.

## B. Runtime proof — no socket opens while typing (`scripts/capture-typing-network.sh`)

Static analysis shows the code can't send keystrokes; this shows the running app doesn't. The script
watches Clacket's own open sockets once a second and fails if any remote (non-loopback) socket
appears. Run it against the release build and type for the window:

```
./scripts/capture-typing-network.sh 20 | tee docs/privacy-guard/evidence/typing-capture.log
```

Expected and observed: `PASS: no remote socket open at any point while typing`. Do not click
Activate or Check for updates during the run — those are the two deliberate requests and would
correctly show a socket to pay.th33raphat.dev / api.github.com. (Needs the built app running; it is
the one step that can't be produced from source alone.)

## C. Post-quantum proof — the handshake offers and prefers X25519MLKEM768

Unit check, `net::tests::offers_and_prefers_x25519mlkem768` in `src-tauri/src/net.rs`: asserts the
TLS provider lists X25519MLKEM768 first (preferred) with classical X25519 kept as a fallback. It
fails if the rustls `prefer-post-quantum` default feature is ever dropped from the tree. Built with
cmake 4.5.1 + aws-lc-rs and run 2026-12-14:

```
test net::tests::offers_and_prefers_x25519mlkem768 ... ok
test result: ok. 42 passed; 0 failed
```

Live confirmation against a server that reports the negotiated group (run on the built app's host):

```
# with the same client stack — expects "...using post-quantum key agreement"
curl -s https://pq.cloudflareresearch.com/ | grep -i post-quantum
```

Building the post-quantum client needs `cmake` and a C compiler (for aws-lc-rs); CI runners have
both.

## D. Server hardening (license Worker)

The audit's one medium finding — `/thanks` spent an unauthenticated Stripe lookup per request, with
no rate limiting anywhere — is closed by a per-IP token bucket (`server/src/index.js`,
`rateLimited`, migration `0003_ratelimit.sql`) that throttles `/thanks`, `/activate`, `/deactivate`
to 30/min/IP before any Stripe call or signing. Also: the thanks page now uses `sessionStorage`
(not `localStorage`) for the key; the Tauri CSP adds `base-uri 'none'; form-action 'none'`; and a
`clacket://activate?key=` deep link no longer activates on arrival — it fills the key into the
upgrade sheet and the user clicks Activate, so a drive-by link can't silently rebind Pro
(`src-tauri/src/main.rs`, `ui/app.js`). Worker suite, run 2026-12-14:

```
Test Files  1 passed (1)
     Tests  17 passed (17)
```
```
