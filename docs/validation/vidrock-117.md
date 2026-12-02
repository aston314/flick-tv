# Vidrock provider replacement on 117

The user requested Vidrock instead of the Brelix website and explicitly
rejected automatic language filtering. The shared movie/episode action now
opens a line chooser, retains the source list on player return, and provides
refresh/retry/cancellation. The online Media3 trial and torrent libmpv route
are retained to isolate the provider change. Native surround black was fixed
in commit `4044f59` and is included in preview.8.

## Checks before packaging

- Local Go checks, JavaScript syntax/behavior and Python packaging checks
  passed, including 117 frontend behavior tests.
- Real Go API probes returned Vidrock lines for movie 603 (3), movie 969681
  (10) and TV 171802 S1E1 (4), with the correct episode path.
- Browser fixture displayed both language choices without automatically
  starting playback. Right/Left moved between lines; Up reached refresh;
  refresh and retry remained within the dialog.
- A temporary direct-native probe using the previously installed APK was
  returned from after approximately 17 seconds, before its first-frame
  callback. It is neither a successful playback verification nor a completed
  failure diagnosis. The old player was released and no temporary proxy was
  used.

## GitHub build and device verification

- GitHub Actions passed: https://github.com/aston314/flick-tv/actions/runs/46885795754
- Release `v0.1.3-preview.8`, source `07fa2f1c760535ba09042484e4f7649c749926ff`, versionCode 10.
- APK SHA256 `6dc300aa756d4e49bfd22737de4c03d897906c1384b6e2495485dd8e3fd587a9`.
- Persistent preview certificate SHA256 `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
- Installed on SHIELD 117 (Android 11); the pulled installed base APK matched
  the Release asset hash. No local Android build was used.
- Movie 603 resolved inside the device to Nova/Atlas/Lyra and displayed the
  line chooser. Nova produced a first-frame event after about 12.65 seconds,
  READY after about 12.81 seconds, and advanced for approximately 40 seconds
  without another buffering event before the user changed the line. Its
  automatically selected actual resolution was 640×266, so this is not a
  high-quality playback stability pass.
- A later selected line returned HTTP 502. Source address availability must
  not be presented as guaranteed playability. No automatic language filter
  or automatic website fallback is applied.
- The user resumed remote control and selected other lines/titles. Automatic
  control stopped; later native first-frame callbacks show other resources
  could present, but those are not controlled seek/stability comparisons.
- Screenshot outer pixels were pure black. That screenshot's video region
  was black at the capture instant despite a prior first-frame callback, so
  it establishes the surround color only, not the visibility of that video
  frame. Physical audio-language inspection and sustained HD playback remain
  unverified.


## Quality follow-up

The user's current Odyssey Lyra line reported 1280×720 on the device; this
line is a single media playlist, not an adaptive master. A fresh Nova master
for the same TMDB movie 1368337 advertised 2160p/1080p/720p/360p. Atlas again
returned HTTP 502. These advertised sizes are playlist metadata and must be
kept distinct from decoded dimensions and subjective picture quality.
Desktop direct samples of one 5.005-second 1080p segment (1,345,032 bytes)
and one 720p segment (863,752 bytes) took approximately 9.89 and 9.17 seconds
respectively. This is a small route-specific sample and does not establish
universal provider bandwidth, but it explains why forcing HD without exposing
quality and buffering tradeoffs would be premature.

Preview.8 used provider names and had no explicit quality chooser. This
limitation led to the subsequent [quality selection update](vidrock-quality-117.md).
The current comparison index is [the provider research log](../vidsrc-provider-research.md).
