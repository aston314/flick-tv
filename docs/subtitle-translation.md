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

Same-language text stays original without calling the translation API.
Simplified/traditional Chinese tags (`zh`, `zh-TW`, `zh-Hant`, `cmn`, `chi`,
`zho`, `zht`) share one Chinese family: this is a skip, not script conversion.
Case, region suffixes, and common ISO-639-3 aliases also normalize for the
other languages. Cantonese (`yue`) does not imply traditional Chinese.

`ui/subtitle-language.js` combines downloaded/MPV track language with the
bundled offline `franc-min` 6.1.0 detector from the earlier user implementation.
Natural-order sampling examines at most 48 unique candidates and accepts up
to 24 meaningful non-credit samples. A document inference requires three
agreeing samples, at least 70% rounded up, and 48 text characters; very short
or uncertain text keeps translating. If individual lines are too short,
three independent groups of three distinct lines must agree at the same
70% threshold and 48-character minimum before inferring a track. Strong individual target-language cues
and existing complete bilingual target lines can also skip individually.
Kana/Hangul and substantial conflicting text override metadata; a Japanese
track's Han-only cue cannot be inferred as Chinese. No language detection
model is perfect, so unknown/ambiguous text falls back to translation.

The sample verdict never drops known foreign cues in a mixed track. Unknown
rolling tracks accumulate evidence, cancel wholly unnecessary requests, and
still translate later foreign cues. Detection results have a 512-entry cache;
per-cue scheduling decisions are reused between player ticks. Track/target
changes reset decisions and invalidate stale work. The user's enabled mode
is preserved while the effective overlay switches to originals for a fully
same-language playback window, including translated-only mode and ASS. This
avoids duplicate captions and empty bilingual space. The translation panel
shows `当前字幕已是中文，无需翻译` (or the target language name), without repeated
notifications. Selecting foreign text resumes translation automatically.

The translation panel also lets the user choose **原文在上 · 译文在下** or
**译文在上 · 原文在下**. The `subtitleOrder` preference persists across videos
and core restarts. Text subtitles keep separate original/translation layers;
CSS changes only their visual order. ASS originals keep their canvas styling:
the original and DOM translation reserve space on the appropriate sides when
the order changes. Translated-only and pending-original fallback stay at the
normal caption position without an unused bilingual gap.

`ui/translation.js` schedules up to eight cues per request and normally at most
1,200 UTF-16 units. A single longer cue can
use up to 2,200 units. The Go endpoint enforces 12 cues and 2,400 Unicode code
points as hard request limits. IDs and plain text reach HY; torrent cue times
and ASS packets are sent only to the local Go journal for persistence. Single-cue requests use plain text and bind a normally completed answer to their
known local ID; an optional valid `[cue_1]` reply is also accepted. Multi-cue wire
markers `[cue_1]` etc. are mapped back only when every ID appears
once, in order, with nonempty text. A mapping failure can split the batch twice,
at most seven requests total; HTTP/auth/rate/content errors cannot fan out.
Before scheduling, cues whose text has no Unicode letters after removing ASS
override blocks and HTML subtitle tags (music marks, punctuation and numbers)
are copied through unchanged, retaining their original markup and avoiding a
provider request. They do not occupy a translation lane or provider slot.

The streaming player and core each reserve one urgent request and one background
request. Cues within 15 playback seconds use urgent batches of up to three cues
and normally 600 UTF-16 units; embedded cached cues 15–60 seconds ahead use up to eight
cues / normally 1,200 units. There is no minimum batch size. Native supplements
trigger a coalesced immediate cache scan and a 200 ms decision window (the
250 ms player tick may deliver the decision on its next tick). Originals are
already visible while this happens. JSON-only legacy controller integrations
retain their bounded single-request scheduler.

Complete downloaded documents instead use a frozen refill target. Starting at
the first untranslated cue, each refill selects at most 48 missing cues within
300 seconds of that cue. It translates them in bounded batches, then waits until
the first remaining untranslated cue is within 90 playback seconds before
refilling. Dense dialogue may need successive refill groups to establish that
margin. A long silent interval is anchored to the next actual cue, so its first
dialogue is prepared without waiting for the old 60-second edge. A group tail,
large text or isolated retry can still require a smaller batch; zero single-cue
requests is not a protocol guarantee. This policy consumes the already downloaded
subtitle text, never extra torrent pieces. Embedded rolling timelines keep the
60-second available-data policy.

Scheduling excludes confirmed results and active requests. Actual readiness
only counts confirmed results: in-flight work remains an untranslated hole.
Seek resets the refill target and cancels irrelevant requests. Same-language
future cues remain offline, including mixed-language documents. Video is never
paused to wait for translation; originals stay visible. Late results retain
their original timestamps and cannot be shifted onto later dialogue.

Local cache reads do not acquire provider slots. Shared authentication uses a
mutex with a second token check; a stale 401 cannot invalidate a token another
lane refreshed. Both lanes obey one monotonic cooldown after 429. Stable cue
keys join existing in-flight work; queued background cues can be promoted before
their provider request starts. A job is cancelled when its last consumer leaves.
The core bounds pending state to 192 distinct cues and 64 subscribers, with
65-second job contexts. Native-to-container timing corrections also reuse
in-flight results through the frontend's existing cue aliases.

