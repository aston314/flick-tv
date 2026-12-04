# Urgent/background subtitle streaming — 2026-12-04

First phase after preview.34: shared Go translation and WebView scheduling.
TorrServer's cache, piece verification, readers and eviction remain unchanged.
No local APK build or 117 installation is part of this validation.

## Implementation contract

- The current player uses two lanes, one urgent (≤15 seconds ahead, up to three
  cues / normally 600 UTF-16 units) and one background (15–60 seconds, up to eight
  cues / normally 1,200 units). A single longer caption remains supported.
  There is no batch-fill threshold. The JSON-only controller API stays compatible.
- Go has independent lane semaphores. Cache reads happen before network slots.
  Authentication refresh double-checks its token under a separate mutex, stale
  401 responses do not clear newer tokens, and both lanes share an atomic
  cooldown waterline that cannot be shortened by a later 429.
- Stable source/track/target/original-cue keys deduplicate requests. Pending
  background cues can move to urgent before provider dispatch; started jobs are
  joined. Cancelling one subscriber does not cancel another; zero consumers
  cancel the job. Pending state is bounded to 192 unique cues / 64 subscribers.
- HY's existing `[cue_N]` input is retained. Only line-start, valid, strictly
  ordered markers close preceding cues. Multiline translations and inline
  bracketed text remain intact. Last cue needs stop/DONE. EOF/error cannot
  complete its tail. Already closed prefixes remain usable and persist per cue.
- Local NDJSON streams flush each closed cue. XHR progress callbacks consume
  only new response text and complete JSON lines. Response size is bounded at
  512 KiB. Invalid IDs, duplicate events, incomplete tails, missing done, target
  changes and late callbacks cannot enter the subtitle timeline.
- Same-track native originals remain immediately visible. A newly imminent
  native supplement requests one immediate cache scan and gets a 200 ms decision
  window; normal 250 ms player scheduling may execute its deadline on the next
  tick. Repeated native polls cannot extend it. The cache scan bypasses the
  usual 750 ms throttle at most once per 200 ms; requests coalesce and read only
  the existing verified cache. Cached original/result or an already in-flight
  matching cue prevents duplicate translation. Container timing corrections
  retain the existing result/flight alias behavior. A same-track native-to-cache
  acquisition handoff adopts the cached identity without restarting its streams.
- Small in-memory session counters describe facts, not a purported cause of
  missed media bytes: scan pending at fallback, no primary after a completed
  scan, unconfirmed scan, primary replacement, batch counts and first-cue times.
  No hard inference from time to torrent byte offset is added.

## Live provider evidence

One host Chromium run used the same eight self-written English test sentences
as the earlier direct HY probe, through the real shared Go HTTP handler and the
production XHR transport. Total times include the local Go/auth/provider path:

| Result | Elapsed from local request start |
| --- | ---: |
| First closed cue delivered to browser | 835 ms |
| Seventh closed cue delivered | 1,416 ms |
| Final cue and complete response | 6,052 ms |

The first cue arrived **5,217 ms before completion** in that run. This measures
incremental delivery within one request; it is not a promise that the model
became faster or a controlled speed comparison against the earlier 2,525 ms run.
The final cue still waits for a normal provider completion, deliberately.

A separate real HY concurrency run started background at 0 ms and urgent at
102 ms. Urgent completed at 1,136 ms (1,034 ms after its own start); background
completed at 7,582 ms. Both succeeded, demonstrating that the local background
lane did not serialize the urgent request in that run. Provider latency and
concurrency/rate limits can vary; shared cooldown remains mandatory.

## Deterministic and browser checks

- Full project validation: Go packages, 214 frontend tests, three Python tests,
  JavaScript syntax, formatting and whitespace checks.
- Go race tests cover urgent bypass while background blocks, queued promotion,
  shared in-flight results with different caller IDs, independent consumer
  cancellation, simultaneous auth refresh, promotion while auth is pending, late 401, shared cooldown, repeated
  cancellation cleanup and an HTTP stream delivering/persisting its first cue
  while the provider is deliberately held open. A second request reads that
  persisted cue without waiting for the occupied provider slot.
- Parser tests split the input at every chunk size, retain multiline/inline
  bracket text, reject wrong/order/duplicate markers, preserve a closed prefix
  on EOF and never close the final partial sentence.
- Frontend checks cover independent lanes, partial display, reuse when a future
  cue becomes urgent, 200 ms handoff, primary timing correction, stream failure,
  shared backoff, seek/target/close cancellation and same-language skipping.
  XHR tests exercise split JSON/Unicode lines and progress before onload.
- Chromium at 960×540 mobile WebView emulation, 1280×720 and 1920×1080 passed
  ten Player/Controller/DOM integration assertions per viewport using simulated
  native/cache/provider adapters. The separate live HY runs used real XHR and
  the real local Go endpoint; no video/media Reader was opened by those probes.

Evidence scripts and JSON are in sibling
`flick-tv-validation/20261204-subtitle-phase1/`. The installed 117 preview.34
still has the previous scheduler until a new APK is explicitly published and
installed. Physical WebView incremental delivery and translated playback timing
remain device acceptance items. Piece-ready cross-process events and a bounded
handover ring are not implemented by this phase.

[GitHub Actions 47315052038](https://github.com/aston314/flick-tv/actions/runs/47315052038)
passed all three jobs for source `cf63701746228eea1e3f2f2736d2621085e08653`:
Go/WebView race and behavior checks, seeded TorrServer contracts, and Android
Java/Go/native packaging with APK identity checks. This was a manual build
verification; no new tag/Release or installed 117 update was created.
