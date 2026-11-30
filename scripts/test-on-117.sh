#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
DEVICE=${ANDROID_TV_DEVICE:-192.168.2.117:5555}
PACKAGE=${FLICK_TV_TEST_PACKAGE:-tv.flick.local.debug}
APK=${1:-}

if [ -z "$APK" ]; then
  echo "usage: $0 path/to/flick-tv-debug.apk" >&2
  exit 2
fi

adb connect "$DEVICE" >/dev/null
adb -s "$DEVICE" wait-for-device
adb -s "$DEVICE" install -r "$APK"
adb -s "$DEVICE" shell am force-stop "$PACKAGE"
adb -s "$DEVICE" shell monkey -p "$PACKAGE" 1 >/dev/null

echo "Connected device:"
adb -s "$DEVICE" shell getprop ro.product.model
adb -s "$DEVICE" shell getprop ro.build.version.release

echo "Health/startup logs:"
adb -s "$DEVICE" logcat -d -t 250 -s FlickTV:I AndroidRuntime:E

echo "The next step is a manual remote-driven playback check using the legal"
echo "Sintel fixture/magnet. Capture first-frame, buffering and Back cleanup."
