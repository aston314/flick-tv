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

GitHub build and final Android acceptance pending.
