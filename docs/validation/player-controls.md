# Player controls verification — 2026-11-30

The Android native-player view opens fullscreen and omits the fullscreen
toggle. Double-clicking its surface does not leave fullscreen, and returning
from a PiP state callback keeps the native player fullscreen. The browser
player retains its fullscreen/exit-fullscreen button.

Icon controls keep accessible names but no longer render focus hint text or
native browser `title` tooltips. Subtitle download uses a subtitle-frame and
small arrow, distinct from the subtitle-selection frame and a generic file
download icon. The browser's smaller player aligns with the sidebar through
one shared width variable.

Validation:

- `scripts/validate.sh` passed: Go checks, JavaScript syntax and 29 Node tests.
  The focused player UI tests passed again after the subtitle SVG change.
- In the 960×540 browser preview, fullscreen could be exited and restored.
  Focusing subtitle download showed the `subtitleDownload` icon and no hint
  nodes or `title` attributes.
- On the SHIELD at 117 (Android 11/WebView 120), the changed JS/CSS were
  temporarily evaluated in the installed preview WebView through DevTools.
  A temporary player used the existing Android bridge and real libmpv with
  the APK's six-second local fixture video. No torrent was started and the
  verification player did not write playback history or posters.
- Native playback produced a first frame. The updated control row contained
  no fullscreen button, remained fullscreen after a surface double-click and
  simulated PiP callbacks, and contained no tooltip text. Repeated remote
  Right stopped at `player-more`; Back closed the player. A screenshot showed
  the subtitle-frame download icon beside subtitle selection.
- The temporary player was closed and the installed page reloaded afterward.

This is a live UI check against the existing native engine, not installation
of a newly built APK. The APK on 117 still needs the next GitHub build to
persist these UI changes. Browser preview has the changed bundle.

Temporary device screenshot: `/tmp/flick-controls-native-subtitle-icon.png`.

## Volume focus correction — 2026-12-01

The audio menu's browser-native range input inherited the generic button
focus shadow, producing a square frame around its 24px input. It now shares
the existing subtitle-size slider's custom track/thumb styling: a rounded
control gets an inset focus border and the thumb gets a small halo. The
actual range input stays absolute with no generic shadow, so focus cannot
move the control or clip its endpoints. The current percentage, fill, and
accessible value update together; native volume feedback updates the existing
nodes without rebuilding the menu or resending the command.

Validation:

- `scripts/validate.sh` passed, including Go tests, JS syntax and 66 Node tests.
  The new interaction test covers native command routing, immediate values,
  focus enter/leave, 0/100 clamping and feedback without a command loop.
- The final Go-embedded browser fixture reached HTML playback. In its Android
  menu presentation at 960×540 mobile emulation, opening audio focused the
  volume slider. ArrowLeft changed 100 to 99, the percentage/fill to 99%, and
  HTML media volume to 0.99 while retaining focus.
- ArrowDown moved to mute and removed the slider focus state; ArrowUp restored
  it. Before/after input rectangles were identical. The slider clamped at
  0%/100% with HTML volume 0/1. Screenshot inspection confirmed the round
  border and highlighted thumb, replacing the square range frame.
- 1280×720 and 1920×1080 mobile emulation kept the focused control inside the
  menu with no input shadow. The subtitle-size slider still focused and
  adjusted from 28 to 29 after sharing its CSS rules. No browser warnings or
  errors were logged.

No new APK was built or installed, and 117 remote control remains paused at
the user's request. Native callback routing is unit-tested; this entry does
not claim a physical-device check of the new styling.

## Timeline dragging and seek feedback — 2026-12-01

Reproduced in the existing browser player: with the range focused at 1/6
seconds, ArrowRight moved the media/model to 6 seconds while the slider stayed
at 167/1000. `render()` had treated any range focus as an active drag and
stopped updating it. Drag input also changed only the fill, leaving the time
label without a target preview.

The timeline now distinguishes a real scrub, a pending seek, and the reported
playback position. Mere focus continues following the media clock. Scrubbing
updates the thumb, fill, accessible value and target-time bubble; release
commits one seek. Pointer, mouse and touch release/cancellation remove their
document handlers, including releases outside the range and window blur.
Controls stay visible during scrubbing. Pending seeks show their target and
fast-forward/backward delta while retaining the actual playback position for
history. Queued old clock callbacks cannot pull the UI back; the reached
target, or a reported clock after playback restart, restores ordinary updates.
Consecutive seek keys/buttons accumulate from the latest requested position.
Source close, playback failure and command failure clear transient UI state.

Validation:

- `scripts/validate.sh`: Go tests, JS syntax, and 71 Node tests passed. The
  new timeline tests cover focused playback, cumulative native commands,
  stale callbacks, restarted seeks landing off-target, preview vs real clock,
  outside release, touch/window cancellation, listener cleanup, paused seeks,
  bounds and command failure. `player.js` parses as ES5.
- The Go-embedded HTML fixture reached first frame. With the timeline focused,
  ArrowRight changed actual playback from 1 to 2 seconds, slider to 333/1000,
  fill to 33.33%, and label to `00:02`, while keeping focus. This six-second
  fixture used a temporary one-second key step; production step preferences
  were unchanged.
- A browser mouse drag from the centre to about 75% recorded a preview while
  media stayed paused at 3 seconds. Releasing requested exactly one seek to
  4.578 seconds. Actual video time, model, fill (76.3%) and slider (763/1000)
  agreed afterward; no scrub or document release listener remained.
- A synthetic touch pointer cancellation sent no seek. Playback with the range
  focused advanced to 1.22 seconds and slider 203/1000, confirming focus no
  longer freezes normal progress. Down returned to the play button.
- Screenshot inspection at 960×540 confirmed the target-time bubble above the
  thumb. Mobile emulation at 1280×720 and 1920×1080 kept preview bubbles at
  either endpoint inside the viewport. No console warnings/errors were logged.

These checks use HTML playback and simulated native callbacks. No APK was
built or installed; 117 automation remains paused by the user.
