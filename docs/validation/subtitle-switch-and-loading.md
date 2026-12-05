# Subtitle switching and operation feedback

Date: 2026-12-05. Changes after preview.38; not installed to 117.

## Playback interruption investigation

The Android mpv `subtitle` command runs on the UI thread. After setting `sid`
and clearing the old cue it called `publishMetadata()`, which synchronously
reads about ten libmpv properties per subtitle/audio track, then every chapter
title/time, and republishes tracks, chapters and video size. The WebView then
normalizes the whole subtitle list through Go again. A 36-subtitle file therefore
causes hundreds of avoidable synchronous native calls on each selection.

Selection now leaves the inventory alone. The shared player already updates
the selected row and clears the old cue when switching. File load and actual
track/chapter count changes still publish metadata. No pause, seek, source
replacement or extra TorrServer reader was added.

Reselecting an already active native/cache subtitle (including subtitle-off)
no longer clears the overlay, resets the translator or sends another native
selection. A manual confirmation still suppresses later automatic language
changes. Cache-track reselection preserves the fallback token and existing
translation requests; changing tracks still clears old content and rejects
stale fallback callbacks. Reselecting a hidden track reveals it again without
restarting its subtitle/translation pipeline.

These are confirmed unnecessary operations, not a measured explanation of
every visible video freeze. Read-only inspection found 117 asleep with its
display off, so no switch was reproduced or native frame-time comparison taken.
The installed APK remains preview.38 / versionCode 40. Native `sid` switching
and ASS renderer startup can still have their own cost and need device evidence.

## Loading feedback

`FlickLoading` supplies the same cyan/violet animated ring for small operations.
Subtitle search/download, pending track/quality metadata, settings save,
library/torrent deletion, torrent playback preparation and website-preference
save have explicit feedback. Existing catalog/provider rings use the same
colours and rotation. Player buffering increases from 42 to 64 logical pixels
with a 5-pixel stroke; player control-bar dimensions are unchanged.

Search and download cancellation abort their request, clear busy attributes
and remove the ring. New searches reject previous replies. Failure removes
the ring and retains retry; downloads preserve focus and suppress duplicate
requests. Torrent preparation remains busy through its library refresh, with
failure restoring the retry button and hiding the page spinner.

## Verification

- `scripts/validate.sh`: Go tests, all **255** frontend tests, JS syntax,
  three Python tests and whitespace checks pass.
- Controller tests cover same-track/off reselection, genuine switching,
  retained in-flight translations and rejection of stale callbacks, plus
  subtitle-search/download failure, cancellation and superseded replies.
- Browser controlled DOM at 960×540 (mobile), 1280×720 and 1920×1080:
  64-pixel player ring, 18-pixel inline ring and
  unchanged 54×54 player control button; search success, download failure,
  retry, cancellation, ignored late result and retained download focus pass.
- Browser website picker: save ring stays on the pending website while the
  current selected mark remains visible; failure/success clear it and closing
  cancels the request.
- Browser with 36 controlled tracks: 100 reselects produce zero overlay clears;
  a real switch clears once and selects exactly one row. This is functional
  browser evidence, not Android playback/performance evidence.

Local probe sources/results are in sibling `flick-tv-validation/`.

Implementation `e9f2a5a` passed
[GitHub CI 47473750745](https://github.com/aston314/flick-tv/actions/runs/47473750745):
Go/WebView including race checks, pinned TorrServer/seeded Range/eviction
contracts, Java compilation and Android APK build/content/identity checks.
The APK was built only in GitHub CI. This branch build published no release
and installed nothing to 117.
