# Optional native subtitle gap filling — 2026-12-01

There is one bounded original-cue timeline. Independent Go cache extraction is
preferred; the player's same-track, already decoded text fills missing spans.
Translation consumes that timeline and cannot gate original display. All text
still renders in WebView. No new media Reader, seek/extraction process, media
download, or MPV subtitle-rendering mode is introduced. PGS retains its existing
native image display and is not translated.

The Android adapter reports MPV's `track-list/N/src-id`, the container's track
number, separately from its `sid` used to select decoding. This avoids confusing
Matroska track 3 with MPV subtitle 3. Metadata localization retains that identity.
When the adapter lacks it, only a unique language/title/codec/flags match is used;
ambiguous English tracks are not guessed. Unmatched native text tracks remain
selectable even if Go's container/header extraction is unavailable.

The selected native text decoder remains active with `sub-visibility=no`.
Current text/time callbacks and a two-second bounded `sub-lines` poll merge
same-track originals even with translation off. Native replies carry a selection
token, and only finite nearby timestamped cues enter the timeline. Old selection,
seek, off, external-subtitle and playback callbacks cannot refill it. Go cues
replace fully covered fallback cues; partially covered originals remain available
outside Go's intervals and never duplicate its current caption. The same 3,000-cue
bound and successful-cue journal continue to apply.

ASS shows plain original text while its renderer initializes, and in gaps that
have native plain text but no authored ASS event. Once an authored event is ready,
the WebView ASS canvas owns that original; initializing it preserves translations.

The native gap-source marker survives successful-cue persistence and restore,
so a cached native cue keeps the same lower display priority after app restart.
It is metadata, not an additional journal identity or provider input.

## Native-to-cache subtitle handoff — 2026-12-03

When MPV reports track metadata before TorrServer returns verified text-track
metadata, the UI may initially select the MPV track. The two adapters use
different IDs (`sid` versus Matroska track number); comparing those IDs as a
language tie-break previously prevented an equivalent cached track from taking
over. It also left the merged cache row without a checkmark.

The selection policy now compares language/image/forced/default preference
without cross-adapter IDs, maps equivalent MPV and container tracks by source
ID (or the existing unique metadata fallback), then hands text tracks to the
TorrServer cache path. The merged row reflects the native selection during
discovery and the cache selection afterward. Manual track choices remain
locked to that same underlying track while its acquisition path changes.
Before handoff, already visible MPV cues are retained temporarily as bounded
gap fillers; cached cues take precedence when they arrive. Translation remains
on the stable torrent/file/container-track identity and reuses matching in-flight
or saved results instead of starting a second cue-by-cue native translation
stream. MPV continues to supply only missing spans.

Regression tests cover differing adapter IDs, equal preference with a larger
container ID, metadata that is still `und`, checkmark continuity, automatic and
manual selection, preservation of already translated cues, translation batching
from cached cues, repeated metadata callbacks, and fallback gaps. The 117 device
was inspected read-only: during that session a manually selected cached track
showed 456 cached primary cues and zero MPV fallback cues. This live snapshot
confirmed the expected cached-first state but did not reproduce the original
automatic-selection race on-device or install a new build.

Local validation after the handoff fix: `scripts/validate.sh` (134 frontend
tests) and `go test -race ./...` passed.

Local verification: 98 frontend tests, Go race checks, packaging checks and the
TV application contract passed. Regression cases cover translation off/pending/
failure, native-buffer supplementation, rounded timestamp replacement, partial
overlap tails, track mismatch, stale selections/seeks, and ASS readiness. Browser
preview used the real player/controller/DOM over the normal HTML fixture video,
with simulated native callbacks and an offline translation response: original
text stayed visible while the request was pending and after failure; a matching
Go cue replaced the supplement with one caption. This is adapter simulation,
not physical Android fallback evidence. Device 117 was playing during this work
and was not interrupted or updated.

[GitHub Actions 46568006452](https://github.com/aston314/flick-tv/actions/runs/46568006452)
passed all three jobs for final implementation commit
`29188f1ca221ad4b4c8e80f9b70f972850970b64`: Go/WebView checks, seeded TorrServer
contracts, and Android resource/Java/native compilation, APK assembly and identity
checks. This manual build verification created no new release tag or installed
update. It also includes the earlier unified icon/startup-spacing changes.

Property contracts: [MPV property list](https://mpv.io/manual/master/#property-list).
The `sub-lines` capability is optional; timed live cues still provide originals
when the installed player does not expose it. If neither acquisition path has
received the subtitle bytes, this change cannot invent the missing dialogue.

The later [cache-first translation update](subtitle-cache-translation-priority.md)
adds bounded request priority as well as display priority, and reserves passive
cue retention for the selected track while maintaining language probes for the
other tracks.
