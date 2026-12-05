# Media3 remote volume and source loading text on 117 · preview.40

Date: 2026-12-05. Installed preview.40 over preview.39.

- Tag `v0.1.3-preview.40`; source commit
  `f0be1bba7c5d7e0efebed6893400da0d0b9d64bd`.
- Package `tv.flick.local.debug.preview117`; versionCode **42**.
- [GitHub CI 47487873514](https://github.com/aston314/flick-tv/actions/runs/47487873514)
  passed Go/WebView/race, pinned TorrServer, Java and APK identity/signature
  checks. APK built only in GitHub Actions.
- APK size 49,388,318 bytes; SHA256
  `fbc37fe7be1f65ebce50db424f775b2a87f3598571c465dd667d2901e655ebb3`.
- Signer SHA256 remains
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
  APK checksum, package identity, ABI contents and apksig verification passed.

The previous installed APK was checked against preview.39's published hash and
backed up. `adb install -r` succeeded. Before/after snapshots preserve settings,
all 72 history entries, 32 watched entries, 28 hidden flags, watched schema and
both SharedPreferences files byte-for-byte. Package manager reports versionCode
42. Flick reopened on the same TMDB detail/source chooser; no playback was
started and no remote volume key was sent.

The installed WebView ran a detached controller check: one Media3 volume-down
input changed the player gain from 100% to 90% and produced `音量 90%` feedback.
The actual Android hardware-key dispatch is compiled into this APK, but was not
pressed during verification. The source-loading renderer check confirms the
button row has no loading status text while the central ring and caption remain.
Live sound attenuation on Hexa alpha still needs a playback check with the
remote.

Evidence is in sibling `flick-tv-validation/20261205-preview40-117/`.
