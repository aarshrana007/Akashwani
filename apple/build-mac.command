#!/bin/bash
# Build Akashwani.app for this Mac without Xcode (uses the Command Line Tools) and install it in /Applications.
# Double-click, or: apple/build-mac.command [--no-install]
set -e
cd "$(dirname "$0")"
command -v swiftc >/dev/null || { echo "Install the Command Line Tools first: xcode-select --install"; read -p "Press Enter"; exit 1; }
VERSION=1.0; BUILD=$(git rev-list --count HEAD 2>/dev/null || echo 1); ID=com.kapilghaloth.akashwani
APP=build/Akashwani.app
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" -o "$APP/Contents/MacOS/Akashwani" Shared/*.swift macOS/*.swift
sed -e "s/\$(EXECUTABLE_NAME)/Akashwani/; s/\$(PRODUCT_BUNDLE_IDENTIFIER)/$ID/; s/\$(MARKETING_VERSION)/$VERSION/; s/\$(CURRENT_PROJECT_VERSION)/$BUILD/; s/\$(MACOSX_DEPLOYMENT_TARGET)/14.0/" macOS/Info.plist > "$APP/Contents/Info.plist"
cp macOS/AppIcon.icns "$APP/Contents/Resources/"
codesign --force --sign - --entitlements macOS/Akashwani.entitlements "$APP"
echo "Built $(pwd)/$APP"
if [ "$1" != "--no-install" ]; then
  pkill -x Akashwani 2>/dev/null || true
  rm -rf /Applications/Akashwani.app && cp -R "$APP" /Applications/ && echo "Installed /Applications/Akashwani.app"
fi
