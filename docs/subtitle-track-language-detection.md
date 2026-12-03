# Subtitle track language hints

Matroska language/title fields remain authoritative. When a text subtitle track
is explicitly `und` and has no useful title, Flick may infer a display hint from
the subtitle cues the passive extractor has already read.

## Evidence and limits

- The extractor visits cues from every supported text track while parsing
  verified, already-cached Matroska Clusters. There is no second media Reader,
  no subtitle-only torrent request, and no request to `/stream`.
- Each track retains at most eight unique, cleaned lines of at most 160 Unicode
  characters. Language detection requires at least 120 letters. Latin,
  Cyrillic, Arabic, Hebrew and Devanagari use `whatlanggo` only when confidence
  is at least 0.9 and both sample halves agree. Other scripts stay unlabelled
  unless conservative CJK rules identify Chinese script, Japanese kana, or
  Hangul. Shared Han characters alone do not identify a language.
- This is a UI hint, not a correction to Matroska or mpv metadata. The raw
  language field remains `und`; inferred rows say “识别” and show up to 25
  characters of sample text. Ambiguous and short samples remain “未标明” with
  the track ID and any available preview.
- Two repeated sound-description markers may add “疑似 SDH”. This does not
  modify the container's SDH flag and does not affect track selection.
- PGS/image subtitles are not sampled or OCR'd; they remain selectable and
  rendered by the native image-subtitle path.

Matroska Tags are consulted only when SeekHead points to a bounded Tags element
that is already fully inside the verified cache ranges. ASS Script Info may
provide an explicit title; font names are never treated as language metadata.
Neither path searches the uncached tail of a file.

## Persistence and lifecycle

Detected evidence and the bounded preview are stored per torrent hash, file
index, track UID (falling back to track number), and codec. Existing `und`
metadata can therefore display its prior hint immediately after reopening the
same file. A changed torrent session cannot reuse the active parser or cue
references. Language documents are written atomically in the app state
directory, kept for at most 30 days, and pruned to 256 documents / 4 MiB.

No long-running worker is introduced: scanning still occurs only during the
existing passive subtitle poll, and its cue/parser state is released on playback
release. The small language hint file remains for later playback.

## Verification

Go tests cover 36 independent unknown tracks, content-vs-container precedence,
weak and mixed samples, bounded memory, cache-only Tags inspection, persistence,
and extractor identity. UI tests cover language labels, previews, duplicate
numbering, and focus/scroll retention when metadata changes the track list.
These checks do not claim on-device validation. Build and install an APK through
GitHub Actions only when explicitly requested.
