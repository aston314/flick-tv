# Android phone-input address and TV text · preview.28

Date: 2026-12-03. Preview.27 installed on 117 as versionCode 29 after release
SHA256 checks passed (`503aff147584933696c1ee2888f5edddbc538e5593c1f6ebf4e4037cab65454e`).
The user found an empty QR field. A screenshot showed
`route ip+net: netlinkrib: permission denied`: Go interface enumeration is
blocked for this Android 11 app process. The successful browser tests had not
covered this Android restriction.

The Android shell now obtains the current Wi-Fi/Ethernet IPv4 from
ConnectivityManager LinkProperties and exposes only that address through a
small `lanAddress()` bridge. ACCESS_NETWORK_STATE is a normal manifest
permission. VPN/cellular interfaces are skipped. Each new/refresh input
request obtains the address again, so it is not frozen at startup. Go validates
the host as a private/link-local IPv4 and binds the temporary listener to that
local address; it never enumerates interfaces when a valid hint is present.
Browser/desktop hosts retain Go address discovery. Discovery errors now show
an actionable Chinese message instead of a netlink/OS error.

The QR dialog expands to 880px logical width, with title 30px, instructions
21px, status 19px, received value 23px and action labels 19px/minimum 52px
height. Existing cyan/violet colors, 272px QR and focus routes are preserved.
There is no pairing code.

## Verification and exact package

- Source checks pass: 171 frontend tests, three Python tests, Go tests,
  focused Go race tests, go vet and the TV project contract. Tests cover
  bridge address propagation/refresh and rejection of invalid native addresses
  without interface enumeration.
- Browser native-address simulation binds the temporary service to the given
  LAN IPv4. At 960×540 mobile/touch, the expanded modal fits and computed
  fonts are 30/21/19/19px for title/instructions/status/actions.
- [GitHub Actions 47119292607](https://github.com/aston314/flick-tv/actions/runs/47119292607)
  passed all three jobs from main commit
  `ba1e2cff8c636bc8d16879ba4c66bda4287fde15` and tag `v0.1.3-preview.28`.
- Downloaded APK and update manifest checksums pass. APK size 49,276,471 bytes,
  SHA256 `0342fa7ca393fde3f0bfba9b8d23f11a6b342ec2ebd71253aed0f3e6ba5bc222`.
- `adb install -r` succeeds on SHIELD Android TV / Android 11. Package
  `tv.flick.local.debug.preview117` now reports versionCode 30. Previous
  playback was closed through the existing Back path before installation.

## 117 observations

- Native bridge returns the TV's actual LAN IPv4. The QR image loads with
  nonzero naturalWidth; screenshot `qr-torrent.png` shows the complete QR and
  enlarged text. Dialog fits the viewport; no pairing code is displayed.
- From another LAN host, GET of the advertised phone page and POST of a legal
  Sintel magnet both return 200. TV receives the preview; Cancel restores
  torrent-scan. No new torrent transfer is started by this check.
- Movie search: LAN submission of “星际穿越” → TV preview and focus on Apply →
  remote OK → five real results, first “星际穿越”, focus catalog-movie-157336.
- TV search: LAN submission of “三体” → preview → remote OK → ten real results,
  focus catalog-tv-204541. Both confirmation paths close the modal.
- Movie filter/poster left edges match; visible filter-label count is zero.
  Torrent actions are “选择视频 / 扫码添加” with no sample-clip action.
- Refresh changes the token and the previous input status returns 410. Native
  Home/background closes the LAN listener. Returning to Flick works.

Evidence is under sibling `flick-tv-validation/20261203-preview28/`, including
install log, device QR/font results, movie/TV result JSON and screenshots.
This verifies the advertised LAN endpoint and TV flow, not a physical phone
camera scanning test. APKs were built only by GitHub Actions.
