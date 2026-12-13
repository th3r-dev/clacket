#!/usr/bin/env bash
# Evidence: Clacket opens NO network connection while you type.
#
# Static proof already lives in scripts/check-no-network.sh (no code path sends keystrokes). This
# is the runtime counterpart: it watches the running app's open sockets while you type and fails if
# any remote (non-localhost) socket appears. Keystrokes never reach the network, so the expected
# result is zero remote sockets for the whole window.
#
# Run it against the release build:
#   1. Launch Clacket and let it sit in the menu bar.
#   2. ./scripts/capture-typing-network.sh 20  | tee docs/evidence/typing-capture-$(date +%F).log
#   3. Type normally in any app for the countdown. Do NOT click "Activate" or "Check for updates"
#      during the run — those are the two deliberate, on-click requests and would (correctly) show.
#
# No sudo needed (uses lsof, not a packet sniffer). macOS/Linux.
set -euo pipefail
secs="${1:-20}"

pids=$(pgrep -i clacket || true)
[[ -z "$pids" ]] && { echo "Clacket isn't running — launch the app first, then re-run."; exit 2; }
csv=$(echo "$pids" | paste -sd, -)
echo "Watching Clacket PID(s) $csv for ${secs}s. Type now — any key, any app."

bad=0
for ((i = secs; i > 0; i--)); do
  printf '\r%2ds left … ' "$i"
  # sockets owned by the app (-a ANDs -p with -i), minus loopback and the Tauri IPC origin
  while IFS= read -r sock; do
    [[ -z "$sock" ]] && continue
    printf '\nREMOTE SOCKET while typing: %s\n' "$sock"
    bad=1
  done < <(lsof -nP -a -p "$csv" -iTCP -iUDP 2>/dev/null \
    | awk 'NR>1 && $0 !~ /127\.0\.0\.1|\[::1\]|->localhost|ipc\.localhost/ { print $8, $9, $10 }')
  sleep 1
done
printf '\r%-16s\n' ' '

if [[ "$bad" -eq 0 ]]; then
  echo "PASS: no remote socket open at any point while typing for ${secs}s."
else
  echo "FAIL: a remote socket was open during typing (printed above)."
fi
exit "$bad"
