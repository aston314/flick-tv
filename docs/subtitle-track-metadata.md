# Shared subtitle language and track metadata

`core/internal/subtitlemeta` normalizes language identity and builds labels for
every player adapter. Cached Matroska, native PGS/non-torrent tracks and online
search results use the shared formatter. Provider download codes stay separate.

## Identity

- Prefer nonempty valid `LanguageBCP47` (`0x22B59D`), then legacy `Language`
  (`0x22B59C`). Separate fields ensure element order cannot change precedence.
  Valid explicit `und` stays unknown; invalid BCP 47 can recover via legacy data.
- Convert all 20 bibliographic ISO 639-2 aliases to canonical BCP 47, plus
  `scr/scc`, `chs/cht`, `zht`, `tc`, `big5`, `gb` and `jp`. Normalize underscores
  and case. Valid `sc` (Sardinian) and `kr` (Kanuri) are not Chinese/Korean aliases.
- Generic Chinese or unknown language can use CHS/CHT, simplified/traditional or
  Chinese title markers to infer a script. Conflicting CHS+CHT means generic
  Chinese. Explicit script/region wins over conflicting title hints.
- Translation receives canonical language identity. Locale/sorting never change
  track IDs, timestamps or translation document IDs. Existing Chinese
  simplified/traditional same-language skip remains intact.

Read `FlagDefault` (`0x88`, specified default true), `FlagForced` (`0x55AA`) and
`FlagHearingImpaired` (`0x55AB`). SDH/CC/hearing-impaired and forced title markers
supplement metadata. Native adapters pass corresponding flags through Go.

## Structured contract

Existing embedded `id/language/title/codec/supported/reason/private` fields are
retained. `language` is canonical BCP 47; `codec` remains the parser's original
format. Additive metadata fields distinguish identity and display:

```json
{
  "track_id": 7,
  "lang_bcp47": "fr",
  "lang_name": "法语",
  "lang_native": "français",
  "lang_english": "French",
  "lang_raw": "fre",
  "display_title": "",
  "codec_name": "SRT",
  "is_default": false,
  "is_forced": false,
  "is_sdh": true,
  "display_label": "法语 [SDH] [SRT]",
  "label_locale": "zh-Hans",
  "duplicate_index": 0,
  "sort_priority": 4
}
```

Preserve the raw authored title. `display_title` removes redundant localized,
native, English or code-only language names, and represented attribute markers.
Conflicting authored language titles stay visible. Tracks whose language is
`und` show their authored display title, then the original language code, and
finally a localized track number; the UI does not replace source metadata with
“Unknown language”. Short display codec names include
SRT/ASS/SSA/PGS/VobSub/WebVTT/mov_text.

Order: simplified Chinese, traditional Chinese, English, default tracks, others;
ties use original track ID. Generic Chinese does not imply simplified merely
from likely script. Exact duplicate labels receive stable #1/#2 before tags.

## Locale and player adapters

- `GET /api/subtitles/embedded?...&locale=ja` localizes Matroska tracks without
  resetting their parser/cues or translation identity.
- `POST /api/subtitles/tracks` accepts `{ "locale": "en", "tracks": [...] }`
  with native `id/language/language_bcp47/title/codec/image/default/forced/
  hearingImpaired/selected`; returns the same IDs/adapter flags plus metadata.
  This endpoint performs no network fetch or player command.
- `POST /api/subtitles/search` accepts `locale` and adds a result `track` object.
  File IDs, relevance order and provider download language codes are retained.

The Go default locale is Chinese, matching the existing app. Concrete CLDR
dictionaries cover simplified/traditional Chinese, English, Japanese, Korean,
French, German, Spanish, Portuguese and Russian; other server locales fall back
to English. Native language names use compact `display.Self`. The generic
`display.Tags(locale)` factory is not linked deliberately.

`ui/track-labels.js` uses `Intl.DisplayNames` where available, otherwise the Go
response. It reconstructs titles/tags/numbers using the current UI locale.
Invalid Intl values are caught; its namer cache is bounded to four locales.
It uses ES5 syntax and needs no Map/Set/Promise/Array.includes.

The player takes optional `options.locale` (function/value), then `<html lang>`.
Locale changes preserve selected track IDs and translation, and restore the
focused action when refreshing an open menu. Native PGS rendering/selection
stays native and is excluded from text translation. This prepares subtitle
presentation for multilingual UI; other pages keep their existing copy.

## Dependency and validation

Pin `golang.org/x/text v0.28.0` for Go 1.23 compatibility. Its BSD license is
bundled as `ui/assets/x-text-LICENSE.txt`. CLDR tables have a measurable cost:
same-host stripped core builds grew from 33,106,034 to 35,628,658 bytes
(2.406 MiB), including new UI/code. These macOS binaries do not measure APK size.

Tests cover aliases, explicit metadata priority, title hints, valid sc/kr,
unknown language, flags, deduplication, sorting/stable numbering, native/PGS
identity, online result labels, locale changes without parser reset, stale
callbacks and legacy WebView fallback. Go race checks and 83 Node tests pass.

Browser checks used the real Go endpoint and production subtitle menu. Chinese,
English, Japanese and traditional Chinese names rendered with unchanged IDs
`[8,9,2,5,7]`, retaining focus on `embedded-subtitle-7`. Disabling
`Intl.DisplayNames` still rendered Japanese names from Go. Chinese examples:
`简体中文 [ASS]`, `繁体中文 [ASS]`, `英语 #1 [SRT]`, `英语 #2 [SRT]`,
`法语 [强制] [PGS]`.

No Android APK or 117 device validation has been completed for this change yet.

References: [Matroska elements](https://www.matroska.org/technical/elements.html),
[Go display package](https://pkg.go.dev/golang.org/x/text/language/display),
[pinned display source](https://cs.opensource.google/go/x/text/+/v0.28.0:language/display/display.go),
[MPV track metadata](https://mpv.io/manual/master/#property-list).
