# Media3 online playback trial on 117

Validated 2026-12-02 using the GitHub Actions preview.7 APK, not a locally
built Android binary.

- Source commit: `f621aa892c9641dd7b23e21c021162b686d2a5f4`.
- CI: https://github.com/aston314/flick-tv/actions/runs/46874847659
- Release: `v0.1.3-preview.7`, versionCode 9.
- APK SHA256: `d991ffed1319addc60b9d99b9faf7a2682f7c58c4e2201c4716d18390a3be610`.
- The installed `base.apk` SHA256 matched the Release asset; the preview
  signing certificate matched preview.6.
- Device: SHIELD Android TV, Android 11, WebView 120.0.6099.230.
- Go tests, 115 frontend behavior tests, Python packaging checks and CI
  TorrServer/Java compilation completed successfully. Browser fixture
  verified the new online action reaches the existing player.

## Packaging

Preview.6 was 44,488,334 bytes; preview.7 is 48,087,855 bytes. The complete
change adds 3,599,521 bytes (about 3.60 MB / 3.43 MiB). Almost all the increase
is DEX code; no additional native decoder library was introduced.

## Live playback

The movie-detail online action resolved TMDB movie 603 on the device Go
service and sent its HLS URL, Referer, User-Agent and Accept to Media3.
No ADB reverse proxy or developer media server was used. The source selected
by the provider decoded at 1280×534, duration 8177.76 seconds.

The measured sequence, relative to the native preparing event:

| Event | Seconds |
| --- | ---: |
| First video frame | 1.663 |
| Initial ready | 1.701 |
| Rebuffer start | 6.325 |
| Rebuffer end | 11.009 |
| Pause after uninterrupted playback | 223.802 |
| Seek to media time 600 seconds | 224.457 |
| Ready after seek | 240.938 |

The first rebuffer lasted approximately 4.684 seconds. After it recovered,
the player advanced for approximately 213 seconds without another buffering
event before the pause/seek test. Seeking required approximately 16.48
seconds of buffering. A further approximately 1.6-second rebuffer occurred
near media time 623.8 seconds. Therefore initial playback is usable in this
sample, while seek startup and intermittent delivery still need work.

The screenshot confirmed real video, and native first-frame callbacks
confirmed presentation. Controls autohid. Pause/resume and seeking advanced
the player clock correctly. The user subsequently returned from this movie
and opened TMDB movie 969681 through the same online path; Media3 released
the old player and presented the new movie at approximately 2.97 seconds.
Automated remote control stopped when the user resumed use.

## Limits of the comparison

This is not a strict same-resource A/B result against the earlier libmpv
sample: Brelix resolves dynamically, and the previous movie resource was
1280×720 with a slightly different duration. Both players can present HLS.
The Media3 run had fewer stalls than that earlier sample, but it does not
prove mpv itself caused the earlier problem. Matching a fixed resolved
resource, network route and quality is still required to isolate the engine.

Online-source expiry/re-resolution, provider subtitle acquisition and
extended multi-source stability remain outside this short playback trial.
Existing downloaded subtitles and the shared WebView overlay are retained;
the trial does not claim Brelix subtitle integration.

## Subsequent user playback: recurring stalls and wrong language

The user's movie 969681 run decoded 1728×720 but exposed only one audio
track, `ta` (Tamil). The title metadata reported original language `en`.
Changing the selected audio track cannot restore English when the supplied
release contains only Tamil.

Media3 repeatedly exhausted its forward buffer, including approximately
17.7 seconds of buffering at media time 289.7 seconds and repeated 4–10
second waits later. The user reported that playback was still choppy. This
trial therefore did not resolve the delivery problem and is not evidence
that libmpv caused it. The earlier libmpv probe reported zero decoder/output
drops while its forward cache was empty.

The current Brelix web client has token exclusion, stats polling and bounded
stall recovery. A fresh resolve with an excluded token nevertheless returned
the same underlying movie 969681 media path in this probe. Exclusion or
quality changes within Brelix must not be described as switching websites.
The user's requested source change means a different website/provider.

## Independent website candidate: Vidrock (initial investigation)

Inspected the actual `vidsrc.win` provider list and
`https://vidrock.to/movie/603`. Its public player requests
`/api/movie/603` (`/api/tv/{id}/{season}/{episode}` is the TV path in its
client) and decodes the response's obfuscated URL using the public client's
AES-GCM routine. Source acquisition can remain independent of the player.

For movie 603 the response labelled Nova and Atlas as English and Lyra as
Hindi. Nova's `vercetti.org` master and 720p child playlist returned 200;
Atlas's `cdn2.ngcloud.app` playlist returned 502. Three Nova segments returned
200 in approximately 6.57, 3.55 and 3.20 seconds for 5.005 seconds of media
each. These are small desktop fetch samples, not a sustained device pass.

The first Nova segment begins with a 64-byte PNG prefix followed by MPEG-TS.
Automatic file probing identifies the image; forced TS probing identifies
H.264 1280×534 and AAC. This needs real native HLS compatibility verification.
The API's English label is metadata, not a verified spoken-language result.
At this initial investigation stage Vidrock had not been integrated into Flick
or validated on 117. Subsequent integration and quality selection are recorded
in [the provider research log](../vidsrc-provider-research.md). Neither a
successful manifest request nor three successful segment reads establish
stable playback, seeking, expiry handling or subtitle support.
