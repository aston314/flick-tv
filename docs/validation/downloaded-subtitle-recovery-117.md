# Downloaded subtitle translation pause on 117 — 2026-12-04

Installed version during inspection: preview.34, Android versionCode 36.
Playback was left running. Initial screenshot showed the video with controls
hidden; the subtitle controller exposed the actual paused translation state.

## Evidence

- Current media: Whalefall (2026), downloaded English SRT from the public
  subtitle adapter; external subtitles active, no selected passive cache track.
- The SRT had 928 cues, ending at 5,910.029 seconds; video duration was 6,376.48
  seconds. The file remained loaded and contained later cues; this does not prove exact
  release/timing matching for the whole film.
- Controller state: bilingual / target Chinese, `blocked=true`, `failures=3`,
  no pending request, and a retry deadline already about 930 seconds in the past.
  It retained 280 translated cues. This established the old permanent latch
  after three errors; it did not establish the original provider error type.
- The specific earlier HTTP errors were not retained. No claim of rate limiting,
  network failure, provider filtering or container failure can be made from that
  snapshot. An initial quiet subtitle interval also produced `0/0` upcoming
  cues; that silence was separate from `blocked=true`.
- A single translation-only retry, without pausing/seeking/changing subtitles,
  returned eight cues successfully in 1,972 ms. Automatic translation continued
  to 313 results / 26 of 26 upcoming cues, then later 343 results / 3 of 3.
  Playback advanced normally. This confirms recovery for the current session.

## Observed recurrence and current-session recovery

The player latched again at three failures after that initial recovery. A
longer request observer then captured single-cue HTTP 502 / `mapping` errors
("译文条目不完整"). One 29-character single cue failed and subsequently
succeeded when the next attempt included two cues. Further short single cues
of 8, 14 and 7 characters also produced mapping failures. No 429 was seen in
that captured sequence. The provider's raw failed output was not recorded,
so marker removal is a protocol weakness addressed by the fix, not a claim
that the exact rejected response body was recovered.

A later read-only observation captured a seven-character cue failing four
times, with 4/8/16/32-second backoffs while the old 60-second window was
consumed. This demonstrates why eventual automatic recovery alone cannot
meet the subtitle deadline. The downloaded SRT already contained all later
text; this incident did not depend on additional torrent bytes or MPV text.

A narrowly scoped, reversible patch applied the tested recovery policy to the
current controller's callback/status handling. It does not change the video,
position, subtitle selection or Go service. It retains generation guards and
restores the original request function on controller close. After this patch,
two observed mapping errors automatically recovered, with ready lookahead
returning to 16/16 and the result count reaching 448. No repeated manual retry
was needed for those recoveries. This is a current-session workaround, not an
APK upgrade or evidence that every future scene will translate successfully.

## Fix

For a single cue, Go now sends plain original text and assigns the successful
complete response to that cue's stable local ID. Synthetic `[cue_1]` preservation
is unnecessary for one destination. Correctly marked replies remain compatible;
multiple-cue batches retain strict marker mapping. Bare EOF still cannot close
a partial single-cue result. Three self-written short inputs through host
Chromium → updated Go → real HY returned HTTP 200 with correct local IDs:
"Please." (1,053 ms), "I know." (836 ms), "Come on." (856 ms). These are host
measurements, separate from the unchanged device Go binary.

The shared JSON and streaming controllers now back off transient transport,
HTTP/server, auth, interrupted-output and mapping failures without permanently
blocking after three attempts. Default delay grows from 4 to 60 seconds, with
one retry at the deadline and capped failure counters. Server Retry-After can
extend the deadline; a manual button or another lane's success cannot shorten
that shared wait. Existing originals and confirmed translations remain visible.

Provider `filtered` rejection and `invalid_batch` stay explicit/manual failures,
with specific messages. No retry fanout or provider restriction bypass is added.
The menu shows a countdown for recoverable errors and says "等待下一句字幕" when
there is no cue in the current lookahead window. The last error and eight small
history entries retain time/status/code/retry metadata, without subtitle text,
provider bodies, URLs or tokens; success records resolution.

Complete downloaded subtitles now refill in groups rather than feeding every
new cue at a moving 60-second edge. A frozen target contains up to 48 missing
cues, spanning at most 300 seconds from the first missing dialogue. After it
completes, the first remaining hole entering the 90-second low watermark
triggers another refill. Dense dialogue may require successive groups to move
the first hole beyond that watermark. Quiet passages anchor prefetch at the
next actual cue. Urgent work keeps its independent slot. In-flight cues are
excluded from new dispatch but never counted as ready.

Mapping/incomplete-output retries defer only their unfinished cues, permitting
other refill batches to proceed. One urgent promotion may shorten an individual
cue's wait; repeated ticks cannot cause a retry loop. Network/auth/429 remain
shared waits, and a 429 deadline survives other lane errors and manual retry.
Confirmed subtitles remain available throughout. Video never pauses to wait;
unavailable translation falls back to original text at its exact timestamp.

Delivery diagnostics distinguish ready-before-start, during-cue and after-end,
with 64 bounded `leadMs` samples and background-single counts. These measure
confirmed result delivery, not a full-film rendering success rate. A late
success is explicitly counted late, rather than counted as a viewing success.

Regression cases cover downloaded JSON/streaming subtitles recovering
automatically after three failures, preserved captions, Retry-After and manual
retry, capped delays/history, explicit rejection, and close/late-result handling.
The full project validation passes 242 frontend tests, Go packages, three Python
checks, JS syntax, formatting and whitespace. Browser DOM/controller validation
passes ten checks using controlled failures and a fake clock; no user-facing
retry button is clicked in that simulation.

The permanent code fix is separate from the live session workaround. No replacement APK
was installed during this inspection; preview.34 still has the old retry policy
until the next update. Evidence is in sibling
`flick-tv-validation/20261204-translation-pause/`.

## Reserve validation

- Deterministic playback: 15 minutes, 180 available cues, 175 cue starts reached,
  injected two-second provider response time and three failed refill attempts.
  All 175 reached cue deadlines had confirmed translations, with zero background
  single-cue batches. This is a controlled scheduler test, not device/provider
  reliability evidence.
- Host browser → updated Go → real HY, 48 self-written English cues: six
  eight-cue background batches; 48 results in 22.007 seconds, all received before
  their synthetic playback deadlines. First closed cue arrived in 736 ms.
- The current 117-selected SRT's next 48 cues were copied read-only and replayed
  through the host browser → updated Go → real HY with an advancing playback
  clock. No native playback command or device update was issued. In 13.256
  seconds it delivered 48/48: 47 before start, one during the already-active
  initial cue (that cue started 822 ms before the replay began). Two urgent and
  six background requests ran; no background single-cue batch occurred. The
  final cue was ready about 144 seconds ahead. This supports the reserve
  mechanism on real subtitle text/timing, not an installed-117 on-time-rate claim.
- Browser DOM recovery checks: ten assertions pass, including retained original
  text and automatic recovery after three transient failures.
- Regression cases cover long silence, dense dialogue, earlier holes masked by
  later ready cues, per-cue cooldown with later refill, in-flight exclusion,
  controlled urgent retry, shared 429, exact timestamps, seek/target cancellation
  and late-delivery accounting. The full project checks and Go race/vet pass.

Sanitized reserve evidence is in sibling
`flick-tv-validation/20261204-translation-reserve/`. No full-film playback or
updated-device acceptance is claimed. Provider outage, sustained rate limiting
and immediate cold-start/seek deadlines can still exhaust the reserve.
