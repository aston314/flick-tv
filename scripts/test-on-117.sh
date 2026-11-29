#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
DEVICE=${ANDROID_TV_DEVICE:-192.168.2.117:5555}
APK=${1:-}

if [ -z "$APK" ]; then
  echo "usage: $0 path/to/flick-tv-debug.apk" >&2
  exit 2
fi

adb connect "$DEVICE" >/dev/null
adb wait-for-device
adb uninstall tv.flick.local.debug >/dev/null 2>&1 || true
adb install "$APK"
adb shell am force-stop tv.flick.local.debug
adb shell monkey -p tv.flick.local.debug 1 >/dev/null

echo "Connected device:"
adb shell getprop ro.product.model
adb shell getprop ro.build.version.release

echo "Health/startup logs:"
adb logcat -d -t 250 -s FlickTV:I AndroidRuntime:E

echo "The next step is a manual remote-driven playback check using the legal"
echo "Sintel fixture/magnet. Capture first-frame, buffering and Back cleanup."
