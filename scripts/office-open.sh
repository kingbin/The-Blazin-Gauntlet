#!/usr/bin/env bash
# The Blazin Gauntlet: start the office if it isn't running, then open it in its own window.
# Used by the /office command in Claude Code. Safe to run again: it never starts
# a second server, and it only ever talks to 127.0.0.1.

set -o pipefail

PORT="${BLAZEDOT_PORT:-4600}"
URL="http://127.0.0.1:${PORT}/"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER="${APP_DIR}/server.mjs"
LOG="${HOME}/Library/Logs/Blaze-Dot.log"

up() { curl -sf -o /dev/null --max-time 2 "${URL}api/agents"; }

if up; then
  echo "The Blazin Gauntlet is already running on ${URL}"
else
  # Something else on the port? Say so instead of starting a second copy.
  holder="$(lsof -nP -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null | head -1)"
  if [ -n "$holder" ]; then
    echo "Port ${PORT} is in use by another program (pid ${holder}: $(ps -o comm= -p "$holder")). Set BLAZEDOT_PORT to use another port."
    exit 1
  fi
  NODE="$(command -v node)"
  [ -n "$NODE" ] || { echo "Node is not installed or not on PATH. The Blazin Gauntlet needs Node 20 or later."; exit 1; }
  mkdir -p "$(dirname "$LOG")"
  BLAZEDOT_PORT="$PORT" nohup "$NODE" "$SERVER" >> "$LOG" 2>&1 &
  for _ in $(seq 1 20); do
    up && break
    sleep 0.25
  done
  if ! up; then
    echo "The Blazin Gauntlet did not start. Last lines of ${LOG}:"
    tail -n 15 "$LOG"
    exit 1
  fi
  echo "Started The Blazin Gauntlet on ${URL} (log: ${LOG})"
fi

# Open it as a standalone window when Chrome is available, else in the default browser.
if [ "${BLAZEDOT_NO_OPEN:-}" = "1" ]; then
  exit 0
elif [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$URL" --window-size=1400,950
  echo "Opened the office in its own Chrome window."
else
  open "$URL"
  echo "Opened the office in your default browser."
fi
