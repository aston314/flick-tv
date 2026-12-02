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

Pending preview.10, versionCode 12. Android APK builds run on GitHub only.


## First-frame concealment

The user reported that opening Media3 again displayed the old video's last
frame during preparation. TextureView can retain that image. The native
controller now sets alpha to zero before releasing the old player and before
attaching the next one, while keeping the new surface attached for decoding.
Only the current owner's first-frame callback restores alpha to one. Normal
buffering after the first frame continues displaying the current frame.
Physical verification must cover close/reopen and source switching.
