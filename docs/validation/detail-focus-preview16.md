# Detail focus follow-up · preview.16

The actual Android actor-loading region in preview.15 had the browser's default
yellow outline. The loading region now suppresses only that default outline;
action, poster and actor focus treatments remain in their existing classes.

When title hero controls receive focus, the catalog restores scrollTop 0 if
the target fits within the viewport from the top. An expanded synopsis taller
than the viewport retains normal scroll-to-control behavior. Actor cards,
recommendations and wheel scrolling do not invoke this hero adjustment.

Browser verification on 2026-12-03 at 1920×1080 with Android presentation:

- Returning to Interstellar's primary action from scrollTop 200 restored 0;
  the poster top was 48 physical pixels / 32 logical pixels.
- Actor loading computed outline `none 0px`, instead of the Android yellow
  `auto 1px` observed on the device.
- A deliberately expanded long synopsis retained scrollTop 1163 and kept the
  action fully visible, rather than hiding it by scrolling to the top.
- `scripts/validate.sh` passed 152 JavaScript tests, Go/Python/format checks.
  The added regression checks normal hero restoration, the long-overview
  boundary and preservation of actor-card scrolling.
- The title is enlarged from 31px to 36px. Cast bottom padding and the
  following recommendation margin are reduced together; the measured gap
  from the lowest actor text to the recommendation heading is 28 logical px.
  Both 1920×1080 and mobile/touch 960×540 had no horizontal overflow, retained
  the 28px hero gap, and restored scrollTop 0 on returning to a normal action.

## GitHub and 117 acceptance

GitHub run `47057882553` passed Go/WebView, TorrServer and Android jobs.
`v0.1.3-preview.16` is built from
`aa6176be735664507936f574afe2ea3051068c7f` on main. Downloaded release files
passed SHA256 verification. APK digest:
`8d52fc5411b46b9c5282dad02ae57e7a1ed8dcf140d60a3a007c4cc8376981a4`.

Installed the exact APK with `adb install -r` on SHIELD Android TV, Android 11,
WebView 120, package `tv.flick.local.debug.preview117`, versionCode 18.
No local APK build or device-history write was used.

- Actor loading was deliberately held for 2.5 seconds to observe the focused
  reading region: outline was `none 0px`, and the yellow frame was absent.
  Matthew McConaughey's profile had no visible return toolbar. Physical Back
  restored the original Interstellar actor focus.
- Movie and TV measured 36px title text, 28px hero-to-content spacing and 28px
  from the lowest actor text to the recommendation heading.
- Physical Down/Right entered the second recommended film, Enter opened its
  detail, and Back restored the same recommendation focus and scrollTop 319.
  Up → Up restored `catalog-online`, scrollTop 0 and poster top 24px (32
  logical pixels). This exercises the reported header-reveal path.
- Trinity episode 2 still showed 39% / 13 minutes with the library's gradient;
  the fill was 42.826px of 111px. Physical Up → Up restored `catalog-watch`
  with scrollTop 0 and the complete poster/header visible. Title and actor
  return controls stayed hidden; movie/TV type labels stayed absent.
- Final screen is the Trinity detail with focus on the episode-play action.
  Remote automation has stopped. Screenshots, geometry JSON, checksums and
  install log are in sibling `flick-tv-validation/20261203-preview16/`.

These are UI/focus checks, not a new playback-engine or subtitle acceptance.
