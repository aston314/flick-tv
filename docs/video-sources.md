# Online video sources

The Chinese [Vidsrc.win provider research log](vidsrc-provider-research.md) is
the ongoing index of acquired-link methods, candidate websites and comparative
quality/speed results. Update that index when evaluating another provider.

The [Cineby APK analysis](cineby-apk-playback-analysis.md) records additional
resolver methods. Hexa is now enabled alongside Vidrock in the shared Go/Web
flow through the external `sdk.vidsrc.party` service. See the
[multisite picker validation](validation/multisite-source-picker.md) for the
implementation and its device-validation boundary at that date. Cinejoy is
also enabled for movies and TV, with Nebula preferred and explicit line
selection preserved across episodes. See the [Cinejoy integration validation](validation/cinejoy-integration.md)
for the SDK contract, timeout policy and current verification scope.

Flick keeps online video sources separate from the Torrent/TorrServer path.
The [unified source picker](validation/unified-online-sources.md) now exposes all
enabled websites for every title. Asian production regions suggest the domestic
default; manual title choices remain separate from the two configurable defaults.
Domestic title/version matching and ID-based website resolution retain their
respective behavior.
The [lookup recovery validation](validation/online-lookup-recovery.md) documents
the 15-second metadata cache, whole-lookup retry budgets and redacted network
diagnostics added for intermittent source timeouts.
When a source is accepted, its adapter must return a time-limited media URL
(HLS or another format supported by the selected native player), required
request headers and subtitle metadata. The WebView does not own video playback.

Flick's conservative Media3 HLS VOD ad filtering design and verification scope
are documented in [online HLS ad filtering](online-hls-ad-filter.md).

## VidSrc investigation

On 2026-12-01, DevTools tracing of the current `vidsrc.sh` browser flow found:

```text
/embed/movie/{imdb}
  -> /vs_src.php?type=movie&id={imdb}
  -> temporary mirror landing page
  -> /embed/player/movie/{imdb}?vs=...
  -> Turnstile verification
  -> /embed/verify.php
  -> api.php?...&stream_urls&api_token=...
  -> stream-host /generate.php?api_token=...
  -> HLS playlist and segments
```

The metadata request without `stream_urls` is public and returns title,
filename, `stream_urls_api_host` and poster data. The stream request with
`stream_urls` returns `403 invalid api token` until the player completes its
runtime verification. `stream_urls_api_host` is only an API host name; it is
not a media URL. This investigation did not obtain an HLS playlist or media
segment, so it did not verify native playback.

The StreamViva resolver calls the protected `data.vidsrc.sh/api.php` endpoint
directly and cannot be copied into Flick as-is. The TMDB credential is unrelated
to this endpoint. Do not depend on browser challenge tokens or scrape a
temporary embed session for the native player.

VidSrc is recorded as a deferred candidate:

- WebView embed playback may be evaluated separately if the product later
  accepts the provider page's controls and runtime verification.
- Native MPV integration waits for a provider-supported API or another
  authorized source that exposes a verifiable direct playlist.
- A source is not considered integrated until a real playlist, first frame,
  buffering, seek, expiry and subtitle behavior are verified on Android 117.

## Future source contract

### Brelix / vidsrc.party verification (2026-12-02)

This is a separate provider from the `vidsrc.sh` investigation above. The
starting contract was the user's `vidsrc-party-playback.md` document.

- Both `GET /api/play/movie/603?async=1&wait=1` and
  `GET /api/play/tv/171802/1/1?async=1&wait=1` returned `ready` with an HLS
  playlist. Matching player-page `Referer` headers were supplied. The TV
  resolve and playlist were checked; TV native playback remains unverified.
- The movie page played H.264/AAC at 1280×720 in a real browser, with
  advancing time and decoded frames. This does not establish TV throughput.
- Installed preview.6 (versionCode 8, commit `5967c50`) on SHIELD 117
  initially failed direct HTTPS with libmpv's TLS certificate verification
  error. The device clock was valid. Flick extracts native libraries but does
  not yet provision the CA bundle or `tls-ca-file` used by upstream
  mpv-android's `MPVView.kt`.
- A corrected temporary proxy demonstrated a native first frame. The first
  proxy attempt retained an upstream Content-Length while rewriting the
  playlist, so that attempt is not reliable source-failure evidence. Later
  proxy requests still recorded upstream 502 responses taking 8–12 seconds.
- Runtime-only debugger configuration supplied a verified CA bundle,
  `referrer`, `user-agent`, and `http-header-fields`. It retained TLS
  verification and enabled bounded memory buffering: 32 MiB forward, 8 MiB
  back, 45 seconds read-ahead, 5 seconds initial cache wait. A freshly
  resolved 720p variant then played directly on 117, without a computer
  proxy. No APK was rebuilt or installed for these probes.
