# Sidebar browser verification — 2026-11-30

The sidebar uses the existing navy/purple/cyan palette. On the 1280×720
logical canvas, its width is 224, labels are 20 and navigation SVGs are 28.
The five content destinations share one continuous group. Settings is the
only bottom destination. `Torrent 任务` is presented as `种子播放`.

Verified in the shared Go fixture preview:

- 960×540 mobile context and 1280×720/1920×1080 desktop contexts: complete
  labels, centred icons, visible bottom settings and uncropped focus borders.
- 1024×768 mobile, 1440×900 and 2560×1080 desktop contexts: the logical stage
  fills the viewport and navigation stays inside the available height.
- Focus and `aria-current` are independent: hovering/arrowing to a destination
  keeps the current page; OK activates the destination.
- First-item Up reaches Settings; Settings Down remains bounded. Hidden and
  disabled destinations are skipped.
- Right enters the content grid; Left from its first column returns to the
  current navigation item. Right then restores the same surviving content item.
- Twelve sidebar Up/Down moves with 400 extra content controls caused zero
  content `getBoundingClientRect` calls.
- The final five-plus-one grouping has equal gaps between the five upper
  items, with Settings remaining alone at the bottom.

`scripts/validate.sh` passed (Go checks, JavaScript syntax and 27 Node tests).
The sidebar changes were verified in the browser. They are not included in
the earlier startup APK installed on 117; no new Android build was requested
for this UI iteration.
