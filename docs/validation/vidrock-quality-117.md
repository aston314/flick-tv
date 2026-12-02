# Vidrock quality selection verification

Changes: exclude Atlas, surface maximum master-playlist quality in the source
chooser, and expose automatic/fixed supported Media3 video formats through a
separate WebView control icon. Track overrides affect video only.

## Before packaging

- Go/source parsing tests and race checks passed; 120 frontend behavior tests,
  JavaScript syntax and Python packaging checks passed.
- Browser fixture confirmed localized quality/language primary labels, the
  quality icon/menu, automatic selection, descending fixed formats and current
  decoded dimensions. Existing source-dialog focus and player return remain.
- Real movie 1368337 returned Nova with maximum advertised 2160p and other
  single-playlist lines with unknown resolution. Atlas was excluded.
- The resolver completed in approximately 8.46 seconds in that desktop run;
  quality inspection has a seven-second budget after the source API response.
- Reading master metadata does not verify all advertised variants or subjective
  picture quality. Physical-device quality switching remains to be verified.

## GitHub build and physical device

- Preview.10 / versionCode 12, source commit
  `a2f8c4440aea0fba250412862bcdab9207267229`.
- GitHub Actions passed: https://github.com/aston314/flick-tv/actions/runs/46890639685
- APK SHA256 `cfef2a3444bb94384ae34eb3bf059563aa91323e33784ea2ddda1a81b8b1d5ed`.
- Preview signing certificate SHA256 remained
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
- Installed on SHIELD 117 (Android 11, WebView 120). The pulled installed
  base APK matched the exact GitHub Release asset. No local APK was built.
- Movie 603 displayed two lines: Nova (`最高 1080p · 英语`) and Lyra
  (`清晰度待识别 · 印地语`); Atlas was absent.
- Native video-track events listed supported 1920×1080, 1280×720 and 640×360
  variants. The menu displayed these options and automatic mode independently
  from the current decoded image size.
- Automatic playback initially decoded 640×266. Choosing fixed 1080p kept
  the same player session and media position; the active video selection
  became track 1 and the decoded image changed to 1920×800. The audio track
  remained selected and the text track remained disabled. A screenshot
  confirmed actual video in that format.
- The fixed 1080p run had multiple buffer underruns, including an approximately
  24-second wait. This verifies quality locking, not sustained HD smoothness.
  The user later selected fixed 1080p again during the reopened session, so
  remaining automatic-control tests were stopped.
- During the reopened automatic run, decoded dimensions rose to 1280×534 and
  later fell to 640×266 without a quality override; automatic is adaptive,
  not configured to force the lowest variant.
- Source-dialog restoration passed when closing/reopening. The new session
  began with `firstFrame=false`; the captured preparing screen had a dark
  loading background instead of the prior green video image. Its first frame
  arrived after about 15.35 seconds and normal playback resumed. The screenshot
  was captured before that first-frame callback, verifying concealment during
  preparation as well as subsequent presentation.
- No systematic audio-language or subtitle-translation regression test was
  performed in this quality trial. Those features were not reimplemented.
- Preview.9 CI was cancelled before APK publishing so the old-frame repair
  could be included with the quality controls in preview.10.


## First-frame concealment

The user reported that opening Media3 again displayed the old video's last
frame during preparation. TextureView can retain that image. The native
controller now sets alpha to zero before releasing the old player and before
attaching the next one, while keeping the new surface attached for decoding.
Only the current owner's first-frame callback restores alpha to one. Normal
buffering after the first frame continues displaying the current frame.
Physical verification must cover close/reopen and source switching.
