# 117 device bring-up

The first Android validation target is the SHIELD Android TV reachable as
`192.168.2.117:5555`. It runs Android 11 and uses the `arm64-v8a` native
libraries. The current `app.json`, Gradle build and GitHub Actions workflow
therefore build only that ABI to keep the feedback loop short.

Tagged `vX.Y.Z-preview.N` builds publish a verified 117 prerelease. Download
the exact APK and verify its checksum before installing:

```sh
gh release download v0.1.1-preview.1 --repo aston314/flick-tv --dir /tmp/flick-tv-apk
cd /tmp/flick-tv-apk
shasum -a 256 -c SHA256SUMS.txt
FLICK_TV_TEST_PACKAGE=tv.flick.local.debug.preview117 /path/to/flick-tv/scripts/test-on-117.sh ./flick-tv-0.1.1-preview117-arm64-v8a.apk
```

The install script first attempts a data-preserving upgrade and never silently
uninstalls. Before 0.1.1, the preview used an ephemeral runner debug key;
migrating that installation requires an explicit private-data/APK backup,
replacement, and data restore. Starting with 0.1.1, preview signing uses one
persistent PKCS12 key held in GitHub Repository Secrets:
`ANDROID_PREVIEW_KEYSTORE_BASE64`, `ANDROID_PREVIEW_KEYSTORE_PASSWORD`,
`ANDROID_PREVIEW_KEY_ALIAS`, and `ANDROID_PREVIEW_KEY_PASSWORD`. Keep the
offline signing backup outside the source repository. The first fixed-key
update uses versionCode 2 and retains package `tv.flick.local.debug.preview117`.
Subsequent previews with the same identity can use `adb install -r` normally.
This is a debuggable device-preview channel, separate from a future stable
non-debuggable release. The CI compares the APK certificate to the restored
keystore, verifies package/version/ABI, and publishes the APK, channel manifest,
and SHA256 checksums as a GitHub prerelease; APK artifacts are not duplicated.

The full-platform line restores `arm64-v8a`, `armeabi-v7a` and `x86_64` in
`app.json` and removes the single-ABI workflow override after the legal Sintel
Torrent path, native first frame, seek, subtitle overlay and Back cleanup have
been verified on 117.
