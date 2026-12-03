# Subtitle track language hints

Matroska language/title fields remain authoritative. When a text subtitle track
is explicitly `und` and has no useful title, Flick may infer a display hint from
the subtitle cues the passive extractor has already read.

## Evidence and limits

- The extractor visits cues from every supported text track while parsing
  verified, already-cached Matroska Clusters. There is no second media Reader,
  no subtitle-only torrent request, and no request to `/stream`.
- Each track retains at most eight unique, cleaned lines of at most 160 Unicode
  characters. An unresolved or generic `zh` probe uses a rolling window and
  retries after three new lines, so weak opening credits do not permanently
  stop detection. Language detection requires at least 120 letters. Latin,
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

## Simplified and traditional Chinese

Chinese script hints use generated, sorted rune arrays derived from pinned
OpenCC character dictionaries. The generator excludes every alternative output,
self-mappings in either direction, conflicting hints, and candidates without
support in the reverse dictionary. The original source data, SHA-256 checksums,
revision and Apache-2.0 license are in `scripts/opencc/`; generation and normal
verification work offline. No encoding tables or OpenCC runtime are linked.
The pinned data produces 3,797 simplified and 3,108 traditional hints: 27,620
bytes of rune-array payload before compiler/linker overhead. This is not an APK
size measurement. The original license and a derivative-work notice are also
included in `ui/assets/`.

For a sample with at least 80% Han letters and no kana, script detection needs
at least three **distinct** hint characters, distributed across at least two
cue lines, and at least an 85% majority of those distinct hints. A repeated
character counts once. Weak or mixed hints display generic Chinese (`zh`) and
keep collecting later dialogue. Shared characters alone remain unlabelled.
ASS/HTML markup and URLs are stripped before evidence collection; Cantonese
vocabulary alone does not vote for traditional Chinese.

Japanese requires substantial kana distributed over at least two lines; a
single quoted kana neither establishes Japanese nor enters the Chinese branch.
Explicit container language/title fields still take precedence.

## Persistence and lifecycle

Detected evidence and the bounded preview are stored per torrent hash, file
index, track UID (falling back to track number), and codec. Existing `und`
metadata can therefore display its prior hint immediately after reopening the
same file. A changed torrent session cannot reuse the active parser or cue
references. Language documents are written atomically in the app state
directory, kept for at most 30 days, and pruned to 256 documents / 4 MiB.
Language cache version 2 discards decisions from the former hand-written script
table. A restored generic Chinese hint can still refine to simplified or
traditional Chinese from later cached dialogue.

No long-running worker is introduced: scanning still occurs only during the
existing passive subtitle poll, and its cue/parser state is released on playback
release. The small language hint file remains for later playback.

## Verification

Go tests cover 36 independent unknown tracks, content-vs-container precedence,
weak and mixed samples, bounded memory, cache-only Tags inspection, persistence,
extractor identity, script ambiguity/coverage, repeated characters, evidence
across cue lines, noisy markup, and refinement after the first eight lines.
Python checks verify pinned dictionary hashes and reproducible generation.
UI tests cover language labels, previews, duplicate
numbering, and focus/scroll retention when metadata changes the track list.
These checks do not claim on-device validation. Build and install an APK through
GitHub Actions only when explicitly requested.
