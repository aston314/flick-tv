# Torrent playback statistics and detail poster — 2026-12-09

Source: `ab0f389`. GitHub Actions run: `48185255953` / 184.
Exact CI APK installed on SHIELD Android TV / Android 11 as
`tv.flick.local.debug.preview117`; installed APK SHA256 matched
`7ee7b3dfcc66d74f999e3d30ec9dc4057a4da757b215de203f34e5c9d25d1813`.
The existing stable release package was not replaced.

- 335 UI tests, Go race tests, and engine race tests passed. CI also compiled
  Android Java, ran its unit tests, and built the ARM64 preview.
- The UI polls a single selected active torrent at most once per second, with
  one request in flight and a two-second client timeout. Pause, scrubbing,
  seeking, hidden controls, background and close stop polling. Session identity
  and request identity reject late responses.
- The TorrServer accessor reads its existing rate counter under its existing
  lock. No piece/range enumeration, cache copying, readers, download priority
  changes or new downloads are involved.
- Buffer time comes from libmpv/Media3 or the HTML buffered range containing
  the playhead. It does not estimate seconds from total cache bytes. Missing
  or stale measurements remain unknown. A zero download rate with a full
  measured forward buffer is not marked as stalled.
- Browser fixture layout displayed `大小 1832.0 MB · 视频 1920 × 1080 · 下载
  6.8 MB/s · 缓冲 01:35` in one line. These numbers were fixture values, not
  device speed measurements.
- The pre-update 117 screen showed top/bottom poster gaps on the 遮天 detail.
  After installation, the device's detail image used `object-fit: cover` and
  `display: block`; image and frame heights both measured 202.5 CSS pixels
  in the scaled WebView.

A limited public Sintel trial did not provide metadata before the test was
stopped. No live-swarm speed accuracy, long playback stability, or measured
memory-overhead claim is made from that attempt. The source-card stripe
discussion that followed is separate; its styling was left unchanged.
