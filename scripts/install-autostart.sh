#!/bin/sh
# Start The Blazin Gauntlet at login and keep it running, as a per-user LaunchAgent.
# Undo with scripts/uninstall-autostart.sh (or npm run autostart:off).
set -eu

LABEL=com.blazedot.office
REPO=$(cd "$(dirname "$0")/.." && pwd -P)
SERVER="$REPO/server.mjs"
TEMPLATE="$REPO/scripts/launchd.plist.template"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/Blaze-Dot.log"

if [ "$(uname)" != Darwin ]; then
  echo "LaunchAgents are macOS only." >&2
  exit 1
fi
NODE=$(command -v node || true)
if [ -z "$NODE" ]; then
  echo "Could not find node on PATH. Install Node 20 or later first." >&2
  exit 1
fi
NODE=$(cd "$(dirname "$NODE")" && pwd -P)/$(basename "$NODE")
[ -f "$SERVER" ] || { echo "Missing $SERVER" >&2; exit 1; }

# tmux, ps and osascript must be findable for "Open terminal"; launchd starts with a bare PATH.
TMUX_DIR=$(dirname "$(command -v tmux || echo /usr/bin/tmux)")
RUN_PATH="$(dirname "$NODE"):$TMUX_DIR:/usr/bin:/bin:/usr/sbin:/sbin"

# Escape for sed replacement and for XML.
esc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/[\\|&]/\\&/g'; }

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
sed -e "s|@LABEL@|$(esc "$LABEL")|g" \
    -e "s|@NODE@|$(esc "$NODE")|g" \
    -e "s|@SERVER@|$(esc "$SERVER")|g" \
    -e "s|@REPO@|$(esc "$REPO")|g" \
    -e "s|@LOG@|$(esc "$LOG")|g" \
    -e "s|@PATH@|$(esc "$RUN_PATH")|g" \
    "$TEMPLATE" > "$PLIST"
plutil -lint "$PLIST" >/dev/null
echo "Wrote $PLIST"
echo "  node:   $NODE"
echo "  server: $SERVER"
echo "  log:    $LOG"

# Replace a running copy, if any, then load the new one.
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Loaded $LABEL. The Blazin Gauntlet starts at login and restarts if it stops."
echo "Open http://127.0.0.1:4600"
