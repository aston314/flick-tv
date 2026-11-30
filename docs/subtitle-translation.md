# Subtitle translation

The Go HY adapter follows [magpie-hy-translate](https://github.com/cdredfox/magpie-hy-translate/tree/29b4438b19321e9b71266e109171cdfb8321b56f),
commit `29b4438b19321e9b71266e109171cdfb8321b56f` (MIT). The bundled
`ui/assets/hy-translate-LICENSE.txt` preserves attribution. Magpie and its chat
API emulation are not runtime dependencies. Translation uses Tencent's hosted
service, not an on-device model, and needs an internet connection.

The adapter uses the verified traditional Chinese code `zh-TW`. The pinned
plugin documents `zh-TR`, but live HY requests rejected that code with HTTP 400;
legacy `zh-TR` input is normalized to `zh-TW`. All eight displayed target codes
were accepted by the actual service during validation.

Select a downloaded or embedded text subtitle, then open the separate
**字幕翻译** icon in the player controls, beside subtitle selection/download.
Translation defaults to off. Choose bilingual or translated-only display and a
target language from the list; no API key or text input is needed. The panel
explains that enabled translation sends subtitle text to HY. When a translation
is pending, original subtitles remain visible, including in translated-only
mode. Disabling translation restores originals. PGS/image subtitles remain
selectable and rendered by MPV, without translation or OCR.

The translation panel also lets the user choose **原文在上 · 译文在下** or
**译文在上 · 原文在下**. The `subtitleOrder` preference persists across videos
and core restarts. Text subtitles keep separate original/translation layers;
CSS changes only their visual order. ASS originals keep their canvas styling:
the original and DOM translation reserve space on the appropriate sides when
the order changes. Translated-only and pending-original fallback stay at the
normal caption position without an unused bilingual gap.

`ui/translation.js` schedules up to eight cues per request and normally at most
1,200 UTF-16 units, within a 60-second playback window. A single longer cue can
use up to 2,200 units. The Go endpoint enforces 12 cues and 2,400 Unicode code
points as hard request limits. IDs and plain text are sent; timestamps stay
local. Wire markers `[cue_1]` etc. are mapped back only when every ID appears
once, in order, with nonempty text. A mapping failure can split the batch twice,
at most seven requests total; HTTP/auth/rate/content errors cannot fan out.

There is one active request per player and one upstream request per core.
Seek cancels irrelevant batches and prioritizes the new window. Subtitle/target
changes and player close abort and invalidate pending responses. Failures use
bounded backoff and pause after three failures; the menu offers retry. HTTP 429
and Retry-After are propagated, with a shared service cooldown.

The core performs `/api/login/anon` with a persistent private random UUID,
holds tokens only in memory, refreshes before a declared expiry, and reauthorizes
once on 401/403 using the same UUID. Neither tokens nor upstream error bodies
are returned to WebView. SSE must end with stop/DONE; partial and filtered
answers cannot enter the cache. Successful batches are reused from
`subtitles/translation-cache`, bounded by 256 files / 8 MiB / 30 days. Cache
keys include the document, languages, IDs and original texts. This cache is
separate from torrent pieces and subtitle-download storage.

For embedded text, Java reads `sub-lines` as JSON through the existing pinned
MPV JNI string getter on demand (at most once every two seconds when translation
is enabled). Only already demuxed cues from 15 seconds behind through 90 seconds
ahead are exported, at most 256 entries; payload parsing is capped at 2 MiB.
`sub-start`/`sub-end` provide a live timed-cue fallback. The WebView keeps at most
3,000 rolling cues nearest playback. MPV does not guarantee a full 60-second
subtitle lookahead: sparse interleaving, seeks or older engines can leave only
the current cue available, so its translation may arrive late. No whole-MKV
extraction, full-file download, OCR or additional media disk cache is started.

Original ASS styling remains in WebView/libass. Timed translations use the DOM
overlay and the same subtitle delay; bilingual layout reserves space below
ASS. All translated text uses textContent. The native player continues to own
video/audio, with the existing bitmap-subtitle exception.
