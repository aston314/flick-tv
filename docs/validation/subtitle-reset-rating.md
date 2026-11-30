# Subtitle default reset and poster scores — 2026-11-30

The subtitle-size setting has a **恢复默认字号（28）** button directly below its
range. It uses the same update path as the range, so the preference, input,
numeric label, preview, fill and visible subtitle size stay synchronized. The
button keeps focus after resetting; normal menu close persists the value.
The player's **正在观看** label and unused CSS were removed. Poster-rating text
increases from 12 to 16 logical pixels, with adjusted padding and line height.

Local Go/JS checks and the existing 47 Node tests passed. At 960×540 mobile
browser emulation, the rating computed as 16px and stayed inside its poster.
After setting size to 44, actual Down/Enter moved to and activated reset:
input/label/preference became 28, preview and overlay computed as 28px, and
focus stayed on `subtitle-size-reset`. Its y=247.79..279.29 bounds were inside
the menu's y=107.25..407.25 region. Menu close followed by settings GET returned
size 28. The player header contained no **正在观看** text.

[GitHub CI 46419542968](https://github.com/aston314/flick-tv/actions/runs/46419542968)
passed Go/UI, Rust upstream checks and Android arm64 packaging for
`266c2a7a0a0bc77d93ca1c84354d69686c329721`. The exact preview APK was installed
on 117 (SHIELD / Android 11 / WebView 120), after normal Back cleanup and a
backup/restore of preview user data around the per-run debug signature.
Installed base.apk matched the artifact SHA256:
`9363b984bef8ad48bb346ae996443c89f951b61d341d3e625d7e03e42df6bb58`.

On the device, a real poster rating computed as 16px and remained fully inside
the poster. The native H.264 fixture reached first-frame and its header had no
**正在观看** text. After setting size to 44, actual ADB Down/OK selected reset:
size/input/label became 28, preview/overlay became 28px, and focus stayed on
`subtitle-size-reset`. The complete reset button and preview were visible in
the scroller. Actual Back closed the menu, restored `player-subtitles`, and a
settings GET confirmed size 28; the following Back closed playback. The user's
original preferences were then restored and only acceptance history/poster
data was removed. Evidence is under `/tmp/flick-reset-rating-117-46419542968/`,
including `subtitle-reset.png` and a smaller viewing copy. These test-pattern
checks establish layout, native display and interaction, not torrent speed.
