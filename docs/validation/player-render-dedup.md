# Player rendering changes

Validated 2026-12-15. The player compares DOM properties, text, attributes and
classes before writing. Fractional style targets are remembered on their own DOM
node to avoid repeated writes caused by CSSOM rounding; recreated nodes start
fresh. Playback time, subtitles and ASS renderer clocks keep their existing
cadence. Hidden controls defer timeline painting until shown, when current
progress is painted immediately. No network, buffer or decoding policy changed.

Repeated identical native track, chapter and quality events no longer rebuild
menus. Snapshots reset on close/new playback. Failed subtitle track enrichment
remains retryable on the next native snapshot. Changing a speed label does not
replace its unchanged icon. Subtitle save feedback and volume controls also
avoid identical writes.

## Results

The isolated replay uses real player DOM and a MutationObserver. Native media
commands are stubbed; no media URL is requested and no history is saved. Counts
are DOM mutations, not rendered frames or a frame-rate claim.

| 120 callbacks | Chrome before | Chrome after | 117 before | 117 after |
| --- | ---: | ---: | ---: | ---: |
| Paused time snapshot | 1200 | 0 | 720 | 0 |
| Advancing time, 250 ms steps | 1200 | 180 | 750 | 180 |
| Identical audio-track event | 840 | 0 | 720 | 0 |
| Hidden controls | 1200 | 0 | not measured | not measured |
| Identical quality event | 600 | 0 | not measured | not measured |

117: SHIELD Android TV, Android 11, WebView 120.0.6099.230. Track callback median
was 4.6 ms before and below the timer resolution after; P95 was 5.5 ms before and
approximately 0.1 ms after. Menu input identity and focus survived identical track
events after the change. Six paused callbacks spaced at 250 ms over 1.5 seconds
produced 36 mutations before and zero after. Buffering/recovery/failure transitions
passed. A later probe after another app became foreground was discarded.

Chrome 159 additionally verified hidden-control suppression and immediate current
progress on reveal, plus identical quality events. These are isolated UI checks,
not installed-APK or decoder verification. No APK was built or installed. Android 6
hardware, actual playback jank and long-session frame-rate impact remain unmeasured.

403 UI tests, JavaScript syntax checks, four Python checks, `go test -race ./...`
and `git diff --check` passed. Regression coverage includes pause/play/buffering,
seek preview/cancel, cue boundaries, late translations, continued ASS timing,
source cleanup, new DOM nodes, quality/track changes and normalization retry.

Detailed replay data and test logs are in the workspace's
`flick-tv-validation/20261215-player-render/` directory.
