# Online HLS ad filtering

Flick filters only direct online HLS VOD playlists from the five regional
providers: 非凡 (`ffzy`), 佚名 (`maoyan`), 优质 (`yzzy`), 量子 (`lzi`) and 如意
(`rycj`). Provider identity is carried into the native player and checked again
there before the filtering parser is constructed. Vidrock, Hexa, unknown
providers, TorrServer streams and MPV do not enter this path. It also does not
inspect master manifests, live playlists, encrypted playlists, byte-range
playlists or fragmented-MP4 maps.

The HLS parser is wrapped before Media3 builds its segment timeline. A candidate
is removed only when one of these signals is strong enough:

- A segment URL contains a high-confidence ad token such as `preroll`,
  `interstitial` or `advertising`.
- A segment group is an URL-prefix outlier and MPEG-TS PTS confirms a jump into
  that group followed by a return to the preceding program timeline.
- MPEG-TS PTS alone confirms that the group interrupts and then resumes the
  preceding timeline.
- A short group between long groups is accepted only when the same PTS jump and
  resume test confirms it.

PTS probes request only the first 4 KiB of a segment, use the playback request
headers, run with a bounded worker pool and a three-second playlist budget,
and cache positive and negative results for ten minutes by URL and request
header fingerprint. PTS wrap is handled modulo the MPEG 33-bit clock.

Every rewrite has hard bounds: no more than 20% of listed segments or 90
seconds may be removed, and at least three segments must remain. Unsupported,
ambiguous, timed-out or failed cases pass the original playlist to Media3.
Nothing is proxied or persisted; at most 512 KiB of a playlist is buffered in
memory, and oversized playlists are replayed unchanged.

The initial tests cover confirmed PTS discontinuity and resume, URL-only strong
tokens, URL-outlier corroboration, fail-open behavior, VOD/master/live bounds,
the removal cap and TS PTS extraction. Real-provider ad samples and 117 playback
verification are still needed before measuring the false-positive rate.
