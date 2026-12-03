# Launcher alpha and TV banner size · preview.25

Date: 2026-12-03. Preview.24 on 117 still shows a black rounded field outside
the canonical logo in `com.purefusionatv.appdraweratv`, despite the adaptive
background XML already being transparent. This confirms source alpha alone
was insufficient for the launcher's adaptive drawable rendering path.

The TV package now resolves `@mipmap/ic_launcher` directly to its density RGBA
PNG. The v26 adaptive XML override and its foreground/background drawables
are removed, and the shared brand generator removes those obsolete files on
regeneration. Both application icon and roundIcon retain the same resource
name, preserving manifest identity and using the same mark as startup/sidebar.

The transparent 16:9 TV banner uses a 480px logo on its 1280×720 source canvas
(previously 256px), 180px label (previously 124px), and a centered group with
a 64px logo/text gap. Output remains 640×360 RGBA. The logo occupies 2/3 of
the banner height instead of approximately 1/3.

## Validation

- Generated density icons and banner have alpha 0 in the outer corner.
- Preview banner inspected visually; group bounds at output size are
  approximately x83–556 / y57–303 with transparent outer margins.
- `scripts/validate.sh`: Go checks, 164 frontend tests, three Python tests and
  formatting pass; TV project contract passes.
- [GitHub Actions 47096961274](https://github.com/aston314/flick-tv/actions/runs/47096961274)
  passed all three jobs. Preview.25 is versionCode 27; APK SHA256
  `98d60b35c89b135b8ac83980d0f28f1e70d4840733b5f60f040492a22343cda9`.
  Release checksums passed, and inspecting the packaged resources confirms
  only PNG launcher variants remain, with transparent corners in both icons
  and banner.
- The exact GitHub APK installed successfully on 117 with data retained.
  The user subsequently confirmed that the application icon now looks normal.
  A scripted drawer capture was interrupted by navigation back into Flick;
  the icon acceptance comes from the user's on-device report.
- No APK is compiled locally.

Before screenshots and package evidence are under sibling
`flick-tv-validation/20261203-preview24/`; new evidence will be in
`flick-tv-validation/20261203-preview25/`.