- Direct playback was **not smooth enough**: during a 60-second sample,
  first frame appeared at approximately 7.3 seconds, initial buffering ended
  at 20.4 seconds, and playback stalled again at 44.2–53.7 seconds. The
  final media position was about 30.3 seconds. A later libmpv snapshot showed
  `underrun=true`, zero forward cache duration, hardware decoding through
  `mediacodec-copy`, and zero decoder/output frame drops. This supports
  a delivery/buffering diagnosis for this run, not a decoding diagnosis.
  It does not identify whether the bottleneck is the player HTTP behavior,
  the route or upstream delivery. macOS had an enabled system HTTP(S)
  proxy while Android's system HTTP proxy setting was empty; the actual
  browser route was not traced, so this was not a controlled network
  comparison. The browser segment sample used HTTP/2 without a Range
  header; the libmpv fixture requests used `Range: bytes=0-`. This is a
  request-shape difference to test, not a proven cause of the stalls.
- An independent local HLS fixture confirmed the **same installed libmpv**
  sends Referer, User-Agent, custom Accept and Range headers on the master
  playlist, child playlist and media request. Header support is available in
  libmpv; Flick's current `openSourceSession(url,title,session,position)`
  bridge does not yet carry a per-source header object.
- A saved stream token returned HTTP 410 on a later probe. Fresh resolution
  is required; no fixed token lifetime was established.

All runtime modifications, temporary CA files, servers and ADB reverse
ports were removed and the app restarted. None is a product dependency.
The provider is playable in principle but remains a candidate until sustained
playback, seek, expiry/retry and subtitles pass on the target device. Formal
integration needs CA provisioning, per-source headers with reset on switch,
and an online-stream buffering policy separate from TorrServer's cache.
A same-device, same-source comparison with a Media3 HLS adapter would isolate
player effects more reliably than comparing a desktop browser with the TV.
That initial investigation preceded the Media3 trial. The subsequent
Media3 device results are recorded in [media3-online-117.md](validation/media3-online-117.md); they did not establish a decoder fault in libmpv.

References:

