# Source loading, icon and page spacing · preview.23

Date: 2026-12-03. Source-search dialogs reuse the detail loading ring's 72px
diameter / 5px stroke and existing cyan/violet palette. Player buffering rings
retain their existing dimensions. The catalog search toggle is a direct child
of the title bar, aligned to its far right and vertically centered with the
heading. Existing semantic focus IDs and search routes remain in place.

`--detail-gutter:32px` owns both sides of movie hero/sections and person
hero/works, plus detail return/error/loading spacing (previously 48px).
Full-bleed backdrop masks, poster sizes, 28px vertical spacing and focus rings
remain intact.

The existing brand generator already derives PNG startup/legacy launcher/TV
banner assets from `ui/assets/flick-mark.svg`. Android 8+ adaptive launchers
previously used a full-bleed gradient background with a standalone star,
allowing the system mask to change the mark's outer shape. The generated
adaptive foreground now includes the complete SVG rounded gradient tile and
star, within a centered 66/108 safe square; background uses the logo's dark
color. Launcher masks affect the surrounding field instead of redrawing the
brand tile. Source SVG, native startup PNG, legacy icons and TV banner retain
their shared mark and existing appearance.

## Browser / source validation

- 1280×720: toggle parent is the topbar, 6px logical inset from its right;
  heading/toggle vertical centers both 48px. Category Up → toggle, Enter →
  input and Back → toggle routes work.
- 960×540 mobile/touch: TV search sits at x937.5px right edge, 4.5px inset
  (=6 logical px), with the same open/close paths and hidden form after Back.
- Movie hero/sections and person hero/works compute 32px padding on both
  sides; no horizontal overflow at 960×540, 1280×720 or 1920×1080.
- Held source callback exposes a 72×72px ring with 5px stroke in the dialog.
- Person grid Up → category still restores scrollTop 0 after gutter changes.
- 164 frontend tests plus Go/Python/format checks and TV project contract pass.
  Regenerating brand assets preserves all unchanged PNG assets. Android vector
  gradient compilation and launcher rendering require the GitHub APK/device.

GitHub Actions 47084099371 passed and the exact SHA256-verified preview.23 APK
(versionCode 25) was installed on 117. Launcher inspection exposed an opaque
adaptive background; preview.24 removes it and preserves banner alpha too.
The layout/source-loading device checks carry forward into preview.24
acceptance. No APK is compiled locally.
