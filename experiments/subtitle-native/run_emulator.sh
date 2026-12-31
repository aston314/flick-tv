#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
OUT="$PWD/reports"
mkdir -p "$OUT"
PKG=tv.flick.subtitleprobe
APK=app/build/outputs/apk/debug/app-debug.apk
adb install --no-streaming "$APK"
trap 'adb uninstall "$PKG" || true' EXIT
adb shell getprop ro.build.version.sdk > "$OUT/sdk.txt"
adb shell getprop ro.product.cpu.abi > "$OUT/abi.txt"
# Each mode is a fresh process and never runs simultaneously with another audio output.
for backend in media3 mpv; do
  for mode in baseline probe lifecycle; do
    name="$backend-$mode"; echo "=== $name ==="
    adb shell am force-stop "$PKG"
    adb logcat -c
    timeout 165s adb shell am instrument -w -e backend "$backend" -e mode "$mode" "$PKG/.ProbeInstrumentation" > "$OUT/$name.instrument.txt" 2>&1 &
    pid=$!
    sleep 9
    adb shell dumpsys media.audio_flinger > "$OUT/$name.audio.txt" || true
    wait "$pid" || true
    tail -8 "$OUT/$name.instrument.txt"
    for f in report.json samples.tsv samples.txt seek.txt next.txt; do
        adb exec-out run-as "$PKG" cat "files/$name/$f" > "$OUT/$name.$f" 2>/dev/null || rm -f "$OUT/$name.$f"
    done
    adb logcat -d -s SubtitleProbe:E > "$OUT/$name.errors.txt" || true
    adb shell am force-stop "$PKG"
    sleep 2
  done
done
python3 analyze.py "$OUT" | tee "$OUT/summary.txt"