- [mpv network options](https://mpv.io/manual/stable/#network)
- [Pinned mpv-android CA and buffer initialization](https://github.com/mpv-android/mpv-android/blob/2026-09-17/app/src/main/java/is/xyz/mpv/MPVView.kt)

An online source adapter should expose:

```text
resolve(kind, tmdbID, imdbID, season, episode)
  -> { url, format, headers, expiresAt, subtitles }
```

The resolver belongs in the Go/core source layer. The player adapter consumes
its result without knowing how it was resolved. Source errors, URL expiry and
retry remain separate from Torrent cache errors. The shared WebView subtitle
overlay continues to render text and translated cues; the native player only
supplies video, audio and playback-time events.

## Non-English titles: direct regional websites (2026-12-04)

Both movies and series use TMDB `original_language` to choose their detail-page
entry points: English titles retain torrents and Vidrock/Hexa online playback;
non-English titles show online playback through the following registry. A known
language takes precedence over co-production countries. When language is absent,
English-speaking production countries are the fallback; fully unknown metadata
uses online playback. This is an entry policy, not a claim that non-English
torrents never exist. Manually added magnets and existing torrent history work
as before.

The adapter follows `WEB5_ONLINE_API_SOURCES` and the MacCMS playlist structure
from the user-supplied `web_5 (2).js`:

| Website | Metadata API origin |
| --- | --- |
| 非凡 | `https://cj.ffzyapi.com/api.php/provide/vod/` |
| 佚名 | `https://api.maoyanapi.top/api.php/provide/vod/` |
| 优质 | `https://api.yzzy-api.com/inc/api_mac10.php` |
| 量子 | `https://cj.lziapi.com/api.php/provide/vod/` |
| 如意 | `https://cj.rycjapi.com/api.php/provide/vod/` |

Go requests 非凡、优质、量子 and 如意 through
`https://cf.aston.rocks/` by prefixing their complete fixed API URL, using
`ac=search&wd=...` and `ac=detail&ids=...`. 佚名 stays direct because it is
reachable from the TV box. This proxy only carries API metadata requests; the
returned HLS/MP4 playback URLs and CDN media remain direct. Targets are selected
from the hardcoded provider registry, never supplied by the UI.
Non-English TV episode selection goes directly to the picker with the requested
season and episode. It requests only the saved website (first use: 非凡).
The toolbar separates 选片, 视频源 and, when available, 线路. Opening these
lists does not probe alternatives; selecting a website persists its ID in Go
state and starts only that website. Selecting a line inspects only its manifest.
The main panel shows one playback entry. Retry retains the chosen version and
line; Back closes a choice list before closing the picker. The five-site
parallel layout shipped in preview.36 has been replaced by this flow.
Matching checks localized/original titles, media type, explicit
season markers and movie year. Bilingual Korean season markers are supported.
Ambiguous names/seasons return version choices instead of playing the first
search result. After selecting a version, the user can return to its choices.
Episode labels must identify the requested episode; array-position fallback is
deliberately excluded. This regional interaction follows the supplied script's
single-source model. English Vidrock/Hexa now follows the same single-source
picker, with a separate saved website preference and Vidrock Nova as its initial
default.

Only direct HTTPS `.m3u8`/`.mp4` media URLs are accepted; share/player pages are
excluded. Playback uses the existing Media3 adapter. HLS retains the shared
local manifest lease for filtering 360p when higher variants exist, with direct
CDN segment/audio/key requests. This on-device manifest processing is not an
external proxy and does not relay video segments.

Earlier direct probes found all five API origins reachable from the host, but
the TV box could not access four of them directly. The proxy addresses API
reachability only; media manifests can still fail independently and an unknown
quality label is not proof that a line plays. See the current
[proxy validation](validation/regional-online-proxy.md) and historical
[direct-source probe](validation/regional-online-direct.md).


## Enabled providers: Vidrock Nova and Hexa (2026-12-02)

The user requested replacing Brelix with a different website, Vidrock.
`GET /api/player/online/providers` returns the explicit product registry:
Vidrock (recommended, Nova only) and Hexa. The registry also returns
`selectedProvider`. The UI sends `POST /api/player/online` only for the selected
site, with the movie/episode identity plus `provider: "vidrock" | "hexa"` and
an optional `lineId`. Omitting provider retains the Vidrock default.
The response includes `{provider, providerId, items, lines, lineId}`; `items`
contains only the selected line. Other line metadata stays in `lines`.
Each item contains its stable line name/id, provider language label, URL,
format, required headers and player adapter. Vidrock only decodes/probes Nova;
all other Vidrock lines are excluded. Hexa returns its independently available
streams, inspects HLS metadata to correct mislabeled MP4, and derives audio
language labels from explicit audio renditions when available. There is no
automatic selection of an English audio track.

The picker opens immediately with the saved website (Vidrock on first use).
Users open 视频源 to switch to Hexa; multiple lines are exposed through 线路.
Opening either menu does not probe alternatives. Only the selected line's
manifest is inspected. The playback card starts media; returning retains the
result, headers and focus. Closing or changing the film/episode cancels pending
requests. A failed source stays retryable without automatically requesting
another site. The 77-entry remote SDK catalog is not exposed as the UI list.

Every website's HLS uses an opaque local manifest lease through the shared
provider-resolution path. When a higher resolution exists,
360p variants are removed from the master, so both adaptive playback and native
quality choices exclude 360p. A 360p-only master is retained. Relative media,
audio and key URIs are made absolute; those resources remain direct CDN reads.
The local endpoint does not relay video segments or create a disk media cache.
Leases are capped at 64 and expire after six idle hours. Expired links require
resolving the source again. This policy applies to Vidrock, all Hexa HLS
streams (including SDK MP4 entries corrected to HLS), and future HLS provider
adapters added to the shared path. Single MP4 files have no adaptive ladder.
Preview.11 contains the Nova-only policy; the all-website extension requires
a subsequent APK build.

The actual public player (`/assets/index-luXK8qtp.js`, SHA256
`6c4b11e665e65ad130ca76ddf359d6f8405a608b9582763d77e30e5bad3d4171`)
uses `GET /api/movie/{tmdb}` or `/api/tv/{tmdb}/{season}/{episode}`.
Each source URL is base64url of a 12-byte nonce followed by AES-GCM
ciphertext/tag; this is URL obfuscation in the public client, not media DRM.
The decoder is implemented in Go and covered by a fixed client-format vector.
No site JavaScript runs in the product WebView to obtain playback URLs.
Media requests use `Referer: https://vidrock.to/` and
`Origin: https://vidrock.to`, with the source User-Agent and Accept headers.

The initial Vidrock investigation observed 15 named slots. Movie 603 returned 3 nonempty lines;
movie 969681 returned 10; TV 171802 S1E1 returned 4. Names do not imply a fixed
language: Lyra was Hindi for 603 and English for the tested TV episode.
That initial inventory is historical; the current product retains Nova only.
Vidrock's language label is displayed as supplied, not treated as a verified
audio-track inspection. Empty slots, malformed URL ciphertext and unsupported
types are omitted. Each site's failure leaves a cancellable retry control.

Some Nova segments have a short PNG prefix followed by MPEG-TS. Manifest
success alone is not proof of native compatibility. The online route retains
the Media3 trial adapter to compare the provider change; libmpv/TorrServer
playback remains available. No new media disk cache or developer proxy is
introduced. Physical-device results for this replacement are recorded in
[vidrock-117.md](validation/vidrock-117.md).


## Quality selection and Atlas exclusion

Atlas is excluded before URL decoding and manifest inspection by explicit user
request. The API retains every other language. The chooser shows maximum
advertised master quality and localized language as the primary title, with
provider/line name as secondary information. Single media playlists without
resolution metadata remain unlabelled until native playback reports their size;
URL directory names are not taken as proof of resolution.

Resolution discovery reads at most 512 KiB per manifest, with four concurrent
workers and a seven-second inspection budget. It never reads variant playlists
or media segments while browsing. Failure to inspect metadata retains the line
with unknown quality. All probes share source cancellation and request headers.

For Media3 online sources the control bar has an independent quality icon.
Native supported video formats populate the menu; automatic mode clears only
the video override, while a fixed choice sets a one-format video override.
Audio and text selections, playback position and the active player are retained.
The menu separately shows actual decoded dimensions from video-size callbacks.
Single-format sources display their limitation instead of invented choices.
The libmpv/TorrServer route is unchanged.
