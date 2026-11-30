# Subtitle renderer dependencies

`franc/` contains the offline ES5 bundle of `franc-min` 6.1.0 used for
subtitle language detection. See its README for provenance, checksums,
reproducible build instructions, and MIT notices.

`libass/` contains the unmodified distribution of `libass-wasm` **4.1.0**
from https://registry.npmjs.org/libass-wasm/-/libass-wasm-4.1.0.tgz.
The npm archive was verified against SHA512:

```
+RbYT/uuI6VHExCmGyUuMg3A2gQOaCRTzSn8GGDSf3q4cEoUNiINd9u4RGfZXA1UKafW+Hv8bmcKIX4FKbSh0Q==
```

Upstream: https://github.com/libass/JavascriptSubtitlesOctopus.
`LICENSE` and `COPYRIGHT` retain the wrapper and bundled native-library notices.
The legacy worker supplies the no-WebAssembly fallback. No runtime CDN is used.

`NotoSansCJKsc-Regular.otf` comes from the Noto CJK project:
https://github.com/notofonts/noto-cjk/tree/main/Sans/OTF/SimplifiedChinese.
SHA256: `2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b`.
Its SIL Open Font License is preserved in `Noto-LICENSE`.
