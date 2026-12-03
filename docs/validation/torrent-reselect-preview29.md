# Reselecting deleted torrent media · preview.29

Date: 2026-12-03. On 117 preview.28, the first 1080p source in the current
movie's torrent results immediately returns to the source list with toast
“未找到刚选定的视频，请刷新任务”. Instrumented requests show resolve 200
(22ms), start 200 (44ms), library 200 (51ms), but no prepare/player request.
The engine successfully selects file 0. App state inspection confirms the same
`hash:0` has a persisted `hiddenMedia=true` flag from an earlier library deletion.
The freshly selected file is removed by /api/library filtering, yielding an
empty frontend playback queue.

The hidden filter was introduced with media management on 2026-12-02; the
recent phone-input commits did not change the torrent engine, prebuffer or
player implementation. Reproduction evidence is saved in the sibling
`flick-tv-validation/20261203-preview29/before-fix-trace.json`.

## Final behavior

After a successful engine POST /v1/torrents, the app validates the accepted
hash/file response and clears hidden flags only for selected file IDs before
returning success. The updated state is persisted, so the subsequent library
load sees those files. Unselected files, unrelated deletions and previously
deleted history remain untouched. Resolve/browsing, failed starts or malformed
responses do not restore anything. A state-write failure restores the hidden
flags in memory and returns a retryable error. The fixture follows the same
selection contract.

The UI retains the selection dialog and retry action if an accepted video
still cannot be loaded, instead of closing it and showing only a toast.

## Checks

- Go integration tests reproduce deletion → resolve (still hidden) → start →
  reload library → restart. Only the selected file returns. Other cases cover
  engine rejection, malformed/no-selection responses, persistence failure and
  fixture parity. Focused race tests pass.
- Go/source checks, 171 frontend tests, three Python tests, go vet and the TV
  project contract pass.
- Browser fixture: remove the chosen video plus an unrelated fixture, then
  enter the same magnet through the normal torrent form. Selection restores
  the chosen file, opens the player once, and leaves the unrelated deletion
  hidden. This is fixture UI acceptance, not a real-swarm playback claim.

## GitHub package and 117

- [GitHub Actions 47131674379](https://github.com/aston314/flick-tv/actions/runs/47131674379)
  passed all three jobs from main commit
  `d66907a6b7b1165ffc0ffbc6c6a12dbe54eca77a`, tag `v0.1.3-preview.29`.
- APK is 49,279,891 bytes, SHA256
  `d4eb77c4099a4e28574720f001d1ec6875b27ef8c9b4b65fc5c2b795bd2f637f`.
  Downloaded APK and manifest match the published checksum file.
- ADB initially reported no route despite the TV TCP endpoint being reachable;
  restarting the local ADB server restored the existing device connection.
- Exact APK installed with `adb install -r`; package reports versionCode 31.
  Before installation the selected `hash:0` remained hidden, preserving the
  original regression condition. No application data was cleared.
- Device source results contain the same infohash and the restored file is
  subsequently visible, with its hidden flag cleared. During replay navigation
  the user switched to the library and another title; no uninterrupted same-
  source first-frame observation was obtained. Automated remote operation
  stopped and temporary XHR/player instrumentation was removed.
- A new playback-preparation screen for the user's chosen title was observed;
  it is not evidence of the originally reported source playing successfully.

The deletion/reselection fix passes API, persistence and fixture UI checks.
The exact original source's real playback still awaits a device control window.
Evidence/artifacts are under sibling `flick-tv-validation/20261203-preview29/`.
No APK was built locally.
