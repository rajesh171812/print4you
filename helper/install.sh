#!/bin/bash
# Print4you Mac helper — installer
#
# Install or update:  curl -fsSL https://raw.githubusercontent.com/rajesh171812/print4you/main/helper/install.sh | bash
# Remove:             curl -fsSL https://raw.githubusercontent.com/rajesh171812/print4you/main/helper/install.sh | bash -s uninstall
#
# What it does: copies the helper to ~/Library/Application Support/Print4you, signs in with the
# station account (the sign-in is kept in your Keychain), picks your printer, prints a test page
# and makes the helper start by itself whenever you log in to the Mac.

set -euo pipefail

RAW="${P4Y_RAW:-https://raw.githubusercontent.com/rajesh171812/print4you/main/helper}"
DIR="$HOME/Library/Application Support/Print4you"
HELPER="$DIR/print4you-helper.js"
LABEL="com.print4you.helper"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$DIR/helper.log"

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
say() { printf '%s\n' "$*"; }
ask() { local prompt="$1" var; read -r -p "$prompt" var </dev/tty; printf '%s' "$var"; }
h() { /usr/bin/osascript -l JavaScript "$HELPER" "$@"; }

stop_helper() { launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true; }

if [ "$(uname)" != "Darwin" ]; then say "This installer is for a Mac."; exit 1; fi

if [ "${1:-}" = "uninstall" ]; then
  stop_helper
  rm -f "$PLIST"
  /usr/bin/security delete-generic-password -a print4you -s "Print4you helper" >/dev/null 2>&1 || true
  rm -rf "$DIR"
  bold "Print4you helper removed. The station will show Closed within 2 minutes."
  exit 0
fi

bold "Print4you · Mac helper setup"
say ""

# 1. Copy the helper
mkdir -p "$DIR" "$HOME/Library/LaunchAgents"
chmod 700 "$DIR"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
if [ -n "$HERE" ] && [ -f "$HERE/print4you-helper.js" ]; then
  cp "$HERE/print4you-helper.js" "$HELPER"
else
  curl -fsSL "$RAW/print4you-helper.js" -o "$HELPER"
fi
stop_helper

# 2. Backend address
CURRENT="$(/usr/bin/plutil -extract api raw -o - "$DIR/config.json" 2>/dev/null || true)"
while true; do
  if [ -n "$CURRENT" ]; then
    API="$(ask "Backend address [press Enter to keep the current one]: ")"
    API="${API:-$CURRENT}"
  else
    say "Paste the Web app URL from your Google Sheet's Apps Script (Deploy → it ends in /exec)."
    API="$(ask "Backend address: ")"
  fi
  API="$(printf '%s' "$API" | tr -d '[:space:]')"
  case "$API" in
    https://script.google.com/*/exec|http://localhost:*) break ;;
    *) say "That doesn't look right. It should start with https://script.google.com/ and end with /exec." ;;
  esac
done
h set api "$API" >/dev/null

# 3. Sign in with the station account
say ""
while true; do
  USERNAME="$(ask "Station username [station]: ")"
  USERNAME="${USERNAME:-station}"
  read -r -s -p "Station password: " PASSWORD </dev/tty; echo
  OUT="$(P4Y_PASSWORD="$PASSWORD" h login "$USERNAME")"
  unset PASSWORD
  say "$OUT"
  case "$OUT" in ERROR*) say "Let's try again." ;; *) break ;; esac
done

# 4. Choose the printer
say ""
LIST="$(h printers)"
say "$LIST"
case "$LIST" in No\ printers*) exit 1 ;; esac
GUESS="$(printf '%s\n' "$LIST" | grep -i -m1 -E 'epson|2988' | sed -E 's/^([0-9]+)\).*/\1/' || true)"
COUNT="$(printf '%s\n' "$LIST" | grep -c -E '^[0-9]+\)')"
while true; do
  N="$(ask "Which printer? Type its number${GUESS:+ [$GUESS]}: ")"
  N="${N:-$GUESS}"
  if [[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -ge 1 ] && [ "$N" -le "$COUNT" ]; then break; fi
  say "Please type a number from the list."
done
PRINTER="$(printf '%s\n' "$LIST" | grep -E "^$N\)" | sed -E 's/^[0-9]+\) ([^ ]+).*/\1/')"
h set printer "$PRINTER" >/dev/null
say "Using $PRINTER."

# 5. Test page
say ""
T="$(ask "Print a test page now? [Y/n]: ")"
case "$T" in n|N|no|No) ;; *) h test-page ;; esac

# 6. Start now and at every login
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/osascript</string>
    <string>-l</string>
    <string>JavaScript</string>
    <string>$HELPER</string>
    <string>run</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
launchctl bootstrap "gui/$(id -u)" "$PLIST"

sleep 3
say ""
h status
say ""
bold "Done. The helper is running and will start by itself when you log in."
say "Keep this Mac on, plugged in and awake while the station is open."
say "Activity log: $LOG"
