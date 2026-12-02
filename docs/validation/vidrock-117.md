# Vidrock provider replacement on 117

The user requested Vidrock instead of the Brelix website and explicitly
rejected automatic language filtering. The shared movie/episode action now
opens a line chooser, retains the source list on player return, and provides
refresh/retry/cancellation. The online Media3 trial and torrent libmpv route
are retained to isolate the provider change. Native surround black was fixed
in commit `4044f59` and is included in the next APK.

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

Pending the preview.8 GitHub build. Do not infer device playback from the
API or browser results above.