Seek cancels irrelevant batches and prioritizes the new window. Subtitle/target
changes and player close abort and invalidate pending responses. Transient
failures use exponential backoff capped at 60 seconds and then retry
without permanently pausing after three attempts. Retry-After may extend that
wait. A `mapping` / provider `incomplete` failure defers only the unfinished cues
of that batch; later cues can continue filling the reserve, and in-flight cues
are not dispatched again. A deferred cue entering the urgent window may expedite
once; repeated ticks cannot force repeated immediate retries. The per-cue failure
count survives other batches succeeding. Transport, authentication and 429
continue to use shared backoff. A retained 429 deadline survives another lane's
error, manual retry and subtitle/target changes. Explicit
provider filtering and invalid local batches require user action. The panel
shows the retry countdown, while a quiet subtitle interval says waiting for the
next cue. A small in-memory error history retains sanitized status/code/time.
HTTP 429
and Retry-After are propagated, with a shared service cooldown.

The core performs `/api/login/anon` with a persistent private random UUID,
holds tokens only in memory, refreshes before a declared expiry, and reauthorizes
once on 401/403 using the same UUID. Neither tokens nor upstream error bodies
are returned to WebView. The HY input remains line-prefixed `[cue_N]` text. Only line-start, in-order,
in-range markers delimit captions; newlines inside a caption remain legal.
The next valid marker closes the previous cue. The final cue requires a normal
stop/DONE, never bare EOF. Each closed cue is published and persisted separately;
confirmed prefixes survive a later interrupted/failed suffix, while an unclosed
tail is discarded. No provider error body or unfinished token text reaches UI.

For mapping, incomplete-stream and content-filter failures, the core writes one
bounded structured diagnostic record. It includes cue ordinals and character
counts, a 160-byte input preview, finish reason, explicit `[DONE]` observation,
confirmed/missing counts, and at most the first and last 400 bytes of generated
text. It excludes stable frontend cue IDs, request URLs and credentials. The
record is error-only; treat its subtitle snippets as subtitle content when
collecting device logs.

The local `/api/subtitles/translate` route accepts `Accept: application/x-ndjson`
for bounded `start`, `cue`, `done` and `error` events. Its classic JSON response
remains available. The shared Web UI uses XHR progress/ready-state callbacks and
an incremental response cursor, avoiding a Fetch/ReadableStream dependency.
Every event is checked against the current batch/generation before applying its
stable ID to the original timestamp. Completed cues are visible before onload;
stream failure never marks undelivered cues successful. Torrent text uses the stable per-cue journal in
`subtitles/cue-cache`: successful original/translated cues, timestamps and ASS
styles survive new playback sessions and different batch groupings. Only cache
misses reach HY. A validated successful prefix from split batches is saved even
when a subsequent split fails. See [cue persistence](subtitle-cue-persistence.md).

The legacy exact-batch cache remains for other subtitle sources, with its
256-file / 8 MiB sublimit. Both translation caches share a **50 MiB / 1,024-file /
30-day** aggregate budget. These text caches are separate from torrent media
pieces and online subtitle downloads. Cache hits update last-used timestamps.

For torrent embedded text, the independent Go service now parses only verified
TorrServer cache snapshots. It does not open another torrent media Reader.
It delivers several cached
upcoming cues together, retaining a bounded 3,000-cue / 4 MiB store. See
[passive subtitles](passive-subtitles.md) for supported Matroska codecs, session
isolation and cache/seek handling. No whole-MKV extraction, full-file download,
OCR or additional media disk cache is started. Lookahead still depends on which
subtitle data has arrived and passed piece verification.

An optional native player adapter supplements missing originals with its own
already decoded `sub-text` / `sub-lines`. It selects the same container track,
keeps native text rendering disabled, and merges timed cues into the same bounded
timeline. Go originals have priority at overlapping times. MPV supplies no second
TorrServer Reader, file extraction job or disk video copy. Other players can
implement this adapter capability without changing the Go acquisition service.

Originals display even with translation off, pending, rate limited or failed.
Native gaps are merged before requesting translation. Container `src-id` maps
Matroska track numbers to MPV IDs; older adapters may use a unique exact metadata
match, but ambiguous language/title matches are refused. Selection tokens and
timestamp bounds reject old-track and old-seek events. Unmatched native tracks
remain selectable when Go metadata or container support is unavailable. Manual
off, external subtitles and native bitmap choices disable the supplement.

Original ASS styling remains in WebView/libass. Timed translations use the DOM
overlay and the same subtitle delay; bilingual layout reserves space below
ASS. All translated text uses textContent. The native player continues to own
video/audio, with the existing bitmap-subtitle exception.


First-phase evidence, limits and live HY timings are recorded in
[the streaming scheduler validation](validation/subtitle-streaming-phase1.md).
TorrServer piece push and eviction handover are separate later phases; this
change only adds rate-limited immediate cache-only scans. The player retains
small session counters for fallback while scanning, no matching primary after
a completed scan, unconfirmed scan state, replacement by primary, lane batch
counts and the last 32 first-cue times. It also records translation deliveries
before cue start / during cue / after cue end, the last 64 playback-relative
`leadMs` samples, and background single-cue batches. These are delivery
measurements, not proof of actual caption rendering or a full-film on-time rate.
These do not prove why media bytes were
missing and contain no dialogue, tokens or media URLs.

Downloaded-subtitle pause diagnosis and automatic recovery are recorded in
[117 recovery evidence](validation/downloaded-subtitle-recovery-117.md).
