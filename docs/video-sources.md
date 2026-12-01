# Online video sources

Flick keeps online video sources separate from the Torrent/TorrServer path.
When a source is accepted, its adapter must return a time-limited media URL
(HLS or another format supported by the selected native player), required
request headers and subtitle metadata. The WebView does not own video playback.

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
