#!/bin/sh
# Package the Rust device binary as the native authorization guide on macOS.
set -eu
umask 077
device=${1:?provide the compiled macOS arm64 cu-device}
output=${2:?provide a new absolute output directory}
case "$output" in
    /*) ;;
    *) exit 2 ;;
esac
/usr/bin/lipo -verify_arch arm64 "$device"
version=$("$device" --version)
case "$version" in
    *[!0-9.]*|'') exit 2 ;;
esac
mkdir "$output"
app="$output/PI Coffee Setup.app"
mkdir -p "$app/Contents/MacOS"
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cp "$script_dir/../r13/mac-guide/Info.plist" "$app/Contents/Info.plist"
/usr/bin/plutil -replace CFBundleShortVersionString -string "$version" "$app/Contents/Info.plist"
/usr/bin/plutil -replace CFBundleVersion -string "$version" "$app/Contents/Info.plist"
/usr/bin/install -m 0755 "$device" "$app/Contents/MacOS/CoffeeSetup"
/usr/bin/codesign --force --sign - --timestamp=none "$app"
/usr/bin/codesign --verify --strict --deep "$app"
