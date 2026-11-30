# Offline language detector

`franc.js` bundles `franc-min` **6.1.0**, matching the detector used in the
user's earlier subtitle translator. It is loaded locally in WebView; it does
not call a CDN, send subtitles, or perform translation.

Upstream: https://github.com/wooorm/franc/tree/franc-min%406.1.0/packages/franc-min

Npm tarball: https://registry.npmjs.org/franc-min/-/franc-min-6.1.0.tgz

Verified tarball SHA512 (base64):
`ZGKRCVw//1KvlLjeRjNTYB27Py6bq1J+0smr3IalQ4l7ZYR9DeoeLxjGWQKQ0Hr8n2dIjkfOvCzr7nzejljeJg==`

Bundle SHA256:
`d5a890cb23cd0d6c1161105f46a3ea2e1502e9918995d87a9d1fdf9dd6b07733`

Rebuild from the repository root:

```sh
cd scripts/subtitle-language-bundle
npm ci --ignore-scripts --no-audit --no-fund
npm run build
```

The lockfile pins dependencies and build tools. The build lowers syntax to
ES5, replaces array membership `includes` with `indexOf`, and verifies ES5
parsing with Acorn. No globals are polyfilled. `LICENSE.txt` contains the MIT
notices for franc, trigram-utils, n-gram, and collapse-white-space. Franc's
npm archive omits its license; the build retains the copy from its pinned tag:
https://github.com/wooorm/franc/blob/franc-min%406.1.0/license

Application confidence rules, metadata normalization, and rolling-caption
handling live in `ui/subtitle-language.js`, outside the vendor bundle. Franc
scores are relative distances, not calibrated confidence probabilities.
