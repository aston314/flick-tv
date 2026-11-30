# Resource dialog playback return — 2026-11-30

Starting playback now suspends the resource dialog instead of closing and
clearing it. The dialog remains hidden throughout playback; closing the player
reveals the existing results before the player restores the selected resource
focus. Explicitly closing the dialog or leaving the detail still clears it.

Verification in the Go fixture preview, mobile 960×540:

- Expanded the fixture response to 24 resource choices for a scroll check,
  then selected the 1080p filter and resource index 8 at scroll offset 535.
- Started the torrent file selection and player through their normal buttons.
  The resource DOM remained connected and hidden, and focus reached the player.
- Remote Back restored the exact same resource DOM node, filters and scroll
  offset. The source-search request count remained one.
- Selected resource index 9, cancelled file selection, and returned to that
  resource. Selected it again and played the local 640×360 fixture video;
  its time advanced. The player's close button returned to resource index 9
  without repeating the source search.
- A further Back explicitly closed and cleared the resource dialog, restoring
  the detail's `catalog-find` button.

`scripts/validate.sh` passed with 29 Node tests. Added regression coverage for
preserved result/filter/scroll state, repeated suspension during episode
transitions, and leaving a detail while its resource dialog is suspended.

These checks use fixture resource data and a local sample video. They verify
the shared Web UI flow, not public-swarm availability or a new Android APK.
Fixture torrent release requests return 503 without a sidecar; this existing
fixture limitation did not prevent closing the player or restoring the dialog.
