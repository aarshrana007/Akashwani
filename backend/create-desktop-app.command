#!/bin/bash
# Akashwani — put an "Akashwani" start/stop button on the Desktop. Run once (double-click). Re-run if you move this folder.
DIR="$(cd "$(dirname "$0")" && pwd)"
APP=~/Desktop/Akashwani.app
TMP=$(mktemp -d)
cat > "$TMP/app.applescript" <<SCRIPT
set dir to "$DIR"
set envPath to "export PATH=/opt/homebrew/bin:/usr/local/bin:\$PATH; cd " & quoted form of dir & "; "
set isRunning to (do shell script "pgrep -f 'node server.js' >/dev/null && echo yes || echo no") is "yes"
if isRunning then
  set b to button returned of (display dialog "Akashwani is running." buttons {"Cancel", "Stop", "Open app"} default button "Open app" cancel button "Cancel" with title "Akashwani" with icon note)
  if b is "Stop" then
    do shell script envPath & "bash stop.command >/dev/null 2>&1"
    display notification "Service stopped" with title "Akashwani"
  else
    open location "http://localhost:4000"
  end if
else
  set b to button returned of (display dialog "Akashwani is stopped." buttons {"Cancel", "Start"} default button "Start" cancel button "Cancel" with title "Akashwani" with icon note)
  if b is "Start" then
    display notification "Starting…" with title "Akashwani"
    do shell script envPath & "nohup bash start.command >/dev/null 2>&1 &"
  end if
end if
SCRIPT
rm -rf "$APP"
osacompile -o "$APP" "$TMP/app.applescript" || { echo "Could not build the app"; read -p "Press Enter"; exit 1; }
# use the Akashwani icon (largest image in the .ico)
if sips -s format png "$DIR/akashwani.ico" --out "$TMP/icon.png" >/dev/null 2>&1; then
  mkdir "$TMP/icon.iconset"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$TMP/icon.png" --out "$TMP/icon.iconset/icon_${s}x${s}.png" >/dev/null
    sips -z $((s*2)) $((s*2)) "$TMP/icon.png" --out "$TMP/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$TMP/icon.iconset" -o "$APP/Contents/Resources/applet.icns"
  rm -f "$APP/Contents/Resources/Assets.car"; /usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$APP/Contents/Info.plist" 2>/dev/null
fi
codesign --force -s - "$APP" 2>/dev/null; touch "$APP"
rm -rf "$TMP"
echo "Done: double-click Akashwani on your Desktop to start or stop the service."
