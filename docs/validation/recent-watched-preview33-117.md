# Recently watched and origins on 117 · preview.33

Date: 2026-12-04. Installed the exact GitHub-built preview, versionCode 35.

- Source `05009cbf788ec72fcdbddfeafa73fcb952d1e0e6`, tag
  `v0.1.3-preview.33`.
- [GitHub Actions 47281453777](https://github.com/aston314/flick-tv/actions/runs/47281453777)
  passed all three Go/WebView, TorrServer and Android jobs.
- APK 49,304,412 bytes, SHA256
  `bdcd5ef11fc9c6dea85df61aa20faf1431f0485f6a751f6e738718ee16f85a59`.
- Package `tv.flick.local.debug.preview117`; certificate SHA256
  `d9050ec6da27f42eed1b21f53fe2b9c07f49fb70f73f463932fc597d73f05cbe`.
  Manifest/source/version/package, checksums, embedded certificate and arm64
  libraries verified before covering installation. No local APK build.

On SHIELD Android TV / Android 11 / WebView 120 / viewport 960×540, migration
created exactly the 24 title IDs independently derived from prior playback
records. All 24 had ratings after background metadata enrichment. The prior
Blade Runner detail-only browsing entry was absent from watched before the
user later selected that title for playback. Ratings appeared on poster corners;
Dexter showed 8.5. The tab reads 最近观看 and layout had no horizontal overflow.

Opening an unplayed movie detail showed localized origin/language in the
metadata line without changing any watched IDs or timestamps. Returning
restored the movie poster focus. A subsequent read confirmed the Dexter detail
API returns countries `[美国]`, original language 英语 and its existing genres.
The current Blade Runner detail visually displayed 美国 · 英语 as well.

The remaining scripted TV/detail-return and batch-management assertions were
interrupted by concurrent manual device navigation, so they are not claimed as
device passes. Their browser/unit checks passed. Automation stopped without
further remote input when manual navigation was observed; the user then entered
Blade Runner preparation. No automated video playback was started on 117.

The before/after private-state comparison confirms all 59 playback entries, all
29 hidden flags and every setting are identical. The new watched index and
metadata snapshots are separate. AndroidRuntime error logcat was empty.

APK, backup, migration comparison, partial assertion log and screenshots are
in sibling `flick-tv-validation/20261204-preview33/`.
