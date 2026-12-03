#!/bin/sh
# Stop The Blazin Gauntlet from starting at login and remove its LaunchAgent.
set -eu

LABEL=com.blazedot.office
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

if launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null; then
  echo "Stopped $LABEL."
else
  echo "$LABEL was not loaded."
fi
if [ -f "$PLIST" ]; then
  rm "$PLIST"
  echo "Removed $PLIST"
else
  echo "No $PLIST to remove."
fi
echo "The log at $HOME/Library/Logs/Blaze-Dot.log is left in place."
