# Same-language subtitle translation — 2026-12-01

Implemented in the shared WebView UI; subtitle rendering and MPV are unchanged.
The offline detector is franc-min 6.1.0, matching the user's supplied earlier
translator, with track metadata, script guards, bounded content samples, and
individual mixed-cue decisions around it. No automatic Chinese script
conversion or PGS translation is introduced.

## Automated checks

- `scripts/validate.sh`: Go tests, JS syntax, all 65 Node tests, formatting,
  and diff whitespace passed.
- `go test -race ./...`: passed.
- New cases exercise Chinese script/alias combinations, English ISO/region
  aliases, unknown tracks, sample thresholds, duplicate credits, Japanese
  kana/Han guards, metadata conflicts, mixed/bilingual cues, subtitle/target
  changes, rolling accumulation, cancellation, stale responses, native track
  language forwarding, and original-only fallback in both display modes.
- The three detector/controller scripts parse as ES5 with Acorn. A VM with
  `Symbol`, `Map`, `Set`, and `Array.prototype.includes` unavailable loaded
  the bundled detector and skipped traditional-to-simplified translation
  without network access. This is a compatibility check, not device evidence.

## Browser playback

An isolated local fixture preview served the Go-embedded UI and its actual
franc bundle. The HTML fixture player reached first frame. Test captions were
injected through the existing subtitle document/MPV event entry points; only
the translation request adapter was replaced with a recording stub to avoid
calling HY during the skip/switch scenarios.

- Selected **仅显示译文**, target simplified Chinese, on traditional Chinese
  SRT. Recorded zero translation requests, effective overlay mode `off`, one
  unchanged traditional caption, empty secondary layer, and the menu status
  `当前字幕已是中文，无需翻译`. The user's mode remained `translated`.
- Selected embedded English text, then injected its timed cue. Exactly one
  translation request was queued; the original remained visible.
- Switched to a `zho` embedded track and injected traditional Chinese text.
  The old English request was aborted, no extra request was queued, the
  original Chinese cue displayed once, and the same-language status returned.
- Browser console had no warnings/errors in these scenarios. Screenshot
  inspection confirmed the unchanged player palette and single original
  caption; no second subtitle line was fabricated.

No Android installation or remote control was performed: the user's pause on
117 device automation remains active. This record does not claim that the
new feature has been tested on the physical TV.
