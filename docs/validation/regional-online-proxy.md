# Regional video metadata proxy

Date: 2026-12-06. The user confirmed that only 佚名 resolves directly on the
TV box and requested `https://cf.aston.rocks/` for the other regional sites.

## Routing

- 非凡, 优质, 量子 and 如意 API search/detail requests prepend the fixed CF
  proxy base to the complete, hardcoded HTTPS endpoint.
- 佚名 remains direct.
- The proxy is limited to metadata API requests. Returned HLS/MP4 URLs,
  manifests and media segments keep their existing direct playback path.
- The UI cannot supply a target URL; provider IDs map to the fixed backend
  registry.

## Evidence

The previously referenced Hugging Face endpoint `stnh70-ap.hf.space` returned
HTTP 206 with its “Preparing Space” HTML page for all four source URLs, so it
was not a usable API proxy at the time of checking.

Host probes using the requested `cf.aston.rocks` prefix returned HTTP 200 and
valid MacCMS JSON search results for all four proxied APIs. Searches for
鱿鱼游戏 included the actual second-season series entries, not only the
reality-show spinoff. 佚名 also returned valid JSON when called directly. These
are API reachability checks from the host; they do not establish TV-box access,
playable manifests, first frame or sustained playback.

Go regression coverage checks each provider's routed URL, including its query,
and verifies that only 佚名 bypasses the proxy. The full verification and CI
APK result are recorded with the implementation task.
