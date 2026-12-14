#!/bin/sh
# Restart the hub under launchd in one command: unload, load again (so a changed plist is read),
# and wait until it answers. The work runs in a detached process, so it finishes even when the
# caller is an agent of this hub and loses its connection while the hub is down. Asking to run
# this one command happens while the hub is still up, where the user can answer it.
#
#   scripts/restart-hub.sh            restart now
#   ATRIUM_LAUNCHD_LABEL=…            the launchd label (default: the one *.atrium.hub.plist in ~/Library/LaunchAgents)
#   ATRIUM_HUB=http://127.0.0.1:4800  where the hub answers
set -u
label="${ATRIUM_LAUNCHD_LABEL:-}"
if [ -z "$label" ]; then
  # Each computer names its own (com.<who>.atrium.hub): the one plist of that kind there is taken.
  set -- "$HOME"/Library/LaunchAgents/*.atrium.hub.plist
  [ $# -eq 1 ] && [ -f "$1" ] || { echo "no single *.atrium.hub.plist in ~/Library/LaunchAgents: name it with ATRIUM_LAUNCHD_LABEL"; exit 1; }
  label="$(basename "$1" .plist)"
fi
hub="${ATRIUM_HUB:-http://127.0.0.1:4800}"
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
dir="$(cd "$(dirname "$0")/.." && pwd)"
log="$dir/data/restart.log"

[ -f "$plist" ] || { echo "no plist at $plist"; exit 1; }
plutil -lint "$plist" >/dev/null || { echo "the plist does not parse; nothing was stopped"; exit 1; }

: > "$log"
nohup sh -c '
  label="$1"; domain="$2"; plist="$3"; hub="$4"
  echo "$(date "+%F %T") stopping $label"
  launchctl bootout "$domain/$label" 2>&1
  i=0; while launchctl print "$domain/$label" >/dev/null 2>&1 && [ $i -lt 20 ]; do i=$((i+1)); python3 -c "import time;time.sleep(0.5)"; done
  echo "$(date "+%F %T") starting $label"
  launchctl bootstrap "$domain" "$plist" 2>&1 || launchctl kickstart "$domain/$label" 2>&1
  # Up when it answers at all: "/" sends the browser on to /app (302). Starting takes a while
  # (the connections come up first), so it is given a minute.
  i=0; while [ $i -lt 120 ]; do
    case "$(curl -s -m 2 -o /dev/null -w "%{http_code}" "$hub/")" in 2??|3??) echo "$(date "+%F %T") up"; exit 0;; esac
    i=$((i+1)); python3 -c "import time;time.sleep(0.5)"
  done
  echo "$(date "+%F %T") failed: the hub does not answer at $hub"
' restart "$label" "$domain" "$plist" "$hub" >> "$log" 2>&1 < /dev/null &

# Wait for the detached run to say how it went (it keeps going if this caller is cut off).
i=0
while [ $i -lt 150 ]; do
  if grep -q -E " (up|failed)" "$log" 2>/dev/null; then cat "$log"; grep -q " up$" "$log"; exit $?; fi
  i=$((i+1)); python3 -c "import time;time.sleep(0.5)"
done
cat "$log"; echo "still waiting; see $log"; exit 1
