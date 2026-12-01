# Shared application mark

The user-facing product name is **Flick** on every platform and preview build.
Launcher labels, sidebar, startup, exit confirmation and future release titles
use that name. The repository/product ID, Android package/signing identity and
bridge identifiers remain stable so existing installations and data can upgrade.

`ui/assets/flick-mark.svg` is the source for the cyan/violet rounded-square,
dark four-point star. The sidebar, favicon and WebView startup load it directly.
Android startup uses its generated PNG, legacy launchers use density-specific
PNGs, adaptive launchers use the same gradient/path, and Android TV uses a banner
containing that mark and the configured product name. Do not recreate a separate
play-button logo in Android resources or draw another star in `StartupView`.

After editing the SVG, regenerate the committed Android resources with:

```sh
python3 scripts/render_brand_assets.py
```

The edit-time script requires Pillow and uses the repository's bundled font for
the banner. Android builds consume the committed resources; they need no Python
image dependency. Repeated generation was checked to produce identical bytes.

Startup keeps a 112-unit mark inside a 184-unit loading ring on the shared
1280×720 canvas. The outer ring grew from 152 to 184 without enlarging the mark.
Status and version remain separate rows, and the error/retry composition reserves
the same space when the ring disappears. Native and web offsets match.

Browser checks covered the sidebar and startup at 1280×720, compact 960×540
mobile emulation, and the 1920×1080 error/retry state. Existing 91 frontend
tests, Go tests, packaging validation, XML parsing and Android image dimensions
passed locally. [GitHub Actions 46559835192](https://github.com/aston314/flick-tv/actions/runs/46559835192)
passed Android resource/Java compilation, native compilation, APK assembly and
identity checks for commit `a4d453f138360ecb5e434820d7d953cd67d567c0`.
This was a build verification, with no new release tag; these changes have not
yet been installed on 117.
